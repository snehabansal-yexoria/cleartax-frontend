import { getAuthSession } from "./authToken";
import { logout } from "./logout";
import { normalizeRoleName } from "./roleNames";
import { readSessionBootstrap } from "./sessionBootstrap";

/**
 * Browser half of "a suspended organisation / disabled account cannot use the
 * app". The servers (Go API, Next BFF routes) refuse every request from such a
 * user with
 *
 *   403 {"code": "organisation_suspended" | "account_disabled", ...}
 *
 * and GET /api/auth/access-status reports the same rule as
 * 200 {"status": "ok" | <code>, "message": ...}. This module turns either signal
 * into a sign-out plus a hard redirect to the role's login page with
 * `?blocked=<code>`, where the login screen shows the matching message.
 *
 * Client-safe: no server-only imports. The server-side twin is
 * src/lib/accessBlock.ts; the codes and messages must stay identical to it and
 * to the Go API's.
 */

export const ACCESS_BLOCK_CODES = ["organisation_suspended", "account_disabled"] as const;

export type AccessBlockCode = (typeof ACCESS_BLOCK_CODES)[number];

export const ACCESS_BLOCK_MESSAGES: Record<AccessBlockCode, string> = {
  organisation_suspended: "Your organisation has been suspended. Please contact support.",
  account_disabled: "Your account has been disabled. Please contact your admin.",
};

export function isAccessBlockCode(value: unknown): value is AccessBlockCode {
  return (
    typeof value === "string" &&
    (ACCESS_BLOCK_CODES as readonly string[]).includes(value)
  );
}

/**
 * The block code an error body carries, or null. Accepts every shape a blocked
 * response can arrive in: the Go envelope `{code}`, a nested `{error: {code}}`,
 * and a bare `{error: "<code>"}`.
 */
export function extractAccessBlockCode(body: unknown): AccessBlockCode | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  if (isAccessBlockCode(record.code)) return record.code;
  const nested = record.error;
  if (isAccessBlockCode(nested)) return nested;
  if (typeof nested === "object" && nested !== null) {
    const code = (nested as Record<string, unknown>).code;
    if (isAccessBlockCode(code)) return code;
  }
  return null;
}

/** Thrown by the sign-in flow (src/lib/auth.ts) when the user may not sign in. */
export class AccessBlockedError extends Error {
  readonly code: AccessBlockCode;

  constructor(code: AccessBlockCode) {
    super(ACCESS_BLOCK_MESSAGES[code]);
    this.name = "AccessBlockedError";
    this.code = code;
  }
}

/** The block code of an {@link AccessBlockedError}, or null for anything else. */
export function accessBlockedCodeOf(error: unknown): AccessBlockCode | null {
  if (error instanceof AccessBlockedError) return error.code;
  // Structural fallback: a second copy of this module (HMR) has its own class.
  if (error instanceof Error && error.name === "AccessBlockedError") {
    const code = (error as { code?: unknown }).code;
    return isAccessBlockCode(code) ? code : null;
  }
  return null;
}

/** Cognito's own refusal for a user an admin disabled in the user pool. */
export function isCognitoUserDisabledError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { name?: unknown; code?: unknown; message?: unknown };
  const name = String(e.name || e.code || "");
  const message = String(e.message || "").toLowerCase();
  return name === "NotAuthorizedException" && message.includes("user is disabled");
}

/** `?blocked=<code>` from a query string, as the login pages receive it. */
export function blockedCodeFromSearch(search: string): AccessBlockCode | null {
  try {
    const code = new URLSearchParams(search).get("blocked");
    return isAccessBlockCode(code) ? code : null;
  } catch {
    return null;
  }
}

/** The login page for a role (as normalizeRoleName spells it). */
export function loginPathForRole(role: string | null | undefined): string {
  switch (normalizeRoleName(role)) {
    case "super_admin":
      return "/login/super-admin";
    case "admin":
      return "/login/admin";
    case "accountant":
      return "/login/accountant";
    case "client":
    case "user":
      return "/login/user";
    default:
      return "/login";
  }
}

// ---------------------------------------------------------------------------
// GET /api/auth/access-status
// ---------------------------------------------------------------------------

export type AccessStatusResult =
  | { status: "ok"; message: null }
  | { status: AccessBlockCode; message: string }
  // The check itself failed (network, 5xx, route not deployed, bad token).
  // Callers fail OPEN on this: the API guard still refuses the data.
  | { status: "unknown"; message: null };

const ACCESS_STATUS_PATH = "/api/auth/access-status";
const ACCESS_STATUS_TIMEOUT_MS = 10_000;
const UNKNOWN: AccessStatusResult = { status: "unknown", message: null };

function blocked(code: AccessBlockCode): AccessStatusResult {
  return { status: code, message: ACCESS_BLOCK_MESSAGES[code] };
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined;
}

/**
 * Ask the server whether this id token's user may use the app. Never throws:
 * any failure resolves to `{status: "unknown"}` so a broken status endpoint
 * cannot lock everyone out of sign-in.
 */
export async function checkAccessStatus(idToken: string): Promise<AccessStatusResult> {
  if (!idToken || typeof window === "undefined") return UNKNOWN;

  try {
    // The unwrapped fetch: skips the client mock interceptor (which has no
    // model for this route) and our own 403 handling (the caller decides).
    const response = await baseFetch()(ACCESS_STATUS_PATH, {
      method: "GET",
      headers: { Authorization: `Bearer ${idToken}`, Accept: "application/json" },
      cache: "no-store",
      credentials: "same-origin",
      signal: timeoutSignal(ACCESS_STATUS_TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => null);

    if (response.ok) {
      const status =
        typeof body === "object" && body !== null
          ? (body as { status?: unknown }).status
          : undefined;
      if (isAccessBlockCode(status)) return blocked(status);
      if (status === "ok") return { status: "ok", message: null };
      console.warn("Access status check returned an unexpected body; allowing.", body);
      return UNKNOWN;
    }

    // Tolerate a route that answers a blocked user with the 403 wire format
    // instead of 200 + status.
    const code = response.status === 403 ? extractAccessBlockCode(body) : null;
    if (code) return blocked(code);

    console.warn(`Access status check failed (${response.status}); allowing.`);
    return UNKNOWN;
  } catch (error) {
    console.warn("Access status check failed; allowing.", error);
    return UNKNOWN;
  }
}

// ---------------------------------------------------------------------------
// Sign-out + redirect
// ---------------------------------------------------------------------------

let redirectTarget: string | null = null;

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(document.cookie);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function jwtClaim(token: string | null | undefined, key: string): unknown {
  if (!token) return undefined;
  const part = token.split(".")[1];
  if (!part) return undefined;
  try {
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    return payload[key];
  } catch {
    return undefined;
  }
}

function roleFromPathname(pathname: string): string | null {
  const match = /^\/(?:dashboard|login)\/(super-admin|admin|accountant|client|user)(?:\/|$)/.exec(
    pathname,
  );
  return match ? match[1] : null;
}

/**
 * Which login page to send the departing user to. Read BEFORE sign-out clears
 * the cookies. The id token's `custom:role` claim first, then the `role`
 * cookie the login page set from /api/users/me, then the session bootstrap,
 * then the URL the user is on.
 */
function currentRole(): string | null {
  const candidates: unknown[] = [
    jwtClaim(readCookie("idToken"), "custom:role"),
    readCookie("role"),
    readSessionBootstrap()?.role,
    roleFromPathname(window.location.pathname),
  ];
  for (const candidate of candidates) {
    const role = normalizeRoleName(candidate);
    if (role !== "unknown" && loginPathForRole(role) !== "/login") return role;
  }
  return null;
}

function clearAuthCookies() {
  document.cookie = "idToken=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  document.cookie = "role=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
}

/**
 * Sign the user out (Cognito session, idToken + role cookies, session
 * bootstrap — everything logout() clears) and hard-redirect to their login
 * page with `?blocked=<code>`. Idempotent: the first call wins, later calls
 * (other in-flight requests that also came back blocked) are no-ops.
 */
export function handleAccessBlocked(code: AccessBlockCode): void {
  if (typeof window === "undefined" || redirectTarget) return;

  const target = `${loginPathForRole(currentRole())}?blocked=${encodeURIComponent(code)}`;
  redirectTarget = target;

  try {
    logout();
  } catch (error) {
    console.warn("Sign-out after an access block did not complete:", error);
    clearAuthCookies();
  }

  const leavingFrom = window.location.href;
  window.location.replace(target);

  // A caller that saw the 403 may answer it with router.replace("/login"); if
  // that soft navigation commits it could cancel the hard one. Re-assert the
  // redirect when the URL moved underneath us.
  for (const delay of [400, 1500, 4000]) {
    window.setTimeout(() => {
      if (window.location.href !== leavingFrom) window.location.replace(target);
    }, delay);
  }
}

// ---------------------------------------------------------------------------
// Global fetch guard
// ---------------------------------------------------------------------------

const GUARD_MARK = Symbol.for("clearPortfolio.accessGuard");

type MarkedFetch = typeof window.fetch & { [GUARD_MARK]?: true };

// The fetch underneath the first guard we installed (normally the browser's).
let unwrappedFetch: typeof window.fetch | null = null;
// Responses one guard already inspected, so a second guard further out in the
// chain (e.g. guard -> mock interceptor -> guard) does not re-read them.
const inspected = new WeakSet<Response>();

function baseFetch(): typeof window.fetch {
  return unwrappedFetch ?? window.fetch.bind(window);
}

function coreApiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_CORE_API_BASE_URL || "").replace(/\/+$/, "");
}

function requestUrl(input: RequestInfo | URL): URL | null {
  try {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    return new URL(raw, window.location.href);
  } catch {
    return null;
  }
}

/**
 * Only our own APIs speak the block wire format: same-origin /api/* (the Next
 * BFF) and the core API if the browser ever calls it directly. Invitation
 * acceptance is excluded: its organisation_suspended refers to the INVITE's
 * organisation, not to the caller's session, so it must not sign anyone out.
 */
function isGuardedUrl(url: URL | null): boolean {
  if (!url) return false;
  if (url.origin === window.location.origin) {
    return url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/invitations/accept");
  }
  const core = coreApiBaseUrl();
  return !!core && url.href.startsWith(`${core}/`);
}

async function blockCodeOf(response: Response): Promise<AccessBlockCode | null> {
  try {
    return extractAccessBlockCode(await response.clone().json());
  } catch {
    return null;
  }
}

/**
 * Wrap window.fetch so any blocked 403 from our APIs signs the user out. The
 * caller still gets the original response (only a clone is read). Once a block
 * is being handled, further requests are held (never settle), so the departing
 * page fetches nothing more and no soft navigation (which needs a fetch) can
 * race the hard redirect.
 *
 * Idempotent. Call it as early as possible — at module load of the signed-in
 * layout — so anything that captures window.fetch later (the client mock
 * interceptor) captures the guarded one.
 */
export function installAccessGuard(): void {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;

  const current = window.fetch as MarkedFetch;
  if (current[GUARD_MARK]) return;

  if (!unwrappedFetch) unwrappedFetch = current;
  const inner = current;

  const guarded = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (redirectTarget) return new Promise<Response>(() => undefined);

    const response = await inner(input, init);
    if (response.status !== 403 || inspected.has(response)) return response;
    inspected.add(response);
    if (!isGuardedUrl(requestUrl(input))) return response;

    const code = await blockCodeOf(response);
    if (code) {
      // Super admins are never blocked, so on their request a code can only
      // describe the organisation they are looking at — not their session.
      if (currentRole() === "super_admin") {
        console.warn(`Ignoring ${code} on a super admin request:`, response.url);
      } else {
        handleAccessBlocked(code);
      }
    }
    return response;
  }) as MarkedFetch;

  Object.defineProperty(guarded, GUARD_MARK, { value: true });
  window.fetch = guarded;

  // Back/forward cache: a page restored after the redirect would show the data
  // it had on screen. Send it straight back to the login page.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && redirectTarget) window.location.replace(redirectTarget);
  });
}

// ---------------------------------------------------------------------------
// Periodic check for an idle signed-in user
// ---------------------------------------------------------------------------

const MONITOR_INTERVAL_MS = 60_000;
// A focus/visibility check is skipped if one ran this recently.
const MONITOR_MIN_GAP_MS = 15_000;

async function currentIdToken(): Promise<string | null> {
  try {
    const session = await getAuthSession();
    return session?.getIdToken().getJwtToken() || null;
  } catch (error) {
    // A user disabled in Cognito itself can no longer refresh their session.
    if (isCognitoUserDisabledError(error)) throw new AccessBlockedError("account_disabled");
    return null;
  }
}

/**
 * Check access now, every minute, and whenever the tab regains focus or
 * becomes visible, so a signed-in user who makes no requests is still signed
 * out once suspended or disabled. Returns a stop function (use it as an effect
 * cleanup).
 */
export function startAccessMonitor(
  getIdToken: () => Promise<string | null> = currentIdToken,
): () => void {
  if (typeof window === "undefined") return () => undefined;

  let stopped = false;
  let running = false;
  let lastRunAt = 0;

  const run = async (force: boolean) => {
    if (stopped || running || redirectTarget) return;
    if (!force && document.visibilityState === "hidden") return;
    if (!force && Date.now() - lastRunAt < MONITOR_MIN_GAP_MS) return;

    running = true;
    lastRunAt = Date.now();
    try {
      const token = await getIdToken();
      if (!token || stopped) return;
      const result = await checkAccessStatus(token);
      if (!stopped && isAccessBlockCode(result.status)) handleAccessBlocked(result.status);
    } catch (error) {
      const code = accessBlockedCodeOf(error);
      if (code && !stopped) handleAccessBlocked(code);
    } finally {
      running = false;
    }
  };

  const onFocus = () => void run(false);
  const onVisibility = () => {
    if (document.visibilityState === "visible") void run(false);
  };
  const timer = window.setInterval(() => {
    // The interval is the backstop, so it ignores the focus gap.
    lastRunAt = 0;
    void run(false);
  }, MONITOR_INTERVAL_MS);

  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);
  void run(true);

  return () => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

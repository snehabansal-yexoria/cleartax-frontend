import { NextResponse } from "next/server";
import { decodeJwt, type JWTPayload } from "jose";
import {
  CORE_ACCESS_GATE_KEY,
  CoreApiError,
  coreApiRequest,
  type CoreAccessGate,
} from "./coreApi";
import { getRequestToken } from "./coreApiProxy";
import { pool } from "./db";
import { logError } from "./log";
import { verifyToken } from "./verifyToken";
import {
  ACCESS_BLOCK_MESSAGES,
  accessBlockedResponse,
  isAccessBlockCode,
  type AccessBlockCode,
} from "./accessBlock";

/**
 * Server-only: may this signed-in user touch org data at all?
 *
 * One rule, kept identical to the Go API's guard (cleartax/internal/access,
 * rule.go `Evaluate`) — change both together:
 *
 *  - Platform super admins (SUPER_ADMIN_EMAILS allowlist) are never blocked.
 *  - No users row for the email: ok (brand-new users mid-provisioning).
 *  - Per users row ("account"):
 *      - users.is_active = false            -> account_disabled
 *      - any membership with role super_admin (any status) -> ok
 *      - has memberships and every one is disabled (status 'disabled' or
 *        'removed', or removed_at set)    -> account_disabled
 *      - has live memberships ('active', 'invited', NULL…) and every live one
 *        points at an organisation with is_active = false -> organisation_suspended
 *      - otherwise ok (a user of several orgs keeps access via an active one)
 *  - Several users rows for one email (users.email is case-sensitive): the
 *    most permissive outcome wins (ok < organisation_suspended < account_disabled).
 *
 * Suspension and disabling delete nothing: flipping organisation.is_active or
 * the mapping status back restores access on the next request.
 *
 * When a bearer token is at hand the core API's GET /me/access is asked first,
 * so Go stays the single source of truth once deployed; a 404 (not deployed
 * yet), 5xx or network failure falls back to evaluating the rule against
 * Postgres directly. If both are unreachable the check fails OPEN: routes that
 * need the database fail on their own, and locking every user out because the
 * check itself could not run would be worse.
 *
 * Loading this module also installs a temporary bridge that applies the rule
 * to every core API call until the Go guard is deployed (see the end of this
 * file).
 */

export type AccessStatusCode = "ok" | AccessBlockCode;

export type AccessStatus = {
  status: AccessStatusCode;
  message: string | null;
  /** Where the answer came from; "unavailable" means the check failed open. */
  source: "core" | "db" | "super_admin" | "unavailable";
};

const OK_UNAVAILABLE: AccessStatus = { status: "ok", message: null, source: "unavailable" };

/** Short: a page load fires a burst of requests; suspension lands within seconds. */
const CACHE_TTL_MS = 5_000;
const CORE_TIMEOUT_MS = 4_000;

const cache = new Map<string, { value: AccessStatus; expiresAt: number }>();
const inFlight = new Map<string, Promise<AccessStatus>>();

/**
 * When core's GET /me/access last gave a real answer. That endpoint ships in
 * the same Go build as the guard, so a recent answer means Go is refusing
 * blocked callers itself (see the bridge at the end of this file).
 */
let coreGuardSeenAt = 0;

function normalizeEmail(email: unknown): string {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

function statusOf(status: AccessStatusCode, source: AccessStatus["source"]): AccessStatus {
  return {
    status,
    message: status === "ok" ? null : ACCESS_BLOCK_MESSAGES[status],
    source,
  };
}

/** Same allowlist as userDirectory.ts#getPlatformRoleByEmail and Go's IsPlatformSuperAdmin. */
export function isPlatformSuperAdminEmail(email: string): boolean {
  const configured =
    process.env.SUPER_ADMIN_EMAILS ||
    process.env.NEXT_PUBLIC_SUPER_ADMIN_EMAILS ||
    "super_admin@company.com";
  const normalized = normalizeEmail(email);
  return (
    !!normalized &&
    configured
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
      .includes(normalized)
  );
}

type AccountRow = {
  user_id: string;
  user_active: boolean;
  has_mapping: boolean;
  mapping_status: string;
  removed: boolean;
  org_active: boolean;
  role_name: string;
};

type Membership = { status: string; removed: boolean; orgActive: boolean; role: string };
type Account = { active: boolean; memberships: Membership[] };

function membershipDisabled(m: Membership): boolean {
  if (m.removed) return true;
  const status = m.status.trim().toLowerCase();
  return status === "disabled" || status === "removed";
}

function evaluateAccount(account: Account): AccessStatusCode {
  if (!account.active) return "account_disabled";
  if (account.memberships.some((m) => m.role.trim().toLowerCase() === "super_admin")) {
    return "ok";
  }
  let live = 0;
  let liveActiveOrg = 0;
  for (const m of account.memberships) {
    if (membershipDisabled(m)) continue;
    live += 1;
    if (m.orgActive) liveActiveOrg += 1;
  }
  if (account.memberships.length > 0 && live === 0) return "account_disabled";
  if (live > 0 && liveActiveOrg === 0) return "organisation_suspended";
  return "ok";
}

const RANK: Record<AccessStatusCode, number> = {
  ok: 0,
  organisation_suspended: 1,
  account_disabled: 2,
};

/** Pure: the rule over every users row matching one email (see the header). */
export function evaluateAccounts(accounts: Account[]): AccessStatusCode {
  if (accounts.length === 0) return "ok";
  let best: AccessStatusCode = "account_disabled";
  for (const account of accounts) {
    const status = evaluateAccount(account);
    if (RANK[status] < RANK[best]) best = status;
  }
  return best;
}

/** The rule above, evaluated against Postgres. Throws when the DB is unreachable. */
async function evaluateFromDb(email: string): Promise<AccessStatus> {
  // Same shape as Go's accountsSQL: every users row for the email with every
  // membership it has (any status), each joined to its organisation and role.
  const result = await pool.query<AccountRow>(
    `SELECT u.id                         AS user_id,
            COALESCE(u.is_active, true)  AS user_active,
            m.id IS NOT NULL             AS has_mapping,
            COALESCE(m.status, '')       AS mapping_status,
            m.removed_at IS NOT NULL     AS removed,
            COALESCE(o.is_active, true)  AS org_active,
            COALESCE(r.role_name, '')    AS role_name
       FROM users u
       LEFT JOIN org_user_mapping m ON m.user_id = u.id
       LEFT JOIN organisation o ON o.id = m.org_id
       LEFT JOIN roles r ON r.id = m.role_id
      WHERE lower(u.email) = $1
      ORDER BY u.id`,
    [email],
  );

  const accounts = new Map<string, Account>();
  for (const row of result.rows) {
    let account = accounts.get(row.user_id);
    if (!account) {
      account = { active: row.user_active !== false, memberships: [] };
      accounts.set(row.user_id, account);
    }
    if (row.has_mapping) {
      account.memberships.push({
        status: row.mapping_status || "",
        removed: row.removed === true,
        orgActive: row.org_active !== false,
        role: row.role_name || "",
      });
    }
  }
  return statusOf(evaluateAccounts([...accounts.values()]), "db");
}

/**
 * Ask the Go API. Returns null when it cannot answer (not deployed yet, 5xx,
 * unreachable, unexpected body) so the caller falls back to the DB.
 */
async function evaluateFromCore(token: string): Promise<AccessStatus | null> {
  try {
    const payload = await coreApiRequest<{ status?: unknown }>("/me/access", {
      token,
      timeoutMs: CORE_TIMEOUT_MS,
    });
    const status = payload?.status;
    if (status === "ok" || isAccessBlockCode(status)) {
      coreGuardSeenAt = Date.now();
      return statusOf(status, "core");
    }
    return null;
  } catch (error) {
    // The guard itself refusing /me/access still answers the question.
    if (error instanceof CoreApiError && error.status === 403 && isAccessBlockCode(error.code)) {
      coreGuardSeenAt = Date.now();
      return statusOf(error.code, "core");
    }
    return null;
  }
}

async function evaluate(email: string, token: string | null): Promise<AccessStatus> {
  if (isPlatformSuperAdminEmail(email)) return statusOf("ok", "super_admin");

  if (token) {
    const fromCore = await evaluateFromCore(token);
    if (fromCore) return fromCore;
  }

  try {
    return await evaluateFromDb(email);
  } catch (error) {
    logError("Access status check failed (failing open)", error, { route: "accessStatus" });
    return OK_UNAVAILABLE;
  }
}

/**
 * The caller's access status. `email` must come from a VERIFIED token (or be
 * otherwise trusted); `token` is that bearer, used to ask the core API first.
 * `fresh` skips the few-second cache (the sign-in check wants the live answer).
 */
export async function getAccessStatus(
  email: string,
  opts: { token?: string | null; fresh?: boolean } = {},
): Promise<AccessStatus> {
  const normalized = normalizeEmail(email);
  if (!normalized) return statusOf("ok", "db");

  const now = Date.now();
  const cached = cache.get(normalized);
  if (!opts.fresh && cached && cached.expiresAt > now) return cached.value;

  const pending = inFlight.get(normalized);
  if (pending) return pending;

  const request = evaluate(normalized, opts.token || null)
    .then((value) => {
      if (value.source !== "unavailable") {
        if (cache.size > 2_000) {
          for (const [key, entry] of cache) {
            if (entry.expiresAt <= now) cache.delete(key);
          }
        }
        cache.set(normalized, { value, expiresAt: Date.now() + CACHE_TTL_MS });
      }
      return value;
    })
    .finally(() => {
      inFlight.delete(normalized);
    });
  inFlight.set(normalized, request);
  return request;
}

/**
 * Null when the caller may proceed, else the 403 to return as-is:
 *
 *   const blocked = await enforceAccess(decoded.email, { token });
 *   if (blocked) return blocked;
 *
 * Call it after verifying the token and before touching Postgres or Cognito.
 * An empty email (unverifiable caller) returns null; the route's own auth
 * check is what rejects those.
 */
export async function enforceAccess(
  email: string | null | undefined,
  opts: { token?: string | null } = {},
): Promise<NextResponse | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const access = await getAccessStatus(normalized, opts);
  return access.status === "ok" ? null : accessBlockedResponse(access.status);
}

export type GuardedCaller = {
  token: string;
  claims: JWTPayload & { email?: string; sub?: string };
  email: string;
};

/**
 * Verify the request's bearer (header, else the idToken cookie) and enforce
 * access in one step, for routes that had no token verification of their own.
 */
export async function guardRequest(
  req: Request,
): Promise<{ ok: true; caller: GuardedCaller } | { ok: false; response: NextResponse }> {
  const token = getRequestToken(req);
  if (!token) {
    return { ok: false, response: NextResponse.json({ error: "No token" }, { status: 401 }) };
  }
  const claims = (await verifyToken(token)) as GuardedCaller["claims"] | null;
  const email = normalizeEmail(claims?.email);
  if (!claims || !email) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid or expired token" }, { status: 401 }),
    };
  }
  const blocked = await enforceAccess(email, { token });
  if (blocked) return { ok: false, response: blocked };
  return { ok: true, caller: { token, claims, email } };
}

/**
 * Accepting an invitation: refused when every pending invitation for the email
 * targets a suspended organisation, even if the user's own mappings would let
 * them through (a user already active elsewhere must not join a suspended org).
 */
export async function getInvitationAccessStatus(email: string): Promise<AccessStatus> {
  const normalized = normalizeEmail(email);
  if (!normalized) return statusOf("ok", "db");
  try {
    const result = await pool.query<{ pending: number; active_org: number }>(
      `SELECT COUNT(*)::int AS pending,
              COUNT(*) FILTER (WHERE COALESCE(o.is_active, true))::int AS active_org
         FROM user_invitation i
         LEFT JOIN organisation o ON o.id = i.org_id
        WHERE lower(i.email) = $1
          AND i.accepted_at IS NULL
          AND lower(COALESCE(i.status, 'pending')) = 'pending'`,
      [normalized],
    );
    const row = result.rows[0];
    if (row && row.pending > 0 && row.active_org === 0) {
      return statusOf("organisation_suspended", "db");
    }
    return statusOf("ok", "db");
  } catch (error) {
    logError("Invitation access check failed (failing open)", error, {
      route: "accessStatus#invitation",
    });
    return OK_UNAVAILABLE;
  }
}

/** Forget cached answers, e.g. in a route that just changed a user's status. */
export function clearAccessStatusCache(email?: string): void {
  if (email) cache.delete(normalizeEmail(email));
  else cache.clear();
}

// ---------------------------------------------------------------------------
// Temporary bridge: apply the rule to every core API call until the Go guard
// is deployed.
//
// About 130 BFF routes only forward to the Go API and pass its 403 through.
// Until cleartax/internal/access is live on App Runner, nothing on those
// routes refused a suspended or disabled user who was already signed in.
// coreApiRequest asks this gate before each call that carries a bearer token,
// so those routes refuse the caller with the same 403 Go will send.
//
// The bridge turns itself off while core's GET /me/access answers, because
// Go then refuses those requests itself, and turns back on if the endpoint
// stops answering (for example after a rollback). Once the Go guard is live
// in every environment, delete this section, the hook in coreApi.ts
// (CORE_ACCESS_GATE_KEY) and instrumentation.ts.
// ---------------------------------------------------------------------------

/** How long one answer from core's GET /me/access keeps the bridge off. */
const CORE_GUARD_TRUST_MS = 2 * 60_000;
/** After a check failed open (core gave no answer and Postgres was unreachable), skip the bridge for this long. */
const BRIDGE_BACKOFF_MS = 60_000;
/**
 * The longest the bridge may delay a core call. After that the call goes
 * ahead (fails open), and the slow check still fills the cache for later
 * calls. This bounds the latency that routes which never touched Postgres
 * now take on.
 */
const BRIDGE_WAIT_MS = 2_000;

let bridgeBackoffUntil = 0;

/**
 * The token's email claim, decoded but NOT verified. That is enough here
 * because the bridge can only refuse. A forged token cannot get past core,
 * which verifies it, and the status always comes from core or Postgres, never
 * from the token itself.
 */
function emailFromToken(token: string): string {
  try {
    return normalizeEmail(decodeJwt(token).email);
  } catch {
    return "";
  }
}

async function bridgeBlockCode(token: string | null | undefined): Promise<AccessBlockCode | null> {
  if (!token) return null;
  const now = Date.now();
  if (now - coreGuardSeenAt < CORE_GUARD_TRUST_MS || now < bridgeBackoffUntil) return null;
  const email = emailFromToken(token);
  if (!email) return null;

  const check = getAccessStatus(email, { token })
    .then((access) => {
      if (access.source === "unavailable") bridgeBackoffUntil = Date.now() + BRIDGE_BACKOFF_MS;
      return access.status === "ok" ? null : access.status;
    })
    .catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), BRIDGE_WAIT_MS);
  });
  try {
    return await Promise.race([check, giveUp]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Bridge check for routes that call core with plain fetch instead of
 * coreApiRequest. Returns null to go ahead, or the 403 to send back.
 */
export async function enforceAccessBridge(
  token: string | null | undefined,
): Promise<NextResponse | null> {
  const code = await bridgeBlockCode(token);
  return code ? accessBlockedResponse(code) : null;
}

const bridgeGate: CoreAccessGate = async ({ token }) => {
  const code = await bridgeBlockCode(token);
  return code ? { code, message: ACCESS_BLOCK_MESSAGES[code] } : null;
};

/**
 * Install the gate that coreApiRequest calls. instrumentation.ts runs this at
 * server start. It also runs whenever this module loads, so it still works on
 * a host that skips instrumentation. Calling it more than once is safe.
 */
export function installCoreAccessBridge(): void {
  (globalThis as Record<symbol, unknown>)[CORE_ACCESS_GATE_KEY] = bridgeGate;
}

installCoreAccessBridge();

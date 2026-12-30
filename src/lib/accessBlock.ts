import { NextResponse } from "next/server";

/**
 * Server-side half of the "suspended organisation / disabled account" wire
 * format. Depends on nothing but next/server (no `pg`, not even coreApi), so
 * every BFF route and proxy helper — including the Edge-runtime SSE route — can
 * use it; the rule that decides the status lives in accessStatus.ts.
 *
 * The browser's detector (src/lib/accessGuard.ts) reads the code from
 * `body.code`, `body.error.code` or `body.error`; every blocked response here
 * carries `{ code, error, message }` so all three shapes it knows match. The
 * messages must stay identical to the Go API's and to accessGuard.ts's copy.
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

/** The 403 every blocked request gets, whichever layer refused it. */
export function accessBlockedResponse(code: AccessBlockCode): NextResponse {
  const message = ACCESS_BLOCK_MESSAGES[code];
  return NextResponse.json(
    { code, error: message, message },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Thrown by server helpers that cannot return a response themselves (e.g. a
 * payload filter that reads Postgres); the route's catch turns it into the 403
 * through accessBlockFromError / renderUpstreamError, like a core refusal.
 */
export class AccessBlockedError extends Error {
  readonly status = 403;
  readonly code: AccessBlockCode;

  constructor(code: AccessBlockCode) {
    super(ACCESS_BLOCK_MESSAGES[code]);
    this.name = "AccessBlockedError";
    this.code = code;
  }
}

/**
 * The block code a core API failure carries, or null. Go renders the refusal as
 * `403 {"code":"organisation_suspended","message":"…"}`, which coreApiRequest
 * surfaces as a CoreApiError with that status and code.
 */
export function accessBlockCodeOf(error: unknown): AccessBlockCode | null {
  // Structural rather than `instanceof CoreApiError`, so this module does not
  // pull the whole core client in (same approach as log.ts).
  if (
    error instanceof Error &&
    (error.name === "CoreApiError" || error.name === "AccessBlockedError") &&
    (error as { status?: unknown }).status === 403
  ) {
    const code = (error as { code?: unknown }).code;
    return isAccessBlockCode(code) ? code : null;
  }
  return null;
}

/**
 * The block code in a raw upstream response body (routes that call the core
 * API with plain fetch instead of coreApiRequest). Accepts the Go envelope
 * `{code}` as well as `{error: {code}}` and a bare `{error: "<code>"}`.
 */
export function accessBlockCodeFromBody(status: number, body: unknown): AccessBlockCode | null {
  if (status !== 403 || typeof body !== "object" || body === null) return null;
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

/** Parse a raw upstream error body's text and return the block 403, or null. */
export function accessBlockFromUpstreamText(status: number, text: string): NextResponse | null {
  if (status !== 403 || !text) return null;
  try {
    const code = accessBlockCodeFromBody(status, JSON.parse(text));
    return code ? accessBlockedResponse(code) : null;
  } catch {
    return null;
  }
}

/**
 * Call first in a route's catch: when the core API refused the caller because
 * their organisation is suspended or their account is disabled, pass that
 * through as the 403 the browser signs out on, instead of whatever generic
 * "Failed to load …" the route would otherwise answer.
 */
export function accessBlockFromError(error: unknown): NextResponse | null {
  const code = accessBlockCodeOf(error);
  return code ? accessBlockedResponse(code) : null;
}

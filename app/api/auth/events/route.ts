import { NextResponse } from "next/server";
import { coreApiRequest } from "@/src/lib/coreApi";
import { logError } from "@/src/lib/log";

// POST /api/auth/events — the browser reports a sign-in attempt; we add the
// caller's IP + user agent (only the server sees them reliably) and forward to
// the core API's POST /audit-logs/auth with the shared service token
// (AUDIT_SERVICE_TOKEN, same value as the Go server's). Always answers 202:
// sign-in must never fail because logging failed.

const EVENT_TYPES = new Set(["login.success", "login.failed", "password.set"]);
const REASONS = new Set([
  "wrong_password", "wrong_mfa_code", "invite_expired", "email_not_registered",
  "account_disabled", "organisation_suspended", "too_many_attempts", "other",
]);

function clientIp(req: Request) {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "";
}

export async function POST(req: Request) {
  const accepted = NextResponse.json({ ok: true }, { status: 202 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return accepted;
  }

  const eventType = String(body.event_type || "");
  const email = String(body.email || "").trim().toLowerCase().slice(0, 255);
  if (!EVENT_TYPES.has(eventType) || !email) return accepted;
  const reason = String(body.failure_reason || "");

  if (!process.env.AUDIT_SERVICE_TOKEN) {
    // The Go server rejects the event (401) when its token is set and ours is
    // not, so sign-ins silently go unrecorded ("Last sign-in: Never").
    console.warn("AUDIT_SERVICE_TOKEN is not set: sign-in events may be rejected by the core API");
  }
  try {
    await coreApiRequest("/audit-logs/auth", {
      method: "POST",
      timeoutMs: 5_000,
      headers: { "X-Audit-Service-Token": process.env.AUDIT_SERVICE_TOKEN || "" },
      body: {
        event_type: eventType,
        email,
        ip_address: clientIp(req),
        user_agent: (req.headers.get("user-agent") || "").slice(0, 512),
        failure_reason: eventType === "login.failed" ? (REASONS.has(reason) ? reason : "other") : undefined,
      },
    });
  } catch (error) {
    logError("Record auth event failed", error, { route: "POST /api/auth/events", eventType });
  }
  return accepted;
}

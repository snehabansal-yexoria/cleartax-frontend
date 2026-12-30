// Best-effort sign-in logging. The browser posts to our own Next route
// (/api/auth/events), which adds the caller's IP + user agent and forwards to
// the core API's POST /audit-logs/auth with the service token. Nothing here may
// ever throw or delay sign-in: every failure is swallowed.

export type AuthEventType = "login.success" | "login.failed" | "password.set";

export type FailureReason =
  | "wrong_password"
  | "wrong_mfa_code"
  | "invite_expired"
  | "email_not_registered"
  | "account_disabled"
  // Our own check (src/lib/accessGuard.ts), not Cognito: the credentials were
  // right but every organisation the user belongs to is suspended.
  | "organisation_suspended"
  | "too_many_attempts"
  | "other";

/** Map a Cognito SDK error to a sign-in failure reason. */
export function failureReasonFromCognitoError(
  error: unknown,
  stage: "password" | "mfa",
): FailureReason {
  const e = (error ?? {}) as { name?: string; code?: string; message?: string };
  const name = e.name || e.code || "";
  const message = (e.message || "").toLowerCase();

  switch (name) {
    case "UserNotFoundException":
      return "email_not_registered";
    case "CodeMismatchException":
    case "ExpiredCodeException":
      return "wrong_mfa_code";
    case "TooManyRequestsException":
    case "LimitExceededException":
    case "TooManyFailedAttemptsException":
      return "too_many_attempts";
    case "NotAuthorizedException":
      if (message.includes("temporary password has expired")) return "invite_expired";
      if (message.includes("disabled")) return "account_disabled";
      if (message.includes("attempts exceeded")) return "too_many_attempts";
      if (message.includes("session is expired") || message.includes("invalid session")) {
        return stage === "mfa" ? "wrong_mfa_code" : "other";
      }
      return stage === "mfa" ? "wrong_mfa_code" : "wrong_password";
  }
  if (stage === "mfa" && message.includes("code")) return "wrong_mfa_code";
  return "other";
}

export function reportAuthEvent(event: {
  event_type: AuthEventType;
  email: string;
  failure_reason?: FailureReason;
}) {
  try {
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    void fetch("/api/auth/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...event, email: event.email.trim().toLowerCase() }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // never let logging affect sign-in
  }
}

import { NextResponse } from "next/server";
import { getAccessStatus } from "@/src/lib/accessStatus";
import { getRequestToken } from "@/src/lib/coreApiProxy";
import { verifyToken } from "@/src/lib/verifyToken";

// GET /api/auth/access-status — Authorization: Bearer <idToken>
//
// Is the signed-in user's organisation suspended, or their account disabled?
// The login flow calls this right after Cognito authenticates (and the
// dashboard may poll it); it always answers 200 with
//   { status: "ok" | "organisation_suspended" | "account_disabled", message }
// so the browser can decide to sign out. Proxies the core API's GET /me/access,
// falling back to evaluating the same rule against Postgres while the backend
// endpoint is not deployed (see src/lib/accessStatus.ts). 401 only when the
// token itself is missing or invalid.
export async function GET(req: Request) {
  const token = getRequestToken(req);
  if (!token) {
    return NextResponse.json({ error: "No token" }, { status: 401 });
  }

  const claims = (await verifyToken(token)) as { email?: unknown } | null;
  const email = typeof claims?.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!claims || !email) {
    return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
  }

  const access = await getAccessStatus(email, { token, fresh: true });
  return NextResponse.json(
    { status: access.status, message: access.message, source: access.source },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

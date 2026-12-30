import { NextResponse } from "next/server";
import { coreApiRequest } from "@/src/lib/coreApi";
import { getRequestToken, renderUpstreamError } from "@/src/lib/coreApiProxy";
import { readJson } from "@/src/lib/orgAdminProxy";
import { resetCognitoMfa } from "@/src/lib/cognitoAdmin";
import { guardRequest } from "@/src/lib/accessStatus";

type Params = { params: Promise<{ orgId: string; userId: string }> };

// POST /api/orgs/{orgId}/users/{userId}/mfa-reset  { reason? }
// Go authorises + audits (user.mfa_reset), then Cognito MFA is switched off.
export async function POST(req: Request, { params }: Params) {
  const { orgId, userId } = await params;
  const token = getRequestToken(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });
  // This route calls Cognito admin APIs directly, so it checks the caller's
  // organisation/account status itself instead of relying on the core API.
  const guard = await guardRequest(req);
  if (!guard.ok) return guard.response;
  const body = (await readJson(req)) ?? {};
  let email: string;
  try {
    const res = await coreApiRequest<{ email: string }>(
      `/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/mfa-reset`,
      { method: "POST", token, body: { reason: typeof body.reason === "string" ? body.reason : "" } },
    );
    email = res.email;
  } catch (error) {
    return renderUpstreamError("POST /api/orgs/[orgId]/users/[userId]/mfa-reset", error);
  }
  try {
    const ok = await resetCognitoMfa(email);
    if (!ok) return NextResponse.json({ error: "No sign-in account found for this person" }, { status: 404 });
  } catch (error) {
    console.error("mfa reset: cognito failed", error);
    return NextResponse.json({ error: "Could not reset MFA in Cognito" }, { status: 502 });
  }
  return NextResponse.json({ success: true });
}

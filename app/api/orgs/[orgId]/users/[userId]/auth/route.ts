import { NextResponse } from "next/server";
import { coreApiRequest } from "@/src/lib/coreApi";
import { getRequestToken, renderUpstreamError } from "@/src/lib/coreApiProxy";
import { getCognitoAuthInfo } from "@/src/lib/cognitoAdmin";
import { guardRequest } from "@/src/lib/accessStatus";

type Params = { params: Promise<{ orgId: string; userId: string }> };
type OrgUser = { id: string; email: string; phone_number: string | null; last_sign_in_at: string | null };

// GET /api/orgs/{orgId}/users/{userId}/auth → { phone, mfa_enabled, mfa_methods, last_login, cognito_status }
// The Go users list authorises the caller for the org and supplies last sign-in;
// Cognito supplies MFA + phone.
export async function GET(req: Request, { params }: Params) {
  const { orgId, userId } = await params;
  const token = getRequestToken(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });
  // This route calls Cognito admin APIs directly, so it checks the caller's
  // organisation/account status itself instead of relying on the core API.
  const guard = await guardRequest(req);
  if (!guard.ok) return guard.response;
  let user: OrgUser | undefined;
  try {
    const list = await coreApiRequest<{ items: OrgUser[] }>(`/orgs/${encodeURIComponent(orgId)}/users`, { token });
    user = list.items.find((u) => u.id === userId);
  } catch (error) {
    return renderUpstreamError("GET /api/orgs/[orgId]/users/[userId]/auth", error);
  }
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });
  try {
    const info = await getCognitoAuthInfo(user.email);
    return NextResponse.json({
      phone: info.phone ?? user.phone_number,
      mfa_enabled: info.mfaEnabled,
      mfa_methods: info.mfaMethods,
      last_login: user.last_sign_in_at,
      cognito_status: info.cognitoStatus,
    });
  } catch (error) {
    console.error("auth info: cognito failed", error);
    return NextResponse.json({
      phone: user.phone_number,
      mfa_enabled: null,
      mfa_methods: [],
      last_login: user.last_sign_in_at,
      cognito_status: null,
    });
  }
}

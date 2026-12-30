import { NextResponse } from "next/server";
import { APP_BASE_URL } from "@/src/lib/appConfig";
import { coreApiRequest, sendInviteEmail } from "@/src/lib/coreApi";
import { getRequestToken, renderUpstreamError } from "@/src/lib/coreApiProxy";
import { reissueTemporaryPassword } from "@/src/lib/cognitoAdmin";
import { guardRequest } from "@/src/lib/accessStatus";

type Params = { params: Promise<{ orgId: string; userId: string }> };

type ResendResult = { email: string; role: string; invitation_token: string; expires_at: string };

// POST /api/orgs/{orgId}/users/{userId}/resend-invite
// 1. Go authorises, extends the invitation 7 days and audits user.invite_resent.
// 2. Cognito gets a fresh temporary password (only while FORCE_CHANGE_PASSWORD).
// 3. The invite email is re-sent with the same link shape as /api/invite-user.
export async function POST(req: Request, { params }: Params) {
  const { orgId, userId } = await params;
  const token = getRequestToken(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });
  // This route calls Cognito admin APIs directly, so it checks the caller's
  // organisation/account status itself instead of relying on the core API.
  const guard = await guardRequest(req);
  if (!guard.ok) return guard.response;
  const path = `/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/resend-invite`;
  let invite: ResendResult;
  try {
    invite = await coreApiRequest<ResendResult>(path, { method: "POST", token, body: {} });
  } catch (error) {
    return renderUpstreamError("POST /api/orgs/[orgId]/users/[userId]/resend-invite", error);
  }

  let temporaryPassword: string | null;
  try {
    temporaryPassword = await reissueTemporaryPassword(invite.email);
  } catch (error) {
    console.error("resend invite: cognito failed", error);
    return NextResponse.json({ error: "Could not reset the sign-in invite in Cognito" }, { status: 502 });
  }
  if (!temporaryPassword) {
    return NextResponse.json(
      { error: "This person has already set a password, or has no sign-in account." },
      { status: 409 },
    );
  }

  const inviteLink = `${APP_BASE_URL}/invite?token=${encodeURIComponent(invite.invitation_token)}&email=${encodeURIComponent(invite.email)}&role=${encodeURIComponent(invite.role)}#temporary_password=${encodeURIComponent(temporaryPassword)}`;
  try {
    await sendInviteEmail(token, { email: invite.email, role: invite.role, invite_link: inviteLink });
  } catch (error) {
    console.error("resend invite: email failed", error);
    return NextResponse.json({ error: "Invite reset, but the email could not be sent" }, { status: 502 });
  }
  return NextResponse.json({ success: true, email: invite.email, expires_at: invite.expires_at });
}

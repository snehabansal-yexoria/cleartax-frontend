import { NextResponse } from "next/server";
import { getCoreApiBearerFromRequest, sendInviteEmail } from "@/src/lib/coreApi";
import { verifyToken } from "@/src/lib/verifyToken";
import { inviteUser, type InviteVerifiedToken } from "@/src/lib/invitations";
import { APP_BASE_URL } from "@/src/lib/appConfig";
import { enforceAccess } from "@/src/lib/accessStatus";

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization");

    if (!authHeader) {
      return NextResponse.json({ error: "No token" }, { status: 401 });
    }

    const token = authHeader.split(" ")[1];
    const decoded = (await verifyToken(token)) as InviteVerifiedToken | null;

    if (!decoded?.sub || !decoded.email) {
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 },
      );
    }

    // Invites write Cognito and Postgres directly: a suspended organisation's
    // users and disabled accounts may not send them.
    const blocked = await enforceAccess(decoded.email, { token });
    if (blocked) return blocked;

    const apiToken = getCoreApiBearerFromRequest(req, "");
    const body = await req.json();

    const result = await inviteUser({
      inviter: decoded,
      apiToken,
      email: String(body.email || ""),
      requestedRole: String(body.role || ""),
      organizationId: String(body.organization_id || ""),
      fullName: String(body.full_name || ""),
      phoneNumber: String(body.phone_number || ""),
    });

    try {
      const origin = APP_BASE_URL;
      const inviteLink = `${origin}/invite?token=${encodeURIComponent(result.invitationToken)}&email=${encodeURIComponent(result.email)}&role=${encodeURIComponent(result.role)}#temporary_password=${encodeURIComponent(result.temporaryPassword)}`;
      const personalMessage = String(body.personal_message || "").trim().slice(0, 1000);
      await sendInviteEmail(apiToken, {
        email: result.email,
        role: result.role,
        invite_link: inviteLink,
        ...(personalMessage ? { personal_message: personalMessage } : {}),
      });
    } catch (emailErr) {
      console.error("invite email failed (non-fatal):", emailErr);
    }

    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error("Invite error:", error);

    const details =
      error instanceof Error ? error.message : "Unexpected server error";
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number"
        ? error.status
        : 500;

    return NextResponse.json(
      {
        error: status === 500 ? "Database error" : details,
        details,
      },
      { status },
    );
  }
}

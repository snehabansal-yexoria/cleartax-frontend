import { NextResponse } from "next/server";
import { getCoreApiBearerFromRequest, sendInviteEmail } from "@/src/lib/coreApi";
import { verifyToken } from "@/src/lib/verifyToken";
import { inviteUser, type InviteVerifiedToken } from "@/src/lib/invitations";
import { APP_BASE_URL, TRIAL_INVITE_NOTE, TRIAL_LOCKS } from "@/src/lib/appConfig";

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

    const apiToken = getCoreApiBearerFromRequest(req, "");
    const body = await req.json();

    // Trial: client invites are handled by the Yexoria team (see TRIAL_LOCKS).
    if (TRIAL_LOCKS && String(body.role || "").trim().toLowerCase() === "client") {
      return NextResponse.json({ error: TRIAL_INVITE_NOTE }, { status: 403 });
    }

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
      await sendInviteEmail(apiToken, { email: result.email, role: result.role, invite_link: inviteLink });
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

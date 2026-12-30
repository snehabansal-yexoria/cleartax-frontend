import { NextResponse } from "next/server";
import { verifyToken } from "../../../../src/lib/verifyToken";
import {
  getCoreApiBearerFromRequest,
  listCoreOrganizations,
} from "../../../../src/lib/coreApi";
import { accessBlockFromError } from "../../../../src/lib/accessBlock";

export async function GET(req: Request) {
  try {
    const authHeader = req.headers.get("authorization");

    if (!authHeader) {
      return NextResponse.json({ error: "No token" }, { status: 401 });
    }

    const idToken = authHeader.split(" ")[1];
    await verifyToken(idToken);
    const accessToken = getCoreApiBearerFromRequest(req, idToken);

    return NextResponse.json({
      // ?include_inactive=true (super admin only, enforced upstream) keeps
      // suspended organisations listed so they can be reactivated.
      organizations: await listCoreOrganizations(accessToken, {
        includeInactive:
          new URL(req.url).searchParams.get("include_inactive") === "true",
      }),
    });
  } catch (error) {
    const blocked = accessBlockFromError(error);
    if (blocked) return blocked;
    console.error(error);
    return NextResponse.json(
      { error: "Failed to fetch organizations" },
      { status: 500 },
    );
  }
}

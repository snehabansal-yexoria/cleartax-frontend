import { NextResponse } from "next/server";
import { proxyCore, readJson } from "@/src/lib/orgAdminProxy";

type Params = { params: Promise<{ orgId: string; userId: string }> };

// PATCH /api/orgs/{orgId}/users/{userId}  { role?, status?: "active"|"disabled", reason? }
export async function PATCH(req: Request, { params }: Params) {
  const { orgId, userId } = await params;
  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  const out: Record<string, unknown> = {};
  if (typeof body.role === "string") out.role = body.role;
  if (body.status === "active" || body.status === "disabled") out.status = body.status;
  if (typeof body.reason === "string") out.reason = body.reason;
  return proxyCore(
    req,
    "PATCH",
    `/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}`,
    "PATCH /api/orgs/[orgId]/users/[userId]",
    out,
  );
}

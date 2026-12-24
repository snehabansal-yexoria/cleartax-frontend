import { NextResponse } from "next/server";
import { proxyCore, readJson } from "@/src/lib/orgAdminProxy";

type Params = { params: Promise<{ orgId: string }> };

// GET /api/orgs/{orgId}/admin-changes — change-admin history for one org.
export async function GET(req: Request, { params }: Params) {
  const { orgId } = await params;
  return proxyCore(req, "GET", `/orgs/${encodeURIComponent(orgId)}/admin-changes`, "GET /api/orgs/[orgId]/admin-changes");
}

// POST /api/orgs/{orgId}/admin-changes
// { previous_admin_user_id?, new_admin_email, previous_admin_action: "kept"|"deactivated"|"none", reason? }
export async function POST(req: Request, { params }: Params) {
  const { orgId } = await params;
  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  return proxyCore(req, "POST", `/orgs/${encodeURIComponent(orgId)}/admin-changes`, "POST /api/orgs/[orgId]/admin-changes", {
    previous_admin_user_id: typeof body.previous_admin_user_id === "string" ? body.previous_admin_user_id : null,
    new_admin_email: String(body.new_admin_email || ""),
    previous_admin_action: String(body.previous_admin_action || "none"),
    reason: typeof body.reason === "string" ? body.reason : null,
  });
}

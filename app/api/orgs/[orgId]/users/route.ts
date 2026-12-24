import { proxyCore } from "@/src/lib/orgAdminProxy";

// GET /api/orgs/{orgId}/users — all members (all roles, any status) with
// account status, last sign-in and accountant client counts.
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCore(req, "GET", `/orgs/${encodeURIComponent(orgId)}/users`, "GET /api/orgs/[orgId]/users");
}

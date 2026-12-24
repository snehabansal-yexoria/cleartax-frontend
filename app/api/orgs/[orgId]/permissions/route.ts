import { proxyMasterData, seg } from "@/src/lib/masterDataProxy";

type Ctx = { params: Promise<{ orgId: string }> };

// GET/PUT /api/orgs/{orgId}/permissions — per-role screens/reports/exports (+ exceptions on GET).
export async function GET(req: Request, { params }: Ctx) {
  const { orgId } = await params;
  return proxyMasterData(req, "GET", `/orgs/${seg(orgId)}/permissions`, "GET /api/orgs/[orgId]/permissions");
}

export async function PUT(req: Request, { params }: Ctx) {
  const { orgId } = await params;
  return proxyMasterData(req, "PUT", `/orgs/${seg(orgId)}/permissions`, "PUT /api/orgs/[orgId]/permissions");
}

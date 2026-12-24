import { proxyMasterData, seg } from "@/src/lib/masterDataProxy";

type Ctx = { params: Promise<{ orgId: string }> };

// GET/PUT /api/orgs/{orgId}/master-data/rules — who may add/edit/delete each list (PUT: super_admin only).
export async function GET(req: Request, { params }: Ctx) {
  const { orgId } = await params;
  return proxyMasterData(req, "GET", `/orgs/${seg(orgId)}/master-data/rules`, "GET /api/orgs/[orgId]/master-data/rules");
}

export async function PUT(req: Request, { params }: Ctx) {
  const { orgId } = await params;
  return proxyMasterData(req, "PUT", `/orgs/${seg(orgId)}/master-data/rules`, "PUT /api/orgs/[orgId]/master-data/rules");
}

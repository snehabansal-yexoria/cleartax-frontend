import { proxyMasterData, seg } from "@/src/lib/masterDataProxy";

type Ctx = { params: Promise<{ orgId: string }> };

// GET /api/orgs/{orgId}/master-data — every data-settings list with values.
export async function GET(req: Request, { params }: Ctx) {
  const { orgId } = await params;
  return proxyMasterData(req, "GET", `/orgs/${seg(orgId)}/master-data`, "GET /api/orgs/[orgId]/master-data");
}

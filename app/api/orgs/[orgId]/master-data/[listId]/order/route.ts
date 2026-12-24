import { proxyMasterData, seg } from "@/src/lib/masterDataProxy";

type Ctx = { params: Promise<{ orgId: string; listId: string }> };

// PUT /api/orgs/{orgId}/master-data/{listId}/order — body { ids: string[] }.
export async function PUT(req: Request, { params }: Ctx) {
  const { orgId, listId } = await params;
  return proxyMasterData(req, "PUT", `/orgs/${seg(orgId)}/master-data/${seg(listId)}/order`, "PUT /api/orgs/[orgId]/master-data/[listId]/order");
}

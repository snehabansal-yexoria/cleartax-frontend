import { proxyMasterData, seg } from "@/src/lib/masterDataProxy";

type Ctx = { params: Promise<{ orgId: string; listId: string }> };

// POST /api/orgs/{orgId}/master-data/{listId} — add a value.
export async function POST(req: Request, { params }: Ctx) {
  const { orgId, listId } = await params;
  return proxyMasterData(req, "POST", `/orgs/${seg(orgId)}/master-data/${seg(listId)}`, "POST /api/orgs/[orgId]/master-data/[listId]");
}

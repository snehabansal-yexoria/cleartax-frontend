import { proxyMasterData, seg } from "@/src/lib/masterDataProxy";

type Ctx = { params: Promise<{ orgId: string; listId: string; valueId: string }> };

const path = (orgId: string, listId: string, valueId: string) => `/orgs/${seg(orgId)}/master-data/${seg(listId)}/${seg(valueId)}`;

// PATCH /api/orgs/{orgId}/master-data/{listId}/{valueId} — rename / retype a value.
export async function PATCH(req: Request, { params }: Ctx) {
  const { orgId, listId, valueId } = await params;
  return proxyMasterData(req, "PATCH", path(orgId, listId, valueId), "PATCH /api/orgs/[orgId]/master-data/[listId]/[valueId]");
}

// DELETE — 409 when the value is locked or still used.
export async function DELETE(req: Request, { params }: Ctx) {
  const { orgId, listId, valueId } = await params;
  return proxyMasterData(req, "DELETE", path(orgId, listId, valueId), "DELETE /api/orgs/[orgId]/master-data/[listId]/[valueId]");
}

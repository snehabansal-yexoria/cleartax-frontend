import { proxyMasterData, seg } from "@/src/lib/masterDataProxy";

type Ctx = { params: Promise<{ orgId: string; userId: string }> };

const path = (orgId: string, userId: string) => `/orgs/${seg(orgId)}/permissions/exceptions/${seg(userId)}`;

export async function GET(req: Request, { params }: Ctx) {
  const { orgId, userId } = await params;
  return proxyMasterData(req, "GET", path(orgId, userId), "GET /api/orgs/[orgId]/permissions/exceptions/[userId]");
}

export async function PUT(req: Request, { params }: Ctx) {
  const { orgId, userId } = await params;
  return proxyMasterData(req, "PUT", path(orgId, userId), "PUT /api/orgs/[orgId]/permissions/exceptions/[userId]");
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { orgId, userId } = await params;
  return proxyMasterData(req, "DELETE", path(orgId, userId), "DELETE /api/orgs/[orgId]/permissions/exceptions/[userId]");
}

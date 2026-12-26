import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/orgs/{orgId}/accountants/{accountantId} — super_admin any org, admin own org (core API orgreports enforces).
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string; accountantId: string }> }) {
  const { orgId, accountantId } = await params;
  return proxyCoreGet(req, `/orgs/${encodeURIComponent(orgId)}/accountants/${encodeURIComponent(accountantId)}`, ["from", "to"], "accountant");
}

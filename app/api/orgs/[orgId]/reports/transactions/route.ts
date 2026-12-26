import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/orgs/{orgId}/reports/transactions — super_admin any org, admin own org (core API orgreports enforces).
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCoreGet(req, `/orgs/${encodeURIComponent(orgId)}/reports/transactions`, ["from", "to", "accountant", "clientAccountant", "client", "kind", "source", "reviewed", "search", "limit", "offset"], "transaction report");
}

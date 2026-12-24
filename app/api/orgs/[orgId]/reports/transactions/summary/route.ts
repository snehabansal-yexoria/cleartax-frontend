import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/orgs/{orgId}/reports/transactions/summary — super_admin any org, admin own org (core API orgreports enforces).
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCoreGet(req, `/orgs/${encodeURIComponent(orgId)}/reports/transactions/summary`, ["from", "to", "accountant", "type"], "transactions summary");
}

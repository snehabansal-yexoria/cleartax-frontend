import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/orgs/{orgId}/reports/portfolio — super_admin any org, admin own org (core API orgreports enforces).
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCoreGet(req, `/orgs/${encodeURIComponent(orgId)}/reports/portfolio`, ["from", "to", "accountant", "entityType", "search"], "portfolio report");
}

import { proxyCoreGet } from "@/src/lib/metricsProxy";

// GET /api/orgs/{orgId}/metrics — super_admin any org, admin own org (core API enforces).
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCoreGet(req, `/orgs/${encodeURIComponent(orgId)}/metrics`, "GET /api/orgs/[orgId]/metrics");
}

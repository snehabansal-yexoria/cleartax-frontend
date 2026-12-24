import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/orgs/{orgId}/reports/properties — super_admin any org, admin own org (core API orgreports enforces).
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCoreGet(req, `/orgs/${encodeURIComponent(orgId)}/reports/properties`, ["accountant", "type", "status", "client", "entity", "search", "limit", "offset"], "property report");
}

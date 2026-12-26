import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/orgs/{orgId}/security/sign-ins — the org's sign-in log.
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCoreGet(req, `/orgs/${encodeURIComponent(orgId)}/security/sign-ins`, ["from", "to", "result", "cursor", "limit"], "sign-ins");
}

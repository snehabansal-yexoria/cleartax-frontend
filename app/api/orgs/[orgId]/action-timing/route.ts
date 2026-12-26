import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/orgs/{orgId}/action-timing — the org's request timings.
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return proxyCoreGet(
    req,
    `/orgs/${encodeURIComponent(orgId)}/action-timing`,
    ["from", "to", "cursor", "limit", "actions_only"],
    "action timing",
  );
}

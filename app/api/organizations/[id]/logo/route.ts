import { proxyCore } from "@/src/lib/orgAdminProxy";

// GET /api/organizations/{id}/logo → { url } (15-minute presigned GET), 404 if none.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return proxyCore(req, "GET", `/organisations/${encodeURIComponent(id)}/logo`, "GET /api/organizations/[id]/logo");
}

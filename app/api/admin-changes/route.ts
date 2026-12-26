import { proxyCore } from "@/src/lib/orgAdminProxy";

// GET /api/admin-changes — every organisation's change-admin history (super admin).
export async function GET(req: Request) {
  return proxyCore(req, "GET", "/admin-changes", "GET /api/admin-changes");
}

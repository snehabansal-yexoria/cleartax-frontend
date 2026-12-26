import { proxyMasterData } from "@/src/lib/masterDataProxy";

// GET /api/permissions/catalogue — every permission key with its default roles.
export async function GET(req: Request) {
  return proxyMasterData(req, "GET", "/permissions/catalogue", "GET /api/permissions/catalogue");
}

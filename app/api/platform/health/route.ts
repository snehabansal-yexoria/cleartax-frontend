import { proxyCoreGet } from "@/src/lib/metricsProxy";

// GET /api/platform/health — super_admin only (enforced by the core API).
export async function GET(req: Request) {
  return proxyCoreGet(req, "/platform/health", "GET /api/platform/health");
}

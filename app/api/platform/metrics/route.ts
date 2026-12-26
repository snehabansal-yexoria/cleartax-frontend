import { proxyCoreGet } from "@/src/lib/metricsProxy";

// GET /api/platform/metrics — super_admin only (enforced by the core API).
export async function GET(req: Request) {
  return proxyCoreGet(req, "/platform/metrics", "GET /api/platform/metrics");
}

import { proxyCoreGet } from "@/src/lib/metricsProxy";

// GET /api/settings/features — any signed-in role: maintenance banner and
// feature flags set by the super admin in System settings.
export async function GET(req: Request) {
  return proxyCoreGet(req, "/settings/features", "GET /api/settings/features");
}

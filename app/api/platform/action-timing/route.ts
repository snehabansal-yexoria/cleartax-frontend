import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/platform/action-timing — super admin: request timings, all orgs.
export function GET(req: Request) {
  return proxyCoreGet(req, "/platform/action-timing", ["from", "to", "cursor", "limit", "actions_only", "org_id"], "action timing");
}

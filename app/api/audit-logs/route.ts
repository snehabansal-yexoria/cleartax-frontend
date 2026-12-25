import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/audit-logs — admin (own org) / super admin (all orgs) audit feed.
export function GET(req: Request) {
  return proxyCoreGet(
    req,
    "/audit-logs",
    ["q", "module", "category", "event_type", "actor_id", "client_id", "org_id",
      "record_type", "record_id", "from", "to", "high_risk", "cursor", "limit", "with_total", "exclude_auth",
      "action_label", "actor_role"],
    "audit log",
  );
}

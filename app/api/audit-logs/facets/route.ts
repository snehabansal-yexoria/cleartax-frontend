import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/audit-logs/facets — distinct dropdown values (people, clients,
// actions, roles, organisations) over every entry matching the filters.
export function GET(req: Request) {
  return proxyCoreGet(
    req,
    "/audit-logs/facets",
    ["org_id", "from", "to", "exclude_auth", "event_type", "module", "category"],
    "audit log filters",
  );
}

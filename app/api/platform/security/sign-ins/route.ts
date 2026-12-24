import { proxyCoreGet } from "@/src/lib/proxyCoreGet";

// GET /api/platform/security/sign-ins — super admin: admin sign-ins, all orgs.
export function GET(req: Request) {
  return proxyCoreGet(req, "/platform/security/sign-ins", ["from", "to", "result", "cursor", "limit", "org_id"], "sign-ins");
}

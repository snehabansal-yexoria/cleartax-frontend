import { NextResponse } from "next/server";
import { proxyCore, readJson } from "@/src/lib/orgAdminProxy";

type Params = { params: Promise<{ id: string }> };

const PATCH_FIELDS = [
  "org_name", "org_email", "contact_number", "address_line1", "address_line2", "city", "state",
  "country", "postal_code", "subscription_plan", "max_users_allowed", "is_active", "is_verified",
  "time_zone", "fy_start_month", "storage_limit_gb", "trial_ends_at", "logo_key", "reason",
] as const;

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  return proxyCore(req, "GET", `/organisations/${encodeURIComponent(id)}`, "GET /api/organizations/[id]");
}

// PATCH /api/organizations/{id} — edit details, suspend (is_active=false) or
// reactivate (is_active=true). Role rules enforced by the core API.
export async function PATCH(req: Request, { params }: Params) {
  const { id } = await params;
  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  const out: Record<string, unknown> = {};
  for (const key of PATCH_FIELDS) {
    if (body[key] !== undefined && body[key] !== "") out[key] = body[key];
  }
  return proxyCore(req, "PATCH", `/organisations/${encodeURIComponent(id)}`, "PATCH /api/organizations/[id]", out);
}

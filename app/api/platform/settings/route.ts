import { NextResponse } from "next/server";
import { CoreApiError, coreApiRequest, getCoreApiBearerFromRequest } from "@/src/lib/coreApi";
import { logError } from "@/src/lib/log";
import { proxyCoreGet } from "@/src/lib/metricsProxy";
import { accessBlockFromError } from "@/src/lib/accessBlock";

// GET /api/platform/settings — super_admin only (enforced by the core API).
export async function GET(req: Request) {
  return proxyCoreGet(req, "/platform/settings", "GET /api/platform/settings");
}

// PUT /api/platform/settings — partial update {key: value}; validated,
// saved and audit-logged by the core API.
export async function PUT(req: Request) {
  const token = getCoreApiBearerFromRequest(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Body must be an object of settings" }, { status: 400 });
  }
  try {
    return NextResponse.json(await coreApiRequest("/platform/settings", { method: "PUT", token, body, timeoutMs: 20000 }));
  } catch (error) {
    const blocked = accessBlockFromError(error);
    if (blocked) return blocked;
    if (error instanceof CoreApiError && error.status < 500) {
      return NextResponse.json({ error: error.upstreamMessage || "Request failed" }, { status: error.status });
    }
    logError("Platform settings save failed", error, { route: "PUT /api/platform/settings" });
    return NextResponse.json({ error: "Failed to save settings" }, { status: 502 });
  }
}

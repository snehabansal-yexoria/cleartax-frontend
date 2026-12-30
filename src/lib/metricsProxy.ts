import { NextResponse } from "next/server";
import { CoreApiError, coreApiRequest, getCoreApiBearerFromRequest } from "@/src/lib/coreApi";
import { logError } from "@/src/lib/log";
import { accessBlockFromError } from "@/src/lib/accessBlock";

/** Pass-through GET to a core-API metrics endpoint (platformmetrics package). */
export async function proxyCoreGet(req: Request, path: string, route: string) {
  const token = getCoreApiBearerFromRequest(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });
  try {
    return NextResponse.json(await coreApiRequest(path, { token, timeoutMs: 20000 }));
  } catch (error) {
    const blocked = accessBlockFromError(error);
    if (blocked) return blocked;
    if (error instanceof CoreApiError && error.status < 500) {
      return NextResponse.json({ error: error.upstreamMessage || "Request failed" }, { status: error.status });
    }
    logError("Metrics proxy failed", error, { route });
    return NextResponse.json({ error: "Failed to load metrics" }, { status: 502 });
  }
}

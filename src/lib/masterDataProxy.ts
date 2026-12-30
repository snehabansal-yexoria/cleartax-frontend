import { NextResponse } from "next/server";
import { CoreApiError, coreApiRequest, getCoreApiBearerFromRequest } from "@/src/lib/coreApi";
import { logError } from "@/src/lib/log";
import { accessBlockFromError } from "@/src/lib/accessBlock";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Pass-through to the core API's org-scoped master-data / permissions
 * endpoints (Go package masterdata). The core API enforces roles; this only
 * forwards the bearer token and the JSON body.
 */
export async function proxyMasterData(req: Request, method: Method, path: string, route: string) {
  const token = getCoreApiBearerFromRequest(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });
  let body: unknown;
  if (method !== "GET" && method !== "DELETE") {
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
  }
  try {
    const data = await coreApiRequest(path, { method, token, body, timeoutMs: 20000 });
    if (data === null || data === undefined || data === "") return new NextResponse(null, { status: 204 });
    return NextResponse.json(data, { status: method === "POST" ? 201 : 200 });
  } catch (error) {
    const blocked = accessBlockFromError(error);
    if (blocked) return blocked;
    if (error instanceof CoreApiError && error.status < 500) {
      return NextResponse.json({ error: error.upstreamMessage || "Request failed" }, { status: error.status });
    }
    logError("Master data proxy failed", error, { route });
    return NextResponse.json({ error: "Request failed" }, { status: 502 });
  }
}

export const seg = encodeURIComponent;

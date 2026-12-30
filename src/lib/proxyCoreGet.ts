import { NextResponse } from "next/server";
import {
  clientTimingHeaders,
  CoreApiError,
  coreApiRequest,
  getCoreApiBearerFromRequest,
} from "@/src/lib/coreApi";
import { logError } from "@/src/lib/log";
import { accessBlockFromError } from "@/src/lib/accessBlock";

/**
 * Proxy a read-only GET to the core API, passing only whitelisted query params
 * (repeatable ones keep every value) and the action-timing headers.
 */
export async function proxyCoreGet(
  req: Request,
  path: string,
  allowedParams: readonly string[],
  label: string,
) {
  const token = getCoreApiBearerFromRequest(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });

  const incoming = new URL(req.url).searchParams;
  const out = new URLSearchParams();
  for (const name of allowedParams) {
    for (const value of incoming.getAll(name)) {
      if (value) out.append(name, value);
    }
  }
  const qs = out.toString();

  try {
    const payload = await coreApiRequest(qs ? `${path}?${qs}` : path, {
      token,
      headers: clientTimingHeaders(req),
    });
    return NextResponse.json(payload);
  } catch (error) {
    const blocked = accessBlockFromError(error);
    if (blocked) return blocked;
    if (error instanceof CoreApiError && error.status < 500) {
      return NextResponse.json(
        { error: error.upstreamMessage || `Failed to load ${label}` },
        { status: error.status },
      );
    }
    logError(`Load ${label} failed`, error, { route: `GET ${path}` });
    return NextResponse.json({ error: `Failed to load ${label}` }, { status: 502 });
  }
}

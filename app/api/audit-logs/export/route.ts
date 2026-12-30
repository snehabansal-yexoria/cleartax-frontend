import { NextResponse } from "next/server";
import {
  clientTimingHeaders,
  CoreApiError,
  coreApiRequest,
  getCoreApiBearerFromRequest,
} from "@/src/lib/coreApi";
import { logError } from "@/src/lib/log";
import { accessBlockFromError } from "@/src/lib/accessBlock";

// POST /api/audit-logs/export — records a data.exported audit row for the caller.
export async function POST(req: Request) {
  const token = getCoreApiBearerFromRequest(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    await coreApiRequest("/audit-logs/export", {
      method: "POST",
      token,
      headers: clientTimingHeaders(req),
      body: {
        what: body.what,
        format: body.format,
        filters: body.filters,
        row_count: body.row_count,
        org_id: body.org_id,
      },
    });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    const blocked = accessBlockFromError(error);
    if (blocked) return blocked;
    if (error instanceof CoreApiError && error.status < 500) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    logError("audit export record failed", error);
    return NextResponse.json({ error: "Could not record export" }, { status: 502 });
  }
}

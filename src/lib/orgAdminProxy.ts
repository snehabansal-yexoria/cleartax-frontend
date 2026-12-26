import { NextResponse } from "next/server";
import { clientTimingHeaders, coreApiRequest } from "./coreApi";
import { getRequestToken, renderUpstreamError } from "./coreApiProxy";

/**
 * Forward one request to the Go core API with the caller's bearer token. The
 * core API does the role checks (super_admin any org, admin own org).
 */
export async function proxyCore(
  req: Request,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  op: string,
  body?: unknown,
): Promise<NextResponse> {
  const token = getRequestToken(req);
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });
  try {
    const payload = await coreApiRequest(path, {
      method,
      token,
      body,
      headers: clientTimingHeaders(req),
    });
    if (payload === null) return new NextResponse(null, { status: 204 });
    return NextResponse.json(payload);
  } catch (error) {
    return renderUpstreamError(op, error, body);
  }
}

/** Read a JSON body, or undefined when there is none / it isn't JSON. */
export async function readJson(req: Request): Promise<Record<string, unknown> | undefined> {
  try {
    const text = await req.text();
    return text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

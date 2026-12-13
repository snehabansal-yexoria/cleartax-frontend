import { NextResponse } from "next/server";
import { getCoreInboxAddress } from "@/src/lib/coreApi";
import { getRequestToken, renderUpstreamError } from "@/src/lib/coreApiProxy";

type RouteContext = { params: Promise<{ orgId: string }> };

// buddy-mode shows clients the Yexoria inbox instead of the backend's own
// address. Mail to docs@yexoria.com is forwarded (sender unchanged) to the
// backend inbox docs@clearportfolio.com.au, which still receives and files
// every document. Set DOCS_INBOX_ADDRESS to another address to show that
// instead, or to "backend" to show the backend's address again.
const DEFAULT_DISPLAY_ADDRESS = "docs@yexoria.com";

function displayAddress(backendAddress: string): string {
  const setting = (process.env.DOCS_INBOX_ADDRESS ?? "").trim();
  if (setting.toLowerCase() === "backend") return backendAddress;
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(setting)) return setting;
  return DEFAULT_DISPLAY_ADDRESS;
}

// GET /api/orgs/{orgId}/document-inbox/address — the address clients email
// documents to, and whether intake is switched on.
export async function GET(req: Request, context: RouteContext) {
  const token = getRequestToken(req);
  if (!token) {
    return NextResponse.json({ error: "No token" }, { status: 401 });
  }
  const { orgId } = await context.params;
  try {
    const inbox = await getCoreInboxAddress(token, orgId);
    return NextResponse.json({ ...inbox, address: displayAddress(inbox.address) });
  } catch (error) {
    return renderUpstreamError(`GET /api/orgs/${orgId}/document-inbox/address`, error);
  }
}

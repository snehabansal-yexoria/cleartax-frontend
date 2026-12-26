import { NextResponse } from "next/server";
import { proxyCore, readJson } from "@/src/lib/orgAdminProxy";

// POST /api/organizations/{id}/logo/presign { filename } → { upload_url, logo_key, content_type }
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson(req);
  const filename = typeof body?.filename === "string" ? body.filename : "";
  if (!filename) return NextResponse.json({ error: "filename is required" }, { status: 400 });
  return proxyCore(req, "POST", `/organisations/${encodeURIComponent(id)}/logo/presign`, "POST /api/organizations/[id]/logo/presign", { filename });
}

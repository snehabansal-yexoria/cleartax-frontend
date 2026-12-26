import { NextResponse } from "next/server";
import { proxyCore, readJson } from "@/src/lib/orgAdminProxy";

// POST /api/users/me/avatar/presign { filename } → { upload_url, avatar_key, content_type }
export async function POST(req: Request) {
  const body = await readJson(req);
  const filename = typeof body?.filename === "string" ? body.filename : "";
  if (!filename) return NextResponse.json({ error: "filename is required" }, { status: 400 });
  return proxyCore(req, "POST", "/users/me/avatar/presign", "POST /api/users/me/avatar/presign", { filename });
}

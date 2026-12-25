import { proxyCore, readJson } from "@/src/lib/orgAdminProxy";

// GET /api/users/me/avatar → { url } (presigned, 15 min) or 404 when no photo is set.
export async function GET(req: Request) {
  return proxyCore(req, "GET", "/users/me/avatar", "GET /api/users/me/avatar");
}

// POST /api/users/me/avatar { avatar_key } saves (or, with "", clears) the caller's photo.
export async function POST(req: Request) {
  const body = await readJson(req);
  const avatarKey = typeof body?.avatar_key === "string" ? body.avatar_key : "";
  return proxyCore(req, "POST", "/users/me/avatar", "POST /api/users/me/avatar", { avatar_key: avatarKey });
}

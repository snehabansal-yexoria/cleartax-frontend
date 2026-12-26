import { proxyMasterData } from "@/src/lib/masterDataProxy";

// GET /api/me/permissions — the caller's role + effective permission keys (Go package permissions).
export async function GET(req: Request) {
  return proxyMasterData(req, "GET", "/me/permissions", "GET /api/me/permissions");
}

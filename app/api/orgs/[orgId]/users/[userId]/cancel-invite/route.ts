import { proxyCore } from "@/src/lib/orgAdminProxy";

type Params = { params: Promise<{ orgId: string; userId: string }> };

// POST /api/orgs/{orgId}/users/{userId}/cancel-invite — Go marks the pending
// invitation cancelled, disables the membership and audits it.
export async function POST(req: Request, { params }: Params) {
  const { orgId, userId } = await params;
  return proxyCore(
    req,
    "POST",
    `/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/cancel-invite`,
    "POST /api/orgs/[orgId]/users/[userId]/cancel-invite",
    {},
  );
}

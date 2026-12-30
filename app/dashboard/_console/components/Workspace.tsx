"use client";

import { useParams } from "next/navigation";
import { useOrganisationRow, type OrganisationRow } from "../lib/superAdminData";

export const workspacePath = (orgId: string, section = "") =>
  `/dashboard/super-admin/organisations/${encodeURIComponent(orgId)}/workspace${section ? `/${section}` : ""}`;

/** The organisation the super admin is working in, from the route's [orgId]. */
export function useWorkspaceOrg() {
  const { orgId: rawId } = useParams<{ orgId: string }>();
  const orgId = decodeURIComponent(rawId);
  const { row, rows, loading } = useOrganisationRow(orgId);
  const org: OrganisationRow | null = row;
  return { orgId, org, rows, loading };
}

"use client";

import { useParams } from "next/navigation";
import { useMemo } from "react";
import { joinOrganisations, useAdmins, useOrganisations, type OrganisationRow } from "../lib/superAdminData";

export const workspacePath = (orgId: string, section = "") =>
  `/dashboard/super-admin/organisations/${encodeURIComponent(orgId)}/workspace${section ? `/${section}` : ""}`;

/** The organisation the super admin is working in, from the route's [orgId]. */
export function useWorkspaceOrg() {
  const { orgId: rawId } = useParams<{ orgId: string }>();
  const orgId = decodeURIComponent(rawId);
  const orgs = useOrganisations();
  const admins = useAdmins();
  const rows = useMemo(() => joinOrganisations(orgs.data, admins.data), [orgs.data, admins.data]);
  const org: OrganisationRow | null = rows.find((row) => row.id === orgId) ?? null;
  return { orgId, org, rows, loading: orgs.isLoading || admins.isLoading };
}

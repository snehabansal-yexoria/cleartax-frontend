"use client";

import { SuspendedOrgBanner } from "../../../../../_console/components/OrgStatus";
import { PermissionsEditor } from "../../../../../_console/components/PermissionsEditor";
import { useWorkspaceOrg } from "../../../../../_console/components/Workspace";

/** Super admin: edit one organisation's role permissions. */
export default function WorkspacePermissionsPage() {
  const { org, loading } = useWorkspaceOrg();
  if (loading || !org?.id) return <p className="p-6 text-sm text-slate-500">Loading…</p>;
  return (
    <>
      <SuspendedOrgBanner organisation={org} />
      <PermissionsEditor orgId={org.id} orgName={org.name} />
    </>
  );
}

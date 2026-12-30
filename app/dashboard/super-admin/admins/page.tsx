"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { ChangeAdminDialog } from "../../_console/components/ChangeAdminDialog";
import { DataTable } from "../../_console/components/DataTable";
import { ExportMenu } from "../../_console/components/ExportMenu";
import { PlusIcon } from "../../_console/components/icons";
import { WithSuspendedTag } from "../../_console/components/OrgStatus";
import {
  Badge,
  Card,
  EmptyState,
  Field,
  FilterBar,
  Kpi,
  KpiGrid,
  Notice,
  PageHeader,
  Person,
  SearchField,
  SelectField,
} from "../../_console/components/ui";
import { formatDate, formatNumber, formatRelative } from "../../_console/lib/format";
import { SHOW_SAMPLE_DATA, adminAuth as sampleAdminAuth, type AdminAuth } from "../../_console/lib/sampleData";
import { refreshOrgUsers, resendInvite, resetMfa, useAuthForUsers } from "../../_console/lib/orgAdminApi";
import { invalidateResource } from "../../_console/lib/useResource";
import {
  currentAdmin,
  isPendingStatus,
  joinOrganisations,
  useAdmins,
  useOrganisations,
  type InvitedUser,
  type OrganisationRow,
} from "../../_console/lib/superAdminData";

const AUTH_REASON = "Needs sign-in details (MFA, last login) from the auth API";

export default function SuperAdminAdminsPage() {
  const orgs = useOrganisations();
  const admins = useAdmins();
  const [query, setQuery] = useState("");
  const [mfa, setMfa] = useState<"any" | "on" | "off">("any");
  const [login, setLogin] = useState<"any" | "7d" | "30d" | "never">("any");
  const [now] = useState(() => Date.now());
  const [changeFor, setChangeFor] = useState<OrganisationRow | null>(null);

  const rows = useMemo(() => joinOrganisations(orgs.data, admins.data), [orgs.data, admins.data]);
  const orgByName = useMemo(() => new Map(rows.map((row) => [row.name.trim().toLowerCase(), row])), [rows]);
  const orgById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const list = useMemo(() => admins.data ?? [], [admins.data]);
  // The organisation by id when the API sends it, else by name.
  const orgFor = useCallback(
    (admin: InvitedUser) =>
      (admin.organizationId ? orgById.get(admin.organizationId) : undefined) ?? orgByName.get(admin.organizationName.trim().toLowerCase()),
    [orgById, orgByName],
  );
  // The API's own flag wins; otherwise the organisations list decides.
  const orgSuspended = (admin: InvitedUser) => admin.organizationIsActive === false || orgFor(admin)?.isActive === false;
  const authPairs = useMemo(
    () =>
      list.flatMap((admin) => {
        const org = orgFor(admin);
        return org ? [{ orgId: org.id, userId: admin.id }] : [];
      }),
    [list, orgFor],
  );
  const realAuth = useAuthForUsers(authPairs);
  // Real sign-in details from Cognito + audit log; sample figures only fill gaps.
  const adminAuth = (admin: InvitedUser): AdminAuth | null => {
    const real = realAuth.data?.[admin.id];
    if (real) {
      return { phone: real.phone ?? "", mfa: Boolean(real.mfa_enabled), lastLogin: real.last_login };
    }
    return sampleAdminAuth(admin);
  };
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const runAction = async (admin: InvitedUser, kind: "resend" | "mfa") => {
    const org = orgFor(admin);
    if (!org) return;
    if (kind === "mfa" && !window.confirm(`Reset MFA for ${admin.name || admin.email}? They will set it up again at next sign-in.`)) return;
    setBusyId(admin.id);
    setActionMessage(null);
    try {
      if (kind === "resend") await resendInvite(org.id, admin.id);
      else await resetMfa(org.id, admin.id);
      setActionMessage({ tone: "green", text: kind === "resend" ? `Invite re-sent to ${admin.email}.` : `MFA reset for ${admin.email}.` });
      refreshOrgUsers(org.id);
      invalidateResource("user-auth-batch:");
    } catch (error) {
      setActionMessage({ tone: "red", text: error instanceof Error ? error.message : "Action failed" });
    } finally {
      setBusyId(null);
    }
  };

  const visible = list.filter((admin) => {
    const needle = query.trim().toLowerCase();
    if (needle && !`${admin.name} ${admin.email} ${admin.organizationName}`.toLowerCase().includes(needle)) return false;
    const auth = adminAuth(admin);
    if (mfa !== "any" && (!auth || auth.mfa !== (mfa === "on"))) return false;
    if (login !== "any") {
      const last = auth?.lastLogin ? new Date(auth.lastLogin).getTime() : null;
      if (login === "never" && last != null) return false;
      if (login === "7d" && (last == null || now - last > 7 * 86_400_000)) return false;
      if (login === "30d" && (last == null || now - last > 30 * 86_400_000)) return false;
    }
    return true;
  });
  const loading = admins.isLoading || orgs.isLoading;
  const thisYear = new Date().getFullYear();
  const withoutAdmin = rows.filter((row) => row.admins.length === 0).length;

  return (
    <>
      <PageHeader
        title="Admins"
        subtitle="The person running each organisation. Changing an admin always means inviting a new person by email."
        actions={
          <>
            <ExportMenu
              build={() => ({
                title: "Admins",
                filename: "admins",
                columns: [
                  { header: "Name", value: (a: InvitedUser) => a.name },
                  { header: "Email", value: (a: InvitedUser) => a.email },
                  { header: "Organisation", value: (a: InvitedUser) => a.organizationName },
                  { header: "Organisation status", value: (a: InvitedUser) => (orgSuspended(a) ? "Suspended" : "Active") },
                  { header: "Admin since", value: (a: InvitedUser) => formatDate(a.createdAt) },
                  { header: "MFA", value: (a: InvitedUser) => (adminAuth(a) ? (adminAuth(a)?.mfa ? "On" : "Off") : "") },
                  { header: "Phone", value: (a: InvitedUser) => adminAuth(a)?.phone || "Not provided" },
                  { header: "Last login", value: (a: InvitedUser) => formatDate(adminAuth(a)?.lastLogin) },
                ],
                rows: visible,
              })}
            />
            <Link className="cpc-btn cpc-btn-primary" href="/dashboard/super-admin/create-organization">
              <PlusIcon />
              Add organisation
            </Link>
          </>
        }
      />

      {admins.error ? <Notice tone="red" title="Couldn't load admins">{admins.error.message}</Notice> : null}
      {actionMessage ? <Notice tone={actionMessage.tone} title={actionMessage.text} /> : null}

      <KpiGrid>
        <Kpi label="Admins" loading={loading} value={formatNumber(list.length)} hint={`across ${formatNumber(new Set(list.map((a) => orgFor(a)?.id ?? a.organizationName.trim().toLowerCase()).filter(Boolean)).size)} organisations`} />
        <Kpi label="Organisations without an admin" loading={loading} value={formatNumber(withoutAdmin)} hint={`of ${formatNumber(rows.length)} organisations`} />
        <Kpi
          label="Changed this year"
          hint={`new admins in ${thisYear}`}
          loading={loading}
          value={formatNumber(list.filter((a) => a.createdAt && new Date(a.createdAt).getFullYear() === thisYear).length)}
        />
      </KpiGrid>

      <FilterBar>
        <SearchField id="ad-q" value={query} onChange={setQuery} placeholder="Name, email or organisation" />
        {SHOW_SAMPLE_DATA || realAuth.data ? (
          <>
            <SelectField
              id="ad-mfa"
              label="MFA"
              value={mfa}
              onChange={setMfa}
              options={[
                { value: "any", label: "Any" },
                { value: "on", label: "On" },
                { value: "off", label: "Off" },
              ]}
            />
            <SelectField
              id="ad-login"
              label="Last login"
              value={login}
              onChange={setLogin}
              options={[
                { value: "any", label: "Any time" },
                { value: "7d", label: "Last 7 days" },
                { value: "30d", label: "Last 30 days" },
                { value: "never", label: "Never signed in" },
              ]}
            />
          </>
        ) : (
          <>
            <Field label="MFA" htmlFor="ad-mfa">
              <select id="ad-mfa" className="cpc-select" disabled title={AUTH_REASON}>
                <option>Any</option>
              </select>
            </Field>
            <Field label="Last login" htmlFor="ad-login">
              <select id="ad-login" className="cpc-select" disabled title={AUTH_REASON}>
                <option>Any time</option>
              </select>
            </Field>
          </>
        )}
      </FilterBar>

      <Card flush>
        <DataTable<InvitedUser>
          caption="Admins"
          loading={loading}
          rows={visible}
          rowKey={(a) => a.id}
          initialSort={{ id: "since", direction: "desc" }}
          footer={`${visible.length} admins`}
          empty={<EmptyState title="No admins match these filters" />}
          columns={[
            { id: "name", header: "Admin", cell: (a) => <Person name={a.name || a.email} sub={a.email} />, sortValue: (a) => a.name },
            {
              id: "org",
              header: "Organisation",
              cell: (a) => {
                const org = orgFor(a);
                return (
                  <WithSuspendedTag suspended={orgSuspended(a)}>
                    {org ? (
                      <Link className="cpc-person-name" href={`/dashboard/super-admin/organisations/${encodeURIComponent(org.id)}`}>
                        {org.name}
                      </Link>
                    ) : (
                      a.organizationName || <span className="cpc-muted">Unassigned</span>
                    )}
                  </WithSuspendedTag>
                );
              },
              sortValue: (a) => a.organizationName,
            },
            {
              id: "mfa",
              header: "MFA",
              cell: (a) => {
                const auth = adminAuth(a);
                if (!auth || isPendingStatus(a.status)) return <span className="cpc-muted">—</span>;
                return (
                  <Badge tone={auth.mfa ? "green" : "amber"} dot>
                    {auth.mfa ? "On" : "Off"}
                  </Badge>
                );
              },
              sortValue: (a) => (adminAuth(a)?.mfa ? 1 : 0),
            },
            {
              id: "phone",
              header: "Phone",
              cell: (a) => {
                const phone = adminAuth(a)?.phone;
                return phone ? <span className="cpc-small">{phone}</span> : <span className="cpc-muted">Not provided</span>;
              },
              sortValue: (a) => adminAuth(a)?.phone ?? "",
            },
            { id: "since", header: "Admin since", cell: (a) => <span className="cpc-small">{formatDate(a.createdAt)}</span>, sortValue: (a) => a.createdAt ?? "" },
            {
              id: "login",
              header: "Last login",
              cell: (a) => {
                const last = adminAuth(a)?.lastLogin;
                return last ? <span className="cpc-small">{formatRelative(last)}</span> : <span className="cpc-muted">{SHOW_SAMPLE_DATA || realAuth.data?.[a.id] ? "Never" : "—"}</span>;
              },
              sortValue: (a) => adminAuth(a)?.lastLogin ?? "",
            },
            {
              id: "actions",
              header: "",
              cell: (a) => {
                const org = orgFor(a);
                return (
                  <div className="cpc-actions" style={{ flexWrap: "nowrap" }}>
                    {isPendingStatus(a.status) ? (
                      <button type="button" className="cpc-btn cpc-btn-sm" disabled={!org || busyId === a.id} onClick={() => runAction(a, "resend")}>
                        {busyId === a.id ? "Sending…" : "Resend invite"}
                      </button>
                    ) : (
                      <button type="button" className="cpc-btn cpc-btn-sm" disabled={!org || busyId === a.id} onClick={() => runAction(a, "mfa")}>
                        {busyId === a.id ? "Resetting…" : "Reset MFA"}
                      </button>
                    )}
                    <button type="button" className="cpc-btn cpc-btn-sm" disabled={!org} onClick={() => org && setChangeFor(org)}>
                      Change admin
                    </button>
                  </div>
                );
              },
            },
          ]}
        />
      </Card>

      <ChangeAdminDialog
        open={Boolean(changeFor)}
        onClose={() => setChangeFor(null)}
        organisation={changeFor}
        currentAdmin={changeFor ? currentAdmin(changeFor) : null}
      />
    </>
  );
}

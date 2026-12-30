"use client";

import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import Link from "next/link";
import { workspacePath } from "../../../_console/components/Workspace";
import { lastChange, type OrgList } from "../../../_console/lib/workspaceData";
import { fetchMasterData } from "../../../_console/lib/masterDataApi";
import { useResource } from "../../../_console/lib/useResource";
import { ChangeAdminDialog } from "../../../_console/components/ChangeAdminDialog";
import { EditOrganisationDialog, MONTHS } from "../../../_console/components/EditOrganisationDialog";
import { OrgActiveDialog, OrgStatusBadge, SuspendedOrgBanner, SuspendedTag } from "../../../_console/components/OrgStatus";
import { useAllAdminChanges, useAuthForUsers } from "../../../_console/lib/orgAdminApi";
import { DataTable } from "../../../_console/components/DataTable";
import { ExportMenu } from "../../../_console/components/ExportMenu";
import {
  ApiPending,
  Avatar,
  BackLink,
  Badge,
  Card,
  ColumnChart,
  EmptyState,
  Field,
  Kpi,
  KpiGrid,
  Legend,
  Notice,
  PageHeader,
  Person,
  Presets,
  Skeleton,
} from "../../../_console/components/ui";
import { formatMoney, formatDate, formatDateTime, formatNumber, initials } from "../../../_console/lib/format";
import { adminAuth as sampleAdminAuth, changeReason, lastTwelveMonths, type SampleRm } from "../../../_console/lib/sampleData";
import { metricsFor, peopleFor, useOrgMetrics, useOrgPeople } from "../../../_console/lib/metricsData";
import {
  currentAdmin,
  orgAddress,
  useOrganisationRow,
  type InvitedUser,
  type PeriodId,
} from "../../../_console/lib/superAdminData";

const TOTALS = "Needs organisation totals API";

const TIME_ZONES: Record<string, string> = {
  NSW: "Australia/Sydney",
  ACT: "Australia/Sydney",
  VIC: "Australia/Melbourne",
  TAS: "Australia/Hobart",
  QLD: "Australia/Brisbane",
  SA: "Australia/Adelaide",
  NT: "Australia/Darwin",
  WA: "Australia/Perth",
};

/** How many of the 12 monthly points each period preset shows. */
const PERIOD_MONTHS: Record<PeriodId, number> = { month: 1, quarter: 3, "fy-current": 12, "last-12": 12, all: 12 };

type HistoryRow = InvitedUser & { to: string | null; isCurrent: boolean };

export default function SuperAdminOrganisationDetailPage() {
  const { orgId: rawId } = useParams<{ orgId: string }>();
  const orgId = decodeURIComponent(rawId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const adminChangeLog = useAllAdminChanges();
  const [periodId, setPeriodId] = useState<PeriodId>("last-12");

  // From the organisations list (include_inactive), or read on its own if the
  // list doesn't carry it, so a suspended organisation never shows "not found".
  const { row, loading } = useOrganisationRow(orgId);
  const suspended = row?.isActive === false;
  const admin = useMemo(() => (row ? currentAdmin(row) : null), [row]);
  const realMetrics = useOrgMetrics(row && !row.id.startsWith("sample-") ? row.id : null);
  const realPeople = useOrgPeople(row && !row.id.startsWith("sample-") ? row.id : null);
  const metrics = row ? metricsFor(row.id, realMetrics.data) : null;
  const people = useMemo(() => (row ? peopleFor(row.id, realPeople.data) : []), [row, realPeople.data]);
  // Same sign-in/MFA source as the super admin Admins page (Cognito + request log).
  const authPairs = useMemo(() => (row && admin && !row.id.startsWith("sample-") ? [{ orgId: row.id, userId: admin.id }] : []), [row, admin]);
  const realAuth = useAuthForUsers(authPairs);
  const auth = useMemo(() => {
    if (!admin) return null;
    const real = realAuth.data?.[admin.id];
    if (real) return { phone: real.phone ?? "", mfa: real.mfa_enabled, lastLogin: real.last_login };
    return sampleAdminAuth(admin);
  }, [admin, realAuth.data]);
  // Same data-settings API as the workspace Data settings page.
  const realOrgId = row && !row.id.startsWith("sample-") ? row.id : null;
  const masterData = useResource(realOrgId ? `master-data:${realOrgId}` : null, () => fetchMasterData(realOrgId!));
  const lists: OrgList[] = masterData.data ?? [];
  const months = useMemo(() => lastTwelveMonths(), []);
  const shown = PERIOD_MONTHS[periodId];
  const kpi = (value: number | undefined, money = false) => (metrics ? (money ? formatMoney(value) : formatNumber(value)) : "—");
  const kpiHint = (text: string) => (metrics ? text : <ApiPending>{TOTALS}</ApiPending>);

  // Each admin's tenure runs until the next admin was invited.
  const history = useMemo<HistoryRow[]>(() => {
    const ordered = [...(row?.admins ?? [])].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return ordered
      .map((item, index) => ({ ...item, to: ordered[index + 1]?.createdAt ?? null, isCurrent: item.id === admin?.id }))
      .reverse();
  }, [row, admin]);

  if (!loading && !row) {
    return (
      <>
        <BackLink href="/dashboard/super-admin/organisations">Back to organisations</BackLink>
      <PageHeader title="Organisation" crumbs={[{ label: "Organisations", href: "/dashboard/super-admin/organisations" }, { label: "Not found" }]} />
        <Notice tone="red" title="Organisation not found">
          It may have been removed, or the link is out of date.
        </Notice>
      </>
    );
  }

  const name = row?.name ?? "Organisation";
  const address = row ? orgAddress(row) : "";

  return (
    <>
      <BackLink href="/dashboard/super-admin/organisations">Back to organisations</BackLink>
      <PageHeader title={row ? name : <Skeleton width="14em" height="1.6em" />} crumbs={[{ label: "Organisations", href: "/dashboard/super-admin/organisations" }, { label: name }]} />

      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "1.3em", flexWrap: "wrap", alignItems: "flex-start" }}>
          <div className="cpc-person" style={{ alignItems: "flex-start", gap: "1.15em" }}>
            <span className="cpc-brand-logo" style={{ width: "4em", height: "4em", fontSize: "1.15em", borderRadius: "0.9em" }} aria-hidden="true">
              {initials(name)}
            </span>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.45em" }}>
              <div style={{ display: "flex", gap: "0.6em", alignItems: "center", flexWrap: "wrap" }}>
                <span className="cpc-card-title" style={{ fontSize: "1.3em" }}>
                  {name}
                </span>
                {row ? <OrgStatusBadge status={row.status} /> : null}
              </div>
              <div className="cpc-small cpc-muted" style={{ display: "flex", gap: "1.3em", flexWrap: "wrap" }}>
                {row?.email ? <span>{row.email}</span> : null}
                {row?.contactNumber ? <span>{row.contactNumber}</span> : null}
                {row?.city || row?.state ? <span>{[row.city, row.state].filter(Boolean).join(", ")}</span> : null}
                {row?.createdAt ? <span>Created {formatDate(row.createdAt)}</span> : null}
              </div>
            </div>
          </div>
          <div className="cpc-actions">
            <button type="button" className="cpc-btn" onClick={() => setDialogOpen(true)} disabled={!row}>
              {admin ? "Change admin" : "Invite admin"}
            </button>
            <button type="button" className="cpc-btn" onClick={() => setEditOpen(true)} disabled={!row}>
              Edit details
            </button>
            <button
              type="button"
              className={suspended ? "cpc-btn cpc-btn-primary" : "cpc-btn cpc-btn-danger"}
              disabled={!row}
              onClick={() => {
                setStatusMessage("");
                setStatusOpen(true);
              }}
            >
              {suspended ? "Reactivate" : "Suspend"}
            </button>
            <ExportMenu
              label="Export summary"
              build={() => ({
                title: `${name} · summary`,
                filename: `organisation-${orgId}`,
                context: [
                  `Status: ${suspended ? "Suspended" : row?.status === "onboarding" ? "Onboarding" : "Active"}`,
                  `Contact: ${row?.email ?? ""}`,
                  `Address: ${address}`,
                ],
                columns: [
                  { header: "Admin", value: (a: HistoryRow) => a.name },
                  { header: "Email", value: (a: HistoryRow) => a.email },
                  { header: "From", value: (a: HistoryRow) => formatDate(a.createdAt) },
                  { header: "To", value: (a: HistoryRow) => (a.isCurrent ? "Current" : formatDate(a.to)) },
                  { header: "Invited by", value: (a: HistoryRow) => a.invitedByEmail },
                ],
                rows: history,
              })}
            />
          </div>
        </div>
      </Card>

      <SuspendedOrgBanner organisation={row ?? null} onDone={setStatusMessage} />
      {statusMessage ? <Notice tone="green" title={statusMessage} /> : null}

      <section className="cpc-filters" aria-label="Period">
        <Field label="Period">
          <Presets
            label="Period"
            value={periodId}
            onChange={setPeriodId}
            items={[
              { id: "month", label: "This month" },
              { id: "quarter", label: "This quarter" },
              { id: "last-12", label: "Last 12 months" },
              { id: "all", label: "All time" },
            ]}
          />
        </Field>
      </section>

      <KpiGrid>
        <Kpi label="Accountants" loading={loading} value={kpi(metrics?.accountants)} hint={kpiHint(`across ${metrics?.rms ?? 0} RM teams`)} />
        <Kpi label="RMs" loading={loading} value={kpi(metrics?.rms)} hint={kpiHint("relationship managers")} />
        <Kpi
          label="Clients"
          loading={loading}
          value={kpi(metrics?.clients)}
          hint={kpiHint(`+${formatNumber(metrics ? metrics.clients - metrics.clientsByMonth[12 - shown] : 0)} in period`)}
        />
        <Kpi label="Properties" loading={loading} value={kpi(metrics?.properties)} hint={kpiHint("under management")} />
        <Kpi label="Entities" loading={loading} value={kpi(metrics?.entities)} hint={kpiHint("trusts, companies, SMSFs")} />
        <Kpi label="Equity managed" loading={loading} value={kpi(metrics?.equity, true)} hint={kpiHint("total portfolio equity")} />
        <Kpi label="Documents" loading={loading} value={kpi(metrics?.documents)} hint={kpiHint("uploaded to the vault")} />
        <Kpi label="Bank accounts" loading={loading} value={kpi(metrics?.bankAccounts)} hint={kpiHint("connected feeds")} />
      </KpiGrid>

      <div className="cpc-grid-2">
        <Card
          title="Current admin"
          actions={
            <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => setDialogOpen(true)} disabled={!row}>
              {admin ? "Change" : "Invite"}
            </button>
          }
        >
          {loading ? (
            <Skeleton height="6em" />
          ) : admin ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "1em" }}>
              <div className="cpc-person">
                <Avatar name={admin.name || admin.email} />
                <div>
                  <div className="cpc-person-name cpc-strong">{admin.name || admin.email}</div>
                  <div className="cpc-person-sub">{admin.email}</div>
                </div>
              </div>
              <dl className="cpc-dl">
                {suspended ? (
                  <>
                    <dt>Access</dt>
                    <dd>
                      <SuspendedTag title="Their organisation is suspended, so they can't sign in." />
                    </dd>
                  </>
                ) : null}
                <dt>Admin since</dt>
                <dd>{formatDate(admin.createdAt)}</dd>
                <dt>Phone</dt>
                <dd className={auth?.phone ? undefined : "cpc-muted"}>{auth?.phone || "Not set"}</dd>
                <dt>Last login</dt>
                <dd className={auth?.lastLogin ? undefined : "cpc-muted"}>{auth?.lastLogin ? formatDateTime(auth.lastLogin) : "—"}</dd>
                <dt>MFA</dt>
                <dd>
                  {auth && auth.mfa != null ? (
                    <Badge tone={auth.mfa ? "green" : "amber"} dot>
                      {auth.mfa ? "On" : "Off"}
                    </Badge>
                  ) : (
                    <span className="cpc-muted">—</span>
                  )}
                </dd>
              </dl>
            </div>
          ) : (
            <EmptyState title="No admin yet">Invite someone to run this organisation.</EmptyState>
          )}
        </Card>
        <Card
          title="Organisation details"
          actions={
            <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => setEditOpen(true)} disabled={!row}>
              Edit
            </button>
          }
        >
          {loading ? (
            <Skeleton height="6em" />
          ) : (
            <dl className="cpc-dl">
              <dt>Status</dt>
              <dd>{row ? <OrgStatusBadge status={row.status} /> : "—"}</dd>
              <dt>Legal name</dt>
              <dd>{row?.name}</dd>
              <dt>Contact email</dt>
              <dd>{row?.email || "—"}</dd>
              <dt>Address</dt>
              <dd>{address || "—"}</dd>
              <dt>Phone</dt>
              <dd>{row?.contactNumber || "—"}</dd>
              <dt>Time zone</dt>
              <dd className={row?.timeZone || (metrics && row?.state) ? undefined : "cpc-muted"}>
                {row?.timeZone || (metrics && row?.state ? TIME_ZONES[row.state] ?? "Australia/Sydney" : "—")}
              </dd>
              <dt>FY starts</dt>
              <dd>1 {MONTHS[(row?.fyStartMonth ?? 7) - 1] ?? "July"}</dd>
              <dt>Storage limit</dt>
              <dd className={row?.storageLimitGb != null ? undefined : "cpc-muted"}>{row?.storageLimitGb != null ? `${formatNumber(row.storageLimitGb)} GB` : "Not set"}</dd>
              <dt>Trial ends</dt>
              <dd className={row?.trialEndsAt ? undefined : "cpc-muted"}>{row?.trialEndsAt ? formatDate(row.trialEndsAt) : "Not set"}</dd>
            </dl>
          )}
        </Card>
      </div>

      <div className="cpc-grid-2">
        <Card title="Growth" meta="Clients at month end" actions={<Legend items={[{ label: "Clients", color: "#2e387a" }]} />}>
          {metrics ? (
            <ColumnChart
              loading={loading}
              labels={months.slice(12 - Math.max(shown, 6))}
              series={[{ name: "Clients", color: "#2e387a", values: metrics.clientsByMonth.slice(12 - Math.max(shown, 6)) }]}
            />
          ) : (
            <EmptyState title="No growth data yet">Monthly client and equity totals appear once the organisation totals API is available.</EmptyState>
          )}
        </Card>
      </div>

      {/* Full width on its own row: inside the two-up grid the five numeric
          columns ran past the card on narrower screens and Equity was clipped. */}
      <div className="cpc-people-table">
        <Card flush title="People" meta="RMs and the accountants under them">
          <DataTable<SampleRm>
            caption="Relationship managers"
            loading={loading}
            rows={people}
            rowKey={(item) => item.id}
            initialSort={{ id: "clients", direction: "desc" }}
            empty={<EmptyState title="No people data yet">RMs and their accountants appear once the organisation totals API is available.</EmptyState>}
            columns={[
              { id: "rm", header: "Relationship manager", cell: (item) => <Person name={item.name} />, sortValue: (item) => item.name },
              { id: "acc", header: "Accountants", align: "right", cell: (item) => formatNumber(item.accountants), sortValue: (item) => item.accountants },
              { id: "clients", header: "Clients", align: "right", cell: (item) => formatNumber(item.clients), sortValue: (item) => item.clients },
              { id: "props", header: "Properties", align: "right", cell: (item) => formatNumber(item.properties), sortValue: (item) => item.properties },
              { id: "equity", header: "Equity", align: "right", cell: (item) => formatMoney(item.equity), sortValue: (item) => item.equity },
            ]}
          />
        </Card>
      </div>

      <Card
        flush
        title="Account codes, categories & lists"
        meta="What this organisation runs on, and when its admin last changed each list"
        actions={
          <Link className="cpc-btn cpc-btn-sm" href={workspacePath(orgId, "data-settings")}>
            View &amp; edit values
          </Link>
        }
      >
        <DataTable<OrgList>
          caption="Lists in use"
          loading={loading || (Boolean(realOrgId) && masterData.isLoading)}
          rows={lists}
          rowKey={(list) => list.id}
          empty={masterData.error ? (
              <EmptyState title="Couldn't load lists">{masterData.error instanceof Error ? masterData.error.message : "Try again shortly."}</EmptyState>
            ) : (
              <EmptyState title="No lists yet">This organisation has no data-settings lists.</EmptyState>
            )}
          columns={[
            {
              id: "list",
              header: "List",
              cell: (list) => (
                <Link className="cpc-person-name" href={workspacePath(orgId, "data-settings")}>
                  {list.name}
                </Link>
              ),
            },
            { id: "values", header: "Values", align: "right", cell: (list) => <span className="cpc-num">{formatNumber(list.values.length)}</span> },
            {
              id: "sample",
              header: "In use",
              wrap: true,
              cell: (list) => (
                <span className="cpc-small cpc-muted">
                  {list.values
                    .slice(0, 4)
                    .map((value) => (value.code ? `${value.code} ${value.name}` : value.name))
                    .join(", ")}
                  {list.values.length > 4 ? ` +${list.values.length - 4} more` : ""}
                </span>
              ),
            },
            {
              id: "changed",
              header: "Last changed",
              cell: (list) => {
                const last = lastChange(list);
                return last ? (
                  <div>
                    <div className="cpc-small">{formatDate(last.changedAt)}</div>
                    <div className="cpc-person-sub">{last.changedBy}</div>
                  </div>
                ) : (
                  <span className="cpc-muted">—</span>
                );
              },
            },
          ]}
        />
      </Card>

      <Card
        flush
        title="Admin history"
        meta="Everyone who has been admin of this organisation"
        actions={
          <ExportMenu
            small
            build={() => ({
              title: `${name} · admin history`,
              filename: `admin-history-${orgId}`,
              columns: [
                { header: "Admin", value: (a: HistoryRow) => a.name },
                { header: "Email", value: (a: HistoryRow) => a.email },
                { header: "From", value: (a: HistoryRow) => formatDate(a.createdAt) },
                { header: "To", value: (a: HistoryRow) => (a.isCurrent ? "Current" : formatDate(a.to)) },
                { header: "Changed by", value: (a: HistoryRow) => a.invitedByEmail },
              ],
              rows: history,
            })}
          />
        }
      >
        <DataTable<HistoryRow>
          caption="Admin history"
          loading={loading}
          rows={history}
          rowKey={(a) => a.id}
          empty={<EmptyState title="No admins invited yet" />}
          columns={[
            { id: "admin", header: "Admin", cell: (a) => <Person name={a.name || a.email} sub={a.email} />, sortValue: (a) => a.name },
            { id: "from", header: "From", cell: (a) => <span className="cpc-small">{formatDate(a.createdAt)}</span>, sortValue: (a) => a.createdAt ?? "" },
            {
              id: "to",
              header: "To",
              cell: (a) =>
                a.isCurrent ? (
                  <span className="cpc-small cpc-strong">Current</span>
                ) : (
                  <span className="cpc-small">{formatDate(a.to)}</span>
                ),
            },
            { id: "by", header: "Changed by", cell: (a) => <span className="cpc-muted">{a.invitedByEmail || "—"}</span> },
            {
              id: "reason",
              header: "Reason",
              cell: (a) => {
                // A recorded change whose previous admin is this person carries the real reason.
                const recorded = adminChangeLog.data?.find(
                  (c) => c.org_id === orgId && (c.previous_admin_user_id === a.id || c.previous_admin_email?.toLowerCase() === a.email.toLowerCase()),
                );
                if (recorded) {
                  const action = recorded.previous_admin_action === "deactivated" ? "deactivated" : recorded.previous_admin_action === "kept" ? "kept" : "";
                  return <span className="cpc-muted">{[recorded.reason, action && `previous admin ${action}`].filter(Boolean).join(" · ") || "—"}</span>;
                }
                return <span className="cpc-muted">{a.isCurrent ? "—" : changeReason(a.id) ?? "—"}</span>;
              },
            },
          ]}
        />
      </Card>

      <EditOrganisationDialog open={editOpen} onClose={() => setEditOpen(false)} organisation={row ?? null} />

      <OrgActiveDialog open={statusOpen} onClose={() => setStatusOpen(false)} organisation={row ?? null} onDone={setStatusMessage} />

      <ChangeAdminDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        organisation={row ? { id: row.id, name: row.name, isActive: row.isActive } : null}
        currentAdmin={admin}
        mode={admin ? "change" : "invite"}
      />
    </>
  );
}

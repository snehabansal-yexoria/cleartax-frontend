"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ChangeAdminDialog } from "../../_console/components/ChangeAdminDialog";
import { DataTable } from "../../_console/components/DataTable";
import { ExportMenu } from "../../_console/components/ExportMenu";
import { PlusIcon } from "../../_console/components/icons";
import { OrgStatusBadge } from "../../_console/components/OrgStatus";
import { workspacePath } from "../../_console/components/Workspace";
import {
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
import { formatMoney, formatDate, formatNumber } from "../../_console/lib/format";
import { SHOW_SAMPLE_DATA } from "../../_console/lib/sampleData";
import { sumOrgMetrics, usePlatformMetricsLookup } from "../../_console/lib/metricsData";
import {
  ORG_STATUS_LABEL,
  currentAdmin,
  joinOrganisations,
  useAdmins,
  useOrganisations,
  type OrganisationRow,
  type OrgStatus,
} from "../../_console/lib/superAdminData";

type Created = "any" | "30d" | "year";
type ClientBand = "any" | "lt100" | "100-300" | "gt300";
type EquityBand = "any" | "lt100" | "100-300" | "gt300";

const inBand = (value: number | undefined, band: ClientBand | EquityBand, unit = 1) => {
  if (band === "any") return true;
  if (value == null) return false;
  const v = value / unit;
  return band === "lt100" ? v < 100 : band === "100-300" ? v >= 100 && v <= 300 : v > 300;
};

const ALL = "all";
const TOTALS_REASON = "Needs per-organisation totals from the backend";

export default function SuperAdminOrganisationsPage() {
  const params = useSearchParams();
  const orgs = useOrganisations();
  const { metricsOf: orgMetrics } = usePlatformMetricsLookup();
  const admins = useAdmins();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [state, setState] = useState(ALL);
  const [status, setStatus] = useState<typeof ALL | OrgStatus>(ALL);
  const [created, setCreated] = useState<Created>("any");
  const [clientBand, setClientBand] = useState<ClientBand>("any");
  const [equityBand, setEquityBand] = useState<EquityBand>("any");
  const [changeFor, setChangeFor] = useState<OrganisationRow | null>(null);
  const [now] = useState(() => Date.now());

  const rows = useMemo(() => joinOrganisations(orgs.data, admins.data), [orgs.data, admins.data]);
  const states = useMemo(() => [...new Set(rows.map((row) => row.state).filter(Boolean) as string[])].sort(), [rows]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (needle) {
        const admin = currentAdmin(row);
        const hay = `${row.name} ${row.email} ${admin?.name ?? ""} ${admin?.email ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      if (state !== ALL && row.state !== state) return false;
      if (status !== ALL && row.status !== status) return false;
      if (!inBand(orgMetrics(row.id)?.clients, clientBand)) return false;
      if (!inBand(orgMetrics(row.id)?.equity, equityBand, 1_000_000)) return false;
      if (created !== "any") {
        const time = row.createdAt ? new Date(row.createdAt).getTime() : NaN;
        if (Number.isNaN(time)) return false;
        if (created === "30d" && now - time > 30 * 86_400_000) return false;
        if (created === "year" && new Date(time).getFullYear() !== new Date().getFullYear()) return false;
      }
      return true;
    });
  }, [rows, query, state, status, created, now, clientBand, equityBand, orgMetrics]);

  const visible = filtered;
  const loading = orgs.isLoading || admins.isLoading;
  const totals = useMemo(() => sumOrgMetrics(visible.map((row) => orgMetrics(row.id))), [visible, orgMetrics]);
  const across = `across ${formatNumber(visible.length)} organisations`;
  const totalHint = across;
  const suspendedCount = visible.filter((row) => row.status === "suspended").length;

  return (
    <>
      <PageHeader
        title="Organisations"
        subtitle="Each organisation has one admin who runs it day to day."
        actions={
          <>
            <ExportMenu
              build={() => ({
                title: "Organisations",
                filename: "organisations",
                context: [`${visible.length} organisations`],
                columns: [
                  { header: "Organisation", value: (row: OrganisationRow) => row.name },
                  { header: "Status", value: (row: OrganisationRow) => ORG_STATUS_LABEL[row.status].label },
                  { header: "Contact email", value: (row: OrganisationRow) => row.email },
                  { header: "Admin", value: (row: OrganisationRow) => currentAdmin(row)?.name ?? "" },
                  { header: "Admin email", value: (row: OrganisationRow) => currentAdmin(row)?.email ?? "" },
                  { header: "Accountants", value: (row: OrganisationRow) => orgMetrics(row.id)?.accountants },
                  { header: "RMs", value: (row: OrganisationRow) => orgMetrics(row.id)?.rms },
                  { header: "Clients", value: (row: OrganisationRow) => orgMetrics(row.id)?.clients },
                  { header: "Properties", value: (row: OrganisationRow) => orgMetrics(row.id)?.properties },
                  { header: "Equity", value: (row: OrganisationRow) => orgMetrics(row.id)?.equity },
                  { header: "State", value: (row: OrganisationRow) => row.state ?? "" },
                  { header: "Created", value: (row: OrganisationRow) => formatDate(row.createdAt) },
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

      {orgs.error ? <Notice tone="red" title="Couldn't load organisations">{orgs.error.message}</Notice> : null}

      <KpiGrid>
        <Kpi label="Total clients" loading={loading} value={formatNumber(totals?.clients)} hint={totalHint} />
        <Kpi label="Total properties" loading={loading} value={formatNumber(totals?.properties)} hint={totalHint} />
        <Kpi label="Total entities" loading={loading} value={formatNumber(totals?.entities)} hint={totalHint} />
        <Kpi label="Total equity" loading={loading} value={formatMoney(totals?.equity)} hint={totalHint} />
      </KpiGrid>

      <FilterBar>
        <SearchField id="o-q" value={query} onChange={setQuery} placeholder="Organisation or admin name" />
        {SHOW_SAMPLE_DATA ? (
          <>
            <SelectField
              id="o-clients"
              label="Clients"
              value={clientBand}
              onChange={setClientBand}
              options={[
                { value: "any", label: "Any" },
                { value: "lt100", label: "Under 100" },
                { value: "100-300", label: "100 – 300" },
                { value: "gt300", label: "Over 300" },
              ]}
            />
            <SelectField
              id="o-equity"
              label="Equity"
              value={equityBand}
              onChange={setEquityBand}
              options={[
                { value: "any", label: "Any" },
                { value: "lt100", label: "Under $100M" },
                { value: "100-300", label: "$100M – $300M" },
                { value: "gt300", label: "Over $300M" },
              ]}
            />
          </>
        ) : (
          <>
            <Field label="Clients" htmlFor="o-clients">
              <select id="o-clients" className="cpc-select" disabled title={TOTALS_REASON}>
                <option>Any</option>
              </select>
            </Field>
            <Field label="Equity" htmlFor="o-equity">
              <select id="o-equity" className="cpc-select" disabled title={TOTALS_REASON}>
                <option>Any</option>
              </select>
            </Field>
          </>
        )}
        <SelectField
          id="o-status"
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: ALL, label: "All statuses" },
            { value: "active", label: "Active" },
            { value: "onboarding", label: "Onboarding" },
            { value: "suspended", label: "Suspended" },
          ]}
        />
        <SelectField
          id="o-state"
          label="State"
          value={state}
          onChange={setState}
          options={[{ value: ALL, label: "All states" }, ...states.map((value) => ({ value, label: value }))]}
        />
        <SelectField
          id="o-created"
          label="Created"
          value={created}
          onChange={setCreated}
          options={[
            { value: "any", label: "Any time" },
            { value: "30d", label: "Last 30 days" },
            { value: "year", label: "This year" },
          ]}
        />
      </FilterBar>

      <Card flush>
        <DataTable<OrganisationRow>
          caption="Organisations"
          loading={loading}
          rows={visible}
          rowKey={(row) => row.id}
          initialSort={{ id: "name", direction: "asc" }}
          footer={`${visible.length} organisations${suspendedCount ? ` · ${suspendedCount} suspended` : ""}`}
          empty={<EmptyState title="No organisations match these filters" />}
          columns={[
            {
              id: "name",
              header: "Organisation",
              cell: (row) => <Person name={row.name} sub={row.email} href={`/dashboard/super-admin/organisations/${encodeURIComponent(row.id)}`} />,
              sortValue: (row) => row.name,
            },
            {
              id: "status",
              header: "Status",
              cell: (row) => <OrgStatusBadge status={row.status} />,
              sortValue: (row) => ORG_STATUS_LABEL[row.status].label,
            },
            {
              id: "admin",
              header: "Admin",
              cell: (row) => {
                const admin = currentAdmin(row);
                if (!admin) return <span className="cpc-muted">—</span>;
                return admin.name || admin.email;
              },
              sortValue: (row) => currentAdmin(row)?.name ?? "",
            },
            { id: "acc", header: "Accountants", align: "right", cell: (row) => formatNumber(orgMetrics(row.id)?.accountants), sortValue: (row) => orgMetrics(row.id)?.accountants ?? 0 },
            { id: "rms", header: "RMs", align: "right", cell: (row) => formatNumber(orgMetrics(row.id)?.rms), sortValue: (row) => orgMetrics(row.id)?.rms ?? 0 },
            { id: "clients", header: "Clients", align: "right", cell: (row) => formatNumber(orgMetrics(row.id)?.clients), sortValue: (row) => orgMetrics(row.id)?.clients ?? 0 },
            { id: "props", header: "Properties", align: "right", cell: (row) => formatNumber(orgMetrics(row.id)?.properties), sortValue: (row) => orgMetrics(row.id)?.properties ?? 0 },
            {
              id: "equity",
              header: "Equity",
              align: "right",
              cell: (row) => <span className="cpc-strong">{formatMoney(orgMetrics(row.id)?.equity)}</span>,
              sortValue: (row) => orgMetrics(row.id)?.equity ?? 0,
            },
            { id: "state", header: "State", cell: (row) => row.state || "—", sortValue: (row) => row.state ?? "" },
            {
              id: "created",
              header: "Created",
              cell: (row) => <span className="cpc-small cpc-muted">{formatDate(row.createdAt)}</span>,
              sortValue: (row) => row.createdAt ?? "",
            },
            {
              id: "actions",
              header: "",
              cell: (row) => (
                <div className="cpc-actions" style={{ flexWrap: "nowrap" }}>
                  <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => setChangeFor(row)}>
                    {row.admins.length ? "Change admin" : "Invite admin"}
                  </button>
                  <Link className="cpc-btn cpc-btn-sm cpc-btn-primary" href={workspacePath(row.id)} title="Open workspace" aria-label={`Open ${row.name} workspace`}>
                    Open →
                  </Link>
                </div>
              ),
            },
          ]}
        />
      </Card>

      <ChangeAdminDialog
        open={Boolean(changeFor)}
        onClose={() => setChangeFor(null)}
        organisation={changeFor}
        currentAdmin={changeFor ? currentAdmin(changeFor) : null}
        mode={changeFor?.admins.length ? "change" : "invite"}
      />
    </>
  );
}

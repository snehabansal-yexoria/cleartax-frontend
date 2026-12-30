"use client";

import { DataTable } from "../../_console/components/DataTable";
import { ReadMore } from "../../_console/components/ReadMore";
import { Badge, Card, EmptyState, Kpi, KpiGrid, PageHeader, type Tone } from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";
import { usePlatformHealth, type PlatformHealth } from "../../_console/lib/platformSettings";

type Integration = PlatformHealth["integrations"][number];
type Job = PlatformHealth["jobs"][number];
type RouteError = PlatformHealth["recent_errors"]["http_5xx_by_route"][number];
type IntegrationFailure = PlatformHealth["recent_errors"]["integration_failures"][number];

const toneFor = (status: string | null | undefined): Tone => {
  switch (status) {
    case "ok":
    case "success":
      return "green";
    case "degraded":
    case "partial":
    case "running":
      return "amber";
    case "down":
    case "failure":
      return "red";
    default:
      return "gray";
  }
};

const labelFor = (status: string | null | undefined) =>
  status ? status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "No runs yet";

function when(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" });
}

export default function SystemHealthPage() {
  const health = usePlatformHealth();
  const h = health.data;
  const loading = health.isLoading;
  const db = h?.database;

  return (
    <>
      <PageHeader
        title="System health"
        subtitle="Database, integrations, background jobs and recent errors. Refreshes every 30 seconds."
        crumbs={[{ label: "Dashboard", href: "/dashboard/super-admin" }, { label: "System health" }]}
      />

      {health.error ? (
        <Card>
          <EmptyState title="Could not load system health">{health.error.message}</EmptyState>
        </Card>
      ) : null}

      <KpiGrid>
        <Kpi
          label="Overall"
          loading={loading}
          tone={!h ? undefined : h.status === "ok" ? "good" : h.status === "down" ? "bad" : "warn"}
          value={!h ? "Unavailable" : labelFor(h.status)}
          hint={h ? `Checked ${when(h.checked_at)}${h.version ? ` · ${h.version}` : ""}` : undefined}
        />
        <Kpi
          label="Database"
          loading={loading}
          tone={!db ? undefined : db.status === "ok" ? "good" : "bad"}
          value={!db ? "Unavailable" : db.status === "ok" ? `${db.latency_ms.toFixed(1)} ms` : labelFor(db.status)}
          hint={db?.error ?? (db ? `Pool ${db.pool.acquired_conns}/${db.pool.max_conns} in use, ${db.pool.idle_conns} idle` : undefined)}
        />
        <Kpi
          label="Migration"
          loading={loading}
          tone={!db ? undefined : db.migration_dirty ? "bad" : undefined}
          value={!db ? "Unavailable" : db.migration_version != null ? String(db.migration_version).padStart(4, "0") : "—"}
          hint={!db ? undefined : db.migration_dirty ? "Dirty — a migration failed part-way" : "Clean"}
        />
        <Kpi
          label="Server errors (24 h)"
          loading={loading}
          tone={!h ? undefined : h.recent_errors.http_5xx_total_24h > 0 ? "bad" : "good"}
          value={!h ? "Unavailable" : formatNumber(h.recent_errors.http_5xx_total_24h)}
          hint="HTTP 5xx responses"
        />
      </KpiGrid>

      {h?.errors?.length ? (
        <Card title="Sections that failed to load">
          <ul>
            {h.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card flush title="Integrations" meta="Failures recorded at each call site">
        <DataTable<Integration>
          caption="Integrations"
          rows={h?.integrations ?? []}
          rowKey={(r) => r.name}
          loading={loading}
          pageSizeOptions={[]}
          columns={[
            { id: "name", header: "Integration", cell: (r) => r.label },
            { id: "status", header: "Status", cell: (r) => <Badge tone={toneFor(r.status)} dot>{labelFor(r.status)}</Badge> },
            { id: "h1", header: "Failures 1 h", align: "right", cell: (r) => formatNumber(r.failures_1h) },
            { id: "h24", header: "Failures 24 h", align: "right", cell: (r) => formatNumber(r.failures_24h) },
            { id: "last", header: "Last failure", cell: (r) => when(r.last_failure_at) },
            { id: "err", header: "Last error", wrap: true, cell: (r) => (r.last_error ? <ReadMore lines={2}>{r.last_error}</ReadMore> : "—") },
            {
              id: "activity",
              header: "Last activity",
              cell: (r) => (r.last_activity_at !== undefined ? when(r.last_activity_at) : "—"),
            },
          ]}
          empty={<EmptyState title="No integration data" />}
        />
      </Card>

      <Card flush title="Scheduled jobs" meta="In-process background jobs">
        <DataTable<Job>
          caption="Scheduled jobs"
          rows={h?.jobs ?? []}
          rowKey={(r) => r.name}
          loading={loading}
          pageSizeOptions={[]}
          columns={[
            { id: "name", header: "Job", cell: (r) => r.label },
            { id: "schedule", header: "Schedule", cell: (r) => (r.enabled ? r.schedule : "Not running on this server") },
            { id: "status", header: "Last run", cell: (r) => <Badge tone={toneFor(r.last_status)} dot>{labelFor(r.last_status)}</Badge> },
            { id: "started", header: "Started", cell: (r) => when(r.last_started_at) },
            { id: "finished", header: "Finished", cell: (r) => when(r.last_finished_at) },
            { id: "success", header: "Last success", cell: (r) => when(r.last_success_at) },
            { id: "fail", header: "Failures 24 h", align: "right", cell: (r) => formatNumber(r.failures_24h) },
            { id: "err", header: "Last error", wrap: true, cell: (r) => (r.last_error ? <ReadMore lines={2}>{r.last_error}</ReadMore> : "—") },
          ]}
          empty={<EmptyState title="No jobs" />}
        />
      </Card>

      <Card flush title="Server errors by route" meta="Last 24 hours">
        <DataTable<RouteError>
          caption="Server errors by route"
          rows={h?.recent_errors.http_5xx_by_route ?? []}
          rowKey={(r) => `${r.method} ${r.route}`}
          loading={loading}
          columns={[
            { id: "route", header: "Route", wrap: true, cell: (r) => `${r.method} ${r.route}` },
            { id: "count", header: "Errors", align: "right", cell: (r) => formatNumber(r.count), sortValue: (r) => r.count },
            { id: "status", header: "Last status", align: "right", cell: (r) => r.last_status },
            { id: "last", header: "Last seen", cell: (r) => when(r.last_at) },
          ]}
          empty={<EmptyState title={loading ? "Loading…" : !h ? "Unavailable" : "No server errors in the last 24 hours"} />}
        />
      </Card>

      <Card flush title="Recent integration failures" meta="Newest first">
        <DataTable<IntegrationFailure>
          caption="Recent integration failures"
          rows={h?.recent_errors.integration_failures ?? []}
          rowKey={(r) => String(r.id)}
          loading={loading}
          columns={[
            { id: "at", header: "When", cell: (r) => when(r.occurred_at) },
            { id: "integration", header: "Integration", cell: (r) => r.integration },
            { id: "op", header: "Operation", cell: (r) => r.operation },
            { id: "err", header: "Error", wrap: true, cell: (r) => (r.error ? <ReadMore lines={2}>{r.error}</ReadMore> : "—") },
            { id: "req", header: "Request ID", cell: (r) => r.request_id ?? "—" },
          ]}
          empty={<EmptyState title={loading ? "Loading…" : !h ? "Unavailable" : "No integration failures recorded"} />}
        />
      </Card>
    </>
  );
}

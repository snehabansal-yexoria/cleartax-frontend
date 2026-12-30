"use client";

import { useMemo, useState } from "react";
import { DataTable } from "../../_console/components/DataTable";
import { DownloadIcon } from "../../_console/components/icons";
import { ReadMore } from "../../_console/components/ReadMore";
import { OrgSuspendedTag } from "../../_console/components/OrgStatus";
import { formatNumber } from "../../_console/lib/format";
import { Badge, Card, EmptyState, Field, FilterBar, PageHeader, Presets, SearchField, SelectField } from "../../_console/components/ui";
import { auditFilters, daysAgoIso, roleLabel, toAuditEvent, useAuditFacets, useAuditFeed, useDebouncedValue } from "../../_console/lib/auditFeed";
import { SHOW_SAMPLE_DATA } from "../../_console/lib/sampleData";
import { SAMPLE_AUDIT as SAMPLE_ROWS, type AuditEvent, type AuditKind } from "../../_console/lib/workspaceData";

type Range = "today" | "7d" | "30d" | "fy" | "custom";

const KIND_TONE: Record<AuditKind, "blue" | "gray" | "red" | "purple" | "teal"> = {
  "Data change": "blue",
  Export: "gray",
  "Failed access": "red",
  "Admin action": "purple",
  "Sign-in": "teal",
};
const MAX_DAYS: Record<Exclude<Range, "custom">, number> = { today: 0, "7d": 6, "30d": 29, fy: 365 };

/** yyyy-mm-dd for a date input, in local time. */
function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function eventDay(event: AuditEvent, today: Date) {
  const day = new Date(today);
  day.setDate(day.getDate() - event.daysAgo);
  return isoDay(day);
}

function whenLabel(event: AuditEvent) {
  if (event.daysAgo === 0) return `Today, ${event.time}`;
  if (event.daysAgo === 1) return `Yesterday, ${event.time}`;
  return `${event.daysAgo} days ago, ${event.time}`;
}

export default function SuperAdminAuditPage() {
  const [range, setRange] = useState<Range>("7d");
  const [query, setQuery] = useState("");
  const [org, setOrg] = useState("all");
  const [today] = useState(() => new Date());
  const [from, setFrom] = useState(() => isoDay(new Date(Date.now() - 6 * 86_400_000)));
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [role, setRole] = useState("all");

  // Load back to the earliest day the filters can reach (FY / custom: 400 days).
  const feedFrom = useMemo(() => {
    if (range === "custom") return from ? new Date(`${from}T00:00:00`).toISOString().replace(/\.\d{3}Z$/, "Z") : daysAgoIso(400);
    return daysAgoIso(MAX_DAYS[range]);
  }, [range, from]);
  // Custom "to" is inclusive: send midnight of the following day.
  const feedTo = useMemo(() => {
    if (range !== "custom" || !to) return undefined;
    const end = new Date(`${to}T00:00:00`);
    end.setDate(end.getDate() + 1);
    return end.toISOString().replace(/\.\d{3}Z$/, "Z");
  }, [range, to]);
  const debouncedQuery = useDebouncedValue(query, 300);
  // Every filter runs in Go, so the total and paging cover all matches.
  const scope = auditFilters({ to: feedTo });
  const filters = auditFilters({ ...scope, q: debouncedQuery, org_id: org, actor_role: role });
  const feed = useAuditFeed(feedFrom, filters);
  const facets = useAuditFacets(feedFrom, scope);
  const filterKey = `${feedFrom}|${new URLSearchParams(filters)}`;
  const realRows = useMemo(() => (feed.data ?? []).map((item) => toAuditEvent(item, today)), [feed.data, today]);
  const anyFilter = Boolean(debouncedQuery.trim()) || org !== "all" || role !== "all";
  const useSample = SHOW_SAMPLE_DATA && !feed.isLoading && !anyFilter && (Boolean(feed.error) || realRows.length === 0);
  const SAMPLE_AUDIT = useSample ? SAMPLE_ROWS : realRows;

  const orgOptions = useSample
    ? [...new Set(SAMPLE_ROWS.map((event) => event.org))].sort().map((value) => ({ value, label: value }))
    : (facets.data?.orgs ?? []);
  const roleOptions = useSample
    ? [...new Set(SAMPLE_ROWS.map((event) => event.role).filter((value) => value !== "—"))].sort().map((value) => ({ value, label: value }))
    : (facets.data?.roles ?? []).map((option) => ({ value: option.value, label: roleLabel(option.value) }));

  // Sample rows are filtered here; real rows already arrive filtered.
  const visible = !useSample
    ? SAMPLE_AUDIT
    : SAMPLE_AUDIT.filter((event) => {
        if (range !== "custom" ? event.daysAgo > MAX_DAYS[range] : (() => {
          const day = eventDay(event, today);
          return (from && day < from) || (to && day > to);
        })()) return false;
        const needle = query.trim().toLowerCase();
        if (needle && !`${event.what} ${event.who} ${event.before} ${event.after} ${event.org}`.toLowerCase().includes(needle)) return false;
        if (org !== "all" && event.org !== org) return false;
        if (role !== "all" && event.role !== role) return false;
        return true;
      });

  return (
    <>
      <PageHeader title="Audit log" subtitle="Every data change, export, failed sign-in and admin action across every organisation. Read-only." />

      <FilterBar>
        <Field label="Time">
          <Presets
            label="Time"
            value={range}
            onChange={setRange}
            items={[
              { id: "today", label: "Today" },
              { id: "7d", label: "Last 7 days" },
              { id: "30d", label: "Last 30 days" },
              { id: "fy", label: "This FY" },
              { id: "custom", label: "Custom" },
            ]}
          />
        </Field>
        {range === "custom" ? (
          <>
            <Field label="From" htmlFor="au-from">
              <input id="au-from" type="date" className="cpc-input" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="To" htmlFor="au-to">
              <input id="au-to" type="date" className="cpc-input" value={to} min={from || undefined} max={isoDay(today)} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </>
        ) : null}
        <SearchField id="au-q" value={query} onChange={setQuery} placeholder="Record, value, email" />
        <SelectField id="au-o" label="Organisation" value={org} onChange={setOrg} options={[{ value: "all", label: "All organisations" }, ...orgOptions]} />
        <SelectField id="au-r" label="Role" value={role} onChange={setRole} options={[{ value: "all", label: "All roles" }, ...roleOptions]} />
      </FilterBar>

      <Card flush>
        <DataTable<AuditEvent>
          key={filterKey}
          caption="Audit log"
          rows={visible}
          rowKey={(event) => event.id}
          pageSize={20}
          footer={
            useSample
              ? `${visible.length} events · logs kept for 7 years`
              : `${formatNumber(feed.total ?? visible.length)} matching events · ${formatNumber(visible.length)} loaded · logs kept for 7 years`
          }
          empty={<EmptyState title={feed.isLoading ? "Loading events…" : feed.error ? feed.error.message : "No events match these filters"} />}
          columns={[
            { id: "when", header: "When", cell: (event) => <span className="cpc-small cpc-num">{whenLabel(event)}</span>, sortValue: (event) => -event.daysAgo * 10000 + Number(event.time.replace(":", "")) },
            { id: "kind", header: "Kind", cell: (event) => <Badge tone={KIND_TONE[event.kind]}>{event.kind === "Export" ? <DownloadIcon /> : null}{event.kind}</Badge>, sortValue: (event) => event.kind },
            {
              id: "org",
              header: "Organisation",
              cell: (event) => (
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5em", flexWrap: "wrap" }}>
                  {event.org}
                  {event.org !== "—" ? <OrgSuspendedTag orgId={event.orgId} orgName={event.org} /> : null}
                </span>
              ),
              sortValue: (event) => event.org,
            },
            {
              id: "who",
              header: "Done by",
              cell: (event) => (
                <div>
                  <div>{event.who}</div>
                  <div className="cpc-person-sub">{event.role}</div>
                </div>
              ),
            },
            {
              id: "what",
              header: "What",
              cell: (event) => (
                <div>
                  <div>{event.what}</div>
                  <div className="cpc-person-sub">{event.module}</div>
                </div>
              ),
            },
            {
              id: "change",
              header: "Before → after",
              wrap: true,
              cell: (event) => (
                <ReadMore>
                  {event.changes?.length ? (
                    event.changes.map((change, index) => (
                      <div key={index}>
                        {change.field}: <span className="cpc-muted">{change.before}</span> → <strong>{change.after}</strong>
                      </div>
                    ))
                  ) : event.before === "—" && event.after === "—" ? (
                    <span className="cpc-muted">No field changes recorded</span>
                  ) : (
                    <>
                      <span className="cpc-muted">{event.before}</span> → <strong>{event.after}</strong>
                    </>
                  )}
                </ReadMore>
              ),
            },
          ]}
        />
        {!useSample && feed.hasMore ? (
          <div style={{ display: "flex", alignItems: "center", gap: "0.75em", padding: "0.75rem 1rem" }}>
            <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => void feed.loadMore()} disabled={feed.loadingMore}>
              {feed.loadingMore ? "Loading…" : "Load more events"}
            </button>
            <span className="cpc-small cpc-muted">
              {formatNumber(SAMPLE_AUDIT.length)} of {formatNumber(feed.total ?? 0)} loaded
              {feed.moreError ? ` · ${feed.moreError.message}` : ""}
            </span>
          </div>
        ) : null}
      </Card>
    </>
  );
}

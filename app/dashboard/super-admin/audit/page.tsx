"use client";

import { useMemo, useState } from "react";
import { DataTable } from "../../_console/components/DataTable";
import { formatNumber } from "../../_console/lib/format";
import { Badge, Card, EmptyState, Field, FilterBar, PageHeader, Presets, SearchField, SelectField } from "../../_console/components/ui";
import { daysAgoIso, toAuditEvent, useAuditFeed } from "../../_console/lib/auditFeed";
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
  const feed = useAuditFeed(feedFrom);
  const realRows = useMemo(() => (feed.data ?? []).map((item) => toAuditEvent(item, today)), [feed.data, today]);
  const useSample = SHOW_SAMPLE_DATA && !feed.isLoading && (Boolean(feed.error) || realRows.length === 0);
  const SAMPLE_AUDIT = useSample ? SAMPLE_ROWS : realRows;

  const orgs = useMemo(() => [...new Set(SAMPLE_AUDIT.map((event) => event.org))].sort(), [SAMPLE_AUDIT]);
  const roles = useMemo(() => [...new Set(SAMPLE_AUDIT.map((event) => event.role).filter((value) => value !== "—"))].sort(), [SAMPLE_AUDIT]);

  const inRange = SAMPLE_AUDIT.filter((event) => {
    if (range !== "custom") return event.daysAgo <= MAX_DAYS[range];
    const day = eventDay(event, today);
    return (!from || day >= from) && (!to || day <= to);
  });
  const visible = inRange.filter((event) => {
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
        <SelectField id="au-o" label="Organisation" value={org} onChange={setOrg} options={[{ value: "all", label: "All organisations" }, ...orgs.map((value) => ({ value, label: value }))]} />
        <SelectField id="au-r" label="Role" value={role} onChange={setRole} options={[{ value: "all", label: "All roles" }, ...roles.map((value) => ({ value, label: value }))]} />
      </FilterBar>

      <Card flush>
        <DataTable<AuditEvent>
          caption="Audit log"
          rows={visible}
          rowKey={(event) => event.id}
          pageSize={20}
          footer={
            useSample
              ? `${visible.length} events · logs kept for 7 years`
              : `${formatNumber(visible.length)} shown · ${formatNumber(SAMPLE_AUDIT.length)} of ${formatNumber(feed.total ?? SAMPLE_AUDIT.length)} events loaded · logs kept for 7 years`
          }
          empty={<EmptyState title={feed.isLoading ? "Loading events…" : feed.error ? feed.error.message : "No events match these filters"} />}
          columns={[
            { id: "when", header: "When", cell: (event) => <span className="cpc-small cpc-num">{whenLabel(event)}</span>, sortValue: (event) => -event.daysAgo * 10000 + Number(event.time.replace(":", "")) },
            { id: "kind", header: "Kind", cell: (event) => <Badge tone={KIND_TONE[event.kind]}>{event.kind}</Badge>, sortValue: (event) => event.kind },
            { id: "org", header: "Organisation", cell: (event) => event.org, sortValue: (event) => event.org },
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
                <span className="cpc-small" style={{ overflowWrap: "anywhere" }}>
                  <span className="cpc-muted">{event.before}</span> → <strong>{event.after}</strong>
                </span>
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

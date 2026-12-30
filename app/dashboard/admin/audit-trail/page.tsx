"use client";

import { useMemo, useRef, useState } from "react";
import ConsoleScope from "../_components/ConsoleScope";
import { DataTable } from "../../_console/components/DataTable";
import { DateRangeFilter, useDateRange } from "../../_console/components/DateRange";
import { ExportMenu } from "../../_console/components/ExportMenu";
import { DownloadIcon } from "../../_console/components/icons";
import { Avatar, Badge, Card, EmptyState, FilterBar, PageHeader, SearchField, SelectField, type Tone } from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";
import { exportRows, type ExportFormat, type ExportRequest } from "../../_console/lib/export";
import { ReadMore } from "../../_console/components/ReadMore";
import { AUDIT_EXPORT_MAX, auditFilters, changePairs, fetchAllAuditItems, useAuditFacets, useAuditFeed, useDebouncedValue, type ApiAuditItem } from "../../_console/lib/auditFeed";
import { SHOW_SAMPLE_DATA } from "../../_console/lib/sampleData";

// ============================================================================
// Types & Interfaces
// ============================================================================

interface ChangeToken {
  type: string;
  text: string;
}

interface ActivityRow {
  timestamp: string;
  action: string;
  actionClass: string;
  doneByInitials: string;
  doneByAvatarBg: string;
  doneByName: string;
  client: string;
  record: string;
  changes: ChangeToken[];
  /** Real rows carry their exact time; sample rows are parsed from `timestamp`. */
  at?: Date;
  id?: string;
}

// ============================================================================
// Baseline Mock Data Matching the Image
// ============================================================================

const SAMPLE_ACTIVITIES: ActivityRow[] = [
  {
    timestamp: "Jun 10, 11:47",
    action: "Edited property",
    actionClass: "bg-[#e0f2fe] text-[#0369a1]",
    doneByInitials: "SN",
    doneByAvatarBg: "bg-[#e8f5e9] text-[#2e7d32]",
    doneByName: "Satnam Singh",
    client: "Sneha Bansal",
    record: "12 Maple St · #PROP-0091",
    changes: [
      { type: "label", text: "Status: " },
      { type: "old", text: "Vacant" },
      { type: "arrow", text: " → " },
      { type: "new", text: "Rented" },
      { type: "separator", text: " · " },
      { type: "label", text: "Value: " },
      { type: "old", text: "$820K" },
      { type: "arrow", text: " → " },
      { type: "new", text: "$850K" },
    ],
  },
  {
    timestamp: "Jun 10, 09:14",
    action: "Added property",
    actionClass: "bg-[#e2f0d9] text-[#385723]",
    doneByInitials: "AK",
    doneByAvatarBg: "bg-[#e0f7fa] text-[#006064]",
    doneByName: "Akash Sharma",
    client: "Sneha Bansal",
    record: "12 Maple St · #PROP-0091",
    changes: [
      { type: "plain", text: "New: Residential · Vacant · $820K · Depreciation: Yes" },
    ],
  },
  {
    timestamp: "Jun 9, 15:22",
    action: "Added transaction",
    actionClass: "bg-[#e2f0d9] text-[#385723]",
    doneByInitials: "SN",
    doneByAvatarBg: "bg-[#e8f5e9] text-[#2e7d32]",
    doneByName: "Satnam Singh",
    client: "Raj Patel",
    record: "4 Park Ave · #TXN-1842",
    changes: [
      { type: "plain", text: "New: Expense · Maintenance · $850" },
    ],
  },
  {
    timestamp: "Jun 9, 14:08",
    action: "Edited transaction",
    actionClass: "bg-[#e0f2fe] text-[#0369a1]",
    doneByInitials: "PR",
    doneByAvatarBg: "bg-[#faf5ff] text-[#6b21a8]",
    doneByName: "Priya Rajan",
    client: "Li Chen",
    record: "#TXN-1801",
    changes: [
      { type: "label", text: "Category: " },
      { type: "old", text: "Other income" },
      { type: "arrow", text: " → " },
      { type: "new-highlight", text: "Rental income" },
    ],
  },
  {
    timestamp: "Jun 8, 10:31",
    action: "Deleted entity",
    actionClass: "bg-[#fce4d6] text-[#c65911]",
    doneByInitials: "AK",
    doneByAvatarBg: "bg-[#e0f7fa] text-[#006064]",
    doneByName: "Akash Sharma",
    client: "Mark Williams",
    record: "Old Partnership · #ENT-0014",
    changes: [
      { type: "plain", text: "Deleted partnership entity — full snapshot retained" },
    ],
  },
  {
    timestamp: "Jun 8, 09:02",
    action: "Ownership updated",
    actionClass: "bg-[#e0f2fe] text-[#0369a1]",
    doneByInitials: "SN",
    doneByAvatarBg: "bg-[#e8f5e9] text-[#2e7d32]",
    doneByName: "Satnam Singh",
    client: "Raj Patel",
    record: "Patel SMSF · #ENT-0007",
    changes: [
      { type: "label", text: "Ownership: " },
      { type: "old", text: "60%" },
      { type: "arrow", text: " → " },
      { type: "new", text: "100%" },
    ],
  },
  {
    timestamp: "Jun 7, 16:45",
    action: "Category added",
    actionClass: "bg-[#faf5ff] text-[#6b21a8]",
    doneByInitials: "AD",
    doneByAvatarBg: "bg-[#eef2ff] text-[#4f46e5]",
    doneByName: "Admin User",
    client: "Org-wide",
    record: "Transaction category",
    changes: [
      { type: "plain", text: "Added new category: \"Land tax\"" },
    ],
  },
];

// ============================================================================
// Helpers
// ============================================================================

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/** Long ids (UUIDs, 20+ char tokens) shortened to their first 8 characters. */
function shortenIds(text: string) {
  return text.replace(UUID_RE, (id) => `${id.slice(0, 8)}…`).replace(/\b[A-Za-z0-9_-]{24,}\b/g, (id) => `${id.slice(0, 8)}…`);
}


/** Map a GET /audit-logs row to the activity table's row. */
function toActivityRow(item: ApiAuditItem): ActivityRow {
  const at = new Date(item.timestamp);
  const name = item.actor?.name || "System";
  const changes: ChangeToken[] = [];
  changePairs(item.before, item.after).forEach((pair, index) => {
    if (index > 0) changes.push({ type: "separator", text: " · " });
    changes.push({ type: "label", text: `${pair.field}: ` });
    if (pair.before !== "—") {
      changes.push({ type: "old", text: shortenIds(pair.before) }, { type: "arrow", text: " → " });
    }
    changes.push({ type: "new", text: shortenIds(pair.after) });
  });
  return {
    id: item.log_id,
    at,
    timestamp: `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`,
    action: item.action_label,
    actionClass: "",
    doneByInitials: "",
    doneByAvatarBg: "",
    doneByName: name,
    client: item.client?.name || "—",
    record: [item.record?.name, item.record?.id ? `#${shortenIds(item.record.id).slice(0, 12)}` : ""].filter(Boolean).join(" · ") || "—",
    changes,
  };
}

function activityTime(a: ActivityRow) {
  return a.at?.getTime() ?? parseActivityDate(a.timestamp)?.getTime();
}

/** "Jun 10, 11:47" → a Date in 2026 (the sample data's year). */
function parseActivityDate(timestamp: string): Date | null {
  const match = /^([A-Za-z]{3}) (\d{1,2}), (\d{1,2}):(\d{2})$/.exec(timestamp.trim());
  if (!match) return null;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(match[1]);
  if (month < 0) return null;
  return new Date(2026, month, Number(match[2]), Number(match[3]), Number(match[4]));
}

const isExportAction = (action: string) => /^Exported\b/.test(action);

function actionTone(action: string): Tone {
  if (isExportAction(action)) return "purple";
  if (/^Deleted/i.test(action)) return "red";
  if (/^Added|added$/i.test(action)) return "green";
  if (/^Edited|updated$/i.test(action)) return "blue";
  return "gray";
}

function Changes({ tokens }: { tokens: ChangeToken[] }) {
  if (tokens.length === 0) return <span className="cpc-small cpc-muted">No field changes recorded</span>;
  return (
    <div style={{ maxWidth: "28rem" }}>
      <ReadMore>
        {tokens.map((token, index) => {
          if (token.type === "old") return <s key={index} className="cpc-muted">{token.text}</s>;
          if (token.type === "new" || token.type === "new-highlight") return <strong key={index}>{token.text}</strong>;
          if (token.type === "label") return <span key={index} className="cpc-muted">{token.text}</span>;
          if (token.type === "arrow" || token.type === "separator") return <span key={index} className="cpc-muted" aria-hidden="true">{token.text}</span>;
          return <span key={index}>{token.text}</span>;
        })}
      </ReadMore>
    </div>
  );
}

// ============================================================================
// Page
// ============================================================================

export default function AuditTrailReportPage() {
  // The sample entries are dated June 2026, so default to the last 12 months.
  const range = useDateRange("12m");
  const [query, setQuery] = useState("");
  const [person, setPerson] = useState("all");
  const [client, setClient] = useState("all");
  const [action, setAction] = useState("all");

  const feedFrom = range.range.from.toISOString().replace(/\.\d{3}Z$/, "Z");
  const feedTo = useMemo(() => {
    const end = new Date(range.range.to);
    end.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() + 1);
    return end.toISOString().replace(/\.\d{3}Z$/, "Z");
  }, [range.range.to]);
  const debouncedQuery = useDebouncedValue(query, 300);
  // Every filter runs in Go, so the total and paging cover all matches.
  const scope = auditFilters({ exclude_auth: "true", to: feedTo });
  const filters = auditFilters({ ...scope, q: debouncedQuery, actor_id: person, client_id: client, action_label: action });
  const feed = useAuditFeed(feedFrom, filters);
  const facets = useAuditFacets(feedFrom, scope);
  const filterKey = `${feedFrom}|${new URLSearchParams(filters)}`;
  const realRows = useMemo(() => (feed.data ?? []).map(toActivityRow), [feed.data]);
  const anyFilter = Boolean(debouncedQuery.trim()) || person !== "all" || client !== "all" || action !== "all";
  const useSample = SHOW_SAMPLE_DATA && !feed.isLoading && !anyFilter && (Boolean(feed.error) || realRows.length === 0);
  const DEFAULT_ACTIVITIES = useSample ? SAMPLE_ACTIVITIES : realRows;

  const uniq = (values: string[]) => [...new Set(values)].map((value) => ({ value, label: value }));
  const people = useSample ? uniq(SAMPLE_ACTIVITIES.map((a) => a.doneByName)) : (facets.data?.actors ?? []);
  const clients = useSample ? uniq(SAMPLE_ACTIVITIES.map((a) => a.client)) : (facets.data?.clients ?? []);
  const actions = useSample ? uniq(SAMPLE_ACTIVITIES.map((a) => a.action)) : (facets.data?.actions ?? []);

  // Sample rows are filtered here; real rows already arrive filtered.
  const visible = useMemo(() => {
    if (!useSample) return DEFAULT_ACTIVITIES;
    const needle = query.trim().toLowerCase();
    const start = range.range.from.getTime();
    const end = range.range.to.getTime() + 86_400_000 - 1;
    return DEFAULT_ACTIVITIES.filter((a) => {
      if (person !== "all" && a.doneByName !== person) return false;
      if (client !== "all" && a.client !== client) return false;
      if (action !== "all" && a.action !== action) return false;
      const when = activityTime(a);
      if (when != null && (when < start || when > end)) return false;
      if (needle && !`${a.record} ${a.changes.map((c) => c.text).join("")}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [useSample, DEFAULT_ACTIVITIES, query, person, client, action, range.range.from, range.range.to]);

  // Export pulls every matching entry (not just the loaded pages) through
  // the cursor, with progress and a cancel.
  const [exportState, setExportState] = useState<{ loaded: number; total: number | null } | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const exportAbort = useRef<AbortController | null>(null);

  const exportRequest = (rows: ActivityRow[]): ExportRequest<ActivityRow> => ({
    title: "Audit trail",
    filename: "audit-trail",
    columns: [
      { header: "Time", value: (a) => a.timestamp },
      { header: "Action", value: (a) => a.action },
      { header: "Done by", value: (a) => a.doneByName },
      { header: "Client", value: (a) => a.client },
      { header: "Record", value: (a) => a.record },
      { header: "Changes", value: (a) => a.changes.map((c) => c.text).join("") },
    ],
    rows,
  });

  async function exportAll(format: ExportFormat) {
    if (useSample) {
      exportRows(format, exportRequest(visible));
      return;
    }
    exportAbort.current?.abort();
    const controller = new AbortController();
    exportAbort.current = controller;
    setExportNote(null);
    setExportState({ loaded: 0, total: feed.total });
    try {
      const result = await fetchAllAuditItems(feedFrom, filters, {
        signal: controller.signal,
        onProgress: (loaded, total) => setExportState({ loaded, total }),
      });
      if (controller.signal.aborted) return;
      exportRows(format, exportRequest(result.items.map(toActivityRow)));
      if (result.truncated) {
        setExportNote(`Export stopped at the ${formatNumber(AUDIT_EXPORT_MAX)}-entry limit${result.total != null ? ` (${formatNumber(result.total)} match)` : ""}. Narrow the period or filters to export the rest.`);
      }
    } catch (error) {
      if (!controller.signal.aborted) setExportNote(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (exportAbort.current === controller) {
        exportAbort.current = null;
        setExportState(null);
      }
    }
  }

  function cancelExport() {
    exportAbort.current?.abort();
    exportAbort.current = null;
    setExportState(null);
    setExportNote("Export cancelled.");
  }

  const filtersOn = query || person !== "all" || client !== "all" || action !== "all";

  return (
    <ConsoleScope>
      <PageHeader
        title="Audit trail"
        subtitle="Every add, edit and delete in your organisation, with who did it and what changed."
        actions={
          exportState ? (
            <div style={{ display: "flex", alignItems: "center", gap: "0.6em", flexWrap: "wrap" }} role="status" aria-live="polite">
              <span className="cpc-small cpc-muted">
                Preparing export… {formatNumber(exportState.loaded)}
                {exportState.total != null ? ` of ${formatNumber(Math.min(exportState.total, AUDIT_EXPORT_MAX))}` : ""} entries
              </span>
              <button type="button" className="cpc-btn cpc-btn-sm" onClick={cancelExport}>
                Cancel
              </button>
            </div>
          ) : (
            <ExportMenu<ActivityRow> build={() => exportRequest(visible)} onSelect={(format) => void exportAll(format)} />
          )
        }
      />

      {exportNote ? (
        <p className="cpc-small cpc-muted" role="status" style={{ margin: "0 0 0.75rem" }}>
          {exportNote}{" "}
          <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => setExportNote(null)}>
            Dismiss
          </button>
        </p>
      ) : null}

      <FilterBar
        end={
          filtersOn ? (
            <button
              type="button"
              className="cpc-btn cpc-btn-sm"
              onClick={() => {
                setQuery("");
                setPerson("all");
                setClient("all");
                setAction("all");
              }}
            >
              Clear filters
            </button>
          ) : null
        }
      >
        <DateRangeFilter state={range} label="Period" idPrefix="au" />
        <SearchField id="au-q" value={query} onChange={setQuery} placeholder="Record or change" />
        <SelectField id="au-person" label="Done by" value={person} onChange={setPerson} options={[{ value: "all", label: "Everyone" }, ...people]} />
        <SelectField id="au-client" label="Client" value={client} onChange={setClient} options={[{ value: "all", label: "All clients" }, ...clients]} />
        <SelectField id="au-action" label="Action" value={action} onChange={setAction} options={[{ value: "all", label: "All actions" }, ...actions]} />
      </FilterBar>

      <Card
        flush
        title="Activity"
        meta={
          useSample
            ? `${formatNumber(visible.length)} of ${formatNumber(DEFAULT_ACTIVITIES.length)} entries`
            : `${formatNumber(feed.total ?? visible.length)} matching entries · ${formatNumber(visible.length)} loaded`
        }
      >
        <DataTable<ActivityRow>
          key={filterKey}
          caption="Audit trail"
          rows={visible}
          rowKey={(a) => a.id ?? `${a.timestamp}-${a.record}`}
          pageSize={10}
          initialSort={{ id: "time", direction: "desc" }}
          empty={<EmptyState title={feed.isLoading ? "Loading activity…" : feed.error ? feed.error.message : "No activity matches these filters"} />}
          columns={[
            { id: "time", header: "Time", cell: (a) => <span className="cpc-num cpc-small">{a.timestamp}</span>, sortValue: (a) => activityTime(a) ?? 0 },
            { id: "action", header: "Action", cell: (a) => <Badge tone={actionTone(a.action)}>{isExportAction(a.action) ? <DownloadIcon /> : null}{a.action}</Badge>, sortValue: (a) => a.action },
            {
              id: "by",
              header: "Done by",
              cell: (a) => (
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.55em" }}>
                  <Avatar name={a.doneByName} />
                  {a.doneByName}
                </span>
              ),
              sortValue: (a) => a.doneByName,
            },
            { id: "client", header: "Client", cell: (a) => a.client, sortValue: (a) => a.client },
            { id: "record", header: "Record", wrap: true, cell: (a) => <span className="cpc-muted" style={{ overflowWrap: "anywhere" }}>{a.record}</span> },
            { id: "changes", header: "Changes (before → after)", wrap: true, cell: (a) => <Changes tokens={a.changes} /> },
          ]}
        />
        {!useSample && feed.hasMore ? (
          <div style={{ display: "flex", alignItems: "center", gap: "0.75em", padding: "0.75rem 1rem" }}>
            <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => void feed.loadMore()} disabled={feed.loadingMore}>
              {feed.loadingMore ? "Loading…" : "Load more entries"}
            </button>
            <span className="cpc-small cpc-muted">
              {formatNumber(DEFAULT_ACTIVITIES.length)} of {formatNumber(feed.total ?? 0)} loaded
              {feed.moreError ? ` · ${feed.moreError.message}` : ""}
            </span>
          </div>
        ) : null}
      </Card>
    </ConsoleScope>
  );
}

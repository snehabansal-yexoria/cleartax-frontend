"use client";

import { useMemo, useState } from "react";
import ConsoleScope from "../_components/ConsoleScope";
import { DataTable } from "../../_console/components/DataTable";
import { DateRangeFilter, useDateRange } from "../../_console/components/DateRange";
import { ExportMenu } from "../../_console/components/ExportMenu";
import { Avatar, Badge, Card, EmptyState, FilterBar, PageHeader, SearchField, SelectField, type Tone } from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";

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
}

// ============================================================================
// Baseline Mock Data Matching the Image
// ============================================================================

const DEFAULT_ACTIVITIES: ActivityRow[] = [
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

/** "Jun 10, 11:47" → a Date in 2026 (the sample data's year). */
function parseActivityDate(timestamp: string): Date | null {
  const match = /^([A-Za-z]{3}) (\d{1,2}), (\d{1,2}):(\d{2})$/.exec(timestamp.trim());
  if (!match) return null;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(match[1]);
  if (month < 0) return null;
  return new Date(2026, month, Number(match[2]), Number(match[3]), Number(match[4]));
}

function actionTone(action: string): Tone {
  if (/^Deleted/i.test(action)) return "red";
  if (/^Added|added$/i.test(action)) return "green";
  if (/^Edited|updated$/i.test(action)) return "blue";
  return "gray";
}

function Changes({ tokens }: { tokens: ChangeToken[] }) {
  return (
    <span className="cpc-small" style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "0.15em" }}>
      {tokens.map((token, index) => {
        if (token.type === "old") return <s key={index} className="cpc-muted">{token.text}</s>;
        if (token.type === "new" || token.type === "new-highlight") return <strong key={index}>{token.text}</strong>;
        if (token.type === "label") return <span key={index} className="cpc-muted">{token.text}</span>;
        if (token.type === "arrow" || token.type === "separator") return <span key={index} className="cpc-muted" aria-hidden="true">{token.text}</span>;
        return <span key={index}>{token.text}</span>;
      })}
    </span>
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

  const people = [...new Set(DEFAULT_ACTIVITIES.map((a) => a.doneByName))];
  const clients = [...new Set(DEFAULT_ACTIVITIES.map((a) => a.client))];
  const actions = [...new Set(DEFAULT_ACTIVITIES.map((a) => a.action))];

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const start = range.range.from.getTime();
    const end = range.range.to.getTime() + 86_400_000 - 1;
    return DEFAULT_ACTIVITIES.filter((a) => {
      if (person !== "all" && a.doneByName !== person) return false;
      if (client !== "all" && a.client !== client) return false;
      if (action !== "all" && a.action !== action) return false;
      const when = parseActivityDate(a.timestamp)?.getTime();
      if (when != null && (when < start || when > end)) return false;
      if (needle && !`${a.record} ${a.changes.map((c) => c.text).join("")}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [query, person, client, action, range.range.from, range.range.to]);

  const filtersOn = query || person !== "all" || client !== "all" || action !== "all";

  return (
    <ConsoleScope>
      <PageHeader
        title="Audit trail"
        subtitle="Every add, edit and delete in your organisation, with who did it and what changed."
        actions={
          <ExportMenu<ActivityRow>
            build={() => ({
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
              rows: visible,
            })}
          />
        }
      />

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
        <SelectField id="au-person" label="Done by" value={person} onChange={setPerson} options={[{ value: "all", label: "Everyone" }, ...people.map((value) => ({ value, label: value }))]} />
        <SelectField id="au-client" label="Client" value={client} onChange={setClient} options={[{ value: "all", label: "All clients" }, ...clients.map((value) => ({ value, label: value }))]} />
        <SelectField id="au-action" label="Action" value={action} onChange={setAction} options={[{ value: "all", label: "All actions" }, ...actions.map((value) => ({ value, label: value }))]} />
      </FilterBar>

      <Card flush title="Activity" meta={`${formatNumber(visible.length)} of ${formatNumber(DEFAULT_ACTIVITIES.length)} entries`}>
        <DataTable<ActivityRow>
          caption="Audit trail"
          rows={visible}
          rowKey={(a) => `${a.timestamp}-${a.record}`}
          pageSize={10}
          initialSort={{ id: "time", direction: "desc" }}
          empty={<EmptyState title="No activity matches these filters" />}
          columns={[
            { id: "time", header: "Time", cell: (a) => <span className="cpc-num cpc-small">{a.timestamp}</span>, sortValue: (a) => parseActivityDate(a.timestamp)?.getTime() ?? 0 },
            { id: "action", header: "Action", cell: (a) => <Badge tone={actionTone(a.action)}>{a.action}</Badge>, sortValue: (a) => a.action },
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
            { id: "record", header: "Record", cell: (a) => <span className="cpc-muted">{a.record}</span> },
            { id: "changes", header: "Changes (before → after)", wrap: true, cell: (a) => <Changes tokens={a.changes} /> },
          ]}
        />
      </Card>
    </ConsoleScope>
  );
}

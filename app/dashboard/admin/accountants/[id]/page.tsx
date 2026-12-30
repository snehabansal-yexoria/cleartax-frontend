"use client";

import { use, useMemo, useState } from "react";
import ConsoleScope from "../../_components/ConsoleScope";
import ReportStatus from "../../_components/ReportStatus";
import { DataTable } from "../../../_console/components/DataTable";
import { ReadMore } from "../../../_console/components/ReadMore";
import { changePairs } from "../../../_console/lib/auditFeed";
import { BackLink, Badge, Card, EmptyState, FilterBar, Kpi, KpiGrid, Legend, PageHeader, Person, SearchField, SelectField, Tabs } from "../../../_console/components/ui";
import { formatNumber } from "../../../_console/lib/format";
import { displayDateAU } from "@/src/lib/dates";
import {
  TX_SOURCES,
  lastActiveLabel,
  money,
  useOrgResource,
  type ReportAccountant,
  type ReportClient,
  type ReportTransaction,
} from "../../_lib/reportData";

type ClientRow = ReportClient & { revenue: number; expenses: number; net: number };
type ActivityRow = {
  logId: string;
  at: string;
  eventType: string;
  action: string;
  category: string;
  clientId: string;
  client: string;
  recordType: string;
  recordId: string;
  record: string;
  before: string | null;
  after: string | null;
};
type AccountantDetail = {
  accountant: ReportAccountant;
  window: { from: string; to: string };
  performance: { revenue: number; expenses: number; net: number };
  monthly: { month: string; income: number; expense: number; incomeCount?: number; expenseCount?: number }[];
  clients: ClientRow[];
  recentTransactions: ReportTransaction[];
  activity: ActivityRow[];
};

const INCOME = "#039855";
const EXPENSE = "#d92d20";

function actionTone(eventType: string): "red" | "blue" | "green" {
  if (/\.(deleted|removed)$/.test(eventType)) return "red";
  if (/\.(created|uploaded)$/.test(eventType)) return "green";
  return "blue";
}

function parseSnapshot(value: string | null) {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** "Field: old → new", one line per field that changed. */
function ChangeDetail({ before, after }: { before: string | null; after: string | null }) {
  const from = parseSnapshot(before);
  const to = parseSnapshot(after);
  if (from && !to) return <span className="cpc-small">Deleted — snapshot retained</span>;
  const pairs = changePairs(from, to);
  if (pairs.length === 0) return <span className="cpc-small cpc-muted">No field changes recorded</span>;
  return (
    <ReadMore>
      {pairs.map((pair, index) => (
        <div key={index}>
          {pair.field}: {from ? <><span className="cpc-muted">{pair.before}</span> → </> : null}
          <strong>{pair.after}</strong>
        </div>
      ))}
    </ReadMore>
  );
}

export default function AccountantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const accountantId = decodeURIComponent(id);
  const detail = useOrgResource<AccountantDetail>(`/accountants/${encodeURIComponent(accountantId)}`);
  const data = detail.data;
  const accountant = data?.accountant;
  const isLoading = detail.isLoading;

  const [activeTab, setActiveTab] = useState("overview");
  const [clientSearchQuery, setClientSearchQuery] = useState("");
  const [transactionSourceFilter, setTransactionSourceFilter] = useState("All");

  const clients = useMemo(() => {
    const list = data?.clients ?? [];
    const q = clientSearchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q));
  }, [data, clientSearchQuery]);

  const transactions = useMemo(() => {
    const list = data?.recentTransactions ?? [];
    return transactionSourceFilter === "All" ? list : list.filter((t) => t.source === transactionSourceFilter);
  }, [data, transactionSourceFilter]);

  const activities = data?.activity ?? [];
  const fyLabel = data ? `FY ${data.window.from.slice(0, 4)}–${data.window.to.slice(2, 4)}` : "";
  const months = (data?.monthly ?? []).map((m) => ({
    label: new Date(`${m.month}-01T00:00:00`).toLocaleDateString("en-AU", { month: "short" }),
    income: m.incomeCount ?? 0,
    expenses: m.expenseCount ?? 0,
  }));

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "clients", label: "Clients", count: data?.clients.length ?? 0 },
    { id: "transactions", label: "Transactions" },
    { id: "activity", label: "Activity log" },
  ];

  const notFound = (detail.error as { status?: number } | undefined)?.status === 404;
  if (!isLoading && notFound) {
    return (
      <ConsoleScope>
        <BackLink href="/dashboard/admin/accountants">Back to accountants</BackLink>
        <EmptyState title="Accountant not found">This accountant may have been removed.</EmptyState>
      </ConsoleScope>
    );
  }

  const joined = accountant?.joinedAt
    ? new Date(accountant.joinedAt).toLocaleDateString("en-AU", { month: "short", year: "numeric" })
    : "—";

  return (
    <ConsoleScope>
      <PageHeader
        crumbs={[{ label: "Accountants", href: "/dashboard/admin/accountants" }, { label: accountant?.name ?? "…" }]}
        title={accountant?.name ?? "Accountant"}
        subtitle={
          accountant
            ? `Accountant · ${accountant.email} · Joined ${joined}${accountant.status === "Pending setup" ? " · Invite sent" : ` · Last active ${lastActiveLabel(accountant.lastActiveAt).toLowerCase()}`}`
            : undefined
        }
      />

      <ReportStatus error={notFound ? undefined : detail.error} onRetry={detail.reload} />

      <KpiGrid>
        <Kpi label="Clients" loading={isLoading} value={accountant ? formatNumber(accountant.clients) : "—"} hint={accountant ? `${accountant.properties} properties · ${accountant.entities} entities` : "assigned"} />
        <Kpi label="Portfolio value" loading={isLoading} value={accountant ? money(accountant.portfolioValue) : "—"} hint="under management" />
        <Kpi
          label="Transactions"
          loading={isLoading}
          value={accountant ? formatNumber(accountant.transactions) : "—"}
          hint={accountant ? `${formatNumber(accountant.pendingReview)} to be reviewed` : undefined}
        />
        <Kpi
          label="Net profit"
          loading={isLoading}
          tone={data && data.performance.net < 0 ? "bad" : "good"}
          value={data ? money(data.performance.net) : "—"}
          hint={data ? `${fyLabel} · reviewed, ex-GST` : undefined}
        />
      </KpiGrid>

      <Tabs label="Accountant sections" value={activeTab} onChange={setActiveTab} items={tabs} />

      {activeTab === "overview" && (
        <Card
          title="Monthly transactions"
          meta={`Reviewed income + expense transactions · ${fyLabel}`}
          actions={
            <Legend
              items={[
                { label: "Income", color: INCOME },
                { label: "Expenses", color: EXPENSE },
              ]}
            />
          }
        >
          {months.length ? (
            <StackedColumns months={months.map((m) => m.label)} income={months.map((m) => m.income)} expenses={months.map((m) => m.expenses)} />
          ) : (
            <EmptyState title={isLoading ? "Loading…" : "No transactions this year"} />
          )}
        </Card>
      )}

      {activeTab === "clients" && (
        <Card flush title="Assigned clients" meta={`${clients.length} clients`}>
          <FilterBar flat>
            <SearchField id="ac-cq" value={clientSearchQuery} onChange={setClientSearchQuery} placeholder="Client name or email" />
          </FilterBar>
          <DataTable<ClientRow>
            caption="Assigned clients"
            loading={isLoading}
            rows={clients}
            rowKey={(c) => c.id}
            pageSize={10}
            initialSort={{ id: "value", direction: "desc" }}
            empty={<EmptyState title={data?.clients.length ? "No clients match this search" : "No clients assigned"} />}
            columns={[
              { id: "name", header: "Client", cell: (c) => <Person name={c.name} sub={c.email} />, sortValue: (c) => c.name },
              { id: "props", header: "Properties", align: "right", cell: (c) => c.properties, sortValue: (c) => c.properties },
              { id: "entities", header: "Entities", align: "right", cell: (c) => c.entities, sortValue: (c) => c.entities },
              { id: "txns", header: "Transactions", align: "right", cell: (c) => formatNumber(c.transactions), sortValue: (c) => c.transactions },
              {
                id: "review",
                header: "To be reviewed",
                align: "right",
                cell: (c) => (c.toReview ? <Badge tone="amber">{formatNumber(c.toReview)}</Badge> : <span className="cpc-muted">—</span>),
                sortValue: (c) => c.toReview,
              },
              { id: "value", header: "Portfolio value", align: "right", cell: (c) => <strong>{money(c.value)}</strong>, sortValue: (c) => c.value },
              {
                id: "net",
                header: "Net profit",
                align: "right",
                cell: (c) => (
                  <strong className="cpc-num" style={{ color: c.net >= 0 ? "#067647" : "#b42318" }}>
                    {money(c.net)}
                  </strong>
                ),
                sortValue: (c) => c.net,
              },
            ]}
          />
        </Card>
      )}

      {activeTab === "transactions" && (
        <Card flush title="Recent transactions" meta={`${transactions.length} transactions`}>
          <FilterBar flat>
            <SelectField
              id="ac-src"
              label="Source"
              value={transactionSourceFilter}
              onChange={setTransactionSourceFilter}
              options={[{ value: "All", label: "All sources" }, ...TX_SOURCES.map((value) => ({ value, label: value }))]}
            />
          </FilterBar>
          <DataTable<ReportTransaction>
            caption="Recent transactions"
            loading={isLoading}
            rows={transactions}
            rowKey={(t) => t.id}
            pageSize={10}
            empty={<EmptyState title="No transactions from this source" />}
            columns={[
              { id: "date", header: "Date", cell: (t) => <span className="cpc-num">{displayDateAU(t.date)}</span>, sortValue: (t) => t.date },
              { id: "client", header: "Client", cell: (t) => <span className="cpc-strong">{t.client}</span>, sortValue: (t) => t.client },
              { id: "property", header: "Property", cell: (t) => <span className="cpc-muted">{t.property || t.entity}</span> },
              { id: "desc", header: "Description", cell: (t) => t.description },
              { id: "cat", header: "Category", cell: (t) => <Badge tone="gray">{t.category}</Badge>, sortValue: (t) => t.category },
              {
                id: "amount",
                header: "Amount",
                align: "right",
                cell: (t) => (
                  <strong className="cpc-num" style={{ color: t.kind === "Income" ? "#067647" : "#b42318" }}>
                    {t.kind === "Income" ? "+" : "-"}
                    {money(t.amount)}
                  </strong>
                ),
                sortValue: (t) => (t.kind === "Income" ? t.amount : -t.amount),
              },
              {
                id: "source",
                header: "Source",
                cell: (t) => <Badge tone={t.source === "Document" ? "blue" : t.source === "Reconciliation" ? "purple" : t.source === "Journal" ? "teal" : "gray"}>{t.source}</Badge>,
                sortValue: (t) => t.source,
              },
            ]}
          />
        </Card>
      )}

      {activeTab === "activity" && (
        <Card flush title="Activity log" meta={`${activities.length} recent actions`}>
          <DataTable<ActivityRow>
            caption="Activity log"
            loading={isLoading}
            rows={activities}
            rowKey={(a) => a.logId}
            pageSize={10}
            empty={<EmptyState title="No activity yet" />}
            columns={[
              {
                id: "time",
                header: "Time",
                cell: (a) => (
                  <span className="cpc-num cpc-small">
                    {new Date(a.at).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </span>
                ),
                sortValue: (a) => a.at,
              },
              { id: "action", header: "Action", cell: (a) => <Badge tone={actionTone(a.eventType)}>{a.action}</Badge> },
              { id: "client", header: "Client", cell: (a) => a.client || "—" },
              { id: "record", header: "Record", cell: (a) => <span className="cpc-muted">{a.record || a.recordId}</span> },
              { id: "detail", header: "Detail", wrap: true, cell: (a) => <ChangeDetail before={a.before} after={a.after} /> },
            ]}
          />
        </Card>
      )}
    </ConsoleScope>
  );
}

/** Income stacked under expenses for each month; the bar's height is the month's total transactions. */
function StackedColumns({ months, income, expenses }: { months: string[]; income: number[]; expenses: number[] }) {
  const totals = months.map((_, i) => (income[i] ?? 0) + (expenses[i] ?? 0));
  const max = Math.max(1, ...totals);
  return (
    <div role="img" aria-label="Income and expense transactions by month" style={{ display: "flex", alignItems: "flex-end", gap: "1.2%", height: "16em", paddingTop: "1.2em" }}>
      {months.map((month, i) => (
        <div key={`${month}-${i}`} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: "0.45em", height: "100%" }}>
          <div
            title={`${month}: ${income[i]} income + ${expenses[i]} expenses = ${totals[i]} transactions`}
            style={{ flex: 1, width: "100%", maxWidth: "3.2em", display: "flex", flexDirection: "column", justifyContent: "flex-end" }}
          >
            <span className="cpc-small cpc-num cpc-muted" style={{ textAlign: "center", marginBottom: "0.3em" }}>
              {totals[i]}
            </span>
            <div style={{ height: `${((expenses[i] ?? 0) / max) * 85}%`, background: EXPENSE, borderRadius: "6px 6px 0 0" }} />
            <div style={{ height: `${((income[i] ?? 0) / max) * 85}%`, background: INCOME, borderRadius: (expenses[i] ?? 0) ? 0 : "6px 6px 0 0" }} />
          </div>
          <span className="cpc-small cpc-muted">{month}</span>
        </div>
      ))}
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import ConsoleScope from "../_components/ConsoleScope";
import { DataTable } from "../../_console/components/DataTable";
import { DateRangeFilter, isoDay, useDateRange } from "../../_console/components/DateRange";
import { ExportMenu } from "../../_console/components/ExportMenu";
import { Badge, BarList, Card, EmptyState, FilterBar, Kpi, KpiGrid, Legend, PageHeader, SearchField, SelectField } from "../../_console/components/ui";
import { formatDate, formatNumber } from "../../_console/lib/format";
import { ACCOUNTANTS, TX_SOURCES, exactMoney, money, reconciledByAccountant, reportData, type ReportTransaction, type TxSource } from "../_lib/reportData";

const SOURCE_TONE: Record<TxSource, "blue" | "purple" | "gray"> = { Bank: "blue", Reconciliation: "purple", Manual: "gray" };
const DOCS_COLOR = "#2f5bd3";
const STATEMENTS_COLOR = "#0f7b6c";

export default function TransactionsReportPage() {
  const { transactions } = reportData();
  const range = useDateRange("fy");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "Income" | "Expense">("all");
  const [source, setSource] = useState<"all" | TxSource>("all");
  const [review, setReview] = useState<"all" | "reviewed" | "to-review">("all");
  const [accountant, setAccountant] = useState("all");

  const from = isoDay(range.range.from);
  const to = isoDay(range.range.to);
  const inRange = useMemo(() => transactions.filter((t) => t.date >= from && t.date <= to), [transactions, from, to]);

  const reviewed = inRange.filter((t) => t.reviewed);
  const toReview = inRange.length - reviewed.length;

  // Category breakdown covers reviewed transactions only.
  const categories = useMemo(() => {
    const totals = new Map<string, { amount: number; count: number; kind: string }>();
    for (const t of reviewed) {
      const row = totals.get(t.category) ?? { amount: 0, count: 0, kind: t.kind };
      row.amount += t.amount;
      row.count += 1;
      totals.set(t.category, row);
    }
    return [...totals.entries()].sort((a, b) => b[1].amount - a[1].amount);
  }, [reviewed]);

  const reconciled = useMemo(() => reconciledByAccountant(range.range.days), [range.range.days]);
  const maxReconciled = Math.max(1, ...reconciled.map((row) => Math.max(row.documents, row.statements)));

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return inRange.filter((t) => {
      if (kind !== "all" && t.kind !== kind) return false;
      if (source !== "all" && t.source !== source) return false;
      if (review === "reviewed" && !t.reviewed) return false;
      if (review === "to-review" && t.reviewed) return false;
      if (accountant !== "all" && t.addedBy !== accountant) return false;
      if (needle && !`${t.client} ${t.property} ${t.category}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [inRange, query, kind, source, review, accountant]);

  const filtersOn = query || kind !== "all" || source !== "all" || review !== "all" || accountant !== "all";

  return (
    <ConsoleScope>
      <PageHeader
        title="Transactions"
        subtitle={`${formatNumber(inRange.length)} transactions · ${range.range.label}`}
        actions={
          <ExportMenu<ReportTransaction>
            build={() => ({
              title: `Transactions · ${range.range.label}`,
              filename: "transactions",
              columns: [
                { header: "Date", value: (t) => t.date },
                { header: "Client", value: (t) => t.client },
                { header: "Property", value: (t) => t.property },
                { header: "Type", value: (t) => t.kind },
                { header: "Category", value: (t) => t.category },
                { header: "Amount", value: (t) => (t.kind === "Expense" ? -t.amount : t.amount) },
                { header: "Added by", value: (t) => t.addedBy },
                { header: "Source", value: (t) => t.source },
                { header: "Review", value: (t) => (t.reviewed ? "Reviewed" : "To be reviewed") },
              ],
              rows: visible,
            })}
          />
        }
      />

      <FilterBar>
        <DateRangeFilter state={range} label="Period" idPrefix="tx" />
      </FilterBar>

      <KpiGrid>
        <Kpi label="Total transactions" value={formatNumber(inRange.length)} hint={range.range.label} />
        <Kpi label="Reviewed" tone="good" value={formatNumber(reviewed.length)} hint={`${inRange.length ? Math.round((reviewed.length / inRange.length) * 100) : 0}% of total`} />
        <Kpi label="To be reviewed" tone={toReview ? "warn" : undefined} value={formatNumber(toReview)} hint="waiting for the accountant" />
      </KpiGrid>

      <div className="cpc-grid-2">
        <Card title="Category breakdown" meta="Reviewed transactions only">
          <BarList
            labelWidth="10em"
            emptyText="No reviewed transactions in this period."
            rows={categories.map(([name, row]) => ({
              key: name,
              label: name,
              value: row.amount,
              color: row.kind === "Income" ? "#039855" : "#d92d20",
              display: (
                <>
                  <strong>{money(row.amount)}</strong> <span>· {formatNumber(row.count)} txns</span>
                </>
              ),
            }))}
          />
        </Card>

        <Card
          title="Reconciled by accountant"
          meta={`Documents and bank statements · highest first · ${range.range.label}`}
          actions={
            <Legend
              items={[
                { label: "Documents", color: DOCS_COLOR },
                { label: "Bank statements", color: STATEMENTS_COLOR },
              ]}
            />
          }
        >
          <div className="cpc-barlist">
            {reconciled.map((row) => (
              <div key={row.name} style={{ display: "grid", gridTemplateColumns: "minmax(0, 9em) minmax(0, 1fr)", gap: "0.85em", alignItems: "center" }}>
                <span className="cpc-strong" style={{ fontSize: "0.93em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {row.name}
                </span>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.35em" }}>
                  {[
                    { value: row.documents, color: DOCS_COLOR, label: "documents" },
                    { value: row.statements, color: STATEMENTS_COLOR, label: "statements" },
                  ].map((bar) => (
                    <div key={bar.label} style={{ display: "flex", alignItems: "center", gap: "0.6em" }}>
                      <div className="cpc-bar">
                        <span style={{ width: `${(bar.value / maxReconciled) * 100}%`, background: bar.color }} />
                      </div>
                      <span className="cpc-small cpc-num" style={{ minWidth: "7.5em", textAlign: "right" }}>
                        <strong>{formatNumber(bar.value)}</strong> <span className="cpc-muted">{bar.label}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card flush title="Recent transactions" meta={`${formatNumber(visible.length)} of ${formatNumber(inRange.length)} in this period`}>
        <div style={{ padding: "0 1.15em" }}>
          <FilterBar
            end={
              filtersOn ? (
                <button
                  type="button"
                  className="cpc-btn cpc-btn-sm"
                  onClick={() => {
                    setQuery("");
                    setKind("all");
                    setSource("all");
                    setReview("all");
                    setAccountant("all");
                  }}
                >
                  Clear filters
                </button>
              ) : null
            }
          >
            <SearchField id="tx-q" value={query} onChange={setQuery} placeholder="Client, property or category" />
            <SelectField id="tx-kind" label="Type" value={kind} onChange={setKind} options={[{ value: "all", label: "All types" }, { value: "Income", label: "Income" }, { value: "Expense", label: "Expense" }]} />
            <SelectField id="tx-source" label="Source" value={source} onChange={setSource} options={[{ value: "all", label: "All sources" }, ...TX_SOURCES.map((value) => ({ value, label: value }))]} />
            <SelectField
              id="tx-review"
              label="Review"
              value={review}
              onChange={setReview}
              options={[
                { value: "all", label: "All" },
                { value: "reviewed", label: "Reviewed" },
                { value: "to-review", label: "To be reviewed" },
              ]}
            />
            <SelectField id="tx-acc" label="Added by" value={accountant} onChange={setAccountant} options={[{ value: "all", label: "All accountants" }, ...ACCOUNTANTS.map((value) => ({ value, label: value }))]} />
          </FilterBar>
        </div>
        <DataTable<ReportTransaction>
          caption="Recent transactions"
          rows={visible}
          rowKey={(t) => t.id}
          pageSize={10}
          initialSort={{ id: "date", direction: "desc" }}
          empty={<EmptyState title="No transactions match these filters" />}
          columns={[
            { id: "date", header: "Date", cell: (t) => <span className="cpc-num">{formatDate(t.date)}</span>, sortValue: (t) => t.date },
            { id: "client", header: "Client", cell: (t) => <span className="cpc-strong">{t.client}</span>, sortValue: (t) => t.client },
            { id: "property", header: "Property", cell: (t) => <span className="cpc-muted">{t.property}</span>, sortValue: (t) => t.property },
            { id: "kind", header: "Type", cell: (t) => <Badge tone={t.kind === "Income" ? "green" : "red"}>{t.kind}</Badge>, sortValue: (t) => t.kind },
            { id: "category", header: "Category", cell: (t) => t.category, sortValue: (t) => t.category },
            {
              id: "amount",
              header: "Amount",
              align: "right",
              cell: (t) => (
                <span className="cpc-num cpc-strong" style={{ color: t.kind === "Income" ? "#067647" : "#b42318" }}>
                  {t.kind === "Income" ? "+" : "-"}
                  {exactMoney(t.amount)}
                </span>
              ),
              sortValue: (t) => (t.kind === "Expense" ? -t.amount : t.amount),
            },
            { id: "by", header: "Added by", cell: (t) => t.addedBy, sortValue: (t) => t.addedBy },
            { id: "source", header: "Source", cell: (t) => <Badge tone={SOURCE_TONE[t.source]}>{t.source}</Badge>, sortValue: (t) => t.source },
            {
              id: "review",
              header: "Review",
              cell: (t) => <Badge tone={t.reviewed ? "green" : "amber"}>{t.reviewed ? "Reviewed" : "To be reviewed"}</Badge>,
              sortValue: (t) => (t.reviewed ? 1 : 0),
            },
          ]}
        />
      </Card>
    </ConsoleScope>
  );
}

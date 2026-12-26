"use client";

import { useState } from "react";
import ConsoleScope from "../_components/ConsoleScope";
import { DataTable } from "../../_console/components/DataTable";
import { DateRangeFilter, isoDay, useDateRange } from "../../_console/components/DateRange";
import { ExportMenu } from "../../_console/components/ExportMenu";
import {
  BarList,
  Card,
  ColumnChart,
  EmptyState,
  FilterBar,
  Kpi,
  KpiGrid,
  Legend,
  PageHeader,
  SearchField,
  SelectField,
} from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";
import { ENTITY_TYPES, money, useAccountants, useOrgResource } from "../_lib/reportData";
import ReportStatus from "../_components/ReportStatus";

type PortfolioResponse = {
  totals: { revenue: number; expenses: number; net: number; portfolioValue: number; clients: number; properties: number; entities: number };
  monthly: { month: string; income: number; expense: number }[];
  categories: { category: string; kind: "Income" | "Expense"; amount: number; count: number }[];
  clients: (ClientRow & { email: string; accountantId: string; net: number })[];
};

type ClientRow = {
  id: string;
  name: string;
  accountant: string;
  entityTypes: string[];
  properties: number;
  value: number;
  revenue: number;
  expenses: number;
};

const INCOME = "#039855";
const EXPENSE = "#d92d20";

export default function PortfolioReportPage() {
  const range = useDateRange("fy");
  const [query, setQuery] = useState("");
  const [accountant, setAccountant] = useState("all");
  const [entityType, setEntityType] = useState("all");

  const from = isoDay(range.range.from);
  const to = isoDay(range.range.to);
  const report = useOrgResource<PortfolioResponse>(`/reports/portfolio?from=${from}&to=${to}`);
  const roster = useAccountants();
  const accountants = [...new Set([...roster.accountants.map((a) => a.name), ...(report.data?.clients ?? []).map((c) => c.accountant).filter(Boolean)])].sort();
  const isLoading = report.isLoading;
  const error = report.error ?? roster.error;
  const reload = () => {
    report.reload();
    roster.reload();
  };

  const revenue = report.data?.totals.revenue ?? 0;
  const expenses = report.data?.totals.expenses ?? 0;
  const portfolioValue = report.data?.totals.portfolioValue ?? 0;
  const propertyCount = report.data?.totals.properties ?? 0;

  // Income and expenses month by month across the selected period.
  const months = (() => {
    const list: { key: string; label: string }[] = [];
    const cursor = new Date(range.range.from.getFullYear(), range.range.from.getMonth(), 1);
    // A financial year always shows all twelve months, July to June.
    const end =
      range.id === "fy" ? new Date(range.range.from.getFullYear() + 1, 5, 1) : new Date(range.range.to.getFullYear(), range.range.to.getMonth(), 1);
    while (cursor <= end && list.length < 24) {
      list.push({
        key: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`,
        label: cursor.toLocaleDateString("en-AU", { month: "short" }),
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return list;
  })();
  const byMonth = new Map((report.data?.monthly ?? []).map((m) => [m.month, m]));
  const monthly = months.map((m) => ({ income: byMonth.get(m.key)?.income ?? 0, expense: byMonth.get(m.key)?.expense ?? 0 }));

  const expenseCategories: [string, number][] = (report.data?.categories ?? [])
    .filter((c) => c.kind === "Expense")
    .map((c) => [c.category, c.amount] as [string, number])
    .sort((x, y) => y[1] - x[1]);

  const rows: ClientRow[] = report.data?.clients ?? [];

  const visible = (() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (accountant !== "all" && row.accountant !== accountant) return false;
      if (entityType !== "all" && !row.entityTypes.includes(entityType)) return false;
      if (needle && !row.name.toLowerCase().includes(needle)) return false;
      return true;
    });
  })();

  return (
    <ConsoleScope>
      <PageHeader
        title="Portfolio report"
        subtitle={`Organisation-wide · ${range.range.label}`}
        actions={
          <ExportMenu<ClientRow>
            build={() => ({
              title: `Portfolio · ${range.range.label}`,
              filename: "portfolio",
              columns: [
                { header: "Client", value: (r) => r.name },
                { header: "Accountant", value: (r) => r.accountant },
                { header: "Entity types", value: (r) => r.entityTypes.join(", ") },
                { header: "Properties", value: (r) => r.properties },
                { header: "Market value", value: (r) => r.value },
                { header: "Revenue", value: (r) => r.revenue },
                { header: "Expenses", value: (r) => r.expenses },
                { header: "Net profit", value: (r) => r.revenue - r.expenses },
              ],
              rows: visible,
            })}
          />
        }
      />

      <ReportStatus error={error} onRetry={reload} />

      <FilterBar>
        <DateRangeFilter state={range} label="Period" idPrefix="pf" />
      </FilterBar>

      <KpiGrid>
        <Kpi loading={isLoading} label="Total portfolio value" value={money(portfolioValue)} hint={`${formatNumber(propertyCount)} properties`} />
        <Kpi loading={isLoading} label="Revenue" value={money(revenue)} hint="Rental and other income" />
        <Kpi loading={isLoading} label="Expenses" value={money(expenses)} hint="All categories" />
        <Kpi loading={isLoading} label="Net profit" tone={revenue - expenses >= 0 ? "good" : "bad"} value={money(revenue - expenses)} hint={range.range.label} />
      </KpiGrid>

      <div className="cpc-grid-2">
        <Card
          title="Monthly profit & loss"
          meta="Reviewed transactions"
          actions={
            <Legend
              items={[
                { label: "Revenue", color: INCOME },
                { label: "Expenses", color: EXPENSE },
              ]}
            />
          }
        >
          <ColumnChart loading={isLoading}
            labels={months.map((m) => m.label)}
            series={[
              { name: "Revenue", color: INCOME, values: monthly.map((m) => m.income) },
              { name: "Expenses", color: EXPENSE, values: monthly.map((m) => m.expense) },
            ]}
          />
        </Card>

        <Card title="Expense breakdown" meta={`Total ${money(expenses)}`}>
          <BarList loading={isLoading}
            labelWidth="9em"
            color={EXPENSE}
            limit={6}
            emptyText="No expenses in this period."
            rows={expenseCategories.map(([name, amount]) => ({ key: name, label: name, value: amount, display: <strong>{money(amount)}</strong> }))}
          />
        </Card>
      </div>

      <Card flush title="Clients by portfolio value" meta={`${formatNumber(visible.length)} of ${formatNumber(rows.length)} clients`}>
        <FilterBar flat>
            <SearchField id="pf-q" value={query} onChange={setQuery} placeholder="Client name" />
            <SelectField
              id="pf-acc"
              label="Accountant"
              value={accountant}
              onChange={setAccountant}
              options={[{ value: "all", label: "All accountants" }, ...accountants.map((value) => ({ value, label: value }))]}
            />
            <SelectField
              id="pf-type"
              label="Entity type"
              value={entityType}
              onChange={setEntityType}
              options={[{ value: "all", label: "All entity types" }, ...ENTITY_TYPES.map((value) => ({ value, label: value }))]}
            />
          </FilterBar>
        <DataTable<ClientRow>
          loading={isLoading}
          caption="Clients by portfolio value"
          rows={visible}
          rowKey={(row) => row.id}
          pageSize={10}
          initialSort={{ id: "value", direction: "desc" }}
          empty={<EmptyState title="No clients match these filters" />}
          columns={[
            { id: "name", header: "Client", cell: (r) => <span className="cpc-strong">{r.name}</span>, sortValue: (r) => r.name },
            { id: "acc", header: "Accountant", cell: (r) => <span className="cpc-muted">{r.accountant}</span>, sortValue: (r) => r.accountant },
            { id: "types", header: "Entity types", wrap: true, cell: (r) => <span className="cpc-small cpc-muted">{r.entityTypes.join(", ")}</span> },
            {
              id: "props",
              header: "Properties",
              align: "right",
              cell: (r) => <span className="cpc-num">{r.properties}</span>,
              sortValue: (r) => r.properties,
            },
            {
              id: "value",
              header: "Market value",
              align: "right",
              cell: (r) => <span className="cpc-num cpc-strong">{money(r.value)}</span>,
              sortValue: (r) => r.value,
            },
            {
              id: "rev",
              header: "Revenue",
              align: "right",
              cell: (r) => <span className="cpc-num">{money(r.revenue)}</span>,
              sortValue: (r) => r.revenue,
            },
            {
              id: "exp",
              header: "Expenses",
              align: "right",
              cell: (r) => <span className="cpc-num">{money(r.expenses)}</span>,
              sortValue: (r) => r.expenses,
            },
            {
              id: "net",
              header: "Net profit",
              align: "right",
              cell: (r) => (
                <span className="cpc-num cpc-strong" style={{ color: r.revenue - r.expenses >= 0 ? "#067647" : "#b42318" }}>
                  {money(r.revenue - r.expenses)}
                </span>
              ),
              sortValue: (r) => r.revenue - r.expenses,
            },
          ]}
        />
      </Card>
    </ConsoleScope>
  );
}

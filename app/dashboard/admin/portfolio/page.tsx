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
import { ACCOUNTANTS, ENTITY_TYPES, money, reportData } from "../_lib/reportData";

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
  const { clients, properties, entities, transactions } = reportData();
  const range = useDateRange("fy");
  const [query, setQuery] = useState("");
  const [accountant, setAccountant] = useState("all");
  const [entityType, setEntityType] = useState("all");

  const from = isoDay(range.range.from);
  const to = isoDay(range.range.to);
  const inRange = transactions.filter((t) => t.date >= from && t.date <= to && t.reviewed);

  const revenue = inRange.filter((t) => t.kind === "Income").reduce((sum, t) => sum + t.amount, 0);
  const expenses = inRange.filter((t) => t.kind === "Expense").reduce((sum, t) => sum + t.amount, 0);
  const portfolioValue = properties.reduce((sum, p) => sum + p.value, 0);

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
  const monthly = months.map((m) => {
    const list = inRange.filter((t) => t.date.startsWith(m.key));
    return {
      income: list.filter((t) => t.kind === "Income").reduce((sum, t) => sum + t.amount, 0),
      expense: list.filter((t) => t.kind === "Expense").reduce((sum, t) => sum + t.amount, 0),
    };
  });

  const expenseCategories = (() => {
    const totals = new Map<string, number>();
    for (const t of inRange) if (t.kind === "Expense") totals.set(t.category, (totals.get(t.category) ?? 0) + t.amount);
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  })();

  const rows: ClientRow[] = clients.map((c) => {
    const own = properties.filter((p) => p.clientId === c.id);
    const txns = inRange.filter((t) => t.clientId === c.id);
    return {
      id: c.id,
      name: c.name,
      accountant: c.accountant,
      entityTypes: [...new Set(entities.filter((e) => e.clientId === c.id).map((e) => e.type))],
      properties: own.length,
      value: own.reduce((sum, p) => sum + p.value, 0),
      revenue: txns.filter((t) => t.kind === "Income").reduce((sum, t) => sum + t.amount, 0),
      expenses: txns.filter((t) => t.kind === "Expense").reduce((sum, t) => sum + t.amount, 0),
    };
  });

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

      <FilterBar>
        <DateRangeFilter state={range} label="Period" idPrefix="pf" />
      </FilterBar>

      <KpiGrid>
        <Kpi label="Total portfolio value" value={money(portfolioValue)} hint={`${formatNumber(properties.length)} properties`} />
        <Kpi label="Revenue" value={money(revenue)} hint="Rental and other income" />
        <Kpi label="Expenses" value={money(expenses)} hint="All categories" />
        <Kpi label="Net profit" tone={revenue - expenses >= 0 ? "good" : "bad"} value={money(revenue - expenses)} hint={range.range.label} />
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
          <ColumnChart
            labels={months.map((m) => m.label)}
            series={[
              { name: "Revenue", color: INCOME, values: monthly.map((m) => m.income) },
              { name: "Expenses", color: EXPENSE, values: monthly.map((m) => m.expense) },
            ]}
          />
        </Card>

        <Card title="Expense breakdown" meta={`Total ${money(expenses)}`}>
          <BarList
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
              options={[{ value: "all", label: "All accountants" }, ...ACCOUNTANTS.map((value) => ({ value, label: value }))]}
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

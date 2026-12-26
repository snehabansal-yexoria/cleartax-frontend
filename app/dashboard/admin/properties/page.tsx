"use client";

import { useState } from "react";
import ConsoleScope from "../_components/ConsoleScope";
import { DataTable } from "../../_console/components/DataTable";
import { ExportMenu } from "../../_console/components/ExportMenu";
import {
  Badge,
  BarList,
  Card,
  EmptyState,
  FilterBar,
  Kpi,
  KpiGrid,
  PageHeader,
  Presets,
  SearchField,
  SelectField,
} from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";
import { PROPERTY_TYPES, exactMoney, money, useReportData, type ReportProperty } from "../_lib/reportData";
import ReportStatus from "../_components/ReportStatus";

type ClientPortfolio = {
  id: string;
  name: string;
  accountant: string;
  properties: number;
  value: number;
  loan: number;
  statuses: [string, number][];
  largest: ReportProperty;
};

const STATUS_TONE: Record<string, "green" | "gray" | "blue" | "amber" | "purple" | "red"> = {
  Rented: "green",
  Vacant: "gray",
  "Self-occupied": "blue",
  "Available for rent": "amber",
  "Under renovation": "purple",
  "Listed for sale": "red",
};

export default function PropertiesReportPage() {
  const { properties, clients, accountants, propertyStatuses, isLoading, error, reload } = useReportData();
  const [chartBy, setChartBy] = useState<"client" | "property">("client");
  const [query, setQuery] = useState("");
  const [client, setClient] = useState("all");
  const [accountant, setAccountant] = useState("all");
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("all");

  const totalValue = properties.reduce((sum, p) => sum + p.value, 0);

  // One row per client: how much property they hold, highest first.
  const byClient: ClientPortfolio[] = clients
    .map((c) => {
      const own = properties.filter((p) => p.clientId === c.id);
      return {
        id: c.id,
        name: c.name,
        accountant: c.accountant,
        properties: own.length,
        value: own.reduce((sum, p) => sum + p.value, 0),
        loan: own.reduce((sum, p) => sum + p.loan, 0),
        statuses: propertyStatuses.map((status) => [status, own.filter((p) => p.status === status).length] as [string, number]).filter(([, n]) => n > 0),
        largest: [...own].sort((a, b) => b.value - a.value)[0],
      };
    })
    .filter((row) => row.properties > 0)
    .sort((a, b) => b.value - a.value);

  const byType = PROPERTY_TYPES.map((t) => {
    const list = properties.filter((p) => p.type === t);
    return { type: t, count: list.length, value: list.reduce((sum, p) => sum + p.value, 0) };
  }).sort((a, b) => b.value - a.value);

  const visible = (() => {
    const needle = query.trim().toLowerCase();
    return properties.filter((p) => {
      if (client !== "all" && p.clientId !== client) return false;
      if (accountant !== "all" && p.accountant !== accountant) return false;
      if (type !== "all" && p.type !== type) return false;
      if (status !== "all" && p.status !== status) return false;
      if (needle && !`${p.address} ${p.suburb} ${p.client} ${p.entity}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  })();

  const filtersOn = query || client !== "all" || accountant !== "all" || type !== "all" || status !== "all";
  const chartRows =
    chartBy === "client"
      ? byClient.map((row) => ({
          key: row.id,
          label: row.name,
          value: row.value,
          display: (
            <>
              <strong>{money(row.value)}</strong> <span>· {row.properties} properties</span>
            </>
          ),
        }))
      : [...properties]
          .sort((a, b) => b.value - a.value)
          .map((p) => ({
            key: p.id,
            label: [p.address, p.suburb].filter(Boolean).join(", "),
            value: p.value,
            display: (
              <>
                <strong>{money(p.value)}</strong> <span>· {p.client}</span>
              </>
            ),
          }));

  return (
    <ConsoleScope>
      <PageHeader
        title="Properties"
        subtitle={`${formatNumber(properties.length)} properties across ${formatNumber(byClient.length)} clients`}
        actions={
          <ExportMenu<ReportProperty>
            build={() => ({
              title: "Properties",
              filename: "properties",
              columns: [
                { header: "Client", value: (p) => p.client },
                { header: "Address", value: (p) => `${p.address}, ${p.suburb} ${p.state}` },
                { header: "Type", value: (p) => p.type },
                { header: "Status", value: (p) => p.status },
                { header: "Entity", value: (p) => p.entity },
                { header: "Accountant", value: (p) => p.accountant },
                { header: "Market value", value: (p) => p.value },
                { header: "Loan", value: (p) => p.loan },
                { header: "Equity", value: (p) => p.value - p.loan },
              ],
              rows: visible,
            })}
          />
        }
      />

      <ReportStatus error={error} onRetry={reload} />

      <KpiGrid>
        <Kpi loading={isLoading}
          label="Total properties"
          value={formatNumber(properties.length)}
          hint={`${formatNumber(properties.filter((p) => p.status === "Rented").length)} rented`}
        />
        <Kpi loading={isLoading}
          label="Total market value"
          value={money(totalValue)}
          hint={`${money(totalValue / Math.max(1, properties.length))} average per property`}
        />
      </KpiGrid>

      <div className="cpc-grid-2">
        <Card
          title="Property portfolio, highest to lowest"
          meta={chartBy === "client" ? "Market value held by each client" : "Market value of each property"}
          actions={
            <Presets
              label="Chart by"
              value={chartBy}
              onChange={setChartBy}
              items={[
                { id: "client", label: "By client" },
                { id: "property", label: "By property" },
              ]}
            />
          }
        >
          <BarList loading={isLoading} labelWidth="12em" limit={8} rows={chartRows} />
        </Card>

        <Card title="By property type">
          <BarList loading={isLoading}
            labelWidth="10.5em"
            color="var(--cpc-navy-2)"
            rows={byType.map((row) => ({
              key: row.type,
              label: row.type,
              value: row.value,
              display: (
                <>
                  <strong>{money(row.value)}</strong> <span>· {row.count}</span>
                </>
              ),
            }))}
          />
        </Card>
      </div>

      <Card flush title="Clients and their properties" meta="Highest portfolio first">
        <DataTable<ClientPortfolio>
          loading={isLoading}
          caption="Clients and their properties"
          rows={byClient}
          rowKey={(row) => row.id}
          pageSize={10}
          initialSort={{ id: "value", direction: "desc" }}
          columns={[
            {
              id: "client",
              header: "Client",
              cell: (row) => (
                <button
                  type="button"
                  className="cpc-link cpc-strong"
                  style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left" }}
                  onClick={() => {
                    setClient(row.id);
                    document.getElementById("all-properties")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  {row.name}
                </button>
              ),
              sortValue: (row) => row.name,
            },
            {
              id: "acc",
              header: "Accountant",
              cell: (row) => <span className="cpc-muted">{row.accountant}</span>,
              sortValue: (row) => row.accountant,
            },
            {
              id: "props",
              header: "Properties",
              align: "right",
              cell: (row) => <span className="cpc-num">{row.properties}</span>,
              sortValue: (row) => row.properties,
            },
            {
              id: "status",
              header: "Status",
              wrap: true,
              cell: (row) => (
                <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.3em" }}>
                  {row.statuses.map(([status, n]) => (
                    <Badge key={status} tone={STATUS_TONE[status] ?? "gray"}>
                      {n} {status.toLowerCase()}
                    </Badge>
                  ))}
                </span>
              ),
            },
            {
              id: "largest",
              header: "Largest property",
              cell: (row) => <span className="cpc-muted">{[row.largest.address, row.largest.suburb].filter(Boolean).join(", ")}</span>,
            },
            {
              id: "loan",
              header: "Loans",
              align: "right",
              cell: (row) => <span className="cpc-num">{money(row.loan)}</span>,
              sortValue: (row) => row.loan,
            },
            {
              id: "value",
              header: "Portfolio value",
              align: "right",
              cell: (row) => <span className="cpc-num cpc-strong">{money(row.value)}</span>,
              sortValue: (row) => row.value,
            },
          ]}
        />
      </Card>

      <Card flush id="all-properties" title="All properties" meta={`${formatNumber(visible.length)} of ${formatNumber(properties.length)} shown`}>
        <FilterBar flat
            end={
              filtersOn ? (
                <button
                  type="button"
                  className="cpc-btn cpc-btn-sm"
                  onClick={() => {
                    setQuery("");
                    setClient("all");
                    setAccountant("all");
                    setType("all");
                    setStatus("all");
                  }}
                >
                  Clear filters
                </button>
              ) : null
            }
          >
            <SearchField id="pr-q" value={query} onChange={setQuery} placeholder="Address, client or entity" />
            <SelectField
              id="pr-client"
              label="Client"
              value={client}
              onChange={setClient}
              options={[{ value: "all", label: "All clients" }, ...byClient.map((row) => ({ value: row.id, label: row.name }))]}
            />
            <SelectField
              id="pr-acc"
              label="Accountant"
              value={accountant}
              onChange={setAccountant}
              options={[{ value: "all", label: "All accountants" }, ...accountants.map((value) => ({ value, label: value }))]}
            />
            <SelectField
              id="pr-type"
              label="Type"
              value={type}
              onChange={setType}
              options={[{ value: "all", label: "All types" }, ...PROPERTY_TYPES.map((value) => ({ value, label: value }))]}
            />
            <SelectField
              id="pr-status"
              label="Status"
              value={status}
              onChange={setStatus}
              options={[{ value: "all", label: "All statuses" }, ...propertyStatuses.map((value) => ({ value, label: value }))]}
            />
          </FilterBar>
        <DataTable<ReportProperty>
          loading={isLoading}
          caption="All properties"
          rows={visible}
          rowKey={(p) => p.id}
          pageSize={10}
          initialSort={{ id: "value", direction: "desc" }}
          empty={<EmptyState title="No properties match these filters" />}
          columns={[
            {
              id: "address",
              header: "Property",
              cell: (p) => (
                <div>
                  <div className="cpc-strong">{p.address}</div>
                  <div className="cpc-person-sub">
                    {p.suburb} {p.state}
                  </div>
                </div>
              ),
              sortValue: (p) => p.address,
            },
            { id: "client", header: "Client", cell: (p) => p.client, sortValue: (p) => p.client },
            { id: "entity", header: "Entity", cell: (p) => <span className="cpc-muted">{p.entity}</span>, sortValue: (p) => p.entity },
            { id: "type", header: "Type", cell: (p) => p.type, sortValue: (p) => p.type },
            {
              id: "status",
              header: "Status",
              cell: (p) => <Badge tone={STATUS_TONE[p.status] ?? "gray"}>{p.status}</Badge>,
              sortValue: (p) => p.status,
            },
            {
              id: "value",
              header: "Market value",
              align: "right",
              cell: (p) => <span className="cpc-num cpc-strong">{exactMoney(p.value)}</span>,
              sortValue: (p) => p.value,
            },
            {
              id: "loan",
              header: "Loan",
              align: "right",
              cell: (p) => <span className="cpc-num">{exactMoney(p.loan)}</span>,
              sortValue: (p) => p.loan,
            },
            {
              id: "equity",
              header: "Equity",
              align: "right",
              cell: (p) => <span className="cpc-num">{exactMoney(p.value - p.loan)}</span>,
              sortValue: (p) => p.value - p.loan,
            },
          ]}
        />
      </Card>
    </ConsoleScope>
  );
}

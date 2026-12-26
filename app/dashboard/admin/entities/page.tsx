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
  SearchField,
  SelectField,
  type Tone,
} from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";
import { ENTITY_TYPES, money, useReportData, type EntityType, type ReportEntity } from "../_lib/reportData";
import ReportStatus from "../_components/ReportStatus";

const TYPE_TONE: Record<EntityType, Tone> = {
  Trust: "purple",
  SMSF: "teal",
  "Company (Pty Ltd)": "amber",
  Individual: "gray",
  Partnership: "green",
};
const TYPE_COLOR: Record<EntityType, string> = {
  Trust: "#6a4fd0",
  SMSF: "#0f7b6c",
  "Company (Pty Ltd)": "#c27a12",
  Individual: "#8a8f9c",
  Partnership: "#3d8a52",
};

export default function EntitiesReportPage() {
  const { entities, clients, accountants, isLoading, error, reload } = useReportData();
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [client, setClient] = useState("all");
  const [accountant, setAccountant] = useState("all");
  const [holdings, setHoldings] = useState<"all" | "none" | "1-2" | "3+">("all");

  const totalValue = entities.reduce((sum, e) => sum + e.value, 0);
  const totalProperties = entities.reduce((sum, e) => sum + e.propertyIds.length, 0);
  const avgProperties = entities.length ? totalProperties / entities.length : 0;

  const byType = ENTITY_TYPES.map((t) => {
    const list = entities.filter((e) => e.type === t);
    return { type: t, count: list.length, value: list.reduce((sum, e) => sum + e.value, 0) };
  })
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);

  const mostProperties = [...entities].filter((e) => e.propertyIds.length > 0).sort((a, b) => b.propertyIds.length - a.propertyIds.length || b.value - a.value);

  const visible = (() => {
    const needle = query.trim().toLowerCase();
    return entities.filter((e) => {
      if (type !== "all" && e.type !== type) return false;
      if (client !== "all" && e.clientId !== client) return false;
      if (accountant !== "all" && e.accountant !== accountant) return false;
      const n = e.propertyIds.length;
      if (holdings === "none" && n !== 0) return false;
      if (holdings === "1-2" && (n < 1 || n > 2)) return false;
      if (holdings === "3+" && n < 3) return false;
      if (needle && !`${e.name} ${e.client}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  })();

  const filtersOn = query || type !== "all" || client !== "all" || accountant !== "all" || holdings !== "all";

  return (
    <ConsoleScope>
      <PageHeader
        title="Entities"
        subtitle={`${formatNumber(entities.length)} entities across ${formatNumber(clients.length)} clients`}
        actions={
          <ExportMenu<ReportEntity>
            build={() => ({
              title: "Entities",
              filename: "entities",
              columns: [
                { header: "Entity", value: (e) => e.name },
                { header: "Type", value: (e) => e.type },
                { header: "Client", value: (e) => e.client },
                { header: "Accountant", value: (e) => e.accountant },
                { header: "Properties", value: (e) => e.propertyIds.length },
                { header: "Portfolio value", value: (e) => e.value },
                { header: "Transactions", value: (e) => e.transactions },
              ],
              rows: visible,
            })}
          />
        }
      />

      <ReportStatus error={error} onRetry={reload} />

      <KpiGrid>
        <Kpi loading={isLoading} label="Total entities" value={formatNumber(entities.length)} hint={`${byType.length} entity types`} />
        <Kpi loading={isLoading} label="Total portfolio value" value={money(totalValue)} hint={`held through ${formatNumber(totalProperties)} properties`} />
        <Kpi loading={isLoading}
          label="Avg properties per entity"
          value={avgProperties.toFixed(1)}
          hint={`${formatNumber(entities.filter((e) => e.propertyIds.length === 0).length)} entities hold none`}
        />
      </KpiGrid>

      <div className="cpc-grid-2">
        <Card title="Entities by type" meta="Number of entities and the value they hold">
          <BarList loading={isLoading}
            labelWidth="10em"
            rows={byType.map((row) => ({
              key: row.type,
              label: row.type,
              value: row.count,
              color: TYPE_COLOR[row.type],
              display: (
                <>
                  <strong>{row.count}</strong> <span>· {money(row.value)}</span>
                </>
              ),
            }))}
          />
        </Card>

        <Card title="Most properties by entity" meta="Highest first">
          <BarList loading={isLoading}
            labelWidth="12em"
            limit={6}
            rows={mostProperties.map((e) => ({
              key: e.id,
              label: e.name,
              value: e.propertyIds.length,
              color: TYPE_COLOR[e.type],
              display: (
                <>
                  <strong>{e.propertyIds.length}</strong> <span>· {money(e.value)}</span>
                </>
              ),
            }))}
          />
        </Card>
      </div>

      <Card flush title="All entities" meta={`${formatNumber(visible.length)} of ${formatNumber(entities.length)} shown`}>
        <FilterBar flat
            end={
              filtersOn ? (
                <button
                  type="button"
                  className="cpc-btn cpc-btn-sm"
                  onClick={() => {
                    setQuery("");
                    setType("all");
                    setClient("all");
                    setAccountant("all");
                    setHoldings("all");
                  }}
                >
                  Clear filters
                </button>
              ) : null
            }
          >
            <SearchField id="en-q" value={query} onChange={setQuery} placeholder="Entity or client" />
            <SelectField
              id="en-type"
              label="Type"
              value={type}
              onChange={setType}
              options={[{ value: "all", label: "All types" }, ...ENTITY_TYPES.map((value) => ({ value, label: value }))]}
            />
            <SelectField
              id="en-client"
              label="Client"
              value={client}
              onChange={setClient}
              options={[{ value: "all", label: "All clients" }, ...clients.map((c) => ({ value: c.id, label: c.name }))]}
            />
            <SelectField
              id="en-acc"
              label="Accountant"
              value={accountant}
              onChange={setAccountant}
              options={[{ value: "all", label: "All accountants" }, ...accountants.map((value) => ({ value, label: value }))]}
            />
            <SelectField
              id="en-props"
              label="Properties"
              value={holdings}
              onChange={setHoldings}
              options={[
                { value: "all", label: "Any" },
                { value: "none", label: "None" },
                { value: "1-2", label: "1–2" },
                { value: "3+", label: "3 or more" },
              ]}
            />
          </FilterBar>
        <DataTable<ReportEntity>
          loading={isLoading}
          caption="All entities"
          rows={visible}
          rowKey={(e) => e.id}
          pageSize={10}
          initialSort={{ id: "value", direction: "desc" }}
          empty={<EmptyState title="No entities match these filters" />}
          columns={[
            { id: "name", header: "Entity", cell: (e) => <span className="cpc-strong">{e.name}</span>, sortValue: (e) => e.name },
            { id: "type", header: "Type", cell: (e) => <Badge tone={TYPE_TONE[e.type]}>{e.type}</Badge>, sortValue: (e) => e.type },
            { id: "client", header: "Client", cell: (e) => e.client, sortValue: (e) => e.client },
            { id: "acc", header: "Accountant", cell: (e) => <span className="cpc-muted">{e.accountant}</span>, sortValue: (e) => e.accountant },
            {
              id: "props",
              header: "Properties",
              align: "right",
              cell: (e) => <span className="cpc-num">{e.propertyIds.length}</span>,
              sortValue: (e) => e.propertyIds.length,
            },
            {
              id: "txns",
              header: "Transactions",
              align: "right",
              cell: (e) => <span className="cpc-num">{formatNumber(e.transactions)}</span>,
              sortValue: (e) => e.transactions,
            },
            {
              id: "value",
              header: "Portfolio value",
              align: "right",
              cell: (e) => <span className="cpc-num cpc-strong">{money(e.value)}</span>,
              sortValue: (e) => e.value,
            },
          ]}
        />
      </Card>
    </ConsoleScope>
  );
}

"use client";

import { useState } from "react";
import { TimingLegend, actionColumns } from "../../_console/components/ActionTiming";
import { DataTable } from "../../_console/components/DataTable";
import { Card, EmptyState, Field, FilterBar, Kpi, KpiGrid, PageHeader, Presets, SearchField, SelectField } from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";
import { formatMs, speedOf, totalMs, type ActionLog } from "../../_console/lib/securityLogs";
import { useActionTiming } from "../../_console/lib/securityLogsData";

type Range = "hour" | "today" | "7d" | "30d";
type Speed = "all" | "slow" | "failed";

export default function ActionTimingPage() {
  const [range, setRange] = useState<Range>("today");
  const [org, setOrg] = useState("all");
  const [action, setAction] = useState("all");
  const [speed, setSpeed] = useState<Speed>("all");
  const [role, setRole] = useState("all");
  const [query, setQuery] = useState("");
  const timing = useActionTiming("super_admin", range);
  const ACTIONS = timing.rows;

  const unique = (pick: (row: ActionLog) => string) => [...new Set(ACTIONS.map(pick))].sort();
  const options = (all: string, values: string[]) => [{ value: "all", label: all }, ...values.map((value) => ({ value, label: value }))];

  const rows = ACTIONS.filter((row) => {
    if (timing.isSample && range === "hour" && row.clickedAt < "10:45") return false;
    if (org !== "all" && row.org !== org) return false;
    if (action !== "all" && row.action !== action) return false;
    if (role !== "all" && row.role !== role) return false;
    if (speed !== "all" && speedOf(row) !== speed) return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${row.who} ${row.org} ${row.api}`.toLowerCase().includes(needle);
  });

  const replied = rows.map(totalMs).filter((ms): ms is number => ms != null);
  const average = replied.length ? Math.round(replied.reduce((a, b) => a + b, 0) / replied.length) : null;
  const slow = rows.filter((row) => speedOf(row) === "slow").length;
  const failed = rows.filter((row) => speedOf(row) === "failed").length;

  return (
    <>
      <PageHeader
        title="Action timing logs"
        subtitle="Every click across all organisations: when it was clicked, when the backend received it and when it replied."
        crumbs={[{ label: "Dashboard", href: "/dashboard/super-admin" }, { label: "Action timing" }]}
      />

      <FilterBar>
        <Field label="Period">
          <Presets
            label="Period"
            value={range}
            onChange={setRange}
            items={[
              { id: "hour", label: "Last hour" },
              { id: "today", label: "Today" },
              { id: "7d", label: "7 days" },
              { id: "30d", label: "30 days" },
            ]}
          />
        </Field>
        <SelectField id="at-org" label="Organisation" value={org} onChange={setOrg} options={options("All organisations", unique((row) => row.org))} />
        <SelectField id="at-action" label="Action" value={action} onChange={setAction} options={options("All actions", unique((row) => row.action))} />
        <SelectField<Speed>
          id="at-speed"
          label="Speed"
          value={speed}
          onChange={setSpeed}
          options={[
            { value: "all", label: "All" },
            { value: "slow", label: "Slow (over 3 s)" },
            { value: "failed", label: "Failed / no response" },
          ]}
        />
        <SelectField id="at-role" label="Role" value={role} onChange={setRole} options={options("All roles", unique((row) => row.role))} />
        <SearchField id="at-q" label="User or API" value={query} onChange={setQuery} placeholder="Name or /api/…" />
      </FilterBar>

      <KpiGrid>
        <Kpi label="Actions" value={formatNumber(rows.length)} hint="In this period" />
        <Kpi label="Average time" value={formatMs(average)} hint="Click to backend reply" />
        <Kpi label="Slow (over 3 s)" tone="warn" value={formatNumber(slow)} hint="Took longer than 3 seconds" />
        <Kpi label="Failed / no response" tone="bad" value={formatNumber(failed)} hint="Error, or no reply in 30 s" />
      </KpiGrid>

      <Card flush title="All actions" meta="Newest first" actions={<TimingLegend />}>
        <DataTable<ActionLog>
          caption="Action timing"
          rows={rows}
          rowKey={(row) => row.id}
          pageSize={15}
          columns={actionColumns({ showOrg: true })}
          empty={
            <EmptyState title={timing.isLoading ? "Loading actions…" : timing.error ? timing.error.message : "No actions match these filters"} />
          }
        />
      </Card>
    </>
  );
}

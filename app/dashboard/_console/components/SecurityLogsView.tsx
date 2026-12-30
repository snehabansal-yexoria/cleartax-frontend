"use client";

import Link from "next/link";
import { useState } from "react";
import { TimingLegend, actionColumns } from "./ActionTiming";
import { OrgSuspendedTag } from "./OrgStatus";
import { DataTable } from "./DataTable";
import { Badge, BarList, Card, EmptyState, Field, FilterBar, Kpi, KpiGrid, PageHeader, Presets, SearchField, SelectField } from "./ui";
import { formatNumber } from "../lib/format";
import { failureReasons, type ActionLog, type SignIn } from "../lib/securityLogs";
import { useActionTiming, useSignIns } from "../lib/securityLogsData";

type Scope = "admin" | "super_admin";
type Range = "today" | "7d" | "30d";
type ResultFilter = "all" | "ok" | "failed";

/** The organisation the admin sample data belongs to. */
const ADMIN_SAMPLE_ORG = "Sunrise Accounting Co.";

function inScope(row: { role: string; org: string }, isSuper: boolean) {
  return isSuper ? row.role === "Admin" : row.org === ADMIN_SAMPLE_ORG;
}

/**
 * Security logs: sign-in attempts, a failure report and click logs.
 * Admin sees everyone in their own organisation; super admin sees admins only,
 * across every organisation.
 */
export function SecurityLogsView({ scope }: { scope: Scope }) {
  const isSuper = scope === "super_admin";
  const [range, setRange] = useState<Range>("7d");
  const [result, setResult] = useState<ResultFilter>("all");
  const [role, setRole] = useState("all");
  const [org, setOrg] = useState("all");
  const [query, setQuery] = useState("");

  const signInData = useSignIns(scope, range);
  const actionData = useActionTiming(scope, range);
  // The backend already scopes real rows; only the sample rows need filtering.
  const signIns = signInData.isSample ? signInData.rows.filter((row) => inScope(row, isSuper)) : signInData.rows;
  const actions = actionData.isSample ? actionData.rows.filter((row) => inScope(row, isSuper)) : actionData.rows;

  const latestDay = signIns[0]?.at.split(",")[0];
  const roles = [...new Set(signIns.map((row) => row.role))].sort();
  const orgs = [...new Set([...signIns, ...actions].map((row) => row.org))].sort();

  const matchesPerson = (row: { who: string; org: string; role: string }) => {
    const needle = query.trim().toLowerCase();
    if (needle && !`${row.who} ${row.org}`.toLowerCase().includes(needle)) return false;
    if (role !== "all" && row.role !== role) return false;
    if (isSuper && org !== "all" && row.org !== org) return false;
    return true;
  };

  const visibleSignIns = signIns.filter((row) => {
    if (signInData.isSample && range === "today" && !row.at.startsWith(`${latestDay},`)) return false;
    if (result === "ok" && !row.ok) return false;
    if (result === "failed" && row.ok) return false;
    return matchesPerson(row);
  });
  const visibleActions = actions.filter(matchesPerson);

  const failed = visibleSignIns.filter((row) => !row.ok).length;
  const share = (n: number) => (visibleSignIns.length ? `${((n / visibleSignIns.length) * 100).toFixed(1)}% of attempts` : "—");
  const reasons = failureReasons(visibleSignIns);

  const signInColumns = [
    { id: "at", header: "Time", cell: (row: SignIn) => <span className="cpc-small cpc-num">{row.at}</span> },
    {
      id: "who",
      header: "Person",
      cell: (row: SignIn) => (
        <div>
          <div className="cpc-person-name">{row.who}</div>
          <div className="cpc-person-sub">
            {isSuper ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5em", flexWrap: "wrap" }}>
                {row.org}
                {row.org !== "—" ? <OrgSuspendedTag orgName={row.org} /> : null}
              </span>
            ) : (
              row.role
            )}
          </div>
        </div>
      ),
      sortValue: (row: SignIn) => row.who,
    },
    {
      id: "result",
      header: "Result",
      cell: (row: SignIn) => (row.ok ? <Badge tone="green">Successful</Badge> : <Badge tone="red">Failed</Badge>),
      sortValue: (row: SignIn) => (row.ok ? 1 : 0),
    },
    { id: "reason", header: "Reason", cell: (row: SignIn) => row.reason ?? "—" },
    { id: "device", header: "Device", cell: (row: SignIn) => row.device },
    { id: "ip", header: "IP address", cell: (row: SignIn) => <span className="cpc-num">{row.ip}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Security logs"
        subtitle={
          isSuper
            ? "Sign-ins, failed attempts and click logs for organisation admins only."
            : "Sign-ins, failed attempts and click logs for everyone in your organisation."
        }
      />

      <FilterBar>
        <Field label="Period">
        <Presets
          label="Period"
          value={range}
          onChange={setRange}
          items={[
            { id: "today", label: "Today" },
            { id: "7d", label: "Last 7 days" },
            { id: "30d", label: "Last 30 days" },
          ]}
        />
        </Field>
        <SelectField<ResultFilter>
          id="sl-result"
          label="Result"
          value={result}
          onChange={setResult}
          options={[
            { value: "all", label: "All results" },
            { value: "ok", label: "Successful" },
            { value: "failed", label: "Failed" },
          ]}
        />
        {isSuper ? (
          <SelectField
            id="sl-org"
            label="Organisation"
            value={org}
            onChange={setOrg}
            options={[{ value: "all", label: "All organisations" }, ...orgs.map((value) => ({ value, label: value }))]}
          />
        ) : (
          <SelectField
            id="sl-role"
            label="Role"
            value={role}
            onChange={setRole}
            options={[{ value: "all", label: "All roles" }, ...roles.map((value) => ({ value, label: value }))]}
          />
        )}
        <SearchField id="sl-q" value={query} onChange={setQuery} placeholder="Name or email" />
      </FilterBar>

      <KpiGrid>
        <Kpi label={isSuper ? "Admin sign-in attempts" : "Sign-in attempts"} value={formatNumber(visibleSignIns.length)} hint="In this period" />
        <Kpi label="Successful" tone="good" value={formatNumber(visibleSignIns.length - failed)} hint={share(visibleSignIns.length - failed)} />
        <Kpi label="Failed sign-ins" tone="bad" value={formatNumber(failed)} hint={share(failed)} />
      </KpiGrid>

      <Card flush title="Login attempts" meta="Every sign-in, successful or not, newest first">
        <DataTable<SignIn>
          caption="Login attempts"
          rows={visibleSignIns}
          rowKey={(row) => row.id}
          pageSize={10}
          columns={signInColumns}
          empty={
            <EmptyState
              title={signInData.isLoading ? "Loading sign-ins…" : signInData.error ? signInData.error.message : "No sign-ins match these filters"}
            />
          }
        />
      </Card>

      <Card title="Failure report" meta="Why sign-ins failed in this period">
        <BarList
          color="#c8432f"
          labelWidth="13em"
          emptyText="No failed sign-ins in this period."
          rows={reasons.map(([label, value]) => ({ key: label, label, value }))}
        />
      </Card>

      <Card
        flush
        title="Click logs"
        meta="When each button was clicked on screen, when the backend received it, and how long it took"
        actions={
          <>
            <TimingLegend />
            {isSuper ? (
              <Link className="cpc-link" href="/dashboard/super-admin/action-timing">
                All actions →
              </Link>
            ) : null}
          </>
        }
      >
        <DataTable<ActionLog>
          caption="Click logs"
          rows={visibleActions}
          rowKey={(row) => row.id}
          pageSize={6}
          pageSizeOptions={[6, 15, 50]}
          columns={actionColumns({ showOrg: isSuper })}
          empty={
            <EmptyState
              title={actionData.isLoading ? "Loading clicks…" : actionData.error ? actionData.error.message : "No clicks match these filters"}
            />
          }
        />
      </Card>
    </>
  );
}

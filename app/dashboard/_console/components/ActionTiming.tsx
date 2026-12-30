"use client";

import Link from "next/link";
import { DataTable, type Column } from "./DataTable";
import { OrgSuspendedTag } from "./OrgStatus";
import { Badge, Card, Legend } from "./ui";
import { NO_RESPONSE_AFTER_MS, formatMs, receivedAt, speedOf, totalMs, type ActionLog } from "../lib/securityLogs";

export const DELAY_COLOR = "#3b5bdb";
export const PROCESSING_COLOR = "#e8892b";
const WAITING_COLOR = "#c9ccda";

export function TimingLegend() {
  return (
    <Legend
      items={[
        { label: "Delay (click → backend)", color: DELAY_COLOR },
        { label: "Backend processing", color: PROCESSING_COLOR },
      ]}
    />
  );
}

/** One bar split into delay and processing; grey where the backend never replied. */
export function TimingBar({ row, width = "10em" }: { row: ActionLog; width?: string }) {
  const total = totalMs(row) ?? NO_RESPONSE_AFTER_MS;
  const delay = (row.delayMs / total) * 100;
  const rest = 100 - delay;
  return (
    <div
      className="cpc-bar"
      style={{ display: "flex", minWidth: width, height: "0.7em" }}
      role="img"
      aria-label={`Delay ${formatMs(row.delayMs)}, processing ${formatMs(row.processingMs)}`}
    >
      <span style={{ width: `${delay}%`, background: DELAY_COLOR, borderRadius: 0 }} />
      <span style={{ width: `${rest}%`, background: row.processingMs == null ? WAITING_COLOR : PROCESSING_COLOR, borderRadius: 0 }} />
    </div>
  );
}

export function ActionResultBadge({ row }: { row: ActionLog }) {
  const speed = speedOf(row);
  if (row.result === "no-response") return <Badge tone="red">No response</Badge>;
  if (row.result === "error") return <Badge tone="red">Error</Badge>;
  return speed === "slow" ? <Badge tone="amber">Slow</Badge> : <Badge tone="green">Success</Badge>;
}

const time = (value: string) => <span className="cpc-small cpc-num">{value}</span>;

/** Columns for the action timing tables. `compact` drops the per-step numbers. */
export function actionColumns({ showOrg, compact }: { showOrg: boolean; compact?: boolean }): Column<ActionLog>[] {
  const columns: Column<ActionLog>[] = [
    { id: "clicked", header: "Clicked at", cell: (row) => time(row.clickedAt), sortValue: (row) => row.clickedAt },
    {
      id: "action",
      header: "Action",
      cell: (row) => (
        <div>
          <div className="cpc-person-name">{row.action}</div>
          <div className="cpc-person-sub">
            {showOrg ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5em", flexWrap: "wrap" }}>
                {row.org}
                {row.org !== "—" ? <OrgSuspendedTag orgName={row.org} /> : null}
              </span>
            ) : (
              row.page
            )}
          </div>
        </div>
      ),
      sortValue: (row) => row.action,
    },
    {
      id: "who",
      header: "User",
      cell: (row) => (
        <div>
          <div>{row.who}</div>
          <div className="cpc-person-sub">{row.role}</div>
        </div>
      ),
      sortValue: (row) => row.who,
    },
  ];
  if (!compact) {
    columns.push({ id: "received", header: "Received at", cell: (row) => time(receivedAt(row)) });
  }
  columns.push({ id: "bar", header: "Where the time went", cell: (row) => <TimingBar row={row} width={compact ? "16em" : "9em"} /> });
  if (!compact) {
    columns.push(
      { id: "delay", header: "Delay", align: "right", cell: (row) => formatMs(row.delayMs), sortValue: (row) => row.delayMs },
      {
        id: "processing",
        header: "Processing",
        align: "right",
        cell: (row) => formatMs(row.processingMs),
        sortValue: (row) => row.processingMs ?? NO_RESPONSE_AFTER_MS,
      },
    );
  }
  columns.push(
    {
      id: "total",
      header: "Total",
      align: "right",
      cell: (row) => <strong>{formatMs(totalMs(row))}</strong>,
      sortValue: (row) => totalMs(row) ?? NO_RESPONSE_AFTER_MS,
    },
    { id: "result", header: "Result", cell: (row) => <ActionResultBadge row={row} />, sortValue: (row) => speedOf(row) },
  );
  return columns;
}

const STEPS = [
  { title: "User clicks", text: "Frontend notes the click time", color: "#2e3270" },
  { title: "Backend receives", text: "Backend notes the receive time", color: DELAY_COLOR },
  { title: "Backend replies", text: "Backend notes the reply time", color: "#a85a16" },
];

/** Super admin dashboard card: the three timing steps, today's numbers and the five slowest actions. */
export function ActionTimingCard({ rows }: { rows: ActionLog[] }) {
  const replied = rows.map(totalMs).filter((ms): ms is number => ms != null);
  const average = replied.length ? Math.round(replied.reduce((a, b) => a + b, 0) / replied.length) : null;
  const slowest = [...rows].sort((a, b) => (totalMs(b) ?? NO_RESPONSE_AFTER_MS) - (totalMs(a) ?? NO_RESPONSE_AFTER_MS)).slice(0, 5);
  const stats = [
    { label: "Actions today", value: String(rows.length) },
    { label: "Average time", value: formatMs(average) },
    { label: "Slow (over 3 s)", value: String(rows.filter((row) => speedOf(row) === "slow").length), color: "#8a520a" },
    { label: "Failed / no response", value: String(rows.filter((row) => speedOf(row) === "failed").length), color: "#a32d24" },
  ];
  return (
    <Card
      title="Action timing · today"
      meta="For every click: when it happened, when the backend received it, and when it replied"
      actions={
        <Link className="cpc-btn cpc-btn-primary" href="/dashboard/super-admin/action-timing">
          See all actions →
        </Link>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "1.3em" }}>
        <ol style={{ listStyle: "none", margin: 0, padding: "1em", borderRadius: "0.9em", background: "#f7f8fc", display: "flex", gap: "1.2em", flexWrap: "wrap" }}>
          {STEPS.map((step, index) => (
            <li key={step.title} style={{ flex: "1 1 13em", display: "flex", gap: "0.7em", alignItems: "flex-start" }}>
              <span
                aria-hidden="true"
                style={{ width: "1.9em", height: "1.9em", borderRadius: "50%", background: step.color, color: "#fff", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" }}
              >
                {index + 1}
              </span>
              <span>
                <strong style={{ display: "block" }}>{step.title}</strong>
                <span className="cpc-small cpc-muted">{step.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 11em), 1fr))", gap: "1em" }}>
          {stats.map((stat) => (
            <div key={stat.label}>
              <span className="cpc-kpi-label">{stat.label}</span>
              <div className="cpc-kpi-value" style={{ color: stat.color }}>
                {stat.value}
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1em", flexWrap: "wrap" }}>
          <h3 className="cpc-card-title" style={{ fontSize: "1em" }}>
            Slowest 5 actions today
          </h3>
          <TimingLegend />
        </div>
        <DataTable<ActionLog>
          caption="Slowest actions today"
          rows={slowest}
          rowKey={(row) => row.id}
          pageSize={5}
          pageSizeOptions={[]}
          columns={actionColumns({ showOrg: true, compact: true })}
        />
        <Link className="cpc-link" href="/dashboard/super-admin/action-timing" style={{ alignSelf: "flex-end" }}>
          See all {rows.length} actions →
        </Link>
      </div>
    </Card>
  );
}

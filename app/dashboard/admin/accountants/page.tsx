"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import ConsoleScope from "../_components/ConsoleScope";
import ReportStatus from "../_components/ReportStatus";
import { DataTable } from "../../_console/components/DataTable";
import { ExportMenu } from "../../_console/components/ExportMenu";
import { Badge, Card, EmptyState, FilterBar, Kpi, KpiGrid, PageHeader, Person, SearchField } from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";
import { lastActiveLabel, money, useAccountants, type ReportAccountant } from "../_lib/reportData";

export default function AccountantsPage() {
  const { accountants, isLoading, error, reload } = useAccountants();
  const [searchQuery, setSearchQuery] = useState("");

  const filteredAccountants = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return accountants;
    return accountants.filter((acc) => acc.name.toLowerCase().includes(needle) || acc.email.toLowerCase().includes(needle));
  }, [accountants, searchQuery]);

  const active = accountants.filter((a) => a.status === "Active");
  const totalPortfolio = accountants.reduce((sum, a) => sum + a.portfolioValue, 0);
  const avgPortfolio = active.length ? totalPortfolio / active.length : null;
  const clientCounts = active.map((a) => a.clients);
  const avgClients = clientCounts.length ? clientCounts.reduce((a, b) => a + b, 0) / clientCounts.length : null;
  const dash = <span className="cpc-muted">—</span>;

  return (
    <ConsoleScope>
      <PageHeader
        title="Accountants"
        subtitle={`${accountants.length} accountants in your organisation`}
        actions={
          <>
            <ExportMenu<ReportAccountant>
              build={() => ({
                title: "Accountants",
                filename: "accountants",
                columns: [
                  { header: "Accountant", value: (a) => a.name },
                  { header: "Email", value: (a) => a.email },
                  { header: "Status", value: (a) => a.status },
                  { header: "Clients", value: (a) => a.clients },
                  { header: "Properties", value: (a) => a.properties },
                  { header: "Entities", value: (a) => a.entities },
                  { header: "Transactions", value: (a) => a.transactions },
                  { header: "To be reviewed", value: (a) => a.pendingReview },
                  { header: "Portfolio value", value: (a) => a.portfolioValue },
                  { header: "Last active", value: (a) => a.lastActiveAt ?? "" },
                ],
                rows: filteredAccountants,
              })}
            />
            <Link href="/dashboard/admin/invite" className="cpc-btn cpc-btn-primary" style={{ color: "#fff", textDecoration: "none" }}>
              + Invite accountant
            </Link>
          </>
        }
      />

      <ReportStatus error={error} onRetry={reload} />

      <KpiGrid>
        <Kpi label="Total accountants" loading={isLoading} value={formatNumber(accountants.length)} hint={`${active.length} active`} />
        <Kpi
          label="Avg clients / accountant"
          loading={isLoading}
          value={avgClients != null ? avgClients.toFixed(1) : "—"}
          hint={clientCounts.length ? `Range ${Math.min(...clientCounts)}–${Math.max(...clientCounts)}` : undefined}
        />
        <Kpi
          label="Avg portfolio value"
          loading={isLoading}
          value={avgPortfolio != null ? money(avgPortfolio) : "—"}
          hint={`per active accountant · ${money(totalPortfolio)} in total`}
        />
      </KpiGrid>

      <Card flush title="All accountants" meta={`${filteredAccountants.length} of ${accountants.length} shown`}>
        <FilterBar flat>
          <SearchField id="acc-q" value={searchQuery} onChange={setSearchQuery} placeholder="Name or email" />
        </FilterBar>
        <DataTable<ReportAccountant>
          caption="All accountants"
          loading={isLoading}
          rows={filteredAccountants}
          rowKey={(a) => a.id}
          pageSize={10}
          initialSort={{ id: "value", direction: "desc" }}
          empty={<EmptyState title={accountants.length ? "No accountants match this search" : "No accountants yet"} />}
          columns={[
            {
              id: "name",
              header: "Accountant",
              cell: (a) => <Person name={a.name} sub={a.email} href={`/dashboard/admin/accountants/${encodeURIComponent(a.id)}`} />,
              sortValue: (a) => a.name,
            },
            { id: "clients", header: "Clients", align: "right", cell: (a) => <strong>{a.clients}</strong>, sortValue: (a) => a.clients },
            { id: "props", header: "Properties", align: "right", cell: (a) => a.properties, sortValue: (a) => a.properties },
            { id: "entities", header: "Entities", align: "right", cell: (a) => a.entities, sortValue: (a) => a.entities },
            { id: "txns", header: "Transactions", align: "right", cell: (a) => formatNumber(a.transactions), sortValue: (a) => a.transactions },
            {
              id: "pending",
              header: "To be reviewed",
              align: "right",
              cell: (a) => (a.pendingReview ? <Badge tone="amber">{formatNumber(a.pendingReview)}</Badge> : dash),
              sortValue: (a) => a.pendingReview,
            },
            { id: "value", header: "Portfolio value", align: "right", cell: (a) => <strong>{money(a.portfolioValue)}</strong>, sortValue: (a) => a.portfolioValue },
            {
              id: "active",
              header: "Last active",
              cell: (a) => {
                if (a.status === "Pending setup") return <Badge tone="gray">Invite sent</Badge>;
                if (a.status === "Inactive") return <Badge tone="red">Inactive</Badge>;
                const label = lastActiveLabel(a.lastActiveAt);
                return <Badge tone={label === "Today" ? "green" : label === "Yesterday" ? "blue" : "amber"}>{label}</Badge>;
              },
              sortValue: (a) => a.lastActiveAt ?? "",
            },
          ]}
        />
      </Card>
    </ConsoleScope>
  );
}

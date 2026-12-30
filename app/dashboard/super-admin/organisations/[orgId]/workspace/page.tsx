"use client";

import Link from "next/link";
import { useState } from "react";
import { OrgStatusBadge, SuspendedOrgBanner } from "../../../../_console/components/OrgStatus";
import { useWorkspaceOrg, workspacePath } from "../../../../_console/components/Workspace";
import { ApiPending, BackLink, Card, Kpi, KpiGrid, Notice, PageHeader, Skeleton } from "../../../../_console/components/ui";
import { formatMoney, formatNumber } from "../../../../_console/lib/format";
import { metricsFor, useOrgMetrics } from "../../../../_console/lib/metricsData";
import { currentAdmin } from "../../../../_console/lib/superAdminData";

const TOTALS = "Needs organisation totals API";

export default function OrganisationWorkspacePage() {
  const { orgId, org, loading } = useWorkspaceOrg();
  const realMetrics = useOrgMetrics(orgId && !orgId.startsWith("sample-") ? orgId : null);
  const [statusMessage, setStatusMessage] = useState("");

  if (!loading && !org) {
    return (
      <>
        <PageHeader title="Organisation" crumbs={[{ label: "Organisations", href: "/dashboard/super-admin/organisations" }, { label: "Not found" }]} />
        <Notice tone="red" title="Organisation not found">It may have been removed, or the link is out of date.</Notice>
      </>
    );
  }

  const metrics = org ? metricsFor(org.id, realMetrics.data) : null;
  const admin = org ? currentAdmin(org) : null;
  const place = [org?.city, org?.state].filter(Boolean).join(" ");
  const value = (n: number | undefined, money = false) => (metrics ? (money ? formatMoney(n) : formatNumber(n)) : "—");
  const hint = (text: string) => (metrics ? text : <ApiPending>{TOTALS}</ApiPending>);

  const areas = [
    { title: "Users & roles", text: "Create, disable, reactivate, assign Admin and other roles", href: workspacePath(orgId, "users") },
    { title: "Data settings & values", text: "Account codes, categories and sub-categories in use here (view only)", href: workspacePath(orgId, "data-settings") },
    { title: "Organisation details", text: "Admin, address and admin history", href: `/dashboard/super-admin/organisations/${encodeURIComponent(orgId)}` },
  ];

  return (
    <>
      <BackLink href="/dashboard/super-admin/organisations">Back to organisations</BackLink>
      <PageHeader
        title={
          org ? (
            <>
              {org.name}
              <OrgStatusBadge status={org.status} inTitle />
            </>
          ) : (
            <Skeleton width="14em" height="1.6em" />
          )
        }
        subtitle={[admin ? `Admin: ${admin.name || admin.email}` : null, place || null].filter(Boolean).join(" · ") || undefined}
      />

      <SuspendedOrgBanner organisation={org} onDone={setStatusMessage} />
      {statusMessage ? <Notice tone="green" title={statusMessage} /> : null}

      <KpiGrid>
        <Kpi label="Equity managed" loading={loading} value={value(metrics?.equity, true)} hint={hint("total portfolio equity")} />
        <Kpi label="Clients" loading={loading} value={value(metrics?.clients)} hint={hint(`+${formatNumber(metrics ? metrics.clients - metrics.clientsByMonth[10] : 0)} this month`)} />
        <Kpi label="Accountants" loading={loading} value={value(metrics?.accountants)} hint={hint(`${metrics?.rms ?? 0} relationship managers`)} />
        <Kpi label="Properties" loading={loading} value={value(metrics?.properties)} hint={hint(`${formatNumber(metrics?.entities)} entities`)} />
        <Kpi label="Documents" loading={loading} value={value(metrics?.documents)} hint={hint("in the vault")} />
      </KpiGrid>

      <div className="cpc-section-label">What you can do here</div>
      <div className="cpc-grid-3">
        {areas.map((area) => (
          <Link key={area.title} href={area.href} style={{ textDecoration: "none", color: "inherit", display: "grid" }}>
            <Card title={area.title}>
              <p className="cpc-muted cpc-small">{area.text}</p>
              <span className="cpc-link" style={{ display: "inline-block", marginTop: "0.8em" }}>
                Open →
              </span>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}

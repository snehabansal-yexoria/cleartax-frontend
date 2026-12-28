"use client";

import { Skeleton } from "boneyard-js/react";
import { useEffect, useMemo, useState } from "react";
import { PortalDashboardSkeleton } from "../../components/PortalSkeletons";
import { getSession } from "@/src/lib/session";
import "./admin.css";
import ExportMenu, { type ExportColumn } from "./_components/ExportMenu";
import TransactionsOverview from "./_components/TransactionsOverview";
import { RANGE_PRESETS, isoDay, resolveRange, type RangeId } from "../_console/components/DateRange";
import { lastActiveLabel, money, useOrgResource, type ReportAccountant } from "./_lib/reportData";

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

type PortfolioResponse = {
  totals: { revenue: number; expenses: number; net: number; portfolioValue: number; clients: number; properties: number; entities: number };
  monthly: { month: string; income: number; expense: number }[];
};

interface SessionWithIdToken {
  getIdToken(): {
    getJwtToken(): string;
  };
}

interface InvitedUser {
  id: string;
  email: string;
  role: string;
  status: string;
  name: string;
  organizationName: string;
  invitedByEmail: string;
  createdAt: string | null;
}

interface InvitedUsersResponse {
  summary: {
    total: number;
    pending: number;
    admins: number;
    accountants: number;
    clients: number;
    organizations: number;
  };
  users: InvitedUser[];
}

interface ToastMessage {
  id: string;
  title: string;
  desc: string;
  type: "success" | "info";
}

export default function AdminPage() {
  const [organizationName, setOrganizationName] = useState("");
  const [invitedUsers, setInvitedUsers] = useState<InvitedUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Real org totals from GET /api/orgs/{orgId}/metrics (platformmetrics).
  // Client account status, from GET /api/orgs/{orgId}/users (the same source
  // the Clients page uses): "invited" = pending invite, "active" = registered.
  const [clientStatusCounts, setClientStatusCounts] = useState<{ active: number; pending: number } | null>(null);
  const [orgTotals, setOrgTotals] = useState<{ properties: number; entities: number; documents: number } | null>(null);

  // Toast System State
  const [toasts] = useState<ToastMessage[]>([]);


  // Date range filter: presets or a custom from/to
  const [rangeId, setRangeId] = useState<RangeId>("fy");
  const [customFrom, setCustomFrom] = useState(() => isoDay(new Date(Date.now() - 30 * 86_400_000)));
  const [customTo, setCustomTo] = useState(() => isoDay(new Date()));
  const [isDateDropdownOpen, setIsDateDropdownOpen] = useState(false);
  const range = useMemo(() => resolveRange(rangeId, customFrom, customTo), [rangeId, customFrom, customTo]);

  // Accountant performance: its own duration, for the up/down arrows
  const [perfRangeId, setPerfRangeId] = useState<RangeId>("3m");
  const [perfFrom, setPerfFrom] = useState(() => isoDay(new Date(Date.now() - 90 * 86_400_000)));
  const [perfTo, setPerfTo] = useState(() => isoDay(new Date()));
  const perfRange = useMemo(() => resolveRange(perfRangeId, perfFrom, perfTo), [perfRangeId, perfFrom, perfTo]);

  // SVG Chart Tooltip State
  const [hoveredMonthIndex, setHoveredMonthIndex] = useState<number | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });

  // Modals & Overlay Drawers State
  const [activeModal, setActiveModal] = useState<"accountant" | null>(null);
  const [selectedAccountant, setSelectedAccountant] = useState<PerfRow | null>(null);

  // Dynamic state computed from API data
  const accountantCount = useMemo(
    () => invitedUsers.filter((user) => user.role === "accountant").length,
    [invitedUsers],
  );

  const clientCount = useMemo(
    () => invitedUsers.filter((user) => user.role === "client").length,
    [invitedUsers],
  );

  useEffect(() => {
    async function loadAdminDashboard() {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;

        if (!session) {
          return;
        }

        const token = session.getIdToken().getJwtToken();

        const [orgRes, invitedRes] = await Promise.all([
          fetch("/api/users/me/organization", {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }),
          fetch("/api/users/me/invited", {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }),
        ]);

        if (orgRes.ok) {
          const data = await orgRes.json();
          setOrganizationName(data.organization?.name || "");
          const orgId = data.organization?.id;
          if (orgId) {
            fetch(`/api/orgs/${encodeURIComponent(orgId)}/metrics`, { headers: { Authorization: `Bearer ${token}` } })
              .then((res) => (res.ok ? res.json() : null))
              .then((metrics) => {
                if (metrics) setOrgTotals({ properties: metrics.properties, entities: metrics.entities, documents: metrics.documents });
              })
              .catch(() => undefined);
            fetch(`/api/orgs/${encodeURIComponent(orgId)}/users`, { headers: { Authorization: `Bearer ${token}` } })
              .then((res) => (res.ok ? res.json() : null))
              .then((body: { items?: { role: string; status: string }[] } | null) => {
                if (!body?.items) return;
                const clients = body.items.filter((u) => u.role === "client");
                setClientStatusCounts({
                  active: clients.filter((u) => u.status === "active").length,
                  pending: clients.filter((u) => u.status === "invited").length,
                });
              })
              .catch(() => undefined);
          }
        }

        if (invitedRes.ok) {
          const data = (await invitedRes.json()) as InvitedUsersResponse;
          setInvitedUsers(data.users || []);
        }
      } catch (error) {
        console.error("Failed to load admin dashboard:", error);
      } finally {
        setIsLoading(false);
      }
    }

    loadAdminDashboard();
  }, []);

  // Figures for the selected period (GET /orgs/{orgId}/reports/portfolio).
  const portfolio = useOrgResource<PortfolioResponse>(`/reports/portfolio?from=${isoDay(range.from)}&to=${isoDay(range.to)}`);
  // The equal-length window immediately before it, for the net profit delta.
  const prevRange = useMemo(() => previousWindow(range.from, range.to), [range.from, range.to]);
  const prevPortfolio = useOrgResource<PortfolioResponse>(`/reports/portfolio?from=${isoDay(prevRange.from)}&to=${isoDay(prevRange.to)}`);
  // The chart always shows the last 12 months.
  const chartWindow = useMemo(() => {
    const now = new Date();
    const list: { key: string; label: string }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      list.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: d.toLocaleDateString("en-AU", { month: "short", year: "2-digit" }) });
    }
    return list;
  }, []);
  const chartReport = useOrgResource<PortfolioResponse>(`/reports/portfolio?from=${chartWindow[0].key}-01&to=${isoDay(new Date())}`);
  const totals = portfolio.data?.totals;
  const activeStats = {
    portfolio: totals ? money(totals.portfolioValue) : "—",
    profit: totals ? money(totals.net) : "—",
    clients: totals?.clients ?? 0,
  };
  const prevNet = prevPortfolio.data?.totals.net;
  const profitDelta = totals && prevNet != null ? pctChange(totals.net, prevNet) : null;
  const chartMonths = chartWindow.map((m) => m.label);
  const byMonth = new Map((chartReport.data?.monthly ?? []).map((m) => [m.month, m]));
  const revenueData = chartWindow.map((m) => byMonth.get(m.key)?.income ?? 0);
  const expensesData = chartWindow.map((m) => byMonth.get(m.key)?.expense ?? 0);
  const netProfitData = chartWindow.map((_, i) => revenueData[i] - expensesData[i]);
  const chartMax = Math.max(1, ...revenueData, ...expensesData, ...netProfitData);
  const gridValues = [0, 1, 2, 3, 4].map((i) => (chartMax * i) / 4);

  // Accountant performance (GET /orgs/{orgId}/accountants).
  // ?from&to add each accountant's figures for this window and the one before.
  const perfPrev = useMemo(() => previousWindow(perfRange.from, perfRange.to), [perfRange.from, perfRange.to]);
  const rosterRes = useOrgResource<{ items: ReportAccountant[]; total: number; orgTransactions?: number }>(
    `/accountants?from=${isoDay(perfRange.from)}&to=${isoDay(perfRange.to)}`,
  );
  const roster = { ...rosterRes, accountants: rosterRes.data?.items ?? [] };
  const perfRows: PerfRow[] = roster.accountants.map((a, i) => {
    const label = lastActiveLabel(a.lastActiveAt);
    return {
      name: a.name || a.email,
      role: a.status === "Active" ? "Accountant" : a.status,
      clients: a.clients,
      value: money(a.portfolioValue),
      txs: a.transactions,
      avatar: (a.name || a.email).split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase(),
      avatarClass: AVATAR_CLASSES[i % AVATAR_CLASSES.length],
      lastActive: label,
      lastActiveClass: label === "Today" ? "today" : label === "Yesterday" ? "yesterday" : "days-ago",
      period: a.period ?? null,
    };
  });
  // Breakdown cards (GET /orgs/{orgId}/reports/entities and /properties).
  const entitiesReport = useOrgResource<{ items: { type: string; clientId: string; value: number }[] }>("/reports/entities?limit=5000");
  const propertiesReport = useOrgResource<{ items: { status: string }[] }>("/reports/properties?limit=5000");
  const entityBreakdown = useMemo(() => {
    const map = new Map<string, { value: number; clients: Set<string> }>();
    for (const e of entitiesReport.data?.items ?? []) {
      const row = map.get(e.type || "Other") ?? { value: 0, clients: new Set<string>() };
      row.value += e.value || 0;
      if (e.clientId) row.clients.add(e.clientId);
      map.set(e.type || "Other", row);
    }
    return [...map].map(([type, r]) => ({ type, value: r.value, clients: r.clients.size })).sort((x, y) => y.value - x.value);
  }, [entitiesReport.data]);
  const entityMax = Math.max(0, ...entityBreakdown.map((r) => r.value));
  const statusBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of propertiesReport.data?.items ?? []) map.set(p.status || "Unknown", (map.get(p.status || "Unknown") ?? 0) + 1);
    return [...map].map(([status, count]) => ({ status, count })).sort((x, y) => y.count - x.count);
  }, [propertiesReport.data]);
  const propertyTotal = propertiesReport.data?.items.length ?? orgTotals?.properties ?? 0;
  // Org-wide total (includes clients with no accountant); falls back to the
  // per-accountant sum against a backend that predates orgTransactions.
  const transactionCount = rosterRes.data?.orgTransactions ?? roster.accountants.reduce((sum, a) => sum + a.transactions, 0);
  // Only registered (Active) accountants; invited-but-not-set-up are excluded.
  const activeAccountants = roster.accountants.filter((a) => a.status === "Active").length;

  const exportColumns: ExportColumn<PerfRow>[] = [
    { header: "Accountant", value: (row) => row.name },
    { header: "Role", value: (row) => row.role },
    { header: "Clients", value: (row) => row.clients },
    { header: `New clients (${perfRange.label})`, value: (row) => perfChange(row).clients ?? "" },
    { header: "Portfolio value", value: (row) => row.value },
    { header: "Transactions input", value: (row) => row.txs },
    { header: `Transactions change % vs previous period`, value: (row) => perfChange(row).txPct ?? "" },
    { header: "Last active", value: (row) => row.lastActive },
  ];

  // Render SVG Chart Columns & Path
  const renderRevenueChart = () => {
    const chartHeight = 200;
    const chartWidth = 620;
    const xStart = 50;
    const yStart = 20;
    const barWidth = 10;
    const spacing = chartWidth / 12;

    const points = netProfitData.map((val, i) => {
      const x = xStart + i * spacing + spacing / 2;
      const y = yStart + chartHeight - (val / chartMax) * chartHeight;
      return `${x},${y}`;
    });
    const linePath = `M ${points.join(" L ")}`;

    return (
      <svg viewBox="0 0 700 260" width="100%" height="260" className="chart-svg-render">
        {/* Horizontal Grid Lines */}
        {gridValues.map((val) => {
          const y = yStart + chartHeight - (val / chartMax) * chartHeight;
          return (
            <g key={val}>
              <line
                x1={xStart}
                y1={y}
                x2={xStart + chartWidth}
                y2={y}
                stroke="#F2F4F7"
                strokeWidth="1"
              />
              <text
                x={xStart - 10}
                y={y + 4}
                textAnchor="end"
                fill="#98A2B3"
                fontSize="11"
                fontWeight="500"
                fontFamily="Inter, sans-serif"
              >
                {money(val)}
              </text>
            </g>
          );
        })}

        {/* Vertical Columns for Revenue & Expenses */}
        {chartMonths.map((month, i) => {
          const xCenter = xStart + i * spacing + spacing / 2;
          const revHeight = (revenueData[i] / chartMax) * chartHeight;
          const expHeight = (expensesData[i] / chartMax) * chartHeight;

          const revY = yStart + chartHeight - revHeight;
          const expY = yStart + chartHeight - expHeight;

          return (
            <g
              key={month}
              className="chart-interactive-group"
              onMouseEnter={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const parentRect = e.currentTarget.ownerDocument.getElementById("revenue-chart-card")?.getBoundingClientRect();
                
                if (parentRect) {
                  setTooltipPos({
                    x: rect.left - parentRect.left + rect.width / 2,
                    y: rect.top - parentRect.top - 10
                  });
                }
                setHoveredMonthIndex(i);
              }}
              onMouseLeave={() => setHoveredMonthIndex(null)}
            >
              {/* Invisible trigger block for easier hovering */}
              <rect
                x={xCenter - spacing / 2}
                y={yStart}
                width={spacing}
                height={chartHeight}
                fill="transparent"
              />
              {/* Revenue Bar */}
              <rect
                x={xCenter - barWidth - 1}
                y={revY}
                width={barWidth}
                height={revHeight}
                fill="#039855"
                rx="2"
              />
              {/* Expenses Bar */}
              <rect
                x={xCenter + 1}
                y={expY}
                width={barWidth}
                height={expHeight}
                fill="#D92D20"
                rx="2"
              />
              {/* Month Text Label */}
              <text
                x={xCenter}
                y={yStart + chartHeight + 20}
                textAnchor="middle"
                fill="#667085"
                fontSize="12"
                fontWeight="500"
                fontFamily="Inter, sans-serif"
              >
                {month}
              </text>
            </g>
          );
        })}

        {/* Net Profit Line Connection */}
        <path
          d={linePath}
          fill="none"
          stroke="#1570EF"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Net Profit Dot Nodes */}
        {points.map((pt, i) => {
          const [x, y] = pt.split(",").map(Number);
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r="5"
              fill="#1570EF"
              stroke="#FFFFFF"
              strokeWidth="2"
            />
          );
        })}
      </svg>
    );
  };

  return (
    <Skeleton
      name="admin-dashboard"
      loading={isLoading}
      fallback={<PortalDashboardSkeleton />}
    >
      <div className="admin-dashboard-container">
        {/* Floating Toast Alerts */}
        <div className="admin-toast-container">
          {toasts.map((toast) => (
            <div key={toast.id} className="admin-toast-bubble">
              <div className={`toast-icon-circle ${toast.type}`}>
                {toast.type === "success" ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="16" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12.01" y2="8" />
                  </svg>
                )}
              </div>
              <div className="toast-content-wrapper">
                <div className="toast-title-text">{toast.title}</div>
                <div className="toast-desc-text">{toast.desc}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Header bar */}
        <header className="admin-dashboard-header">
          <div className="admin-header-title">
            <h1>{greeting()}</h1>
            <p>Here&apos;s how {organizationName || "your organisation"} is performing — {range.label}</p>
          </div>
          <div className="admin-header-actions">
            <div style={{ position: "relative" }}>
              <button
                className="btn-header-action"
                type="button"
                aria-expanded={isDateDropdownOpen}
                onClick={() => setIsDateDropdownOpen(!isDateDropdownOpen)}
              >
                <svg viewBox="0 0 24 24">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                {range.label}
              </button>

              {isDateDropdownOpen && (
                <div className="date-picker-dropdown" style={{ left: "auto", right: 0, minWidth: 260 }}>
                  {RANGE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      className={`dropdown-option ${rangeId === preset.id ? "active" : ""}`}
                      type="button"
                      onClick={() => {
                        setRangeId(preset.id);
                        if (preset.id !== "custom") setIsDateDropdownOpen(false);
                      }}
                    >
                      {preset.id === "custom" ? "Custom range" : preset.label}
                    </button>
                  ))}
                  {rangeId === "custom" && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, padding: "8px 4px 4px", borderTop: "1px solid #f2f4f7", marginTop: 4 }}>
                      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "#475467" }}>
                        From
                        <input
                          type="date"
                          value={customFrom}
                          max={customTo || undefined}
                          onChange={(e) => setCustomFrom(e.target.value)}
                          style={{ border: "1px solid #d0d5dd", borderRadius: 8, height: 36, padding: "0 8px", fontSize: 13 }}
                        />
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "#475467" }}>
                        To
                        <input
                          type="date"
                          value={customTo}
                          min={customFrom || undefined}
                          max={isoDay(new Date())}
                          onChange={(e) => setCustomTo(e.target.value)}
                          style={{ border: "1px solid #d0d5dd", borderRadius: 8, height: 36, padding: "0 8px", fontSize: 13 }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn-header-action"
                        style={{ gridColumn: "1 / -1", justifyContent: "center", backgroundColor: "#1570EF", color: "#fff", borderColor: "#1570EF" }}
                        onClick={() => setIsDateDropdownOpen(false)}
                      >
                        Apply
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <ExportMenu<PerfRow>
              filename={`ClearPortfolio_dashboard_${isoDay(range.from)}_${isoDay(range.to)}`}
              label="Export report"
              columns={exportColumns}
              visibleRows={perfRows}
            />
          </div>
        </header>

        {/* Stats 4-column overview */}
        <section className="admin-stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <article className="admin-stat-card">
            <h3 className="stat-card-kicker">TOTAL PORTFOLIO VALUE</h3>
            <strong className="stat-card-value">{activeStats.portfolio}</strong>
            <p className="stat-card-trend">
              <span className="trend-period">Current estimated market value</span>
            </p>
          </article>

          <article className="admin-stat-card">
            <h3 className="stat-card-kicker">NET PROFIT</h3>
            <strong className="stat-card-value" style={totals && totals.net < 0 ? { color: "#d92d20" } : undefined}>{activeStats.profit}</strong>
            <p className="stat-card-trend">
              {profitDelta == null ? (
                <span className="trend-period">{prevPortfolio.isLoading ? "Loading previous period…" : "No previous-period figure"}</span>
              ) : (
                <>
                  <DeltaBadge value={profitDelta} />
                  <span className="trend-period">vs previous {range.days} days</span>
                </>
              )}
            </p>
          </article>

          <article className="admin-stat-card">
            <h3 className="stat-card-kicker">ACTIVE CLIENTS</h3>
            <strong className="stat-card-value">{clientStatusCounts ? clientStatusCounts.active : "—"}</strong>
            {clientStatusCounts && (
              <p className="stat-card-trend">
                <span className="trend-period">{clientStatusCounts.active} active · {clientStatusCounts.pending} pending invite</span>
              </p>
            )}
          </article>

        </section>

        {/* Transactions by type, time and GST; loads Today first */}
        <TransactionsOverview />

        {/* Charts & Snapshot 2-column section */}
        <section className="admin-two-col-grid">
          {/* Revenue Card */}
          <article className="admin-dashboard-card" id="revenue-chart-card">
            <div className="card-header-with-actions">
              <div className="card-title-group">
                <h2>Revenue vs expenses</h2>
                <p className="card-header-kicker">Monthly · AUD · last 12 months</p>
              </div>
              <div className="chart-legend-container">
                <div className="legend-item">
                  <span className="legend-color revenue" />
                  Revenue
                </div>
                <div className="legend-item">
                  <span className="legend-color expenses" />
                  Expenses
                </div>
                <div className="legend-item">
                  <span className="legend-color net-profit" />
                  Net profit
                </div>
              </div>
            </div>
            
            <div className="chart-svg-wrapper">
              {renderRevenueChart()}

              {/* Float Hover Tooltip bubble */}
              {hoveredMonthIndex !== null && (
                <div
                  className="chart-tooltip-bubble"
                  style={{
                    left: `${tooltipPos.x}px`,
                    top: `${tooltipPos.y}px`
                  }}
                >
                  <div className="chart-tooltip-month">{chartMonths[hoveredMonthIndex]}</div>
                  <div className="chart-tooltip-row">
                    <span><span className="chart-tooltip-dot" style={{ backgroundColor: "#039855" }} />Revenue:</span>
                    <strong>{money(revenueData[hoveredMonthIndex])}</strong>
                  </div>
                  <div className="chart-tooltip-row">
                    <span><span className="chart-tooltip-dot" style={{ backgroundColor: "#D92D20" }} />Expenses:</span>
                    <strong>{money(expensesData[hoveredMonthIndex])}</strong>
                  </div>
                  <div className="chart-tooltip-row">
                    <span><span className="chart-tooltip-dot" style={{ backgroundColor: "#1570EF" }} />Net Profit:</span>
                    <strong>{money(netProfitData[hoveredMonthIndex])}</strong>
                  </div>
                </div>
              )}
            </div>
          </article>

          {/* Org Snapshot Card */}
          <article className="admin-dashboard-card">
            <div className="card-header-with-actions">
              <div className="card-title-group">
                <h2>Org snapshot</h2>
              </div>
            </div>
            <div className="snapshot-list">
              <div className="snapshot-row">
                <span className="snapshot-label">Accountants</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{roster.data ? activeAccountants : accountantCount}</span>
                  <span className="snapshot-subtext">active</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Clients</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{clientStatusCounts ? clientStatusCounts.active : activeStats.clients || clientCount}</span>
                  <span className="snapshot-subtext">registered</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Properties</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{orgTotals ? orgTotals.properties.toLocaleString() : "—"}</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Entities</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{orgTotals ? orgTotals.entities.toLocaleString() : "—"}</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Transactions</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{transactionCount.toLocaleString("en-AU")}</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Documents</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{orgTotals ? orgTotals.documents.toLocaleString() : "—"}</span>
                </div>
              </div>
            </div>
          </article>
        </section>

        {/* Entity Progress & Property Status 2-column section */}
        <section className="admin-two-col-grid">
          {/* Portfolio by Entity Card */}
          <article className="admin-dashboard-card">
            <div className="card-header-with-actions">
              <div className="card-title-group">
                <h2>Portfolio by entity type</h2>
                <p className="card-header-kicker">{activeStats.portfolio} total</p>
              </div>
            </div>
            <div className="portfolio-entity-list">
              {entityBreakdown.length === 0 && <p className="card-header-kicker">No entities yet</p>}
              {entityBreakdown.map((row, i) => (
                <div className="portfolio-entity-item" key={row.type}>
                  <div className="portfolio-entity-label-row">
                    <span className="entity-label-name">{row.type}</span>
                    <span className="entity-label-value">{money(row.value)} · <span className="entity-label-clients">{row.clients} clients</span></span>
                  </div>
                  <div className="progress-bar-container">
                    <div className={`progress-bar-fill ${ENTITY_FILLS[i % ENTITY_FILLS.length]}`} style={{ width: `${entityMax ? Math.max(2, (row.value / entityMax) * 100) : 0}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </article>

          {/* Property Status Card */}
          <article className="admin-dashboard-card">
            <div className="card-header-with-actions">
              <div className="card-title-group">
                <h2>Property portfolio status</h2>
                <p className="card-header-kicker">{propertyTotal.toLocaleString("en-AU")} properties</p>
              </div>
            </div>
            <div className="property-status-list">
              {statusBreakdown.length === 0 && <p className="card-header-kicker">No properties yet</p>}
              {statusBreakdown.map((row, i) => (
                <div className="property-status-item" key={row.status}>
                  <div className="property-status-left">
                    <span className={`status-dot-indicator ${STATUS_DOTS[i % STATUS_DOTS.length]}`} />
                    {row.status}
                  </div>
                  <div className="property-status-right">
                    {row.count}<span className="property-status-pct">{propertyTotal ? Math.round((row.count / propertyTotal) * 100) : 0}%</span>
                  </div>
                </div>
              ))}
            </div>
          </article>
        </section>

        {/* Accountant Performance Section */}
        <section className="performance-section">
          <div className="performance-header" style={{ flexWrap: "wrap", gap: 12 }}>
            <div>
              <h2>Accountant performance</h2>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "#667085" }}>
                Arrows compare {perfRange.label} with the {perfPrev.days} days before it · new clients joined and transactions added in the period
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div role="group" aria-label="Duration" style={{ display: "inline-flex", border: "1px solid #d0d5dd", borderRadius: 8, overflow: "hidden" }}>
                {RANGE_PRESETS.map((preset, index) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setPerfRangeId(preset.id)}
                    aria-pressed={perfRangeId === preset.id}
                    style={{
                      height: 36,
                      padding: "0 14px",
                      fontSize: 13,
                      fontWeight: 600,
                      border: "none",
                      borderLeft: index ? "1px solid #d0d5dd" : "none",
                      background: perfRangeId === preset.id ? "#eff8ff" : "#fff",
                      color: perfRangeId === preset.id ? "#1570ef" : "#344054",
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              {perfRangeId === "custom" && (
                <>
                  <input
                    type="date"
                    aria-label="From"
                    value={perfFrom}
                    max={perfTo || undefined}
                    onChange={(e) => setPerfFrom(e.target.value)}
                    style={{ border: "1px solid #d0d5dd", borderRadius: 8, height: 36, padding: "0 8px", fontSize: 13 }}
                  />
                  <span style={{ color: "#98a2b3", fontSize: 13 }}>to</span>
                  <input
                    type="date"
                    aria-label="To"
                    value={perfTo}
                    min={perfFrom || undefined}
                    max={isoDay(new Date())}
                    onChange={(e) => setPerfTo(e.target.value)}
                    style={{ border: "1px solid #d0d5dd", borderRadius: 8, height: 36, padding: "0 8px", fontSize: 13 }}
                  />
                </>
              )}
            </div>
          </div>
          <div className="performance-table-wrapper">
            <table className="performance-table">
              <thead>
                <tr>
                  <th>ACCOUNTANT</th>
                  <th>CLIENTS</th>
                  <th>PORTFOLIO VALUE</th>
                  <th>TRANSACTIONS INPUT</th>
                  <th>LAST ACTIVE</th>
                </tr>
              </thead>
              <tbody>
                {perfRows.map((row) => {
                  const change = perfChange(row);
                  return (
                    <tr
                      key={row.name}
                      onClick={() => {
                        setSelectedAccountant(row);
                        setActiveModal("accountant");
                      }}
                    >
                      <td>
                        <div className="table-accountant-profile">
                          <div className={`profile-avatar-circle ${row.avatarClass}`}>{row.avatar}</div>
                          <div className="profile-details">
                            <span className="profile-name">{row.name}</span>
                            <span className="profile-role">{row.role}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="table-text-bold">{row.clients}</span> <TrendArrow value={change.clients} />
                      </td>
                      <td><span className="table-text-bold">{row.value}</span></td>
                      <td>
                        <span>{row.txs.toLocaleString("en-AU")}</span> <TrendArrow value={change.txPct} suffix="%" />
                      </td>
                      <td>
                        <span className={`badge-last-active ${row.lastActiveClass}`}>{row.lastActive}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* ------------------- MODALS & DRAWERS DEFINITIONS ------------------- */}

        {/* 4. Accountant work profile row-click modal */}
        {activeModal === "accountant" && selectedAccountant && (
          <div className="admin-modal-overlay" onClick={() => setActiveModal(null)}>
            <div className="admin-modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="admin-modal-header">
                <h3>Accountant Profile View</h3>
                <button className="admin-modal-close-btn" onClick={() => setActiveModal(null)}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
              <div className="admin-modal-body">
                <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                  <div className={`profile-avatar-circle ${selectedAccountant.avatarClass}`} style={{ width: "60px", height: "60px", fontSize: "20px" }}>
                    {selectedAccountant.avatar}
                  </div>
                  <div>
                    <h4 style={{ margin: "0 0 4px 0", fontSize: "18px", fontWeight: "700" }}>{selectedAccountant.name}</h4>
                    <p style={{ margin: 0, color: "#667085", fontSize: "13px" }}>{selectedAccountant.role}</p>
                  </div>
                </div>

                <div className="modal-stat-group" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  <div className="modal-stat-item">
                    <span className="modal-stat-label">Assigned Clients</span>
                    <span className="modal-stat-value">{selectedAccountant.clients} clients</span>
                  </div>
                  <div className="modal-stat-item">
                    <span className="modal-stat-label">Portfolio Value</span>
                    <span className="modal-stat-value">{selectedAccountant.value}</span>
                  </div>
                </div>

                <div>
                  <h4 style={{ margin: "0 0 8px 0", fontSize: "13px", fontWeight: "700", color: "#475467" }}>WORKLOAD METRICS</h4>
                  <table style={{ width: "100%", fontSize: "13px", borderCollapse: "collapse", color: "#475467" }}>
                    <tbody>
                      <tr style={{ borderBottom: "1px solid #F2F4F7" }}>
                        <td style={{ padding: "8px 0" }}>Transactions input:</td>
                        <td style={{ padding: "8px 0", fontWeight: "700", textAlign: "right" }}>{selectedAccountant.txs.toLocaleString("en-AU")}</td>
                      </tr>
                      <tr>
                        <td style={{ padding: "8px 0" }}>Last active:</td>
                        <td style={{ padding: "8px 0", fontWeight: "700", textAlign: "right" }}>{selectedAccountant.lastActive}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="admin-modal-footer">
                <button className="btn-alert-action" onClick={() => setActiveModal(null)}>Close</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Skeleton>
  );
}

type PerfRow = {
  name: string;
  role: string;
  clients: number;
  value: string;
  txs: number;
  avatar: string;
  avatarClass: string;
  lastActive: string;
  lastActiveClass: string;
  /** This window vs the one before it (GET /accountants?from&to). */
  period: ReportAccountant["period"] | null;
};

const ENTITY_FILLS = ["progress-fill-purple", "progress-fill-blue", "progress-fill-teal", "progress-fill-lightblue", "progress-fill-gray"];
const STATUS_DOTS = ["status-dot-green", "status-dot-gray", "status-dot-blue", "status-dot-yellow", "status-dot-orange", "status-dot-red"];
const AVATAR_CLASSES = ["avatar-blue", "avatar-teal", "avatar-purple", "avatar-orange"];

/** The equal-length window that ends the day before `from`. */
function previousWindow(from: Date, to: Date) {
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1);
  const prevTo = new Date(from);
  prevTo.setDate(prevTo.getDate() - 1);
  const prevFrom = new Date(prevTo);
  prevFrom.setDate(prevFrom.getDate() - (days - 1));
  return { from: prevFrom, to: prevTo, days };
}

/** % change from `prev` to `cur`; null when the previous figure is 0. */
function pctChange(cur: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10;
}

/** New clients in the window, and % change in transactions vs the previous window. */
function perfChange(row: PerfRow): { clients: number | null; txPct: number | null } {
  const p = row.period;
  if (!p) return { clients: null, txPct: null };
  return { clients: p.newClients, txPct: pctChange(p.transactions, p.prevTransactions) };
}

/** Coloured by sign: green up, red down, grey flat. */
function DeltaBadge({ value }: { value: number }) {
  if (!value) return <span className="trend-neutral">– 0%</span>;
  const up = value > 0;
  return (
    <span className={up ? "trend-positive" : "trend-negative"}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
        {up ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
      </svg>
      {Math.abs(value)}%
    </span>
  );
}

/** Green up arrow or red down arrow with the change. */
function TrendArrow({ value, suffix = "" }: { value: number | null; suffix?: string }) {
  if (value == null) return null;
  if (!value) {
    return <span style={{ marginLeft: 6, fontSize: 12, fontWeight: 600, color: "#98a2b3" }}>– 0{suffix}</span>;
  }
  const up = value > 0;
  return (
    <span
      style={{ marginLeft: 6, fontSize: 12, fontWeight: 700, color: up ? "#067647" : "#b42318", display: "inline-flex", alignItems: "center", gap: 2, whiteSpace: "nowrap" }}
      aria-label={`${up ? "Up" : "Down"} ${Math.abs(value)}${suffix}`}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {up ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
      </svg>
      {Math.abs(value)}
      {suffix}
    </span>
  );
}

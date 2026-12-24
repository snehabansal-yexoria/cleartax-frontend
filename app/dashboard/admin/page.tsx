"use client";

import { Skeleton } from "boneyard-js/react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PortalDashboardSkeleton } from "../../components/PortalSkeletons";
import { getSession } from "@/src/lib/session";
import "./admin.css";
import ExportMenu, { type ExportColumn } from "./_components/ExportMenu";
import TransactionsOverview from "./_components/TransactionsOverview";
import { RANGE_PRESETS, isoDay, resolveRange, type RangeId } from "../_console/components/DateRange";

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
  const [orgTotals, setOrgTotals] = useState<{ properties: number; entities: number; documents: number } | null>(null);

  // Toast System State
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = (title: string, desc: string, type: "success" | "info" = "success") => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((current) => [...current, { id, title, desc, type }]);
    setTimeout(() => {
      setToasts((current) => current.filter((t) => t.id !== id));
    }, 4000);
  };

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

  // Figures for the selected period. Portfolio value and clients are as at today;
  // profit covers the period. Sample figures until the reporting API exists.
  const periodShare = Math.min(1, range.days / 365);
  const activeStats = {
    portfolio: "$94.2M",
    profit: `$${(2.7 * Math.max(periodShare, 0.04)).toFixed(1)}M`,
    clients: 84,
    factor: 1,
  };
  // Revenue vs Expenses SVG Chart Data (base year figures)
  const chartMonths = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"];
  const baseRevenue = [440, 390, 340, 500, 480, 420, 280, 480, 610, 630, 690, 660];
  const baseExpenses = [280, 250, 210, 310, 300, 280, 190, 300, 380, 410, 440, 450];
  const baseNetProfit = [160, 140, 130, 190, 180, 140, 90, 180, 230, 220, 250, 210];

  // Adjust values based on the month factor
  const revenueData = baseRevenue.map((val) => Math.round(val * activeStats.factor));
  const expensesData = baseExpenses.map((val) => Math.round(val * activeStats.factor));
  const netProfitData = baseNetProfit.map((val) => Math.round(val * activeStats.factor));

  const exportColumns: ExportColumn<PerfRow>[] = [
    { header: "Accountant", value: (row) => row.name },
    { header: "Role", value: (row) => row.role },
    { header: "Clients", value: (row) => row.clients },
    { header: `Clients change (${perfRange.label})`, value: (row) => perfChange(row, perfRange.days).clients },
    { header: "Portfolio value", value: (row) => row.value },
    { header: "Transactions input", value: (row) => row.txs },
    { header: `Transactions change % (${perfRange.label})`, value: (row) => perfChange(row, perfRange.days).txPct },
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
      const y = yStart + chartHeight - (val / 700) * chartHeight;
      return `${x},${y}`;
    });
    const linePath = `M ${points.join(" L ")}`;

    return (
      <svg viewBox="0 0 700 260" width="100%" height="260" className="chart-svg-render">
        {/* Horizontal Grid Lines */}
        {[0, 100, 200, 300, 400, 500, 600, 700].map((val) => {
          const y = yStart + chartHeight - (val / 700) * chartHeight;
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
                ${val}K
              </text>
            </g>
          );
        })}

        {/* Vertical Columns for Revenue & Expenses */}
        {chartMonths.map((month, i) => {
          const xCenter = xStart + i * spacing + spacing / 2;
          const revHeight = (revenueData[i] / 700) * chartHeight;
          const expHeight = (expensesData[i] / 700) * chartHeight;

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
            <h1>Good morning</h1>
            <p>Here's how {organizationName || "Sunrise Accounting Co."} is performing — {range.label}</p>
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
              visibleRows={PERF_ROWS}
            />
          </div>
        </header>

        {/* Stats 4-column overview */}
        <section className="admin-stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <article className="admin-stat-card">
            <h3 className="stat-card-kicker">TOTAL PORTFOLIO VALUE</h3>
            <strong className="stat-card-value">{activeStats.portfolio}</strong>
            <p className="stat-card-trend">
              <span className="trend-positive">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="18 15 12 9 6 15" />
                </svg>
                3.1%
              </span>
              <span className="trend-period">vs last quarter</span>
            </p>
          </article>

          <article className="admin-stat-card">
            <h3 className="stat-card-kicker">NET PROFIT</h3>
            <strong className="stat-card-value">{activeStats.profit}</strong>
            <p className="stat-card-trend">
              <span className="trend-positive">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="18 15 12 9 6 15" />
                </svg>
                12.4%
              </span>
              <span className="trend-period">vs previous period</span>
            </p>
          </article>

          <article className="admin-stat-card">
            <h3 className="stat-card-kicker">ACTIVE CLIENTS</h3>
            <strong className="stat-card-value">{clientCount || activeStats.clients}</strong>
            <p className="stat-card-trend">
              <span className="trend-positive">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="18 15 12 9 6 15" />
                </svg>
                +6
              </span>
              <span className="trend-period">this month</span>
            </p>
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
                <p className="card-header-kicker">Monthly · AUD $K · last 12 months</p>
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
                  <div className="chart-tooltip-month">{chartMonths[hoveredMonthIndex]} 2025-26</div>
                  <div className="chart-tooltip-row">
                    <span><span className="chart-tooltip-dot" style={{ backgroundColor: "#039855" }} />Revenue:</span>
                    <strong>${revenueData[hoveredMonthIndex]}K</strong>
                  </div>
                  <div className="chart-tooltip-row">
                    <span><span className="chart-tooltip-dot" style={{ backgroundColor: "#D92D20" }} />Expenses:</span>
                    <strong>${expensesData[hoveredMonthIndex]}K</strong>
                  </div>
                  <div className="chart-tooltip-row">
                    <span><span className="chart-tooltip-dot" style={{ backgroundColor: "#1570EF" }} />Net Profit:</span>
                    <strong>${netProfitData[hoveredMonthIndex]}K</strong>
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
                  <span className="snapshot-count">{accountantCount || 12}</span>
                  <span className="snapshot-subtext">active</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Clients</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{clientCount || 84}</span>
                  <span className="snapshot-subtext">registered</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Properties</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{orgTotals ? orgTotals.properties.toLocaleString() : "218"}</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Entities</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{orgTotals ? orgTotals.entities.toLocaleString() : "143"}</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Transactions</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">4,821</span>
                </div>
              </div>
              <div className="snapshot-row">
                <span className="snapshot-label">Documents</span>
                <div className="snapshot-value-group">
                  <span className="snapshot-count">{orgTotals ? orgTotals.documents.toLocaleString() : "1,094"}</span>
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
                <p className="card-header-kicker">$94.2M total</p>
              </div>
            </div>
            <div className="portfolio-entity-list">
              <div className="portfolio-entity-item">
                <div className="portfolio-entity-label-row">
                  <span className="entity-label-name">Discretionary trust</span>
                  <span className="entity-label-value">$32.4M · <span className="entity-label-clients">38 clients</span></span>
                </div>
                <div className="progress-bar-container">
                  <div className="progress-bar-fill progress-fill-purple" style={{ width: "80%" }} />
                </div>
              </div>

              <div className="portfolio-entity-item">
                <div className="portfolio-entity-label-row">
                  <span className="entity-label-name">Individual</span>
                  <span className="entity-label-value">$21.8M · <span className="entity-label-clients">26 clients</span></span>
                </div>
                <div className="progress-bar-container">
                  <div className="progress-bar-fill progress-fill-blue" style={{ width: "54%" }} />
                </div>
              </div>

              <div className="portfolio-entity-item">
                <div className="portfolio-entity-label-row">
                  <span className="entity-label-name">SMSF</span>
                  <span className="entity-label-value">$19.6M · <span className="entity-label-clients">18 clients</span></span>
                </div>
                <div className="progress-bar-container">
                  <div className="progress-bar-fill progress-fill-teal" style={{ width: "48%" }} />
                </div>
              </div>

              <div className="portfolio-entity-item">
                <div className="portfolio-entity-label-row">
                  <span className="entity-label-name">Company (Pty Ltd)</span>
                  <span className="entity-label-value">$11.2M · <span className="entity-label-clients">14 clients</span></span>
                </div>
                <div className="progress-bar-container">
                  <div className="progress-bar-fill progress-fill-lightblue" style={{ width: "28%" }} />
                </div>
              </div>

              <div className="portfolio-entity-item">
                <div className="portfolio-entity-label-row">
                  <span className="entity-label-name">Unit trust & partnership</span>
                  <span className="entity-label-value">$9.2M · <span className="entity-label-clients">16 clients</span></span>
                </div>
                <div className="progress-bar-container">
                  <div className="progress-bar-fill progress-fill-gray" style={{ width: "23%" }} />
                </div>
              </div>
            </div>
          </article>

          {/* Property Status Card */}
          <article className="admin-dashboard-card">
            <div className="card-header-with-actions">
              <div className="card-title-group">
                <h2>Property portfolio status</h2>
                <p className="card-header-kicker">218 properties</p>
              </div>
            </div>
            <div className="property-status-list">
              <div className="property-status-item">
                <div className="property-status-left">
                  <span className="status-dot-indicator status-dot-green" />
                  Rented
                </div>
                <div className="property-status-right">
                  94<span className="property-status-pct">43%</span>
                </div>
              </div>

              <div className="property-status-item">
                <div className="property-status-left">
                  <span className="status-dot-indicator status-dot-gray" />
                  Vacant
                </div>
                <div className="property-status-right">
                  52<span className="property-status-pct">24%</span>
                </div>
              </div>

              <div className="property-status-item">
                <div className="property-status-left">
                  <span className="status-dot-indicator status-dot-blue" />
                  Self-occupied
                </div>
                <div className="property-status-right">
                  38<span className="property-status-pct">17%</span>
                </div>
              </div>

              <div className="property-status-item">
                <div className="property-status-left">
                  <span className="status-dot-indicator status-dot-yellow" />
                  Available for rent
                </div>
                <div className="property-status-right">
                  18<span className="property-status-pct">8%</span>
                </div>
              </div>

              <div className="property-status-item">
                <div className="property-status-left">
                  <span className="status-dot-indicator status-dot-orange" />
                  Under renovation
                </div>
                <div className="property-status-right">
                  10<span className="property-status-pct">5%</span>
                </div>
              </div>

              <div className="property-status-item">
                <div className="property-status-left">
                  <span className="status-dot-indicator status-dot-red" />
                  Listed for sale
                </div>
                <div className="property-status-right">
                  6<span className="property-status-pct">3%</span>
                </div>
              </div>
            </div>
          </article>
        </section>

        {/* Accountant Performance Section */}
        <section className="performance-section">
          <div className="performance-header" style={{ flexWrap: "wrap", gap: 12 }}>
            <div>
              <h2>Accountant performance</h2>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "#667085" }}>
                Arrows compare with the previous {perfRange.label.toLowerCase().replace(/^last /, "")} · {perfRange.label}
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
                {PERF_ROWS.map((row) => {
                  const change = perfChange(row, perfRange.days);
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
                <button
                  className="btn-alert-action"
                  style={{ backgroundColor: "#1570EF", color: "#FFFFFF", borderColor: "#1570EF" }}
                  onClick={() => {
                    addToast("Contact Dispatched", `Notification chat ping sent to ${selectedAccountant.name}.`, "success");
                    setActiveModal(null);
                  }}
                >
                  Send Direct Ping
                </button>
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
  /** Sample monthly trend: clients gained or lost, and % change in transactions input. */
  clientsPerMonth: number;
  txPctPerMonth: number;
};

// Sample data until the accountant performance API exists.
const PERF_ROWS: PerfRow[] = [
  { name: "Akash Sharma", role: "Senior accountant", clients: 11, value: "$18.4M", txs: 842, avatar: "AK", avatarClass: "avatar-blue", lastActive: "Today", lastActiveClass: "today", clientsPerMonth: 0.7, txPctPerMonth: 4.2 },
  { name: "Satnam Singh", role: "Accountant", clients: 9, value: "$13.7M", txs: 614, avatar: "SN", avatarClass: "avatar-teal", lastActive: "Yesterday", lastActiveClass: "yesterday", clientsPerMonth: 0.4, txPctPerMonth: -2.6 },
  { name: "Priya Rajan", role: "Accountant", clients: 8, value: "$9.8M", txs: 498, avatar: "PR", avatarClass: "avatar-purple", lastActive: "Today", lastActiveClass: "today", clientsPerMonth: -0.35, txPctPerMonth: 3.1 },
  { name: "Michael Chen", role: "Junior accountant", clients: 5, value: "$4.1M", txs: 213, avatar: "MC", avatarClass: "avatar-orange", lastActive: "3 days ago", lastActiveClass: "days-ago", clientsPerMonth: -0.3, txPctPerMonth: -5.4 },
];

/** Change over a period of `days`, compared with the period before it. */
function perfChange(row: PerfRow, days: number) {
  const months = Math.max(days / 30.4, 0.25);
  return {
    clients: Math.round(row.clientsPerMonth * months),
    txPct: Math.round(row.txPctPerMonth * Math.pow(months, 0.75) * 10) / 10,
  };
}

/** Green up arrow or red down arrow with the change. */
function TrendArrow({ value, suffix = "" }: { value: number; suffix?: string }) {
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

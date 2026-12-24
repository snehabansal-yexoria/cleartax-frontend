"use client";

import { useEffect, useMemo, useState } from "react";
import { apiGet } from "../../_console/lib/api";
import { errorText, money as exactMoney, useAccountants, useOrgId } from "../_lib/reportData";

/**
 * Transactions overview for the admin dashboard: every transaction in the firm,
 * cut by type (income, expense, contra, journal), by time and by GST.
 *
 * Loads only the selected period: "Today" on first paint, and the period is
 * fetched again only when the admin changes a filter. Counts transactions
 * ENTERED in the period (created time, Sydney), from the orgreports summary.
 */

type TxType = "income" | "expense" | "contra" | "journal";
type PeriodId = "today" | "week" | "month" | "3m" | "12m" | "custom";

const TYPES: { id: TxType; label: string; color: string; hint: string }[] = [
  {
    id: "income",
    label: "Income",
    color: "#039855",
    hint: "Rent and other money in",
  },
  {
    id: "expense",
    label: "Expense",
    color: "#D92D20",
    hint: "Repairs, rates, interest, fees",
  },
  {
    id: "contra",
    label: "Contra",
    color: "#1570EF",
    hint: "Transfers between own accounts",
  },
  {
    id: "journal",
    label: "Journal",
    color: "#7A5AF8",
    hint: "Adjustments, no bank movement",
  },
];

const PERIODS: { id: PeriodId; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
  { id: "3m", label: "3 months" },
  { id: "12m", label: "12 months" },
  { id: "custom", label: "Custom" },
];


type Bucket = { label: string; counts: Record<TxType, number> };
type Summary = {
  rangeLabel: string;
  bucketUnit: "hour" | "day" | "month";
  buckets: Bucket[];
  byType: Record<TxType, { count: number; amount: number; gst: number }>;
};

const emptyTypeTotals = () => ({
  income: { count: 0, amount: 0, gst: 0 },
  expense: { count: 0, amount: 0, gst: 0 },
  contra: { count: 0, amount: 0, gst: 0 },
  journal: { count: 0, amount: 0, gst: 0 },
});

const zeroCounts = (): Record<TxType, number> => ({
  income: 0,
  expense: 0,
  contra: 0,
  journal: 0,
});

/* ---------------- data: GET /api/orgs/{orgId}/reports/transactions/summary ---------------- */

type SummaryResponse = {
  bucketUnit: Summary["bucketUnit"];
  points: { bucket: string; type: TxType; count: number }[];
  byType: Summary["byType"];
};

function startOfDay(date: Date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function resolvePeriod(id: PeriodId, from: string, to: string, now: Date) {
  const today = startOfDay(now);
  if (id === "custom" && from && to) {
    const start = startOfDay(new Date(`${from}T00:00:00`));
    const end = startOfDay(new Date(`${to}T00:00:00`));
    return { start, end, label: `${fmtDate(start)} – ${fmtDate(end)}` };
  }
  if (id === "today")
    return { start: today, end: today, label: `Today, ${fmtDate(today)}` };
  if (id === "week") {
    const start = new Date(today);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return { start, end: today, label: "This week" };
  }
  if (id === "month")
    return {
      start: new Date(today.getFullYear(), today.getMonth(), 1),
      end: today,
      label: "This month",
    };
  const months = id === "3m" ? 3 : 12;
  const start = new Date(today.getFullYear(), today.getMonth() - months + 1, 1);
  return { start, end: today, label: `Last ${months} months` };
}

async function fetchSummary(params: {
  orgId: string;
  start: Date;
  end: Date;
  label: string;
  accountant: string;
}): Promise<Summary> {
  const { orgId, start, end, accountant } = params;
  const qs = new URLSearchParams({ from: isoDay(start), to: isoDay(end) });
  if (accountant !== "all") qs.set("accountant", accountant);
  const data = await apiGet<SummaryResponse>(
    `/api/orgs/${encodeURIComponent(orgId)}/reports/transactions/summary?${qs}`,
  );
  const buckets = new Map<string, Bucket>();
  const unit = data.bucketUnit;
  if (unit === "hour") {
    // Working hours always show; activity outside them adds its own bar.
    const hours = new Set<number>();
    for (let h = 8; h <= 18; h += 1) hours.add(h);
    for (const p of data.points) hours.add(Number(p.bucket));
    for (const h of [...hours].sort((x, y) => x - y))
      buckets.set(String(h).padStart(2, "0"), {
        label: h === 0 ? "12am" : h === 12 ? "12pm" : h > 12 ? `${h - 12}pm` : `${h}am`,
        counts: zeroCounts(),
      });
  } else {
    const cursor = new Date(start);
    if (unit === "month") cursor.setDate(1);
    while (cursor <= end) {
      const key = unit === "day" ? isoDay(cursor) : isoDay(cursor).slice(0, 7);
      buckets.set(key, {
        label:
          unit === "day"
            ? cursor.toLocaleDateString("en-AU", { day: "numeric", month: "short" })
            : cursor.toLocaleDateString("en-AU", { month: "short", year: "2-digit" }),
        counts: zeroCounts(),
      });
      if (unit === "day") cursor.setDate(cursor.getDate() + 1);
      else cursor.setMonth(cursor.getMonth() + 1);
    }
  }
  for (const p of data.points) {
    const bucket = buckets.get(p.bucket);
    if (bucket && p.type in bucket.counts) bucket.counts[p.type] += p.count;
  }
  return {
    rangeLabel: params.label,
    bucketUnit: unit,
    buckets: [...buckets.values()],
    byType: { ...emptyTypeTotals(), ...data.byType },
  };
}

/* ---------------- formatting ---------------- */

function fmtDate(date: Date) {
  return date.toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const money = exactMoney;

function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/* ---------------- component ---------------- */

const selectStyle: React.CSSProperties = {
  height: 36,
  border: "1px solid #d0d5dd",
  borderRadius: 8,
  padding: "0 32px 0 12px",
  fontSize: 13,
  fontWeight: 600,
  color: "#344054",
  background: "#fff",
};

export default function TransactionsOverview() {
  const [now] = useState(() => new Date());
  const [period, setPeriod] = useState<PeriodId>("today");
  const [customFrom, setCustomFrom] = useState(() =>
    isoDay(new Date(Date.now() - 30 * 86_400_000)),
  );
  const [customTo, setCustomTo] = useState(() => isoDay(new Date()));
  const [accountant, setAccountant] = useState("all");
  const [typeFilter, setTypeFilter] = useState<"all" | TxType>("all");
  const [loaded, setLoaded] = useState<{ key: string; data: Summary } | null>(
    null,
  );
  const [hovered, setHovered] = useState<number | null>(null);

  const range = useMemo(
    () => resolvePeriod(period, customFrom, customTo, now),
    [period, customFrom, customTo, now],
  );

  // Fetch only what the filters ask for; Today first.
  const requestKey = `${range.start.getTime()}|${range.end.getTime()}|${accountant}`;
  const { orgId, error: orgError } = useOrgId();
  const { accountants } = useAccountants();
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    fetchSummary({ ...range, orgId, accountant })
      .then((data) => {
        if (!cancelled) setLoaded({ key: requestKey, data });
      })
      .catch((error) => {
        if (!cancelled) setFailed({ key: requestKey, message: errorText(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [range, accountant, orgId, requestKey]);
  const loadError = orgError ? errorText(orgError) : failed?.key === requestKey ? failed.message : null;
  const loading = !loadError && loaded?.key !== requestKey;
  const summary = loaded?.key === requestKey ? loaded.data : null;

  const shownTypes =
    typeFilter === "all" ? TYPES : TYPES.filter((t) => t.id === typeFilter);
  const total = summary
    ? shownTypes.reduce((sum, t) => sum + summary.byType[t.id].count, 0)
    : 0;
  const allCount = summary
    ? TYPES.reduce((sum, t) => sum + summary.byType[t.id].count, 0)
    : 0;
  const income = summary?.byType.income;
  const expense = summary?.byType.expense;
  const gstCollected = income?.gst ?? 0;
  const gstPaid = expense?.gst ?? 0;

  const maxBucket = summary
    ? Math.max(
        1,
        ...summary.buckets.map((b) =>
          shownTypes.reduce((s, t) => s + b.counts[t.id], 0),
        ),
      )
    : 1;
  const chartTitle =
    summary?.bucketUnit === "hour"
      ? "By hour"
      : summary?.bucketUnit === "day"
        ? "By day"
        : "By month";

  return (
    <article className="admin-dashboard-card" aria-busy={loading}>
      <div
        className="card-header-with-actions"
        style={{ flexWrap: "wrap", gap: 12, marginBottom: 16 }}
      >
        <div className="card-title-group">
          <h2>Transactions overview</h2>
          <p className="card-header-kicker">
            {range.label} ·{" "}
            {loadError
              ? `Couldn't load: ${loadError}`
              : loading
              ? "loading…"
              : `${allCount.toLocaleString("en-AU")} transactions`}
          </p>
        </div>
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <select
            aria-label="Accountant"
            value={accountant}
            onChange={(e) => setAccountant(e.target.value)}
            style={selectStyle}
          >
            <option value="all">All accountants</option>
            {accountants.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as "all" | TxType)}
            style={selectStyle}
          >
            <option value="all">All types</option>
            {TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Period */}
      <div
        style={{
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          alignItems: "center",
          marginBottom: 20,
        }}
      >
        <div
          role="group"
          aria-label="Period"
          style={{
            display: "inline-flex",
            border: "1px solid #d0d5dd",
            borderRadius: 8,
            overflow: "hidden",
          }}
        >
          {PERIODS.map((p, index) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={period === p.id}
              onClick={() => setPeriod(p.id)}
              style={{
                height: 36,
                padding: "0 14px",
                fontSize: 13,
                fontWeight: 600,
                border: "none",
                borderLeft: index ? "1px solid #d0d5dd" : "none",
                background: period === p.id ? "#eff8ff" : "#fff",
                color: period === p.id ? "#1570ef" : "#344054",
                cursor: "pointer",
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        {period === "custom" && (
          <>
            <input
              type="date"
              aria-label="From"
              value={customFrom}
              max={customTo}
              onChange={(e) => setCustomFrom(e.target.value)}
              style={{ ...selectStyle, padding: "0 8px" }}
            />
            <span style={{ color: "#98a2b3", fontSize: 13 }}>to</span>
            <input
              type="date"
              aria-label="To"
              value={customTo}
              min={customFrom}
              max={isoDay(now)}
              onChange={(e) => setCustomTo(e.target.value)}
              style={{ ...selectStyle, padding: "0 8px" }}
            />
          </>
        )}
      </div>

      {/* Headline figures */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <Figure
          label="Transactions"
          value={summary ? total.toLocaleString("en-AU") : "—"}
          sub={
            typeFilter === "all"
              ? "All types"
              : TYPES.find((t) => t.id === typeFilter)!.label
          }
          loading={loading}
        />
        <Figure
          label="Revenue"
          value={income ? money(income.amount) : "—"}
          sub={
            income
              ? `${income.count.toLocaleString("en-AU")} income entries`
              : ""
          }
          tone="#039855"
          loading={loading}
        />
        <Figure
          label="Expenses"
          value={expense ? money(expense.amount) : "—"}
          sub={
            expense
              ? `${expense.count.toLocaleString("en-AU")} expense entries`
              : ""
          }
          tone="#D92D20"
          loading={loading}
        />
        <Figure
          label="Net GST"
          value={summary ? money(gstCollected - gstPaid) : "—"}
          sub={
            summary
              ? `${money(gstCollected)} collected · ${money(gstPaid)} paid`
              : ""
          }
          loading={loading}
        />
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(280px, 1fr) minmax(0, 1.6fr)",
          gap: 20,
        }}
        className="tx-overview-grid"
      >
        {/* By type */}
        <div
          style={{ border: "1px solid #eaecf0", borderRadius: 12, padding: 16 }}
        >
          <h3
            style={{
              margin: "0 0 12px",
              fontSize: 14,
              fontWeight: 700,
              color: "#101828",
            }}
          >
            By type
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {TYPES.map((t) => {
              const row = summary?.byType[t.id];
              const pct =
                row && allCount ? Math.round((row.count / allCount) * 100) : 0;
              const dimmed = typeFilter !== "all" && typeFilter !== t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    setTypeFilter(typeFilter === t.id ? "all" : t.id)
                  }
                  aria-pressed={typeFilter === t.id}
                  title={`Show only ${t.label.toLowerCase()}`}
                  style={{
                    textAlign: "left",
                    border: "none",
                    background: typeFilter === t.id ? "#f9fafb" : "transparent",
                    borderRadius: 8,
                    padding: "10px 8px",
                    cursor: "pointer",
                    opacity: dimmed ? 0.4 : 1,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "baseline",
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 14,
                        fontWeight: 600,
                        color: "#101828",
                      }}
                    >
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 3,
                          background: t.color,
                        }}
                      />
                      {t.label}
                    </span>
                    <span
                      style={{
                        fontSize: 14,
                        fontWeight: 700,
                        color: "#101828",
                      }}
                    >
                      {loading || !row
                        ? "—"
                        : row.count.toLocaleString("en-AU")}
                      <span
                        style={{
                          marginLeft: 8,
                          fontSize: 12,
                          fontWeight: 500,
                          color: "#667085",
                        }}
                      >
                        {loading || !row ? "" : money(row.amount)}
                      </span>
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: 12,
                      color: "#98a2b3",
                      margin: "2px 0 6px 18px",
                    }}
                  >
                    <span>{t.hint}</span>
                    <span>{loading ? "" : `${pct}%`}</span>
                  </div>
                  <div
                    style={{
                      height: 6,
                      borderRadius: 99,
                      background: "#f2f4f7",
                      marginLeft: 18,
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: loading ? 0 : `${pct}%`,
                        height: "100%",
                        background: t.color,
                        borderRadius: 99,
                        transition: "width .3s",
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Over time */}
        <div
          style={{
            border: "1px solid #eaecf0",
            borderRadius: 12,
            padding: 16,
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 12,
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <h3
              style={{
                margin: 0,
                fontSize: 14,
                fontWeight: 700,
                color: "#101828",
              }}
            >
              {chartTitle}{" "}
              <span style={{ fontWeight: 500, color: "#667085" }}>
                · number of transactions
              </span>
            </h3>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {shownTypes.map((t) => (
                <span
                  key={t.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    color: "#475467",
                    fontWeight: 500,
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: t.color,
                    }}
                  />
                  {t.label}
                </span>
              ))}
            </div>
          </div>
          <div
            style={{
              position: "relative",
              flex: 1,
              minHeight: 220,
              display: "flex",
              alignItems: "flex-end",
              gap: summary && summary.buckets.length > 20 ? 2 : 6,
              paddingTop: 24,
            }}
          >
            {loading || !summary
              ? Array.from({ length: 12 }, (_, i) => (
                  <div
                    key={i}
                    style={{
                      flex: 1,
                      height: `${30 + ((i * 37) % 60)}%`,
                      background: "#f2f4f7",
                      borderRadius: 4,
                    }}
                  />
                ))
              : summary.buckets.map((bucket, i) => {
                  const sum = shownTypes.reduce(
                    (s, t) => s + bucket.counts[t.id],
                    0,
                  );
                  const showLabel =
                    summary.buckets.length <= 14 ||
                    i % Math.ceil(summary.buckets.length / 10) === 0;
                  return (
                    <div
                      key={bucket.label + i}
                      onMouseEnter={() => setHovered(i)}
                      onMouseLeave={() => setHovered(null)}
                      style={{
                        flex: 1,
                        height: "100%",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "flex-end",
                        alignItems: "stretch",
                        position: "relative",
                        minWidth: 0,
                      }}
                    >
                      <div
                        style={{
                          height: `calc((100% - 22px) * ${sum / maxBucket})`,
                          display: "flex",
                          flexDirection: "column-reverse",
                          borderRadius: 4,
                          overflow: "hidden",
                          opacity: hovered === null || hovered === i ? 1 : 0.55,
                        }}
                      >
                        {shownTypes.map((t) => (
                          <div
                            key={t.id}
                            style={{
                              flexGrow: bucket.counts[t.id],
                              background: t.color,
                            }}
                          />
                        ))}
                      </div>
                      <span
                        style={{
                          height: 22,
                          paddingTop: 6,
                          fontSize: 11,
                          color: "#667085",
                          textAlign: "center",
                          whiteSpace: "nowrap",
                          overflow: "visible",
                          visibility: showLabel ? "visible" : "hidden",
                        }}
                      >
                        {bucket.label}
                      </span>
                      {hovered === i && (
                        <div
                          style={{
                            position: "absolute",
                            bottom: `calc((100% - 22px) * ${sum / maxBucket} + 30px)`,
                            left: "50%",
                            transform: "translateX(-50%)",
                            background: "#101828",
                            color: "#fff",
                            borderRadius: 8,
                            padding: "8px 10px",
                            fontSize: 12,
                            whiteSpace: "nowrap",
                            zIndex: 5,
                            boxShadow: "0 8px 16px rgba(16,24,40,.18)",
                          }}
                        >
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>
                            {bucket.label} · {sum}
                          </div>
                          {shownTypes.map((t) => (
                            <div
                              key={t.id}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                gap: 14,
                              }}
                            >
                              <span>
                                <span
                                  style={{
                                    display: "inline-block",
                                    width: 7,
                                    height: 7,
                                    borderRadius: 2,
                                    background: t.color,
                                    marginRight: 6,
                                  }}
                                />
                                {t.label}
                              </span>
                              <b>{bucket.counts[t.id]}</b>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
          </div>
        </div>
      </div>
      <style>{`@media (max-width: 900px) { .tx-overview-grid { grid-template-columns: 1fr !important; } }`}</style>
    </article>
  );
}

function Figure({
  label,
  value,
  sub,
  tone,
  loading,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: string;
  loading: boolean;
}) {
  return (
    <div
      style={{
        background: "#f9fafb",
        border: "1px solid #eaecf0",
        borderRadius: 12,
        padding: "14px 16px",
      }}
    >
      <div
        style={{
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: ".05em",
          textTransform: "uppercase",
          color: "#667085",
        }}
      >
        {label}
      </div>
      {loading ? (
        <div
          style={{
            height: 30,
            width: "60%",
            margin: "8px 0 6px",
            borderRadius: 6,
            background: "#eaecf0",
          }}
        />
      ) : (
        <div
          style={{
            fontFamily: '"Public Sans", sans-serif',
            fontSize: 26,
            fontWeight: 800,
            color: tone ?? "#101828",
            margin: "6px 0 2px",
          }}
        >
          {value}
        </div>
      )}
      <div style={{ fontSize: 12, color: "#667085", minHeight: 16 }}>
        {loading ? "" : sub}
      </div>
    </div>
  );
}

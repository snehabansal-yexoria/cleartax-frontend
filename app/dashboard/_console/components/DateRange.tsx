"use client";

import { useMemo, useState } from "react";
import { Field, Presets } from "./ui";

export type RangeId = "1m" | "3m" | "6m" | "12m" | "fy" | "custom";

export const RANGE_PRESETS: { id: RangeId; label: string }[] = [
  { id: "1m", label: "1 month" },
  { id: "3m", label: "3 months" },
  { id: "6m", label: "6 months" },
  { id: "12m", label: "12 months" },
  { id: "fy", label: "This FY" },
  { id: "custom", label: "Custom" },
];

export type DateRange = { from: Date; to: Date; label: string; days: number };

/** yyyy-mm-dd in local time, for date inputs. */
export function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfDay(date: Date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** Start of the Australian financial year (1 July) that contains `date`. */
export function financialYearStart(date: Date) {
  const year = date.getMonth() >= 6 ? date.getFullYear() : date.getFullYear() - 1;
  return new Date(year, 6, 1);
}

function shortDate(date: Date) {
  return date.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

/** Resolve a preset (or custom from/to) to concrete dates. */
export function resolveRange(id: RangeId, customFrom: string, customTo: string, today = new Date()): DateRange {
  const to = startOfDay(today);
  let from: Date;
  let label: string;
  if (id === "custom" && customFrom && customTo) {
    from = startOfDay(new Date(`${customFrom}T00:00:00`));
    const end = startOfDay(new Date(`${customTo}T00:00:00`));
    const days = Math.max(1, Math.round((end.getTime() - from.getTime()) / 86_400_000) + 1);
    return { from, to: end, label: `${shortDate(from)} – ${shortDate(end)}`, days };
  }
  if (id === "fy") {
    from = financialYearStart(to);
    label = `FY ${from.getFullYear()}–${String(from.getFullYear() + 1).slice(2)} to date`;
  } else {
    const months = id === "1m" ? 1 : id === "3m" ? 3 : id === "6m" ? 6 : 12;
    from = new Date(to);
    from.setMonth(from.getMonth() - months);
    label = months === 1 ? "Last month" : `Last ${months} months`;
  }
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));
  return { from, to, label, days };
}

/** Range state for a page: preset id plus custom dates. */
export function useDateRange(initial: RangeId = "3m") {
  const [id, setId] = useState<RangeId>(initial);
  const [customFrom, setCustomFrom] = useState(() => {
    const date = new Date();
    date.setMonth(date.getMonth() - 1);
    return isoDay(date);
  });
  const [customTo, setCustomTo] = useState(() => isoDay(new Date()));
  const range = useMemo(() => resolveRange(id, customFrom, customTo), [id, customFrom, customTo]);
  return { id, setId, customFrom, setCustomFrom, customTo, setCustomTo, range, reset: () => setId(initial) };
}

export type DateRangeState = ReturnType<typeof useDateRange>;

/** Preset buttons plus From/To dates when "Custom" is picked. */
export function DateRangeFilter({ state, label = "Duration", idPrefix = "dr" }: { state: DateRangeState; label?: string; idPrefix?: string }) {
  const today = isoDay(new Date());
  return (
    <>
      <Field label={label}>
        <Presets label={label} value={state.id} onChange={state.setId} items={RANGE_PRESETS} />
      </Field>
      {state.id === "custom" ? (
        <>
          <Field label="From" htmlFor={`${idPrefix}-from`}>
            <input
              id={`${idPrefix}-from`}
              type="date"
              className="cpc-input"
              value={state.customFrom}
              max={state.customTo || today}
              onChange={(event) => state.setCustomFrom(event.target.value)}
            />
          </Field>
          <Field label="To" htmlFor={`${idPrefix}-to`}>
            <input
              id={`${idPrefix}-to`}
              type="date"
              className="cpc-input"
              value={state.customTo}
              min={state.customFrom || undefined}
              max={today}
              onChange={(event) => state.setCustomTo(event.target.value)}
            />
          </Field>
        </>
      ) : null}
    </>
  );
}

/** Up/down arrow with the change, green when up and red when down (or the reverse with `invert`). */
export function Trend({ change, suffix = "", invert, digits = 0 }: { change: number; suffix?: string; invert?: boolean; digits?: number }) {
  if (!Number.isFinite(change) || Math.abs(change) < 10 ** -digits / 2) {
    return (
      <span className="cpc-small cpc-muted" aria-label="No change">
        – 0{suffix}
      </span>
    );
  }
  const up = change > 0;
  const good = invert ? !up : up;
  const color = good ? "#067647" : "#b42318";
  const text = `${Math.abs(change).toLocaleString("en-AU", { maximumFractionDigits: digits })}${suffix}`;
  return (
    <span
      className="cpc-small cpc-num"
      style={{ color, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "0.2em", whiteSpace: "nowrap" }}
      aria-label={`${up ? "Up" : "Down"} ${text}`}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {up ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
      </svg>
      {text}
    </span>
  );
}

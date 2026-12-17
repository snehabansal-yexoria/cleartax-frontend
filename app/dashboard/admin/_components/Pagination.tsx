"use client";

import { useMemo, useState } from "react";

/** Page buttons to show: first, last, and two either side of the current page. */
function pageNumbers(current: number, count: number): (number | "…")[] {
  const pages = new Set([1, count, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((n) => pages.add(n));
  if (current >= count - 2) [count - 1, count - 2, count - 3].forEach((n) => pages.add(n));
  const sorted = [...pages].filter((n) => n >= 1 && n <= count).sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  sorted.forEach((n, index) => {
    if (index > 0 && n - sorted[index - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

/**
 * Page state for a list. Resets to page 1 whenever `resetKey` changes
 * (pass the filters, so a new search starts on the first page).
 */
export function usePagination<T>(rows: readonly T[], initialSize = 10, resetKey?: unknown) {
  // The page is remembered per filter key, so changing filters starts again on page 1.
  const key = String(resetKey ?? "");
  const [pageState, setPageState] = useState({ key, page: 1 });
  const [pageSize, setSize] = useState(initialSize);
  const page = pageState.key === key ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ key, page: next });
  const setPageSize = (size: number) => {
    setSize(size);
    setPageState({ key, page: 1 });
  };
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pageCount);
  const visible = useMemo(() => rows.slice((current - 1) * pageSize, current * pageSize), [rows, current, pageSize]);
  return { page: current, setPage, pageSize, setPageSize, pageCount, visible, total: rows.length };
}

export type PaginationState = ReturnType<typeof usePagination>;

/** "Showing 1–10 of 84" · Rows per page · ‹ 1 2 3 … 9 › */
export default function Pagination({
  state,
  sizes = [10, 25, 50, 100],
  noun = "rows",
}: {
  state: Pick<PaginationState, "page" | "setPage" | "pageSize" | "setPageSize" | "pageCount" | "total">;
  sizes?: number[];
  noun?: string;
}) {
  const { page, setPage, pageSize, setPageSize, pageCount, total } = state;
  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  const btn =
    "min-w-8 h-8 px-2.5 inline-flex items-center justify-center rounded-lg border text-[13px] font-semibold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-t border-slate-100 bg-white">
      <span className="text-[13px] text-slate-500">
        Showing{" "}
        <strong className="text-slate-800 font-semibold">
          {first}–{last}
        </strong>{" "}
        of <strong className="text-slate-800 font-semibold">{total}</strong> {noun}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[13px] text-slate-500">
          Rows per page
          <select
            value={pageSize}
            onChange={(event) => setPageSize(Number(event.target.value))}
            className="h-8 border border-slate-200 rounded-lg px-2 text-[13px] font-semibold text-slate-700 bg-white focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        {pageCount > 1 ? (
          <nav className="flex items-center gap-1" aria-label="Pages">
            <button
              type="button"
              className={`${btn} border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
              aria-label="Previous page"
            >
              ‹
            </button>
            {pageNumbers(page, pageCount).map((item, index) =>
              item === "…" ? (
                <span key={`gap-${index}`} className="px-1 text-slate-400 text-[13px]" aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  aria-current={item === page ? "page" : undefined}
                  onClick={() => setPage(item)}
                  className={`${btn} ${
                    item === page ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {item}
                </button>
              ),
            )}
            <button
              type="button"
              className={`${btn} border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}
              disabled={page === pageCount}
              onClick={() => setPage(page + 1)}
              aria-label="Next page"
            >
              ›
            </button>
          </nav>
        ) : null}
      </div>
    </div>
  );
}

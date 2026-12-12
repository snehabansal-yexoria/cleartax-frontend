"use client";

import { useMemo, useState, type ReactNode } from "react";
import { SortIcon } from "./icons";
import { Skeleton, cx } from "./ui";

export type Column<T> = {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Return a value to make the column sortable. */
  sortValue?: (row: T) => string | number;
  align?: "right";
  wrap?: boolean;
  width?: string;
};

type SortState = { id: string; direction: "asc" | "desc" } | null;

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  empty,
  pageSize: initialPageSize = 15,
  pageSizeOptions = [10, 15, 25, 50, 100],
  initialSort = null,
  selectable,
  selected,
  onSelectedChange,
  footer,
  caption,
}: {
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  empty?: ReactNode;
  pageSize?: number;
  /** Choices for "Rows per page". Pass [] to hide the picker. */
  pageSizeOptions?: number[];
  initialSort?: SortState;
  selectable?: boolean;
  selected?: Set<string>;
  onSelectedChange?: (next: Set<string>) => void;
  footer?: ReactNode;
  caption: string;
}) {
  const [sort, setSort] = useState<SortState>(initialSort);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const sizeChoices = useMemo(
    () => (pageSizeOptions.length ? [...new Set([...pageSizeOptions, initialPageSize])].sort((a, b) => a - b) : []),
    [pageSizeOptions, initialPageSize],
  );
  const smallestSize = sizeChoices[0] ?? pageSize;

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((item) => item.id === sort.id);
    if (!column?.sortValue) return rows;
    const factor = sort.direction === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const left = column.sortValue!(a);
      const right = column.sortValue!(b);
      if (typeof left === "number" && typeof right === "number") return (left - right) * factor;
      return String(left).localeCompare(String(right)) * factor;
    });
  }, [rows, sort, columns]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  function toggleSort(id: string) {
    setSort((current) =>
      current?.id === id ? { id, direction: current.direction === "asc" ? "desc" : "asc" } : { id, direction: "desc" },
    );
  }

  const allVisibleSelected = selectable && visible.length > 0 && visible.every((row) => selected?.has(rowKey(row)));

  function toggleAll() {
    if (!onSelectedChange) return;
    const next = new Set(selected);
    for (const row of visible) {
      if (allVisibleSelected) next.delete(rowKey(row));
      else next.add(rowKey(row));
    }
    onSelectedChange(next);
  }

  function toggleRow(key: string) {
    if (!onSelectedChange) return;
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectedChange(next);
  }

  return (
    <>
      <div className="cpc-table-wrap">
        <table className="cpc-table">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {selectable ? (
                <th style={{ width: "2.6em" }}>
                  <input
                    type="checkbox"
                    className="cpc-check"
                    aria-label="Select all rows on this page"
                    checked={Boolean(allVisibleSelected)}
                    onChange={toggleAll}
                  />
                </th>
              ) : null}
              {columns.map((column) => (
                <th
                  key={column.id}
                  className={cx(column.align === "right" && "is-right")}
                  style={{ width: column.width }}
                  aria-sort={sort?.id === column.id ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
                >
                  {column.sortValue ? (
                    <button type="button" className="cpc-th-button" onClick={() => toggleSort(column.id)}>
                      {column.header}
                      <SortIcon sortDirection={sort?.id === column.id ? sort.direction : null} />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: 6 }).map((_, index) => (
                  <tr key={`skeleton-${index}`}>
                    {selectable ? <td /> : null}
                    {columns.map((column) => (
                      <td key={column.id}>
                        <Skeleton width={column.align === "right" ? "3em" : "70%"} />
                      </td>
                    ))}
                  </tr>
                ))
              : visible.map((row) => {
                  const key = rowKey(row);
                  const isSelected = Boolean(selected?.has(key));
                  return (
                    <tr key={key} className={cx(isSelected && "is-selected")}>
                      {selectable ? (
                        <td>
                          <input
                            type="checkbox"
                            aria-label="Select row"
                            checked={isSelected}
                            onChange={() => toggleRow(key)}
                          />
                        </td>
                      ) : null}
                      {columns.map((column) => (
                        <td key={column.id} className={cx(column.align === "right" && "is-right cpc-num", column.wrap && "is-wrap")}>
                          {column.cell(row)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>
      {!loading && sorted.length === 0 ? empty : null}
      {!loading && (sorted.length > smallestSize || footer) ? (
        <div className="cpc-table-foot">
          <span>
            {sorted.length > pageSize
              ? `Showing ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, sorted.length)} of ${sorted.length}`
              : footer ?? `${sorted.length} rows`}
          </span>
          {sorted.length > smallestSize ? (
            <div className="cpc-pager">
              {sizeChoices.length ? (
                <label className="cpc-small cpc-muted" style={{ display: "inline-flex", alignItems: "center", gap: "0.5em", marginRight: "0.75em" }}>
                  Rows per page
                  <select
                    className="cpc-select"
                    style={{ width: "auto", minHeight: "2.1em", padding: "0.2em 1.8em 0.2em 0.6em" }}
                    value={pageSize}
                    onChange={(event) => {
                      setPageSize(Number(event.target.value));
                      setPage(1);
                    }}
                    aria-label="Rows per page"
                  >
                    {sizeChoices.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {pageCount > 1 ? (
                <>
                  <button
                    type="button"
                    className="cpc-btn cpc-btn-sm"
                    disabled={currentPage === 1}
                    onClick={() => setPage(currentPage - 1)}
                    aria-label="Previous page"
                  >
                    ‹
                  </button>
                  {pageNumbers(currentPage, pageCount).map((item, index) =>
                    item === "…" ? (
                      <span key={`gap-${index}`} className="cpc-small cpc-muted" aria-hidden="true">
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        className={cx("cpc-btn cpc-btn-sm", item === currentPage && "cpc-btn-primary")}
                        aria-current={item === currentPage ? "page" : undefined}
                        onClick={() => setPage(item)}
                        style={{ minWidth: "2.2em" }}
                      >
                        {item}
                      </button>
                    ),
                  )}
                  <button
                    type="button"
                    className="cpc-btn cpc-btn-sm"
                    disabled={currentPage === pageCount}
                    onClick={() => setPage(currentPage + 1)}
                    aria-label="Next page"
                  >
                    ›
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** Page buttons to show: always the first and last, and two either side of the current page. */
export function pageNumbers(current: number, count: number): (number | "…")[] {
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

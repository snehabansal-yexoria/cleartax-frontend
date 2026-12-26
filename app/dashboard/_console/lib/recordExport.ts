"use client";

import { getIdToken } from "./api";

export type RecordedExportFormat = "csv" | "xls" | "xlsx" | "pdf" | "json" | "zip" | "txt";

export type RecordExportInput = {
  /** What was exported, e.g. "Clients" or "Balance sheet". Shown as "Exported <what>". */
  what: string;
  format: RecordedExportFormat | "excel";
  filters?: Record<string, unknown>;
  rowCount?: number;
  /** Org the export belongs to (super admin pages); defaults to the URL's orgId. */
  orgId?: string;
};

function orgIdFromPath(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const m = window.location.pathname.match(/\/organisations\/([0-9a-f-]{36})(?:\/|$)/i);
  return m?.[1];
}

/**
 * Audit an export after it succeeded. Fire-and-forget: never throws, never
 * awaited by the download path.
 */
export function recordExport({ what, format, filters, rowCount, orgId }: RecordExportInput): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const token = await getIdToken();
      const cleanFilters = filters
        ? Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== null && v !== ""))
        : undefined;
      await fetch("/api/audit-logs/export", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          what: what.slice(0, 100),
          format: format === "excel" ? "xls" : format,
          filters: cleanFilters && Object.keys(cleanFilters).length ? cleanFilters : undefined,
          row_count: typeof rowCount === "number" && rowCount >= 0 ? Math.floor(rowCount) : undefined,
          org_id: orgId ?? orgIdFromPath(),
        }),
      });
    } catch {
      // Auditing must never break or block an export.
    }
  })();
}

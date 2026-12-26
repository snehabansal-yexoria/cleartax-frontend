"use client";

/**
 * The audit feed (GET /api/audit-logs → Go GET /audit-logs). Admins get their
 * own organisation; super admins get every organisation. Rows are mapped to
 * the console's AuditKind buckets here.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGet } from "./api";
import { useResource } from "./useResource";
import type { AuditEvent, AuditKind } from "./workspaceData";

export type ApiAuditItem = {
  log_id: string;
  timestamp: string;
  actor: { id: string; name: string; role: string } | null;
  client: { id: string; name: string } | null;
  event_type: string;
  category: string;
  org_id?: string;
  org_name?: string;
  action_label: string;
  record: { type: string; id: string; name: string } | null;
  ip_address: string;
  is_high_risk: boolean;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

type ApiAuditPage = { items: ApiAuditItem[]; next_cursor: string | null; total?: number };

const MODULE_LABELS: Record<string, string> = {
  property: "Properties",
  transaction: "Transactions",
  rule: "Rules",
  reconciliation: "Reconciliation",
  entity: "Entities",
  document: "Documents",
  client_bank: "Clients & banks",
  access: "Users & access",
  data: "Exports",
};

const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super admin",
  admin: "Admin",
  accountant: "Accountant",
  client: "Client",
};

export function roleLabel(role: string | undefined) {
  return (role && ROLE_LABELS[role]) || role || "—";
}

export function moduleLabel(category: string) {
  return MODULE_LABELS[category] || category.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) || "—";
}

/** Map an audit event type + category to the console's AuditKind. */
export function auditKind(eventType: string, category: string): AuditKind {
  if (eventType === "login.failed") return "Failed access";
  if (eventType === "login.success" || eventType === "password.set") return "Sign-in";
  if (/export|download|emailed/i.test(eventType)) return "Export";
  if (category === "access" || /^(user|admin|organisation|org|accountant|client)\./.test(eventType) || /permission|master_data|role/.test(eventType)) {
    return "Admin action";
  }
  return "Data change";
}

function display(value: unknown): string {
  if (value == null || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** "field: old → new" pairs for every key that differs (or is set). */
export function changePairs(before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  return keys
    .filter((key) => !["ip_address", "user_agent"].includes(key))
    .map((key) => ({ field: key.replace(/_/g, " "), before: display(before?.[key]), after: display(after?.[key]) }))
    .filter((pair) => pair.before !== pair.after);
}

function whatLabel(item: ApiAuditItem) {
  if (item.event_type === "login.failed") {
    const reason = typeof item.after?.failure_reason === "string" ? item.after.failure_reason.replace(/_/g, " ") : "";
    return reason ? `Failed sign-in · ${reason}` : item.action_label;
  }
  return item.record?.name ? `${item.action_label} · ${item.record.name}` : item.action_label;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function toAuditEvent(item: ApiAuditItem, today = new Date()): AuditEvent {
  const at = new Date(item.timestamp);
  const startOfToday = new Date(today);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfDay = new Date(at);
  startOfDay.setHours(0, 0, 0, 0);
  const pairs = changePairs(item.before, item.after);
  return {
    id: item.log_id,
    daysAgo: Math.max(0, Math.round((startOfToday.getTime() - startOfDay.getTime()) / 86_400_000)),
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
    kind: auditKind(item.event_type, item.category),
    org: item.org_name || "—",
    who: item.actor?.name || "System",
    role: roleLabel(item.actor?.role),
    what: whatLabel(item),
    module: moduleLabel(item.category),
    before: pairs.length ? pairs.map((p) => `${p.field}: ${p.before}`).join(" · ") : "—",
    after: pairs.length ? pairs.map((p) => `${p.field}: ${p.after}`).join(" · ") : "—",
  };
}

const PAGE_SIZE = 200;

export type AuditFeedState = {
  items: ApiAuditItem[];
  /** Every entry matching the server-side filters (not just those loaded). */
  total: number | null;
  nextCursor: string | null;
};

/** First page of the feed from `fromIso`, with the true total. */
export async function loadAuditFeed(fromIso: string, extra: Record<string, string> = {}): Promise<AuditFeedState> {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), from: fromIso, with_total: "true", ...extra });
  const page = await apiGet<ApiAuditPage>(`/api/audit-logs?${params}`, "Load audit log");
  return { items: page.items, total: page.total ?? null, nextCursor: page.next_cursor };
}

/**
 * The audit feed, loaded a page (200 rows) at a time. `loadMore` follows the
 * server cursor; `total` is the server's match count so the UI never caps
 * silently.
 */
export function useAuditFeed(fromIso: string, extra: Record<string, string> = {}) {
  const query = new URLSearchParams(extra).toString();
  const key = `audit-feed:${fromIso}:${query}`;
  const first = useResource(key, () => loadAuditFeed(fromIso, extra), 60_000);
  const [more, setMore] = useState<{ key: string; items: ApiAuditItem[]; nextCursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<Error | null>(null);

  // Extra pages belong to one first page; drop them when it changes.
  const extraPages = more && more.key === key && first.data ? more : null;
  const items = useMemo(
    () => (first.data ? [...first.data.items, ...(extraPages?.items ?? [])] : undefined),
    [first.data, extraPages],
  );
  const nextCursor = extraPages ? extraPages.nextCursor : first.data?.nextCursor ?? null;

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), from: fromIso, cursor: nextCursor, ...extra });
      const page = await apiGet<ApiAuditPage>(`/api/audit-logs?${params}`, "Load audit log");
      setMore((prev) => ({
        key,
        items: [...(prev && prev.key === key ? prev.items : []), ...page.items],
        nextCursor: page.next_cursor,
      }));
    } catch (error) {
      setMoreError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      setLoadingMore(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextCursor, loadingMore, fromIso, query, key]);

  return {
    data: items,
    total: first.data?.total ?? null,
    hasMore: Boolean(nextCursor),
    loadMore,
    loadingMore,
    moreError,
    error: first.error,
    isLoading: first.isLoading,
    reload: first.reload,
  };
}

/** Most rows one export will pull; past this the export says it was cut short. */
export const AUDIT_EXPORT_MAX = 50_000;

/**
 * Every entry matching the same server-side filters as the feed, following
 * the cursor a page at a time (the server caps a page at 200). `onProgress`
 * reports rows so far; `signal` stops between pages. `truncated` is true when
 * AUDIT_EXPORT_MAX was hit with more entries left.
 */
export async function fetchAllAuditItems(
  fromIso: string,
  extra: Record<string, string>,
  opts: { signal?: AbortSignal; onProgress?: (loaded: number, total: number | null) => void; max?: number } = {},
): Promise<{ items: ApiAuditItem[]; total: number | null; truncated: boolean }> {
  const max = opts.max ?? AUDIT_EXPORT_MAX;
  const items: ApiAuditItem[] = [];
  let total: number | null = null;
  let cursor: string | null = null;
  let first = true;
  while (first || cursor) {
    if (opts.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), from: fromIso, ...extra });
    if (first) params.set("with_total", "true");
    if (cursor) params.set("cursor", cursor);
    const page: ApiAuditPage = await apiGet<ApiAuditPage>(`/api/audit-logs?${params}`, "Export audit log");
    if (first) total = page.total ?? null;
    first = false;
    items.push(...page.items);
    // An empty page or a repeated cursor would loop forever; stop instead.
    const next: string | null = page.items.length === 0 || page.next_cursor === cursor ? null : page.next_cursor;
    cursor = next;
    if (items.length >= max) {
      return { items: items.slice(0, max), total, truncated: Boolean(cursor) || items.length > max };
    }
    opts.onProgress?.(items.length, total);
  }
  if (opts.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
  return { items, total, truncated: false };
}

/** Midnight N days ago, as an RFC3339 string without milliseconds. */
export function daysAgoIso(days: number, now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - days);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export type AuditFacetOption = { value: string; label: string };
export type AuditFacets = {
  actors: AuditFacetOption[];
  clients: AuditFacetOption[];
  actions: AuditFacetOption[];
  roles: AuditFacetOption[];
  orgs?: AuditFacetOption[];
};

/** Dropdown values across every entry in scope (server side, not loaded rows). */
export function useAuditFacets(fromIso: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({ from: fromIso, ...extra });
  const qs = params.toString();
  return useResource(`audit-facets:${qs}`, () => apiGet<AuditFacets>(`/api/audit-logs/facets?${qs}`, "Load audit filters"), 60_000);
}

/** `value`, settled for `delayMs` (search boxes). */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return settled;
}

/** Drop "all"/empty values so they are not sent as filters. */
export function auditFilters(values: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const t = v?.trim();
    if (t && t !== "all") out[k] = t;
  }
  return out;
}

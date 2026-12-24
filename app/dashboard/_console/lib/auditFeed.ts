"use client";

/**
 * The audit feed (GET /api/audit-logs → Go GET /audit-logs). Admins get their
 * own organisation; super admins get every organisation. Rows are mapped to
 * the console's AuditKind buckets here.
 */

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

type ApiAuditPage = { items: ApiAuditItem[]; next_cursor: string | null };

const MODULE_LABELS: Record<string, string> = {
  property: "Properties",
  transaction: "Transactions",
  rule: "Rules",
  reconciliation: "Reconciliation",
  entity: "Entities",
  document: "Documents",
  client_bank: "Clients & banks",
  access: "Users & access",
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

const MAX_PAGES = 5; // 5 × 200 rows; optimise later with server-side filtering per page

/** Load the feed from `fromIso`, following cursors up to MAX_PAGES. */
export async function loadAuditFeed(fromIso: string, extra: Record<string, string> = {}) {
  const items: ApiAuditItem[] = [];
  let cursor: string | null = null;
  for (let pageNo = 0; pageNo < MAX_PAGES; pageNo++) {
    const params = new URLSearchParams({ limit: "200", from: fromIso, ...extra });
    if (cursor) params.set("cursor", cursor);
    const page: ApiAuditPage = await apiGet<ApiAuditPage>(`/api/audit-logs?${params}`, "Load audit log");
    items.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return items;
}

export function useAuditFeed(fromIso: string, extra: Record<string, string> = {}) {
  const key = `audit-feed:${fromIso}:${new URLSearchParams(extra)}`;
  return useResource(key, () => loadAuditFeed(fromIso, extra), 60_000);
}

/** Midnight N days ago, as an RFC3339 string without milliseconds. */
export function daysAgoIso(days: number, now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - days);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

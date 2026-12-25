"use client";

/**
 * Organisation report data for the admin report pages (portfolio,
 * transactions, properties, entities, accountants), from the core API
 * orgreports package via the BFF routes under /api/orgs/{orgId}/...
 *
 * The caller's org comes from GET /api/users/me. Lists are fetched whole
 * (limit 5000) and filtered on the page — fine at current sizes; move the
 * filters to the server-side query params when an org outgrows it.
 */

import { useMemo } from "react";
import { apiGet } from "../../_console/lib/api";
import { useResource } from "../../_console/lib/useResource";
import { useCurrentUser } from "../../_console/lib/superAdminData";

export const ENTITY_TYPES = ["Individual", "Partnership", "Company (Pty Ltd)", "Trust", "SMSF"] as const;
export type EntityType = string;

export const PROPERTY_TYPES = ["Residential", "Commercial", "Vacant land"] as const;

/** How a transaction came to exist (derived server-side). */
export type TxSource = "Reconciliation" | "Document" | "Journal" | "Manual";
export const TX_SOURCES: TxSource[] = ["Reconciliation", "Document", "Journal", "Manual"];

export type ReportClient = {
  id: string;
  name: string;
  email: string;
  accountant: string;
  accountantId: string;
  isActive: boolean;
  entities: number;
  properties: number;
  value: number;
  transactions: number;
  toReview: number;
  createdAt: string | null;
};
export type ReportEntity = {
  id: string;
  name: string;
  type: EntityType;
  typeKey: string;
  clientId: string;
  client: string;
  accountant: string;
  accountantId: string;
  propertyIds: string[];
  value: number;
  transactions: number;
};
export type ReportProperty = {
  id: string;
  name: string;
  address: string;
  suburb: string;
  state: string;
  type: string;
  status: string;
  clientId: string;
  client: string;
  accountant: string;
  accountantId: string;
  entityId: string;
  entity: string;
  value: number;
  loan: number;
  loanStatus: string;
  /** Reviewed revenue over the trailing 12 months (ex-GST). */
  rentPerYear: number;
};
export type ReportTransaction = {
  id: string;
  date: string; // yyyy-mm-dd
  clientId: string;
  client: string;
  entityId: string;
  entity: string;
  property: string;
  kind: "Income" | "Expense";
  category: string;
  description: string;
  amount: number; // gross, positive; kind gives the sign
  gst: number;
  net: number;
  addedById: string;
  addedBy: string;
  source: TxSource;
  reviewed: boolean;
  reviewStatus: string;
  createdAt: string;
};
export type ReportAccountant = {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: "Active" | "Pending setup" | "Inactive";
  joinedAt: string | null;
  lastActiveAt: string | null;
  clients: number;
  entities: number;
  properties: number;
  portfolioValue: number;
  transactions: number;
  pendingReview: number;
  reviewed: number;
  reconciliationRate: number | null;
  addedByThem: number;
  documents: number;
  /** Only when requested with ?from&to: this window vs the equal one before it. */
  period?: {
    from: string;
    to: string;
    prevFrom: string;
    prevTo: string;
    transactions: number;
    prevTransactions: number;
    newClients: number;
    prevNewClients: number;
  };
};
export type ReconciledRow = { id: string; name: string; statements: number; documents: number; lines: number };

type Page<T> = { items: T[]; total: number };

const ALL = "limit=5000";

/** Category totals as GET /reports/portfolio and /reports/transactions return them:
 * leaf grain, reviewed only, ex-GST, by invoice date (Go categoryTotals). */
export type ReportCategoryTotal = { category: string; kind: "Income" | "Expense"; amount: number; count: number };

/** The signed-in admin's organisation id (undefined while loading). */
export function useOrgId() {
  const me = useCurrentUser();
  return { orgId: me.data?.orgId || undefined, error: me.error, isLoading: me.isLoading };
}

function orgPath(orgId: string, path: string) {
  return `/api/orgs/${encodeURIComponent(orgId)}${path}`;
}

/** One org-scoped GET, cached by path. */
export function useOrgResource<T>(path: string | null) {
  const org = useOrgId();
  const full = org.orgId && path ? orgPath(org.orgId, path) : null;
  const res = useResource<T>(full ? `orgreports:${full}` : null, () => apiGet<T>(full as string));
  return {
    data: res.data,
    error: org.error ?? res.error,
    isLoading: org.isLoading || res.isLoading || (!org.orgId && !org.error),
    reload: res.reload,
  };
}

export function useAccountants() {
  const res = useOrgResource<Page<ReportAccountant>>("/accountants");
  return { ...res, accountants: res.data?.items ?? [] };
}

/**
 * Everything the report pages compute from: clients, entities, properties,
 * and (when a window is given) the transactions dated inside it.
 */
export function useReportData(
  window?: { from: string; to: string } | null,
  need: { transactions?: boolean; clientId?: string } = {},
) {
  const clients = useOrgResource<Page<ReportClient>>(`/reports/clients`);
  const entities = useOrgResource<Page<ReportEntity>>(`/reports/entities?${ALL}`);
  const properties = useOrgResource<Page<ReportProperty>>(`/reports/properties?${ALL}`);
  const txPath = need.transactions
    ? `/reports/transactions?${ALL}${window ? `&from=${window.from}&to=${window.to}` : ""}${
        need.clientId ? `&client=${encodeURIComponent(need.clientId)}` : ""
      }`
    : null;
  const transactions = useOrgResource<Page<ReportTransaction> & { categories?: ReportCategoryTotal[] }>(txPath);
  const accountants = useAccountants();

  const parts = [clients, entities, properties, accountants, ...(txPath ? [transactions] : [])];
  const error = parts.find((p) => p.error)?.error;
  const isLoading = !error && parts.some((p) => p.isLoading);

  return useMemo(
    () => ({
      clients: clients.data?.items ?? [],
      entities: entities.data?.items ?? [],
      properties: properties.data?.items ?? [],
      transactions: transactions.data?.items ?? [],
      /** null until a Go build that serves it (older builds omit the field). */
      transactionCategories: transactions.data?.categories ?? null,
      accountants: accountantNames(accountants.accountants, clients.data?.items ?? []),
      propertyStatuses: [...new Set((properties.data?.items ?? []).map((p) => p.status).filter(Boolean))].sort(),
      isLoading,
      error,
      reload: () => parts.forEach((p) => p.reload()),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clients.data, entities.data, properties.data, transactions.data, accountants.data, isLoading, error],
  );
}

/** Accountant names for filter dropdowns: the roster, plus any name a client row carries. */
function accountantNames(roster: ReportAccountant[], clients: ReportClient[]) {
  const names = new Set(roster.map((a) => a.name));
  for (const c of clients) if (c.accountant) names.add(c.accountant);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** GET /reports/transactions/summary — used for "Bank statements reconciled". */
export type TransactionsSummary = {
  from: string;
  to: string;
  timezone: string;
  bucketUnit: "hour" | "day" | "month";
  points: { bucket: string; type: "income" | "expense" | "contra" | "journal"; count: number; amount: number; gst: number }[];
  byType: Record<"income" | "expense" | "contra" | "journal", { count: number; amount: number; gst: number }>;
  byAccountant: { id: string; name: string; count: number; income: number; expense: number; contra: number; journal: number }[];
  reconciled: ReconciledRow[];
};

export function useTransactionsSummary(params: { from: string; to: string; accountant?: string; type?: string } | null) {
  const qs = params
    ? new URLSearchParams(
        Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1]) && entry[1] !== "all"),
      ).toString()
    : "";
  return useOrgResource<TransactionsSummary>(params ? `/reports/transactions/summary?${qs}` : null);
}

/** Exact to the cent: never rounded, never K/M. */
export function money(value: number) {
  return `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const exactMoney = money;

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong";
}

/** "Today" / "Yesterday" / "3 days ago" / a date, from an ISO timestamp. */
export function lastActiveLabel(iso: string | null) {
  if (!iso) return "Never";
  const then = new Date(iso);
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(new Date()) - startOf(then)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return then.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

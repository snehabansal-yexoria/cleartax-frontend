import { formatDateAU } from "@/src/lib/dates";
import { formatAmountAU } from "@/src/lib/currency";
/**
 * Upcoming payments — the browser's calls. Used read-only on the client
 * dashboard, and with Mark as paid on the accountant's transaction pages
 * (all clients, or one client / entity / property).
 *
 * A reminder is a transaction the client saved with "Is this a regular
 * payment?" turned on: metadata.is_regular_payment, metadata.due_date and
 * metadata.alert_name (ClientAddTransactionViewNew). Amount, category,
 * property and entity come from that transaction.
 *
 * Endpoints (all through the Next BFF → Go API):
 *   GET  /api/transactions?regular_payment=true     reminders (open ones kept below)
 *   GET  /api/transactions?client_id=&search=       payments to link
 *   POST /api/entities/{entityId}/transactions      "Add a new transaction"
 *                                                   (metadata.paid_reminder_id closes it in the same tx)
 *   POST /api/reminders/{id}/{mark-paid|dismiss|reopen}
 *
 * State lives on the reminder's metadata.reminder_status (paid | dismissed |
 * absent = open), so every surface sees the same thing on its next fetch.
 */

export type UpcomingPayment = {
  /** The reminder's transaction id. */
  id: string;
  clientId: string;
  clientName: string;
  alertName: string;
  dueDate: string; // YYYY-MM-DD
  amount: number;
  type: string;
  categoryId: number;
  categoryName: string;
  subcategoryId: number;
  subcategoryName: string;
  entityId: string;
  entityName: string;
  propertyIds: string[];
  propertyNames: string[];
};

export type PaymentCandidate = {
  id: string;
  date: string;
  description: string;
  amount: number;
  propertyNames: string[];
  source: string;
};

/** Which reminders to load. Empty = everything the signed-in user can see. */
export type ReminderScope = {
  clientId?: string;
  entityId?: string;
  propertyId?: string;
};

export type Row = {
  id: string;
  clientId?: string;
  clientName?: string;
  type: string;
  categoryId: number;
  categoryName: string;
  subcategoryId: number;
  subcategoryName: string;
  invoiceDate: string;
  grossAmount: number;
  description: string | null;
  entityId: string;
  entityName: string;
  propertyIds: string[];
  propertyNames: string[];
  metadata: Record<string, unknown>;
  source?: string;
};

async function getPage(token: string, query: string): Promise<{ items: Row[]; total: number | null }> {
  const res = await fetch(`/api/transactions?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.message || data?.error || "Could not load transactions.");
  }
  const data = (await res.json()) as { items?: Row[]; total?: number };
  return { items: data.items ?? [], total: typeof data.total === "number" ? data.total : null };
}

async function getRows(token: string, query: string): Promise<Row[]> {
  return (await getPage(token, query)).items;
}

function scopeParams(scope: ReminderScope | undefined, q: URLSearchParams) {
  if (scope?.clientId) q.set("client_id", scope.clientId);
  if (scope?.entityId) q.set("entity_id", scope.entityId);
  if (scope?.propertyId) q.set("property_id", scope.propertyId);
}

const PAGE = 200;

function truthy(v: unknown): boolean {
  return v === true || v === "true" || v === 1 || v === "1";
}

/** True when this list row is an open payment reminder (Mark as paid applies). */
export function isOpenReminder(r: { metadata?: Record<string, unknown> | null }): boolean {
  const m = r.metadata ?? {};
  const due = typeof m.due_date === "string" ? m.due_date.slice(0, 10) : "";
  const status = typeof m.reminder_status === "string" ? m.reminder_status : "";
  return truthy(m.is_regular_payment) && /^\d{4}-\d{2}-\d{2}$/.test(due) && !status;
}

/** A transaction-list row as an UpcomingPayment. Call only when isOpenReminder(r). */
export function reminderFromRow(r: Row): UpcomingPayment {
  const m = r.metadata ?? {};
  const alert = typeof m.alert_name === "string" && m.alert_name.trim() ? m.alert_name.trim() : "";
  const propertyNames = r.propertyNames ?? [];
  const fallbackName = [r.subcategoryName || r.categoryName, propertyNames[0]].filter(Boolean).join(" - ");
  return {
    id: r.id,
    clientId: r.clientId ?? "",
    clientName: r.clientName ?? "",
    alertName: alert || fallbackName || r.description || "Payment",
    dueDate: String(m.due_date).slice(0, 10),
    amount: Math.abs(Number(r.grossAmount) || 0),
    type: r.type,
    categoryId: r.categoryId,
    categoryName: r.categoryName,
    subcategoryId: r.subcategoryId,
    subcategoryName: r.subcategoryName,
    entityId: r.entityId,
    entityName: r.entityName,
    propertyIds: r.propertyIds ?? [],
    propertyNames,
  };
}

/**
 * Open reminders in the scope, closest due date first. The Go API filters to
 * regular payments (regular_payment=true); closed ones are dropped here.
 */
export async function loadUpcomingPayments(
  token: string,
  scope?: ReminderScope,
  maxRows = PAGE,
): Promise<UpcomingPayment[]> {
  const rows: Row[] = [];
  for (let offset = 0; offset < maxRows; offset += PAGE) {
    const q = new URLSearchParams({
      regular_payment: "true",
      sort: "date",
      dir: "desc",
      limit: String(PAGE),
      offset: String(offset),
    });
    scopeParams(scope, q);
    const page = await getPage(token, q.toString());
    rows.push(...page.items);
    if (page.items.length < PAGE || (page.total !== null && offset + PAGE >= page.total)) break;
  }
  return rows
    .filter(isOpenReminder)
    .map(reminderFromRow)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/**
 * The newest transactions of the reminder's client, to pick the one that paid
 * it. Scoped to that client so an accountant never sees another client's rows.
 */
export async function loadPaymentCandidates(
  token: string,
  reminder: UpcomingPayment,
  search: string,
): Promise<PaymentCandidate[]> {
  const q = new URLSearchParams({ sort: "date", dir: "desc", limit: "50" });
  if (reminder.clientId) q.set("client_id", reminder.clientId);
  if (search.trim()) q.set("search", search.trim());
  const rows = await getRows(token, q.toString());
  return rows
    .filter((r) => r.id !== reminder.id)
    .map((r) => ({
      id: r.id,
      date: (r.invoiceDate || "").slice(0, 10),
      description: r.description || r.subcategoryName || r.categoryName || "Transaction",
      amount: Math.abs(Number(r.grossAmount) || 0),
      propertyNames: r.propertyNames ?? [],
      source: r.source ?? "",
    }));
}

async function post(url: string, token: string, body?: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.ok) return;
  const data = await res.json().catch(() => ({}));
  throw new Error(data?.message || data?.error || `Could not save (${res.status}). Try again.`);
}

export async function markReminderPaid(token: string, reminderId: string, paymentTransactionId: string) {
  await post(`/api/reminders/${encodeURIComponent(reminderId)}/mark-paid`, token, {
    transactionId: paymentTransactionId,
  });
}

export async function dismissReminder(token: string, reminderId: string) {
  await post(`/api/reminders/${encodeURIComponent(reminderId)}/dismiss`, token);
}

export async function reopenReminder(token: string, reminderId: string) {
  await post(`/api/reminders/${encodeURIComponent(reminderId)}/reopen`, token);
}

/**
 * "Add a new transaction" from the overlay: the same create call as the Add
 * Transaction page, copying the reminder's type, category and property.
 * Returns the new transaction's id.
 */
export async function addPaymentTransaction(
  token: string,
  reminder: UpcomingPayment,
  input: { date: string; amount: number; description: string },
): Promise<string> {
  const ids = reminder.propertyIds;
  const splits =
    ids.length <= 1
      ? ids.map((property_id) => ({ property_id, split_percentage: 100 }))
      : ids.map((property_id, i) => {
          const even = Number((100 / ids.length).toFixed(4));
          return { property_id, split_percentage: i === ids.length - 1 ? Number((100 - even * (ids.length - 1)).toFixed(4)) : even };
        });
  const body: Record<string, unknown> = {
    type: reminder.type,
    category_id: reminder.categoryId,
    ...(reminder.subcategoryId ? { subcategory_id: reminder.subcategoryId } : {}),
    invoice_date: input.date,
    gross_amount: input.amount,
    description: input.description.trim() || null,
    internal_remarks: null,
    is_asset_purchase: false,
    splits,
    metadata: { is_regular_payment: false, due_date: null, alert_name: null, paid_reminder_id: reminder.id },
  };
  const res = await fetch(`/api/entities/${encodeURIComponent(reminder.entityId)}/transactions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || `Could not save the transaction (${res.status}).`);
  return String(data?.id ?? data?.transaction?.id ?? "");
}

/** Whole days from today (local) to an ISO date; negative when overdue. */
export function daysUntil(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 86400000);
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function displayDate(iso: string): string {
  return formatDateAU(iso);
}

export function aud(n: number): string {
  return `A$ ${formatAmountAU(n)}`;
}

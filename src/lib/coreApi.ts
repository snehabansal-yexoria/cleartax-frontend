import { normalizeRoleName } from "./roleNames";

type CoreApiMethod = "GET" | "POST" | "PATCH" | "DELETE" | "PUT";

type CoreApiRequestOptions = {
  method?: CoreApiMethod;
  token?: string;
  body?: unknown;
  /**
   * Hard cap on the upstream round trip. Defaults to DEFAULT_CORE_TIMEOUT_MS;
   * routes that proxy a slower Go handler (documents: 60s) pass a longer one.
   */
  timeoutMs?: number;
  /** Extra upstream headers, e.g. clientTimingHeaders(req) or a service token. */
  headers?: Record<string, string>;
};

/**
 * Server-side check that coreApiRequest runs before every core call that
 * carries a bearer token. It returns the refusal to throw, or null to go
 * ahead. accessStatus.ts installs it as a temporary bridge: it refuses
 * suspended or disabled callers until the Go guard (cleartax/internal/access)
 * is deployed.
 *
 * The hook is stored on globalThis rather than imported. Client components
 * import this module for its types, and a static import would pull the
 * server-only rule (pg) into their bundles. globalThis is also the one object
 * that instrumentation.ts and every route bundle share in the server process.
 */
export type CoreAccessGate = (request: {
  method: CoreApiMethod;
  path: string;
  token: string;
}) => Promise<{ code: string; message: string } | null>;

export const CORE_ACCESS_GATE_KEY = Symbol.for("cleartax.coreAccessGate");

/** GET /me/access reports the caller's status, so the gate must never stand in front of it (Go exempts it too). */
function isAccessStatusRequest(method: CoreApiMethod, path: string): boolean {
  return method === "GET" && path.split("?")[0] === "/me/access";
}

async function runCoreAccessGate(
  method: CoreApiMethod,
  path: string,
  token: string,
): Promise<CoreApiError | null> {
  if (typeof window !== "undefined" || isAccessStatusRequest(method, path)) return null;
  const gate = (globalThis as Record<symbol, unknown>)[CORE_ACCESS_GATE_KEY];
  if (typeof gate !== "function") return null;
  let refusal: { code: string; message: string } | null;
  try {
    refusal = await (gate as CoreAccessGate)({ method, path, token });
  } catch {
    // Fail open, as the rest of the Next-side access check does. Core still
    // enforces the rule itself once its guard is live.
    return null;
  }
  if (!refusal) return null;
  // Built the same way as Go's 403 {"code","message"}, so every route's catch
  // (accessBlockFromError, renderUpstreamError) handles it as a core refusal.
  return new CoreApiError({
    status: 403,
    statusText: "Forbidden",
    code: refusal.code,
    upstreamMessage: refusal.message,
    bodyExcerpt: "",
    method,
    path,
    payload: { code: refusal.code, message: refusal.message },
  });
}

/** Action-timing headers the browser sends (see _console/lib/api.ts). */
export const CLIENT_TIMING_HEADERS = ["x-client-time", "x-client-action", "x-client-page"] as const;

/**
 * Copy X-Client-Time / -Action / -Page from the incoming BFF request so the Go
 * RequestTiming middleware can time the user's click end to end.
 */
export function clientTimingHeaders(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of CLIENT_TIMING_HEADERS) {
    const value = req.headers.get(name);
    if (value) out[name] = value.slice(0, 255);
  }
  return out;
}

/**
 * Longer than the longest common Go handler timeout (30s) so the backend's own
 * 504 wins whenever it can; this is a backstop for a hung socket, not the
 * primary deadline.
 */
export const DEFAULT_CORE_TIMEOUT_MS = 35_000;

/** For routes proxying the documents handler, whose Go timeout is 60s. */
export const CORE_DOCUMENTS_TIMEOUT_MS = 65_000;

type RawRecord = Record<string, unknown>;

export type CoreUser = {
  id: string;
  email: string;
  fullName: string;
  role: string;
  roleId: number | null;
  orgId: string;
  orgName: string;
  status: string;
  phoneNumber: string;
  invitedBy: string;
  invitedByEmail: string;
  createdAt: string | null;
  assignedAccountantId: string;
  assignedAccountantName: string;
};

export type CoreOrganization = {
  id: string;
  name: string;
  email: string;
  tenantCode: string;
  // Optional profile fields the organisations endpoint already returns; used by
  // the super admin console. Absent values stay empty/null.
  contactNumber?: string;
  addressLine1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  subscriptionPlan?: string;
  maxUsersAllowed?: number | null;
  isActive?: boolean | null;
  createdAt?: string | null;
  // Migration 0061 settings.
  timeZone?: string;
  fyStartMonth?: number | null;
  storageLimitGb?: number | null;
  trialEndsAt?: string | null;
  logoKey?: string | null;
};

export type EntityType =
  | "individual"
  | "partnership"
  | "company"
  | "trust"
  | "smsf";

export type PropertyType = "residential" | "commercial" | "vacant_land";

export type CoreBeneficiary = {
  id?: number;
  name: string;
  userId?: string | null;
  ownershipPercentage: number;
  position?: number;
};

/**
 * The regional manager assigned to an entity. Not part of the core API's
 * entity shape: the BFF (`app/api/entities/[id]/route.ts`) reads it from the
 * frontend's direct DB connection and grafts it on.
 */
export type CoreRegionalManager = {
  id: string;
  name: string;
  email: string;
  role: string;
};

export type CoreEntity = {
  id: string;
  orgId: string;
  entityType: EntityType;
  name: string;
  createdFor: string;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  beneficiaries: CoreBeneficiary[];
  enabled: boolean;
  reconciled: boolean;
  reconciledAt: string | null;
  trustType?: string;
  propertiesCount: number;
  transactionsCount: number;
  /**
   * GST registration (migration 0054). "unknown" until an accountant records
   * it — and the reports treat unknown exactly as they did before the field
   * existed (the BAS view), so nothing changes for an entity nobody has set.
   */
  gstStatus: CoreGstRegistrationStatus;
  gstBasis: CoreGstBasis | null;
  basFrequency: CoreBasFrequency | null;
  /**
   * Present only on responses from the entity BFF (`GET/PATCH
   * /api/entities/{id}`); `null` there means nobody is assigned. Absent on
   * everything that comes straight from the core API.
   */
  regionalManager?: CoreRegionalManager | null;
};

export type CoreGstRegistrationStatus = "registered" | "not_registered" | "unknown";
export type CoreGstBasis = "cash" | "accruals";
export type CoreBasFrequency = "monthly" | "quarterly" | "annually";

export function toGstRegistrationStatus(value: unknown): CoreGstRegistrationStatus {
  const s = toStringValue(value);
  return s === "registered" || s === "not_registered" ? s : "unknown";
}

function toGstBasis(value: unknown): CoreGstBasis | null {
  const s = toStringValue(value);
  return s === "cash" || s === "accruals" ? s : null;
}

function toBasFrequency(value: unknown): CoreBasFrequency | null {
  const s = toStringValue(value);
  return s === "monthly" || s === "quarterly" || s === "annually" ? s : null;
}

export type CorePropertyOwner = {
  id?: number;
  entityBeneficiaryId?: number | null;
  ownerName: string;
  userId?: string | null;
  ownershipPercentage: number;
  position?: number;
};

export type CoreProperty = {
  id: string;
  orgId: string;
  entityId: string;
  createdFor: string;
  name: string;
  propertyType: PropertyType;
  locationText: string;
  estimatedMarketValue: number;
  purchaseDate: string;
  settlementDate?: string;
  contractDate: string | null;
  purchaseAmount: number;
  /** Set once the Capital Gain flow has marked the property as sold. */
  soldDate: string | null;
  sellingAmount: number | null;
  hasDepreciationSchedule: boolean;
  status: string;
  imageUrl: string | null;
  loanDetails: Record<string, unknown> | null;
  enabled: boolean;
  reconciled: boolean;
  reconciledAt: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  owners: CorePropertyOwner[];
};

export type CoreTaskStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "cancelled";

export type CoreTaskPerson = {
  id: string;
  name: string;
};

export type CoreTask = {
  id: string;
  orgId: string;
  name: string;
  description: string;
  assignedBy: CoreTaskPerson;
  assignedTo: CoreTaskPerson;
  deadline: string;
  status: CoreTaskStatus;
  actionFeedback: string | null;
  completedAt: string | null;
  // Derived per caller by the backend: "my" (caller is assignee) or
  // "assigned" (caller is assigner).
  type: "my" | "assigned";
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

function getCoreApiBaseUrl() {
  const baseUrl =
    process.env.CORE_API_BASE_URL || process.env.NEXT_PUBLIC_CORE_API_BASE_URL;

  if (!baseUrl) {
    throw new Error("CORE_API_BASE_URL is not configured");
  }

  return baseUrl.replace(/\/+$/, "");
}

function getJsonArray(payload: unknown): RawRecord[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is RawRecord => typeof item === "object" && item !== null,
    );
  }

  if (typeof payload !== "object" || payload === null) {
    return [];
  }

  const record = payload as RawRecord;
  const candidates = [
    record.data,
    record.items,
    record.users,
    record.organisations,
    record.organizations,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter(
        (item): item is RawRecord => typeof item === "object" && item !== null,
      );
    }
  }

  return [];
}

function getJsonObject(payload: unknown): RawRecord {
  if (typeof payload !== "object" || payload === null) {
    return {};
  }

  const record = payload as RawRecord;
  const candidates = [
    record.data,
    record.item,
    record.user,
    record.organization,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "object" && candidate !== null) {
      return candidate as RawRecord;
    }
  }

  return record;
}

function toStringValue(value: unknown) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function toNumberValue(value: unknown) {
  const asNumber =
    typeof value === "number"
      ? value
      : Number.parseInt(toStringValue(value), 10);
  return Number.isNaN(asNumber) ? null : asNumber;
}

function toFloatValue(value: unknown) {
  const asNumber =
    typeof value === "number" ? value : Number.parseFloat(toStringValue(value));
  return Number.isNaN(asNumber) ? 0 : asNumber;
}

function getRoleName(raw: RawRecord) {
  return normalizeRoleName(raw.role || raw.role_name || raw.roleName);
}

export function getCoreApiBearerFromRequest(req: Request, fallbackToken = "") {
  const header = req.headers.get("authorization") || "";
  const [scheme, value] = header.split(" ");

  if (scheme?.toLowerCase() === "bearer" && value) {
    return value;
  }

  return fallbackToken;
}

export function getCoreRoleId(role: string) {
  const normalized = normalizeRoleName(role);
  const roleIds: Record<string, number> = {
    super_admin: 1,
    admin: 2,
    accountant: 3,
    client: 4,
    user: 4,
  };

  return roleIds[normalized] ?? null;
}

export function normalizeCoreUser(raw: RawRecord): CoreUser {
  return {
    id: toStringValue(raw.id || raw.user_id || raw.userId),
    email: toStringValue(raw.email),
    fullName: toStringValue(raw.full_name || raw.fullName),
    role: getRoleName(raw),
    roleId: toNumberValue(raw.role_id || raw.roleId),
    orgId: toStringValue(raw.org_id || raw.organization_id || raw.orgId),
    orgName: toStringValue(
      raw.org_name || raw.organization_name || raw.orgName,
    ),
    status: toStringValue(
      raw.status || (raw.is_active === false ? "INACTIVE" : "ACTIVE"),
    ),
    phoneNumber: toStringValue(
      raw.phone || raw.phone_number || raw.phoneNumber,
    ),
    invitedBy: toStringValue(raw.invited_by || raw.invitedBy || raw.created_by),
    invitedByEmail: toStringValue(raw.invited_by_email || raw.invitedByEmail),
    createdAt:
      raw.created_at == null && raw.createdAt == null
        ? null
        : toStringValue(raw.created_at || raw.createdAt) || null,
    assignedAccountantId: toStringValue(
      raw.assigned_accountant_id || raw.assignedAccountantId,
    ),
    assignedAccountantName: toStringValue(
      raw.assigned_accountant_name || raw.assignedAccountantName,
    ),
  };
}

export function normalizeCoreOrganization(raw: RawRecord): CoreOrganization {
  return {
    id: toStringValue(raw.id || raw.org_id || raw.orgId),
    name: toStringValue(raw.name || raw.org_name || raw.orgName),
    email: toStringValue(raw.org_email || raw.email),
    tenantCode: toStringValue(raw.tenant_code || raw.tenantCode),
    contactNumber: toStringValue(raw.contact_number || raw.contactNumber),
    addressLine1: toStringValue(raw.address_line1 || raw.addressLine1),
    city: toStringValue(raw.city),
    state: toStringValue(raw.state),
    postalCode: toStringValue(raw.postal_code || raw.postalCode),
    country: toStringValue(raw.country),
    subscriptionPlan: toStringValue(raw.subscription_plan || raw.subscriptionPlan),
    maxUsersAllowed: toNumberValue(raw.max_users_allowed ?? raw.maxUsersAllowed),
    isActive:
      typeof raw.is_active === "boolean"
        ? raw.is_active
        : typeof raw.isActive === "boolean"
          ? raw.isActive
          : null,
    createdAt: toStringValue(raw.created_at || raw.createdAt) || null,
    timeZone: toStringValue(raw.time_zone),
    fyStartMonth: toNumberValue(raw.fy_start_month),
    storageLimitGb: toNumberValue(raw.storage_limit_gb),
    trialEndsAt: toStringValue(raw.trial_ends_at) || null,
    logoKey: toStringValue(raw.logo_key) || null,
  };
}

export class CoreApiError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly code: string | null;
  readonly upstreamMessage: string | null;
  readonly bodyExcerpt: string;
  readonly method: string;
  readonly path: string;
  readonly payload: unknown;

  constructor(init: {
    status: number;
    statusText: string;
    code: string | null;
    upstreamMessage: string | null;
    bodyExcerpt: string;
    method: string;
    path: string;
    payload: unknown;
  }) {
    const upstream = init.upstreamMessage ? `: ${init.upstreamMessage}` : "";
    const excerpt = init.bodyExcerpt ? ` — body: ${init.bodyExcerpt}` : "";
    super(
      `Core API ${init.method} ${init.path} failed (${init.status} ${init.statusText})${upstream}${excerpt}`,
    );
    this.name = "CoreApiError";
    this.status = init.status;
    this.statusText = init.statusText;
    this.code = init.code;
    this.upstreamMessage = init.upstreamMessage;
    this.bodyExcerpt = init.bodyExcerpt;
    this.method = init.method;
    this.path = init.path;
    this.payload = init.payload;
  }
}

function readStringField(payload: unknown, key: string): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const value = (payload as RawRecord)[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error
    ? String((error as { name?: unknown }).name)
    : "";
}

function errorCauseMessage(error: unknown): string {
  const cause =
    typeof error === "object" && error !== null && "cause" in error
      ? (error as { cause?: unknown }).cause
      : undefined;
  return cause instanceof Error ? cause.message : "";
}

/**
 * A fetch that never produced a response — the socket timed out or the host
 * was unreachable — as a CoreApiError, so renderUpstreamError returns
 * structured JSON instead of a bare 502 with the raw error text.
 */
function toUpstreamFailure(
  error: unknown,
  method: string,
  path: string,
  timeoutMs: number,
): CoreApiError {
  const timedOut = errorName(error) === "TimeoutError";
  const cause = errorCauseMessage(error);
  return new CoreApiError({
    status: 504,
    statusText: "Gateway Timeout",
    code: timedOut ? "upstream_timeout" : "upstream_unreachable",
    upstreamMessage: timedOut
      ? `The core API did not respond within ${Math.round(timeoutMs / 1000)}s.`
      : `Could not reach the core API${cause ? ` (${cause})` : ""}.`,
    bodyExcerpt: "",
    method,
    path,
    payload: null,
  });
}

export async function coreApiRequest<T = unknown>(
  path: string,
  { method = "GET", token, body, timeoutMs, headers: extraHeaders }: CoreApiRequestOptions = {},
) {
  const headers: Record<string, string> = {
    ...extraHeaders,
    Accept: "application/json",
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
    const refused = await runCoreAccessGate(method, path, token);
    if (refused) throw refused;
  }

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const timeout = timeoutMs ?? DEFAULT_CORE_TIMEOUT_MS;
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${getCoreApiBaseUrl()}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
    // The signal also covers reading the body: a server that sends headers and
    // then stalls would otherwise hang here past the deadline.
    text = await response.text();
  } catch (error) {
    throw toUpstreamFailure(error, method, path, timeout);
  }

  let payload: unknown = null;
  let parseError: Error | null = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch (error) {
      parseError = error instanceof Error ? error : new Error(String(error));
    }
  }

  if (!response.ok) {
    const upstreamMessage =
      readStringField(payload, "message") || readStringField(payload, "error");
    const bodyExcerpt = parseError
      ? text.slice(0, 500).replace(/\s+/g, " ").trim()
      : "";
    throw new CoreApiError({
      status: response.status,
      statusText: response.statusText,
      code: readStringField(payload, "code"),
      upstreamMessage,
      bodyExcerpt,
      method,
      path,
      payload,
    });
  }

  if (parseError) {
    throw new Error(
      `Core API ${method} ${path} returned non-JSON body (status ${response.status}): ${text.slice(0, 200)}`,
    );
  }

  return payload as T;
}

export async function listCoreOrganizations(
  token: string,
  opts: { includeInactive?: boolean } = {},
) {
  const payload = await coreApiRequest(
    opts.includeInactive ? "/organisations?include_inactive=true" : "/organisations",
    { token },
  );
  return getJsonArray(payload).map(normalizeCoreOrganization);
}

export async function getCoreOrganizationById(token: string, orgId: string) {
  const payload = await coreApiRequest(`/organisations/${orgId}`, { token });
  return normalizeCoreOrganization(getJsonObject(payload));
}

export async function createCoreOrganization(
  token: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest("/organisations", {
    method: "POST",
    token,
    body,
  });
  return normalizeCoreOrganization(getJsonObject(payload));
}

export async function listCoreUsers(token: string) {
  const payload = await coreApiRequest("/users", { token });
  return getJsonArray(payload).map(normalizeCoreUser);
}

export interface CoreClient {
  id: string;
  email: string;
  fullName: string;
  phoneNumber: string;
  status: string;
  joinedAt: string;
  assignedAccountantId: string | null;
  assignedAccountantName: string | null;
  invitedByEmail: string;
  propertiesCount: number;
  totalMarketValue: number;
  isAssignedToCurrentAccountant: boolean;
  isAssignedToAnotherAccountant: boolean;
}

function normalizeCoreClient(raw: RawRecord): CoreClient {
  const assignedId = raw.assigned_accountant_id ?? raw.assignedAccountantId;
  const assignedName = raw.assigned_accountant_name ?? raw.assignedAccountantName;

  return {
    id: toStringValue(raw.id),
    email: toStringValue(raw.email),
    fullName: toStringValue(raw.full_name ?? raw.fullName),
    phoneNumber: toStringValue(raw.phone_number ?? raw.phoneNumber),
    status: toStringValue(raw.status),
    joinedAt: toStringValue(raw.joined_at ?? raw.joinedAt),
    assignedAccountantId: assignedId == null ? null : toStringValue(assignedId) || null,
    assignedAccountantName:
      assignedName == null ? null : toStringValue(assignedName) || null,
    invitedByEmail: toStringValue(raw.invited_by_email ?? raw.invitedByEmail),
    propertiesCount: toNumberValue(raw.properties_count ?? raw.propertiesCount) ?? 0,
    totalMarketValue: toFloatValue(raw.total_market_value ?? raw.totalMarketValue),
    isAssignedToCurrentAccountant: Boolean(
      raw.is_assigned_to_current_accountant ?? raw.isAssignedToCurrentAccountant,
    ),
    isAssignedToAnotherAccountant: Boolean(
      raw.is_assigned_to_another_accountant ?? raw.isAssignedToAnotherAccountant,
    ),
  };
}

// Server-side aggregate of org clients with property counts/values — replaces
// the per-client entities + per-entity properties fan-out.
export async function listCoreClients(
  token: string,
  params?: { scope?: "mine" | "all" },
) {
  const query = params?.scope === "mine" ? "?scope=mine" : "";
  const payload = await coreApiRequest(`/clients${query}`, { token });
  return getJsonArray(payload).map(normalizeCoreClient);
}

// Single enriched client by id — lets the detail page avoid pulling the whole
// client list to find one row.
export async function getCoreClient(token: string, id: string) {
  const payload = await coreApiRequest(
    `/clients/${encodeURIComponent(id)}`,
    { token },
  );
  return normalizeCoreClient(getJsonObject(payload));
}

// Dashboard stat-card numbers (counts/totals only — no client list).
export interface CoreAccountantSummary {
  pendingInvitations: number;
  registeredClients: number;
  managedClients: number;
  totalProperties: number;
  totalMarketValue: number;
}

export async function getCoreAccountantSummary(
  token: string,
): Promise<CoreAccountantSummary> {
  const raw = getJsonObject(await coreApiRequest("/accountant/summary", { token }));
  return {
    pendingInvitations: toNumberValue(raw.pending_invitations) ?? 0,
    registeredClients: toNumberValue(raw.registered_clients) ?? 0,
    managedClients: toNumberValue(raw.managed_clients) ?? 0,
    totalProperties: toNumberValue(raw.total_properties) ?? 0,
    totalMarketValue: toFloatValue(raw.total_market_value),
  };
}

// Notifications. Rows are written by the backend when a routed audit event is
// recorded; title and body arrive already worded for the reader.
export const NOTIFICATION_CATEGORIES = [
  "property",
  "entity",
  "transaction",
  "reconciliation",
  "journal",
  "document",
  "client_bank",
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export interface CoreNotification {
  id: string;
  eventType: string;
  category: string;
  title: string;
  body: string;
  recipientRole: "client" | "accountant";
  actorName: string;
  clientId: string;
  clientName: string;
  recordType: string;
  recordId: string;
  recordName: string;
  count: number;
  createdAt: string;
  updatedAt: string;
  /** When the recipient read it; null while unread. Server-side (0053). */
  readAt: string | null;
}

export interface CoreNotificationPage {
  items: CoreNotification[];
  nextCursor: string | null;
  /** The recipient's total unread, regardless of category / cursor / limit. */
  unreadCount: number;
}

function normalizeCoreNotification(raw: RawRecord): CoreNotification {
  const actor = getJsonObject(raw.actor);
  const client = getJsonObject(raw.client);
  const record = getJsonObject(raw.record);
  return {
    id: toStringValue(raw.id),
    eventType: toStringValue(raw.event_type),
    category: toStringValue(raw.category),
    title: toStringValue(raw.title),
    body: toStringValue(raw.body),
    recipientRole:
      toStringValue(raw.recipient_role) === "accountant" ? "accountant" : "client",
    actorName: toStringValue(actor.name),
    clientId: toStringValue(client.id),
    clientName: toStringValue(client.name),
    recordType: toStringValue(record.type),
    recordId: toStringValue(record.id),
    recordName: toStringValue(record.name),
    count: toNumberValue(raw.count) ?? 1,
    createdAt: toStringValue(raw.created_at),
    updatedAt: toStringValue(raw.updated_at) || toStringValue(raw.created_at),
    readAt: toStringValue(raw.read_at) || null,
  };
}

export async function listCoreNotifications(
  token: string,
  params?: { limit?: number; cursor?: string; category?: string },
): Promise<CoreNotificationPage> {
  const query = new URLSearchParams();
  if (params?.limit) query.set("limit", String(params.limit));
  if (params?.cursor) query.set("cursor", params.cursor);
  if (params?.category) query.set("category", params.category);
  const qs = query.toString();
  const raw = getJsonObject(
    await coreApiRequest(`/notifications${qs ? `?${qs}` : ""}`, { token }),
  );
  return {
    items: getJsonArray(raw.items).map(normalizeCoreNotification),
    nextCursor: toStringValue(raw.next_cursor) || null,
    unreadCount: toNumberValue(raw.unread_count) ?? 0,
  };
}

/**
 * POST /notifications/read — mark the caller's own notifications read, either
 * the given ids or everything. The backend only touches the recipient's own
 * unread rows; someone else's id is silently not counted.
 */
export async function markCoreNotificationsRead(
  token: string,
  body: { ids: string[] } | { all: true },
): Promise<{ updated: number; unreadCount: number }> {
  const raw = getJsonObject(
    await coreApiRequest("/notifications/read", { method: "POST", token, body }),
  );
  return {
    updated: toNumberValue(raw.updated) ?? 0,
    unreadCount: toNumberValue(raw.unread_count) ?? 0,
  };
}

// Emailed documents (migration 0055). Clients email files to the documents
// address; each attachment waits in the client's inbox, with no transaction,
// until their accountant files it (a transaction create carrying the
// document_id), rejects it with a note, or discards it. All org-scoped.
export type CoreInboxStatus = "pending" | "filed" | "rejected" | "discarded";

export type CoreInboxDocument = {
  id: string;
  clientId: string;
  clientName: string;
  assignedAccountantName: string;
  clientUnassigned: boolean;
  fileName: string;
  mimeType: string;
  fileSize: number | null;
  s3Key: string;
  status: CoreInboxStatus;
  note: string;
  actionedByName: string;
  actionedAt: string | null;
  processingStatus: string;
  createdAt: string;
  emailFrom: string;
  emailSubject: string;
  receivedAt: string | null;
  duplicate: boolean;
  transactionId: string | null;
  transactionEntityId: string | null;
  viewUrl: string | null;
};

export type CoreInboxPage = {
  items: CoreInboxDocument[];
  nextCursor: string | null;
  pendingCount: number;
};

const INBOX_STATUSES: CoreInboxStatus[] = ["pending", "filed", "rejected", "discarded"];

function normalizeCoreInboxDocument(raw: RawRecord): CoreInboxDocument {
  const status = toStringValue(raw.inbox_status) as CoreInboxStatus;
  return {
    id: toStringValue(raw.id),
    clientId: toStringValue(raw.client_id),
    clientName: toStringValue(raw.client_name),
    assignedAccountantName: toStringValue(raw.assigned_accountant_name),
    clientUnassigned: raw.client_unassigned === true,
    fileName: toStringValue(raw.file_name),
    mimeType: toStringValue(raw.mime_type),
    fileSize: toNumberValue(raw.file_size),
    s3Key: toStringValue(raw.s3_key),
    status: INBOX_STATUSES.includes(status) ? status : "pending",
    note: toStringValue(raw.inbox_note),
    actionedByName: toStringValue(raw.inbox_actioned_by_name),
    actionedAt: toStringValue(raw.inbox_actioned_at) || null,
    processingStatus: toStringValue(raw.processing_status),
    createdAt: toStringValue(raw.created_at),
    emailFrom: toStringValue(raw.email_from),
    emailSubject: toStringValue(raw.email_subject),
    receivedAt: toStringValue(raw.received_at) || null,
    duplicate: raw.duplicate === true,
    transactionId: toStringValue(raw.transaction_id) || null,
    transactionEntityId: toStringValue(raw.transaction_entity_id) || null,
    viewUrl: toStringValue(raw.view_url) || null,
  };
}

function inboxPath(orgId: string, suffix = "") {
  return `/orgs/${encodeURIComponent(orgId)}/document-inbox${suffix}`;
}

export async function listCoreInboxDocuments(
  token: string,
  orgId: string,
  params?: { status?: CoreInboxStatus | "all"; clientId?: string; limit?: number; cursor?: string },
): Promise<CoreInboxPage> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.clientId) query.set("client_id", params.clientId);
  if (params?.limit) query.set("limit", String(params.limit));
  if (params?.cursor) query.set("cursor", params.cursor);
  const qs = query.toString();
  const raw = getJsonObject(
    await coreApiRequest(inboxPath(orgId, qs ? `?${qs}` : ""), { token }),
  );
  return {
    items: getJsonArray(raw.items).map(normalizeCoreInboxDocument),
    nextCursor: toStringValue(raw.next_cursor) || null,
    pendingCount: toNumberValue(raw.pending_count) ?? 0,
  };
}

export async function getCoreInboxDocument(
  token: string,
  orgId: string,
  docId: string,
): Promise<CoreInboxDocument> {
  const raw = getJsonObject(
    await coreApiRequest(inboxPath(orgId, `/${encodeURIComponent(docId)}`), {
      token,
      timeoutMs: CORE_DOCUMENTS_TIMEOUT_MS,
    }),
  );
  return normalizeCoreInboxDocument(raw);
}

// Reject (note required; the client sees it) or discard (silent) one pending
// emailed document. Accountant/admin only — the backend 403s clients.
export async function actionCoreInboxDocument(
  token: string,
  orgId: string,
  docId: string,
  action: "reject" | "discard",
  note?: string,
): Promise<CoreInboxDocument> {
  const body = action === "reject" ? { note: note ?? "" } : { reason: note ?? "" };
  const raw = getJsonObject(
    await coreApiRequest(inboxPath(orgId, `/${encodeURIComponent(docId)}/${action}`), {
      method: "POST",
      token,
      body,
    }),
  );
  return normalizeCoreInboxDocument(raw);
}

export async function getCoreInboxAddress(
  token: string,
  orgId: string,
): Promise<{ address: string; enabled: boolean }> {
  const raw = getJsonObject(await coreApiRequest(inboxPath(orgId, "/address"), { token }));
  return { address: toStringValue(raw.address), enabled: raw.enabled === true };
}

// Client ↔ accountant assignment. The backend writes the change and its
// accountant.assigned / accountant.reassigned audit row in one transaction,
// which is what creates the client's and new accountant's notifications.
// Callers gate these behind USE_CORE_CLIENT_ASSIGNMENT until migration 0051
// and the matching backend deploy are live.
export function isCoreClientAssignmentEnabled() {
  return process.env.USE_CORE_CLIENT_ASSIGNMENT === "true";
}

export interface CoreAssignClientsResult {
  assignedClientIds: string[];
  assignedAccountantId: string;
  assignedCount: number;
}

export async function assignCoreClients(
  token: string,
  clientIds: string[],
): Promise<CoreAssignClientsResult> {
  const raw = getJsonObject(
    await coreApiRequest("/clients/assign", {
      method: "POST",
      token,
      body: { client_ids: clientIds },
    }),
  );
  const ids = Array.isArray(raw.assigned_client_ids)
    ? raw.assigned_client_ids.map((id) => toStringValue(id)).filter(Boolean)
    : [];
  return {
    assignedClientIds: ids,
    assignedAccountantId: toStringValue(raw.assigned_accountant_id),
    assignedCount: toNumberValue(raw.assigned_count) ?? ids.length,
  };
}

export async function transferCoreClient(
  token: string,
  clientId: string,
  toAccountantId: string,
  reason?: string,
) {
  await coreApiRequest(`/clients/${encodeURIComponent(clientId)}/transfer`, {
    method: "POST",
    token,
    body: { to_accountant_id: toAccountantId, reason: reason ?? null },
  });
}

export async function createCoreUser(
  token: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest("/users", {
    method: "POST",
    token,
    body,
  });
  return normalizeCoreUser(getJsonObject(payload));
}

export async function updateCoreUser(
  token: string,
  id: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest(`/users/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
  return normalizeCoreUser(getJsonObject(payload));
}

function normalizeBeneficiary(raw: RawRecord): CoreBeneficiary {
  const userIdRaw = raw.user_id ?? raw.userId;
  const pctRaw = raw.ownership_percentage ?? raw.ownershipPercentage;
  const posRaw = raw.position;

  return {
    id:
      typeof raw.id === "number"
        ? raw.id
        : typeof raw.id === "string"
          ? Number.parseInt(raw.id, 10) || undefined
          : undefined,
    name: toStringValue(raw.name),
    userId: userIdRaw == null ? null : toStringValue(userIdRaw) || null,
    ownershipPercentage:
      typeof pctRaw === "number"
        ? pctRaw
        : Number.parseFloat(toStringValue(pctRaw)) || 0,
    position: typeof posRaw === "number" ? posRaw : undefined,
  };
}

export function normalizeCoreEntity(raw: RawRecord): CoreEntity {
  const beneficiariesRaw = Array.isArray(raw.beneficiaries)
    ? raw.beneficiaries
    : [];

  return {
    id: toStringValue(raw.id),
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    entityType: (toStringValue(
      raw.entity_type ?? raw.entityType,
    ).toLowerCase() || "individual") as EntityType,
    name: toStringValue(raw.name),
    createdFor: toStringValue(raw.created_for ?? raw.createdFor),
    createdBy: toStringValue(raw.created_by ?? raw.createdBy),
    updatedBy:
      raw.updated_by == null && raw.updatedBy == null
        ? null
        : toStringValue(raw.updated_by ?? raw.updatedBy) || null,
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
    beneficiaries: beneficiariesRaw
      .filter((b): b is RawRecord => typeof b === "object" && b !== null)
      .map(normalizeBeneficiary),
    // Default true so a backend that predates the enabled column doesn't
    // render everything as disabled.
    enabled: raw.enabled == null ? true : Boolean(raw.enabled),
    reconciled: Boolean(raw.reconciled ?? false),
    reconciledAt: raw.reconciled_at != null ? toStringValue(raw.reconciled_at) : null,
    trustType: raw.trust_type != null ? toStringValue(raw.trust_type) : undefined,
    propertiesCount: toNumberValue(raw.properties_count ?? raw.propertiesCount) ?? 0,
    transactionsCount: toNumberValue(raw.transactions_count ?? raw.transactionsCount) ?? 0,
    // A backend that predates 0054 sends none of these: unknown / null.
    gstStatus: toGstRegistrationStatus(raw.gst_status ?? raw.gstStatus),
    gstBasis: toGstBasis(raw.gst_basis ?? raw.gstBasis),
    basFrequency: toBasFrequency(raw.bas_frequency ?? raw.basFrequency),
  };
}

export async function listCoreEntities(
  token: string,
  params?: { clientId?: string },
) {
  const query = params?.clientId
    ? `?client_id=${encodeURIComponent(params.clientId)}`
    : "";
  const payload = await coreApiRequest(`/entities${query}`, { token });
  return getJsonArray(payload).map(normalizeCoreEntity);
}

export async function getCoreEntity(token: string, id: string) {
  const payload = await coreApiRequest(`/entities/${encodeURIComponent(id)}`, {
    token,
  });
  return normalizeCoreEntity(getJsonObject(payload));
}

export async function createCoreEntity(
  token: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest("/entities", {
    method: "POST",
    token,
    body,
  });
  return normalizeCoreEntity(getJsonObject(payload));
}

export async function updateCoreEntity(
  token: string,
  id: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest(`/entities/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
  return normalizeCoreEntity(getJsonObject(payload));
}

export async function deleteCoreEntity(token: string, id: string) {
  await coreApiRequest(`/entities/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
  });
}

function normalizeCoreTaskPerson(raw: unknown): CoreTaskPerson {
  if (typeof raw !== "object" || raw === null) {
    return { id: toStringValue(raw), name: "" };
  }
  const record = raw as RawRecord;
  return {
    id: toStringValue(record.id),
    name: toStringValue(record.name),
  };
}

export function normalizeCoreTask(raw: RawRecord): CoreTask {
  return {
    id: toStringValue(raw.id),
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    name: toStringValue(raw.name),
    description: toStringValue(raw.description),
    assignedBy: normalizeCoreTaskPerson(raw.assigned_by ?? raw.assignedBy),
    assignedTo: normalizeCoreTaskPerson(raw.assigned_to ?? raw.assignedTo),
    deadline: toStringValue(raw.deadline),
    status: (toStringValue(raw.status).toLowerCase() ||
      "pending") as CoreTaskStatus,
    actionFeedback:
      raw.action_feedback == null && raw.actionFeedback == null
        ? null
        : toStringValue(raw.action_feedback ?? raw.actionFeedback) || null,
    completedAt:
      raw.completed_at == null && raw.completedAt == null
        ? null
        : toStringValue(raw.completed_at ?? raw.completedAt) || null,
    type: toStringValue(raw.type) === "assigned" ? "assigned" : "my",
    createdBy: toStringValue(raw.created_by ?? raw.createdBy),
    updatedBy:
      raw.updated_by == null && raw.updatedBy == null
        ? null
        : toStringValue(raw.updated_by ?? raw.updatedBy) || null,
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
  };
}

export async function listCoreTasks(
  token: string,
  params?: { type?: string; status?: string },
) {
  const query = new URLSearchParams();
  if (params?.type) query.set("type", params.type);
  if (params?.status) query.set("status", params.status);
  const qs = query.toString();
  const payload = await coreApiRequest(`/tasks${qs ? `?${qs}` : ""}`, { token });
  return getJsonArray(payload).map(normalizeCoreTask);
}

export async function createCoreTask(
  token: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest("/tasks", {
    method: "POST",
    token,
    body,
  });
  return normalizeCoreTask(getJsonObject(payload));
}

export async function updateCoreTask(
  token: string,
  id: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest(`/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
  return normalizeCoreTask(getJsonObject(payload));
}

export async function deleteCoreTask(token: string, id: string) {
  await coreApiRequest(`/tasks/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
  });
}

function normalizePropertyOwner(raw: RawRecord): CorePropertyOwner {
  const beneficiaryRaw = raw.entity_beneficiary_id ?? raw.entityBeneficiaryId;
  const userIdRaw = raw.user_id ?? raw.userId;
  const pctRaw = raw.ownership_percentage ?? raw.ownershipPercentage;
  const posRaw = raw.position;

  return {
    id:
      typeof raw.id === "number"
        ? raw.id
        : typeof raw.id === "string"
          ? Number.parseInt(raw.id, 10) || undefined
          : undefined,
    entityBeneficiaryId:
      beneficiaryRaw == null
        ? null
        : typeof beneficiaryRaw === "number"
          ? beneficiaryRaw
          : Number.parseInt(toStringValue(beneficiaryRaw), 10) || null,
    ownerName: toStringValue(raw.owner_name ?? raw.ownerName),
    userId: userIdRaw == null ? null : toStringValue(userIdRaw) || null,
    ownershipPercentage: toFloatValue(pctRaw),
    position: typeof posRaw === "number" ? posRaw : undefined,
  };
}

export function normalizeCoreProperty(raw: RawRecord): CoreProperty {
  const ownersRaw = Array.isArray(raw.owners) ? raw.owners : [];
  const loanRaw = raw.loan_details ?? raw.loanDetails;

  return {
    id: toStringValue(raw.id),
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    entityId: toStringValue(raw.entity_id ?? raw.entityId),
    createdFor: toStringValue(raw.created_for ?? raw.createdFor),
    name: toStringValue(raw.name),
    propertyType: (toStringValue(
      raw.property_type ?? raw.propertyType,
    ).toLowerCase() || "residential") as PropertyType,
    locationText: toStringValue(raw.location_text ?? raw.locationText),
    estimatedMarketValue: toFloatValue(
      raw.estimated_market_value ?? raw.estimatedMarketValue,
    ),
    purchaseDate: toStringValue(raw.purchase_date ?? raw.purchaseDate),
    settlementDate: toStringValue(raw.settlement_date ?? raw.settlementDate),
    contractDate: toNullableString(raw.contract_date ?? raw.contractDate),
    purchaseAmount: toFloatValue(raw.purchase_amount ?? raw.purchaseAmount),
    soldDate: toNullableString(raw.sold_date ?? raw.soldDate),
    sellingAmount:
      raw.selling_amount == null && raw.sellingAmount == null
        ? null
        : toFloatValue(raw.selling_amount ?? raw.sellingAmount),
    hasDepreciationSchedule: Boolean(
      raw.has_depreciation_schedule ?? raw.hasDepreciationSchedule,
    ),
    status: toStringValue(raw.status),
    imageUrl:
      raw.image_url == null && raw.imageUrl == null
        ? null
        : toStringValue(raw.image_url ?? raw.imageUrl) || null,
    loanDetails:
      typeof loanRaw === "object" && loanRaw !== null && !Array.isArray(loanRaw)
        ? (loanRaw as Record<string, unknown>)
        : null,
    enabled: raw.enabled == null ? true : Boolean(raw.enabled),
    reconciled: Boolean(raw.reconciled ?? false),
    reconciledAt:
      raw.reconciled_at == null && raw.reconciledAt == null
        ? null
        : toStringValue(raw.reconciled_at ?? raw.reconciledAt) || null,
    createdBy: toStringValue(raw.created_by ?? raw.createdBy),
    updatedBy:
      raw.updated_by == null && raw.updatedBy == null
        ? null
        : toStringValue(raw.updated_by ?? raw.updatedBy) || null,
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
    owners: ownersRaw
      .filter(
        (owner): owner is RawRecord =>
          typeof owner === "object" && owner !== null,
      )
      .map(normalizePropertyOwner),
  };
}

export async function listCoreProperties(token: string, entityId: string) {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/properties`,
    { token },
  );
  return getJsonArray(payload).map(normalizeCoreProperty);
}

export async function getCoreProperty(token: string, id: string) {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(id)}`,
    {
      token,
    },
  );
  return normalizeCoreProperty(getJsonObject(payload));
}

export async function createCoreProperty(
  token: string,
  entityId: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/properties`,
    {
      method: "POST",
      token,
      body,
    },
  );
  return normalizeCoreProperty(getJsonObject(payload));
}

export async function updateCoreProperty(
  token: string,
  id: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      token,
      body,
    },
  );
  return normalizeCoreProperty(getJsonObject(payload));
}

export async function deleteCoreProperty(token: string, id: string) {
  await coreApiRequest(`/properties/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
  });
}

export type CoreLogitData = Record<string, unknown>;

export async function getCorePropertyLogit(
  token: string,
  id: string,
): Promise<CoreLogitData> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(id)}/logit`,
    { token },
  );
  const obj = getJsonObject(payload);
  const ld = obj.logit_data ?? obj.logitData;
  return typeof ld === "object" && ld !== null && !Array.isArray(ld)
    ? (ld as CoreLogitData)
    : {};
}

export async function updateCorePropertyLogit(
  token: string,
  id: string,
  logitData: CoreLogitData,
): Promise<CoreLogitData> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(id)}/logit`,
    { method: "PATCH", token, body: { logit_data: logitData } },
  );
  const obj = getJsonObject(payload);
  const ld = obj.logit_data ?? obj.logitData;
  return typeof ld === "object" && ld !== null && !Array.isArray(ld)
    ? (ld as CoreLogitData)
    : {};
}

// =============================================================================
// Property settlement entries — "Amount Settled By"
// =============================================================================

/**
 * One funding line on the property's settlement statement: how the purchase was
 * paid for (deposit, loan drawdown, trust account, ...).
 *
 * Deliberately NOT a transaction. A deposit is neither income, an expense nor a
 * cost base item — it is how the cost base was funded — so it lives in its own
 * table (migration 0040) and is invisible to P&L, GST, the ledger and All
 * Transactions. The only consumer is the Property Cost Base panel.
 */
export type CoreSettlementEntry = {
  id: string;
  orgId: string;
  propertyId: string;
  entryType: string;
  /** Signed gross (GST-inclusive): a refund line reduces the amount settled. */
  amount: number;
  /** GST included in `amount`: same sign, never larger. Zero for most lines. */
  gstAmount: number;
  /** `amount - gstAmount`, derived by the database (migration 0048). */
  netAmount: number;
  description: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export function normalizeCoreSettlementEntry(
  raw: RawRecord,
): CoreSettlementEntry {
  const amount = toFloatValue(raw.amount);
  const gstAmount = toFloatValue(raw.gst_amount ?? raw.gstAmount ?? 0);
  // A backend that predates the GST split sends neither field. Reading that as
  // "no GST" keeps the grid showing net = gross instead of a blank.
  const rawNet = raw.net_amount ?? raw.netAmount;
  return {
    id: toStringValue(raw.id),
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    propertyId: toStringValue(raw.property_id ?? raw.propertyId),
    entryType: toStringValue(raw.entry_type ?? raw.entryType),
    amount,
    gstAmount,
    netAmount: rawNet == null ? amount - gstAmount : toFloatValue(rawNet),
    description:
      raw.description == null ? null : toStringValue(raw.description) || null,
    position: toNumberValue(raw.position) ?? 0,
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
  };
}

export async function listCoreSettlementEntries(
  token: string,
  propertyId: string,
): Promise<CoreSettlementEntry[]> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/settlement-entries`,
    { token },
  );
  return getJsonArray(payload).map(normalizeCoreSettlementEntry);
}

export async function createCoreSettlementEntry(
  token: string,
  propertyId: string,
  body: Record<string, unknown>,
): Promise<CoreSettlementEntry> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/settlement-entries`,
    { method: "POST", token, body },
  );
  return normalizeCoreSettlementEntry(getJsonObject(payload));
}

export async function updateCoreSettlementEntry(
  token: string,
  propertyId: string,
  entryId: string,
  body: Record<string, unknown>,
): Promise<CoreSettlementEntry> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/settlement-entries/${encodeURIComponent(entryId)}`,
    { method: "PATCH", token, body },
  );
  return normalizeCoreSettlementEntry(getJsonObject(payload));
}

export async function deleteCoreSettlementEntry(
  token: string,
  propertyId: string,
  entryId: string,
): Promise<void> {
  await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/settlement-entries/${encodeURIComponent(entryId)}`,
    { method: "DELETE", token },
  );
}

/**
 * One manually entered line of the property's cost base: what the property cost
 * (stamp duty, legal fees on purchase, capital improvements, adjustments).
 *
 * Deliberately NOT a transaction, for the same reasons as CoreSettlementEntry —
 * its own table (migration 0049), invisible to P&L, GST, the ledger and All
 * Transactions. These rows are estimates entered by hand; a transaction
 * categorised as Property Cost shows under Settlement Entries instead, so
 * nothing here is derived from one.
 */
export type CoreCostBaseEntry = {
  id: string;
  orgId: string;
  propertyId: string;
  category: string;
  description: string | null;
  /** Signed gross (GST-inclusive): an adjustment line reduces the cost base. */
  grossAmount: number;
  /** GST included in `grossAmount`: same sign, never larger. */
  gstAmount: number;
  /** `grossAmount - gstAmount`, derived by the database (migration 0049). */
  netAmount: number;
  position: number;
  /** YYYY-MM-DD. Null on rows entered before the date column existed. */
  date: string | null;
  /** Set only on Selling Cost rows. */
  subcategory: string | null;
  createdAt: string;
  updatedAt: string;
};

export function normalizeCoreCostBaseEntry(raw: RawRecord): CoreCostBaseEntry {
  const grossAmount = toFloatValue(raw.gross_amount ?? raw.grossAmount);
  const gstAmount = toFloatValue(raw.gst_amount ?? raw.gstAmount ?? 0);
  const rawNet = raw.net_amount ?? raw.netAmount;
  return {
    id: toStringValue(raw.id),
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    propertyId: toStringValue(raw.property_id ?? raw.propertyId),
    category: toStringValue(raw.category),
    description:
      raw.description == null ? null : toStringValue(raw.description) || null,
    grossAmount,
    gstAmount,
    netAmount: rawNet == null ? grossAmount - gstAmount : toFloatValue(rawNet),
    position: toNumberValue(raw.position) ?? 0,
    date: toNullableString(raw.date),
    subcategory: toNullableString(raw.subcategory),
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
  };
}

export async function listCoreCostBaseEntries(
  token: string,
  propertyId: string,
): Promise<CoreCostBaseEntry[]> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/cost-base`,
    { token },
  );
  return getJsonArray(payload).map(normalizeCoreCostBaseEntry);
}

export async function createCoreCostBaseEntry(
  token: string,
  propertyId: string,
  body: Record<string, unknown>,
): Promise<CoreCostBaseEntry> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/cost-base`,
    { method: "POST", token, body },
  );
  return normalizeCoreCostBaseEntry(getJsonObject(payload));
}

export async function updateCoreCostBaseEntry(
  token: string,
  propertyId: string,
  entryId: string,
  body: Record<string, unknown>,
): Promise<CoreCostBaseEntry> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/cost-base/${encodeURIComponent(entryId)}`,
    { method: "PATCH", token, body },
  );
  return normalizeCoreCostBaseEntry(getJsonObject(payload));
}

/** Replaces the property's whole set of selling costs. */
export async function saveCoreSellingCosts(
  token: string,
  propertyId: string,
  rows: Record<string, unknown>[],
): Promise<CoreCostBaseEntry[]> {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/selling-costs`,
    { method: "POST", token, body: rows },
  );
  return getJsonArray(payload).map(normalizeCoreCostBaseEntry);
}

export async function markCorePropertySold(
  token: string,
  propertyId: string,
  body: { selling_amount: number; sold_date: string },
): Promise<CorePropertySale | null> {
  const raw = (await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/mark-sold`,
    { method: "POST", token, body },
  )) as { sale?: Record<string, unknown> } | null;
  const sale = raw?.sale;
  if (!sale) return null;
  return {
    costBase: Number(sale.cost_base ?? 0),
    sellingCosts: Number(sale.selling_costs ?? 0),
    gainLoss: Number(sale.gain_loss ?? 0),
    usesNet: Boolean(sale.uses_net),
    transactionId: typeof sale.transaction_id === "string" ? sale.transaction_id : null,
  };
}

/** What Mark as Sold posted: the gain/loss transaction and its figures. */
export type CorePropertySale = {
  costBase: number;
  sellingCosts: number;
  gainLoss: number;
  usesNet: boolean;
  transactionId: string | null;
};

export async function deleteCoreCostBaseEntry(
  token: string,
  propertyId: string,
  entryId: string,
): Promise<void> {
  await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/cost-base/${encodeURIComponent(entryId)}`,
    { method: "DELETE", token },
  );
}

// =============================================================================
// Transactions
// =============================================================================

// "personal" (wholly private spending), "cost_base" (capitalised against a
// property's CGT cost base) and "contra" (a transfer between the entity's own
// accounts) are all money out but none is a deductible expense, so they are
// distinct types rather than flags on an expense. "balance_sheet" (migration
// 0052) is recorded and listed in All Transactions only — no P&L, BAS, CGT or
// ledger figure reads it — and its category is typed free text.
export type CoreTransactionType =
  | "revenue"
  | "expense"
  | "personal"
  | "cost_base"
  | "contra"
  | "balance_sheet";
// "active" is the default for every new transaction — live in the ledger, in
// nobody's queue. "unreviewed" means a client pressed "Submit to accountant"
// and it is waiting for sign-off, so it is the accountant's review queue.
export type CoreReviewStatus =
  | "active"
  | "unreviewed"
  | "reviewed"
  | "approved"
  | "rejected";
export type CoreReviewAction = "approve" | "reject" | "reset";
export type CoreAssetClass = "capital_works" | "capital_allowance";

export type CoreTransactionAllocation = {
  id: number;
  propertyOwnerId: number | null;
  ownerName: string;
  ownerUserId: string | null;
  entityBeneficiaryId: number | null;
  ownershipPercentage: number;
  shareGrossAmount: number;
  shareGstAmount: number;
  shareNetAmount: number;
  metadata: Record<string, unknown>;
};

export type CoreTransactionSplit = {
  id: number;
  propertyId: string;
  propertyName: string;
  splitPercentage: number;
  splitGrossAmount: number;
  splitGstAmount: number;
  splitNetAmount: number;
  metadata: Record<string, unknown>;
  allocations: CoreTransactionAllocation[];
};

/**
 * One side of a private-use split, nested on its parent's detail response.
 *
 * A partly-private expense is stored as three rows: a parent holding the full
 * bill, a business child that is deductible, and a personal child that is not.
 * The grid only ever shows the parent — these are what the detail view expands
 * underneath it.
 */
export type CoreTransactionChild = {
  id: string;
  type: CoreTransactionType;
  categoryId: number;
  categoryName: string;
  subcategoryId: number;
  subcategoryName: string;
  grossAmount: number;
  gstAmount: number;
  netAmount: number;
  isAssetPurchase: boolean;
};

/**
 * Fields shared by every transaction shape describing where it sits in the
 * parent/child tree.
 *
 * `hasChildren` marks a container: its own amount is the whole bill and must
 * never be added to its children's. `parentTransactionId` marks a child, which
 * the UI refuses to edit directly — the API returns 409 for those.
 */
export type CorePersonalSplitFields = {
  parentTransactionId?: string | null;
  hasChildren?: boolean;
  personalPercentage?: number | null;
};

export type CoreTransactionDetail = {
  /** Which way a contra's money moved; null on other types or when unrecorded. */
  contraDirection?: "in" | "out" | null;
  /** The account a Balance Sheet row names, under its category and subcategory. */
  chartOfAccountId?: number | null;
  accountCode?: string | null;
  accountName?: string | null;
  id: string;
  orgId: string;
  entityId: string;
  entityName: string;
  type: CoreTransactionType;
  categoryId: number;
  categoryName: string;
  subcategoryId: number;
  subcategoryName: string;
  invoiceDate: string;
  grossAmount: number;
  gstAmount: number;
  netAmount: number;
  description: string | null;
  internalRemarks: string | null;
  isAssetPurchase: boolean;
  assetClass: CoreAssetClass | null;
  effectiveLifeYears: number | null;
  // Migration 0037 promoted these out of metadata.asset_item_name /
  // metadata.depreciation_method. Optional for the same reason reviewedBy is:
  // sample and mock row literals predate them, and the normalizers always
  // populate them from the API.
  assetName?: string | null;
  depreciationMethod?: CoreDepreciationMethod | null;
  ruleId: number | null;
  reviewStatus: CoreReviewStatus;
  // Reviewer stamp — optional so pre-workflow object literals (mocks, sample
  // rows) stay valid; the normalizers always populate them.
  reviewedBy?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  metadata: Record<string, unknown>;
  documentId: string | null;
  documentFileName: string | null;
  // Present when the transaction has an attached document. A status other than
  // "completed" means extraction has not run yet — the client deferred it by
  // choosing "Submit to accountant", and the reviewing accountant triggers it.
  documentS3Key: string | null;
  documentProcessingStatus: string | null;
  createdBy: string;
  updatedBy: string | null;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  splits: CoreTransactionSplit[];
  children?: CoreTransactionChild[];
} & CorePersonalSplitFields;

export type CoreTransactionListItem = {
  /** The account a Balance Sheet row names, under its category and subcategory. */
  chartOfAccountId?: number | null;
  accountCode?: string | null;
  accountName?: string | null;
  id: string;
  type: CoreTransactionType;
  categoryId: number;
  categoryName: string;
  subcategoryId: number;
  subcategoryName: string;
  invoiceDate: string;
  grossAmount: number;
  gstAmount: number;
  netAmount: number;
  description: string | null;
  internalRemarks: string | null;
  isAssetPurchase: boolean;
  assetClass: CoreAssetClass | null;
  effectiveLifeYears: number | null;
  // Migration 0037 promoted these out of metadata.asset_item_name /
  // metadata.depreciation_method. Optional for the same reason reviewedBy is:
  // sample and mock row literals predate them, and the normalizers always
  // populate them from the API.
  assetName?: string | null;
  depreciationMethod?: CoreDepreciationMethod | null;
  ruleId: number | null;
  reviewStatus: CoreReviewStatus;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  clientId: string;
  clientName: string;
  entityId: string;
  entityName: string;
  propertyIds: string[];
  propertyNames: string[];
  clientShareGross: number | null;
  clientShareGst: number | null;
  clientShareNet: number | null;
  metadata: Record<string, unknown>;
  /** bank | general | property_cost_base | borrowing_cost | manual. */
  source?: string;
  /** Which way a contra's money moved; null on other types or when unrecorded. */
  contraDirection?: "in" | "out" | null;
  createdAt: string;
  updatedAt: string;
} & CorePersonalSplitFields;

export type CorePropertyTransactionRow = {
  transactionId: string;
  transactionType: CoreTransactionType;
  categoryId: number;
  categoryName: string;
  subcategoryId: number;
  subcategoryName: string;
  invoiceDate: string;
  description: string | null;
  transactionGrossAmount: number;
  transactionGstAmount: number;
  transactionNetAmount: number;
  isAssetPurchase: boolean;
  ruleId: number | null;
  reviewStatus: CoreReviewStatus;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  splitId: number;
  splitPercentage: number;
  splitGrossAmount: number;
  splitGstAmount: number;
  splitNetAmount: number;
  createdAt: string;
  // Optional for the same reason the reviewer stamp is: sample rows and mock
  // fixtures predate the field, and the normalizer always populates it.
  source?: string;
  contraDirection?: "in" | "out" | null;
  hasChildren?: boolean;
  personalPercentage?: number | null;
};

export type CoreTransactionCategory = {
  id: number;
  name: string;
  type: CoreTransactionType;
  // Chart-of-accounts code the category posts to ("5020" for council rates).
  // Null for the personal and cost-base categories, which sit outside the
  // chart, and for org categories that have not been given one.
  accountCode: string | null;
  isSystem: boolean;
  metadata: Record<string, unknown>;
};

export type CoreTransactionSubcategory = {
  id: number;
  categoryId: number;
  name: string;
  isSystem: boolean;
  metadata: Record<string, unknown>;
};

function toRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => toStringValue(v)).filter((s) => s.length > 0);
}

function toNullableNumber(value: unknown): number | null {
  if (value == null) return null;
  return toFloatValue(value);
}

function toContraDirection(value: unknown): "in" | "out" | null {
  return value === "in" || value === "out" ? value : null;
}

function toNullableString(value: unknown): string | null {
  if (value == null) return null;
  const s = toStringValue(value);
  return s === "" ? null : s;
}

function toNullableInt(value: unknown): number | null {
  if (value == null) return null;
  const parsed = toNumberValue(value);
  return parsed;
}

function toOptionalDepreciationMethod(value: unknown): CoreDepreciationMethod | null {
  return value === "prime_cost" || value === "diminishing_value" ? value : null;
}

function toAssetClass(value: unknown): CoreAssetClass | null {
  const s = toNullableString(value);
  if (s === "capital_works" || s === "capital_allowance") return s;
  return null;
}

// Every non-expense type must be listed. The fallthrough is "expense", so a
// value missing from this check does not fail loudly — it silently renders as an
// expense, which for a contra transfer would put it back in the very place the
// type exists to keep it out of.
function toTxnType(value: unknown): CoreTransactionType {
  const s = toStringValue(value).toLowerCase();
  if (
    s === "revenue" ||
    s === "personal" ||
    s === "cost_base" ||
    s === "contra" ||
    s === "balance_sheet"
  ) {
    return s;
  }
  return "expense";
}

function toReviewStatus(value: unknown): CoreReviewStatus {
  const s = toStringValue(value).toLowerCase();
  if (
    s === "unreviewed" ||
    s === "reviewed" ||
    s === "approved" ||
    s === "rejected"
  ) {
    return s;
  }
  // Fall back to "active", not "unreviewed": an absent or unrecognised value
  // must not fabricate a review request the client never made.
  return "active";
}

export function normalizeCoreTransactionAllocation(
  raw: RawRecord,
): CoreTransactionAllocation {
  return {
    id: toNumberValue(raw.id) ?? 0,
    propertyOwnerId: toNullableInt(raw.property_owner_id ?? raw.propertyOwnerId),
    ownerName: toStringValue(raw.owner_name ?? raw.ownerName),
    ownerUserId: toNullableString(raw.owner_user_id ?? raw.ownerUserId),
    entityBeneficiaryId: toNullableInt(
      raw.entity_beneficiary_id ?? raw.entityBeneficiaryId,
    ),
    ownershipPercentage: toFloatValue(
      raw.ownership_percentage ?? raw.ownershipPercentage,
    ),
    shareGrossAmount: toFloatValue(
      raw.share_gross_amount ?? raw.shareGrossAmount,
    ),
    shareGstAmount: toFloatValue(raw.share_gst_amount ?? raw.shareGstAmount),
    shareNetAmount: toFloatValue(raw.share_net_amount ?? raw.shareNetAmount),
    metadata: toRecord(raw.metadata),
  };
}

export function normalizeCoreTransactionSplit(
  raw: RawRecord,
): CoreTransactionSplit {
  const allocationsRaw = Array.isArray(raw.allocations) ? raw.allocations : [];
  return {
    id: toNumberValue(raw.id) ?? 0,
    propertyId: toStringValue(raw.property_id ?? raw.propertyId),
    propertyName: toStringValue(raw.property_name ?? raw.propertyName),
    splitPercentage: toFloatValue(raw.split_percentage ?? raw.splitPercentage),
    splitGrossAmount: toFloatValue(
      raw.split_gross_amount ?? raw.splitGrossAmount,
    ),
    splitGstAmount: toFloatValue(raw.split_gst_amount ?? raw.splitGstAmount),
    splitNetAmount: toFloatValue(raw.split_net_amount ?? raw.splitNetAmount),
    metadata: toRecord(raw.metadata),
    allocations: allocationsRaw
      .filter((a): a is RawRecord => typeof a === "object" && a !== null)
      .map(normalizeCoreTransactionAllocation),
  };
}

/**
 * Where a row sits in the parent/child tree.
 *
 * Defaults are the "no private-use split" shape, so a response from a backend
 * that predates migration 0036 normalizes to an ordinary standalone
 * transaction rather than to undefined.
 */
function normalizePersonalSplitFields(raw: RawRecord): CorePersonalSplitFields {
  return {
    parentTransactionId: toNullableString(
      raw.parent_transaction_id ?? raw.parentTransactionId,
    ),
    hasChildren: Boolean(raw.has_children ?? raw.hasChildren),
    personalPercentage: toNullableNumber(
      raw.personal_percentage ?? raw.personalPercentage,
    ),
  };
}

export function normalizeCoreTransactionChild(
  raw: RawRecord,
): CoreTransactionChild {
  return {
    id: toStringValue(raw.id),
    type: toTxnType(raw.type),
    categoryId: toNumberValue(raw.category_id ?? raw.categoryId) ?? 0,
    categoryName: toStringValue(raw.category_name ?? raw.categoryName),
    subcategoryId: toNumberValue(raw.subcategory_id ?? raw.subcategoryId) ?? 0,
    subcategoryName: toStringValue(raw.subcategory_name ?? raw.subcategoryName),
    grossAmount: toFloatValue(raw.gross_amount ?? raw.grossAmount),
    gstAmount: toFloatValue(raw.gst_amount ?? raw.gstAmount),
    netAmount: toFloatValue(raw.net_amount ?? raw.netAmount),
    isAssetPurchase: Boolean(raw.is_asset_purchase ?? raw.isAssetPurchase),
  };
}

export function normalizeCoreTransactionDetail(
  raw: RawRecord,
): CoreTransactionDetail {
  const splitsRaw = Array.isArray(raw.splits) ? raw.splits : [];
  const childrenRaw = Array.isArray(raw.children) ? raw.children : [];
  return {
    contraDirection: toContraDirection(raw.contra_direction ?? raw.contraDirection),
    chartOfAccountId: toNumberValue(raw.chart_of_account_id ?? raw.chartOfAccountId) ?? null,
    accountCode: toNullableString(raw.account_code ?? raw.accountCode),
    accountName: toNullableString(raw.account_name ?? raw.accountName),
    id: toStringValue(raw.id),
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    entityId: toStringValue(raw.entity_id ?? raw.entityId),
    entityName: toStringValue(raw.entity_name ?? raw.entityName),
    type: toTxnType(raw.type),
    categoryId: toNumberValue(raw.category_id ?? raw.categoryId) ?? 0,
    categoryName: toStringValue(raw.category_name ?? raw.categoryName),
    subcategoryId: toNumberValue(raw.subcategory_id ?? raw.subcategoryId) ?? 0,
    subcategoryName: toStringValue(raw.subcategory_name ?? raw.subcategoryName),
    invoiceDate: toStringValue(raw.invoice_date ?? raw.invoiceDate),
    grossAmount: toFloatValue(raw.gross_amount ?? raw.grossAmount),
    gstAmount: toFloatValue(raw.gst_amount ?? raw.gstAmount),
    netAmount: toFloatValue(raw.net_amount ?? raw.netAmount),
    description: toNullableString(raw.description),
    internalRemarks: toNullableString(
      raw.internal_remarks ?? raw.internalRemarks,
    ),
    isAssetPurchase: Boolean(raw.is_asset_purchase ?? raw.isAssetPurchase),
    assetClass: toAssetClass(raw.asset_class ?? raw.assetClass),
    assetName: toStringValue(raw.asset_name ?? raw.assetName) || null,
    depreciationMethod: toOptionalDepreciationMethod(
      raw.depreciation_method ?? raw.depreciationMethod,
    ),
    effectiveLifeYears: toNullableNumber(
      raw.effective_life_years ?? raw.effectiveLifeYears,
    ),
    ruleId: toNullableInt(raw.rule_id ?? raw.ruleId),
    reviewStatus: toReviewStatus(raw.review_status ?? raw.reviewStatus),
    reviewedBy: toNullableString(raw.reviewed_by ?? raw.reviewedBy),
    reviewedByName: toNullableString(
      raw.reviewed_by_name ?? raw.reviewedByName,
    ),
    reviewedAt: toNullableString(raw.reviewed_at ?? raw.reviewedAt),
    reviewNote: toNullableString(raw.review_note ?? raw.reviewNote),
    metadata: toRecord(raw.metadata),
    documentId: toNullableString(raw.document_id ?? raw.documentId),
    documentFileName: toNullableString(raw.document_file_name ?? raw.documentFileName),
    documentS3Key: toNullableString(raw.document_s3_key ?? raw.documentS3Key),
    documentProcessingStatus: toNullableString(
      raw.document_processing_status ?? raw.documentProcessingStatus,
    ),
    createdBy: toStringValue(raw.created_by ?? raw.createdBy),
    updatedBy: toNullableString(raw.updated_by ?? raw.updatedBy),
    isDeleted: Boolean(raw.is_deleted ?? raw.isDeleted),
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
    splits: splitsRaw
      .filter((s): s is RawRecord => typeof s === "object" && s !== null)
      .map(normalizeCoreTransactionSplit),
    children: childrenRaw
      .filter((c): c is RawRecord => typeof c === "object" && c !== null)
      .map(normalizeCoreTransactionChild),
    ...normalizePersonalSplitFields(raw),
  };
}

export function normalizeCoreTransactionListItem(
  raw: RawRecord,
): CoreTransactionListItem {
  return {
    chartOfAccountId: toNumberValue(raw.chart_of_account_id ?? raw.chartOfAccountId) ?? null,
    accountCode: toNullableString(raw.account_code ?? raw.accountCode),
    accountName: toNullableString(raw.account_name ?? raw.accountName),
    id: toStringValue(raw.id),
    type: toTxnType(raw.type),
    categoryId: toNumberValue(raw.category_id ?? raw.categoryId) ?? 0,
    categoryName: toStringValue(raw.category_name ?? raw.categoryName),
    subcategoryId: toNumberValue(raw.subcategory_id ?? raw.subcategoryId) ?? 0,
    subcategoryName: toStringValue(raw.subcategory_name ?? raw.subcategoryName),
    invoiceDate: toStringValue(raw.invoice_date ?? raw.invoiceDate),
    grossAmount: toFloatValue(raw.gross_amount ?? raw.grossAmount),
    gstAmount: toFloatValue(raw.gst_amount ?? raw.gstAmount),
    netAmount: toFloatValue(raw.net_amount ?? raw.netAmount),
    description: toNullableString(raw.description),
    internalRemarks: toNullableString(
      raw.internal_remarks ?? raw.internalRemarks,
    ),
    isAssetPurchase: Boolean(raw.is_asset_purchase ?? raw.isAssetPurchase),
    assetClass: toAssetClass(raw.asset_class ?? raw.assetClass),
    assetName: toStringValue(raw.asset_name ?? raw.assetName) || null,
    depreciationMethod: toOptionalDepreciationMethod(
      raw.depreciation_method ?? raw.depreciationMethod,
    ),
    effectiveLifeYears: toNullableNumber(
      raw.effective_life_years ?? raw.effectiveLifeYears,
    ),
    ruleId: toNullableInt(raw.rule_id ?? raw.ruleId),
    reviewStatus: toReviewStatus(raw.review_status ?? raw.reviewStatus),
    reviewedBy: toNullableString(raw.reviewed_by ?? raw.reviewedBy),
    reviewedAt: toNullableString(raw.reviewed_at ?? raw.reviewedAt),
    reviewNote: toNullableString(raw.review_note ?? raw.reviewNote),
    clientId: toStringValue(
      raw.client_id ?? raw.clientId ?? raw.created_for ?? raw.createdFor,
    ),
    clientName: toStringValue(
      raw.client_name ??
        raw.clientName ??
        raw.created_for_name ??
        raw.createdForName,
    ),
    entityId: toStringValue(raw.entity_id ?? raw.entityId),
    entityName: toStringValue(raw.entity_name ?? raw.entityName),
    propertyIds: toStringArray(raw.property_ids ?? raw.propertyIds),
    propertyNames: toStringArray(raw.property_names ?? raw.propertyNames),
    clientShareGross: toNullableNumber(
      raw.client_share_gross ?? raw.clientShareGross,
    ),
    clientShareGst: toNullableNumber(
      raw.client_share_gst ?? raw.clientShareGst,
    ),
    clientShareNet: toNullableNumber(
      raw.client_share_net ?? raw.clientShareNet,
    ),
    metadata: toRecord(raw.metadata),
    source: toStringValue(raw.source),
    contraDirection: toContraDirection(raw.contra_direction ?? raw.contraDirection),
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
    ...normalizePersonalSplitFields(raw),
  };
}

export function normalizeCorePropertyTransactionRow(
  raw: RawRecord,
): CorePropertyTransactionRow {
  return {
    source: toStringValue(raw.source),
    contraDirection: toContraDirection(raw.contra_direction ?? raw.contraDirection),
    transactionId: toStringValue(raw.transaction_id ?? raw.transactionId),
    transactionType: toTxnType(raw.transaction_type ?? raw.transactionType),
    categoryId: toNumberValue(raw.category_id ?? raw.categoryId) ?? 0,
    categoryName: toStringValue(raw.category_name ?? raw.categoryName),
    subcategoryId: toNumberValue(raw.subcategory_id ?? raw.subcategoryId) ?? 0,
    subcategoryName: toStringValue(raw.subcategory_name ?? raw.subcategoryName),
    invoiceDate: toStringValue(raw.invoice_date ?? raw.invoiceDate),
    description: toNullableString(raw.description),
    transactionGrossAmount: toFloatValue(
      raw.transaction_gross_amount ?? raw.transactionGrossAmount,
    ),
    transactionGstAmount: toFloatValue(
      raw.transaction_gst_amount ?? raw.transactionGstAmount,
    ),
    transactionNetAmount: toFloatValue(
      raw.transaction_net_amount ?? raw.transactionNetAmount,
    ),
    isAssetPurchase: Boolean(raw.is_asset_purchase ?? raw.isAssetPurchase),
    ruleId: toNullableInt(raw.rule_id ?? raw.ruleId),
    reviewStatus: toReviewStatus(raw.review_status ?? raw.reviewStatus),
    reviewedBy: toNullableString(raw.reviewed_by ?? raw.reviewedBy),
    reviewedAt: toNullableString(raw.reviewed_at ?? raw.reviewedAt),
    splitId: toNumberValue(raw.split_id ?? raw.splitId) ?? 0,
    splitPercentage: toFloatValue(raw.split_percentage ?? raw.splitPercentage),
    splitGrossAmount: toFloatValue(
      raw.split_gross_amount ?? raw.splitGrossAmount,
    ),
    splitGstAmount: toFloatValue(raw.split_gst_amount ?? raw.splitGstAmount),
    splitNetAmount: toFloatValue(raw.split_net_amount ?? raw.splitNetAmount),
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    hasChildren: Boolean(raw.has_children ?? raw.hasChildren),
    personalPercentage: toNullableNumber(
      raw.personal_percentage ?? raw.personalPercentage,
    ),
  };
}

export function normalizeCoreTransactionCategory(
  raw: RawRecord,
): CoreTransactionCategory {
  return {
    id: toNumberValue(raw.id) ?? 0,
    name: toStringValue(raw.name),
    type: toTxnType(raw.type),
    accountCode: toNullableString(raw.account_code ?? raw.accountCode),
    isSystem: Boolean(raw.is_system ?? raw.isSystem),
    metadata: toRecord(raw.metadata),
  };
}

export function normalizeCoreTransactionSubcategory(
  raw: RawRecord,
): CoreTransactionSubcategory {
  return {
    id: toNumberValue(raw.id) ?? 0,
    categoryId: toNumberValue(raw.category_id ?? raw.categoryId) ?? 0,
    name: toStringValue(raw.name),
    isSystem: Boolean(raw.is_system ?? raw.isSystem),
    metadata: toRecord(raw.metadata),
  };
}

// =============================================================================
// Transaction rules
// =============================================================================

export type CoreTransactionRuleCondition = {
  field: string;
  operator: string;
  value: unknown;
};

export type CoreTransactionRule = {
  id: number;
  orgId: string;
  entityId: string;
  propertyId: string | null;
  name: string;
  matchMode: string;
  conditions: CoreTransactionRuleCondition[];
  assignedType: string;
  assignedCategoryId: number;
  assignedSubcategoryId: number;
  autoConfirm: boolean;
  isEnabled: boolean;
  metadata: Record<string, unknown>;
  createdBy: string;
  updatedBy: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
};

function normalizeRuleCondition(raw: unknown): CoreTransactionRuleCondition {
  const r = toRecord(raw);
  return {
    field: toStringValue(r.field),
    operator: toStringValue(r.operator),
    value: r.value,
  };
}

export function normalizeCoreTransactionRule(
  raw: RawRecord,
): CoreTransactionRule {
  const conditionsRaw = Array.isArray(raw.conditions) ? raw.conditions : [];
  return {
    id: toNumberValue(raw.id) ?? 0,
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    entityId: toStringValue(raw.entity_id ?? raw.entityId),
    propertyId: toNullableString(raw.property_id ?? raw.propertyId),
    name: toStringValue(raw.name),
    matchMode: toStringValue(raw.match_mode ?? raw.matchMode),
    conditions: conditionsRaw.map(normalizeRuleCondition),
    assignedType: toStringValue(raw.assigned_type ?? raw.assignedType),
    assignedCategoryId:
      toNumberValue(raw.assigned_category_id ?? raw.assignedCategoryId) ?? 0,
    assignedSubcategoryId:
      toNumberValue(raw.assigned_subcategory_id ?? raw.assignedSubcategoryId) ??
      0,
    autoConfirm: Boolean(raw.auto_confirm ?? raw.autoConfirm),
    isEnabled: Boolean(raw.is_enabled ?? raw.isEnabled),
    metadata: toRecord(raw.metadata),
    createdBy: toStringValue(raw.created_by ?? raw.createdBy),
    updatedBy: toStringValue(raw.updated_by ?? raw.updatedBy),
    isDeleted: Boolean(raw.is_deleted ?? raw.isDeleted),
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
  };
}

// Normalizes a `{ items: [...] }` rules list payload to camelCase, preserving
// any other top-level keys. Non-list payloads pass through untouched, so this
// is safe to chain after scopeRulesForAccountant (which filters on the raw
// snake_case `created_by` and must therefore run first).
export function normalizeCoreTransactionRuleList(payload: unknown): unknown {
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { items?: unknown }).items)
  ) {
    return payload;
  }
  const items = (payload as { items: unknown[] }).items;
  return {
    ...(payload as object),
    items: items
      .filter((i): i is RawRecord => typeof i === "object" && i !== null)
      .map(normalizeCoreTransactionRule),
  };
}

// Optional server-side review filter shared by the transaction list helpers.
// ---------------------------------------------------------------------------
// Transaction list query
//
// Search, sorting, the date range and pagination are all resolved in Postgres
// rather than in the browser. Before this, the grid downloaded every row (and
// the backend silently capped each list at 100), so anything computed on the
// client was working from a truncated set.
// ---------------------------------------------------------------------------

// Sort keys the Go API whitelists. Which ones a given scope accepts depends on
// the columns that scope renders — an out-of-scope key is a 400, not a silent
// fallback. See sortExprs in internal/handlers/transaction/query.go.
export type CoreTransactionSortKey =
  | "date"
  | "created"
  | "client"
  | "entity"
  | "property"
  | "description"
  | "gross"
  | "net"
  | "share";

export type CoreTransactionListQuery = {
  search?: string;
  /** Inclusive invoice_date bounds, YYYY-MM-DD. */
  from?: string;
  to?: string;
  reviewStatus?: CoreReviewStatus;
  /**
   * The grid's two tabs. "queue" is review_status = 'unreviewed' (what a client
   * submitted for review); "ledger" is everything else. A single-value
   * reviewStatus cannot express "not unreviewed".
   */
  reviewBucket?: "queue" | "ledger";
  clientId?: string;
  entityId?: string;
  propertyId?: string;
  type?: CoreTransactionType;
  categoryId?: number | string;
  /**
   * Which level of the parent/child tree to read.
   *
   * "top" (the default when omitted) returns one row per bill: parent
   * containers and standalone transactions. "leaf" returns the rows money is
   * summed from — the business and personal children, plus standalone
   * transactions — and is what the personal list uses, paired with
   * `type: "personal"`.
   *
   * Reading both levels at once would double-count, so the backend always
   * applies one or the other.
   */
  grain?: "top" | "leaf";
  /** Filters on the depreciation flag; drives the Asset Transactions panel. */
  assetPurchase?: boolean;
  /** Only payment reminders (metadata.is_regular_payment); drives Mark as Paid. */
  regularPayment?: boolean;
  /**
   * Balance Sheet rows are left out of every list unless this is set (or the
   * caller filters `type: "balance_sheet"` explicitly). They were asked for in
   * All Transactions only, so the grid opts in and every other list — the
   * client portal's recent-activity widgets, the property pages' own fetches —
   * stays clean without each having to remember a filter.
   */
  includeBalanceSheet?: boolean;
  source?: string;
  sort?: CoreTransactionSortKey | string;
  dir?: "asc" | "desc";
  limit?: number;
  offset?: number;
};

export type CorePaginated<T> = {
  items: T[];
  total: number;
  limit: number;
  offset: number;
};

// The single place the query object becomes a query string, so the BFF proxy
// and any direct caller agree on parameter names.
export function transactionListQueryString(
  q: CoreTransactionListQuery = {},
): string {
  const sp = new URLSearchParams();
  const put = (key: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  };

  put("search", q.search?.trim());
  put("from", q.from);
  put("to", q.to);
  put("review_status", q.reviewStatus);
  put("review_bucket", q.reviewBucket);
  put("client_id", q.clientId);
  put("entity_id", q.entityId);
  put("property_id", q.propertyId);
  put("type", q.type);
  put("category_id", q.categoryId);
  put("grain", q.grain);
  // Explicit undefined check: `put` skips empty-ish values, and `false` is a
  // meaningful filter here (rows that are NOT asset purchases), not an absence.
  if (q.assetPurchase !== undefined) sp.set("asset_purchase", String(q.assetPurchase));
  if (q.includeBalanceSheet) sp.set("include_balance_sheet", "true");
  if (q.regularPayment) sp.set("regular_payment", "true");
  put("source", q.source);
  put("sort", q.sort);
  put("dir", q.dir);
  put("limit", q.limit);
  put("offset", q.offset);

  const s = sp.toString();
  return s ? `?${s}` : "";
}

function toPaginated<T>(
  payload: unknown,
  items: T[],
  fallbackLimit: number | undefined,
): CorePaginated<T> {
  const record =
    typeof payload === "object" && payload !== null
      ? (payload as RawRecord)
      : {};
  // total is absent on a backend that predates pagination; falling back to the
  // page length keeps "Showing X of Y" truthful rather than reporting zero.
  const total = toNumberValue(record.total);
  const limit = toNumberValue(record.limit);
  const offset = toNumberValue(record.offset);
  return {
    items,
    total: total ?? items.length,
    limit: limit ?? fallbackLimit ?? items.length,
    offset: offset ?? 0,
  };
}

// ---------------------------------------------------------------------------
// GST summary (BAS labels G1 / 1A / 1B / 9)
// ---------------------------------------------------------------------------

export type CoreGstScopeLevel = "property" | "entity" | "client";

export type CoreGstOutcome = "payment_due" | "refund_due" | "nil";

export type CoreGstPeriod = {
  label: string;
  financialYear: number;
  /** 1-4, or 0 for a whole financial year / custom range. */
  quarter: number;
  from: string;
  to: string;
  custom: boolean;
};

export type CoreGstSummary = {
  scope: { level: CoreGstScopeLevel; id: string; name: string };
  period: CoreGstPeriod;
  /**
   * Which date column the period filtered on. The backend only has
   * invoice_date, so this report is accruals basis — surfaced so the UI can
   * say so rather than let someone file it as a cash-basis BAS.
   */
  dateBasis: string;
  /** G1 — total sales, GST-inclusive. */
  g1TotalSales: number;
  /** 1A — GST collected on sales. */
  gstOnSales: number;
  /** 1B — GST paid on purchases. */
  gstOnPurchases: number;
  /** 9 — signed net position; positive means payable to the ATO. */
  netGst: number;
  outcome: CoreGstOutcome;
  /** |netGst|, so the UI never renders a minus sign. */
  amountDue: number;
  salesNet: number;
  purchasesTotal: number;
  purchasesNet: number;
  salesCount: number;
  purchasesCount: number;
  /**
   * Bills awaiting accountant review that ARE included in the figures above.
   * null when the backend predates the field — the UI then says nothing rather
   * than claiming "0 awaiting review".
   */
  unreviewedCount: number | null;

  /**
   * `detail` requests only (`?detail=1`). null when not asked for — or when
   * the backend predates them, which callers that asked must treat as "not
   * available yet" rather than as an empty breakdown.
   *
   * `quarters` is present for a whole-financial-year window only.
   * `registration` is present at property and entity scope only.
   */
  registration: CoreGstRegistration | null;
  quarters: CoreGstQuarter[] | null;
  salesByCategory: CoreGstCategory[] | null;
  purchasesByCategory: CoreGstCategory[] | null;
};

export type CoreGstRegistration = {
  status: CoreGstRegistrationStatus;
  basis: CoreGstBasis | null;
  basFrequency: CoreBasFrequency | null;
};

/** One BAS quarter; the four sum to the year's figures. */
export type CoreGstQuarter = {
  quarter: number;
  label: string;
  from: string;
  to: string;
  g1TotalSales: number;
  gstOnSales: number;
  gstOnPurchases: number;
  netGst: number;
  purchasesTotal: number;
};

/** One category's sales (1A) or purchases (1B). gross is GST-inclusive. */
export type CoreGstCategory = {
  categoryId: number;
  categoryName: string;
  gross: number;
  gst: number;
  net: number;
  count: number;
};

export type CoreGstQuery = {
  /** Year the FY ends in: 2026 means 1 Jul 2025 - 30 Jun 2026. */
  financialYear?: number;
  /** BAS quarter 1-4. Omit for the whole financial year. */
  quarter?: number;
  from?: string;
  to?: string;
  /** Adds quarters / by-category / registration (see CoreGstSummary). */
  detail?: boolean;
};

/**
 * Builds the GST query string. Deliberately does NOT emit `period=` — the core
 * API rejects it, because in the reports API `period=quarter` means "the last
 * 90 days" rather than a calendar BAS quarter.
 */
export function gstQueryString(query: CoreGstQuery = {}): string {
  const params = new URLSearchParams();
  if (query.financialYear) {
    params.set("financial_year", String(query.financialYear));
  }
  if (query.quarter) params.set("quarter", String(query.quarter));
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.detail) params.set("detail", "1");
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/**
 * Narrows untrusted query params into a CoreGstQuery. Used by the BFF routes
 * to forward only recognised keys upstream.
 */
export function toCoreGstQuery(params: URLSearchParams): CoreGstQuery {
  const query: CoreGstQuery = {};
  const fy = Number.parseInt(params.get("financial_year") ?? "", 10);
  if (Number.isFinite(fy)) query.financialYear = fy;
  const quarter = Number.parseInt(params.get("quarter") ?? "", 10);
  if (Number.isFinite(quarter)) query.quarter = quarter;
  const from = params.get("from");
  if (from) query.from = from;
  const to = params.get("to");
  if (to) query.to = to;
  const detail = params.get("detail");
  if (detail === "1" || detail === "true") query.detail = true;
  return query;
}

function toGstOutcome(value: unknown): CoreGstOutcome {
  const s = toStringValue(value);
  return s === "payment_due" || s === "refund_due" ? s : "nil";
}

function toGstScopeLevel(value: unknown): CoreGstScopeLevel {
  const s = toStringValue(value);
  return s === "entity" || s === "client" ? s : "property";
}

export function normalizeCoreGstSummary(raw: RawRecord): CoreGstSummary {
  const scope = (raw.scope ?? {}) as RawRecord;
  const period = (raw.period ?? {}) as RawRecord;
  return {
    scope: {
      level: toGstScopeLevel(scope.level),
      id: toStringValue(scope.id),
      name: toStringValue(scope.name),
    },
    period: {
      label: toStringValue(period.label),
      financialYear:
        toNumberValue(period.financial_year ?? period.financialYear) ?? 0,
      quarter: toNumberValue(period.quarter) ?? 0,
      from: toStringValue(period.from),
      to: toStringValue(period.to),
      custom: Boolean(period.custom),
    },
    dateBasis: toStringValue(raw.date_basis ?? raw.dateBasis),
    g1TotalSales: toFloatValue(raw.g1_total_sales ?? raw.g1TotalSales),
    gstOnSales: toFloatValue(raw.gst_on_sales ?? raw.gstOnSales),
    gstOnPurchases: toFloatValue(raw.gst_on_purchases ?? raw.gstOnPurchases),
    netGst: toFloatValue(raw.net_gst ?? raw.netGst),
    outcome: toGstOutcome(raw.outcome),
    amountDue: toFloatValue(raw.amount_due ?? raw.amountDue),
    salesNet: toFloatValue(raw.sales_net ?? raw.salesNet),
    purchasesTotal: toFloatValue(raw.purchases_total ?? raw.purchasesTotal),
    purchasesNet: toFloatValue(raw.purchases_net ?? raw.purchasesNet),
    salesCount: toNumberValue(raw.sales_count ?? raw.salesCount) ?? 0,
    purchasesCount:
      toNumberValue(raw.purchases_count ?? raw.purchasesCount) ?? 0,
    unreviewedCount: toNumberValue(raw.unreviewed_count ?? raw.unreviewedCount),
    registration: normalizeGstRegistration(raw.registration),
    quarters: Array.isArray(raw.quarters)
      ? raw.quarters.map((q) => normalizeGstQuarter(getJsonObject(q)))
      : null,
    salesByCategory: normalizeGstCategories(
      raw.sales_by_category ?? raw.salesByCategory,
    ),
    purchasesByCategory: normalizeGstCategories(
      raw.purchases_by_category ?? raw.purchasesByCategory,
    ),
  };
}

function normalizeGstRegistration(raw: unknown): CoreGstRegistration | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as RawRecord;
  return {
    status: toGstRegistrationStatus(r.status),
    basis: toGstBasis(r.basis),
    basFrequency: toBasFrequency(r.bas_frequency ?? r.basFrequency),
  };
}

function normalizeGstQuarter(raw: RawRecord): CoreGstQuarter {
  return {
    quarter: toNumberValue(raw.quarter) ?? 0,
    label: toStringValue(raw.label),
    from: toStringValue(raw.from),
    to: toStringValue(raw.to),
    g1TotalSales: toFloatValue(raw.g1_total_sales ?? raw.g1TotalSales),
    gstOnSales: toFloatValue(raw.gst_on_sales ?? raw.gstOnSales),
    gstOnPurchases: toFloatValue(raw.gst_on_purchases ?? raw.gstOnPurchases),
    netGst: toFloatValue(raw.net_gst ?? raw.netGst),
    purchasesTotal: toFloatValue(raw.purchases_total ?? raw.purchasesTotal),
  };
}

function normalizeGstCategories(raw: unknown): CoreGstCategory[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.map((item) => {
    const c = getJsonObject(item);
    return {
      categoryId: toNumberValue(c.category_id ?? c.categoryId) ?? 0,
      categoryName: toStringValue(c.category_name ?? c.categoryName),
      gross: toFloatValue(c.gross),
      gst: toFloatValue(c.gst),
      net: toFloatValue(c.net),
      count: toNumberValue(c.count) ?? 0,
    };
  });
}

export async function getCoreGstSummaryByProperty(
  token: string,
  propertyId: string,
  query?: CoreGstQuery,
) {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/gst-summary${gstQueryString(query)}`,
    { token },
  );
  return normalizeCoreGstSummary(getJsonObject(payload));
}

export async function getCoreGstSummaryByEntity(
  token: string,
  entityId: string,
  query?: CoreGstQuery,
) {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/gst-summary${gstQueryString(query)}`,
    { token },
  );
  return normalizeCoreGstSummary(getJsonObject(payload));
}

export async function getCoreGstSummaryForClient(
  token: string,
  clientId: string,
  query?: CoreGstQuery,
) {
  const payload = await coreApiRequest(
    `/clients/${encodeURIComponent(clientId)}/gst-summary${gstQueryString(query)}`,
    { token },
  );
  return normalizeCoreGstSummary(getJsonObject(payload));
}

// ---------------------------------------------------------------------------
// Profit & Loss statement
//
// GET /properties/{id}/pnl?financial_year=YYYY
//
// The server does the aggregation. That is not an optimisation — the statement
// this replaces was summed in the browser from one capped page of
// display-grain transaction rows, which meant it deducted the private slice of
// every part-private bill, expensed capital purchases in full, added expenses
// to income instead of subtracting them, and silently reported the first fifty
// rows as a whole year.
//
// Two conventions to hold on to when rendering:
//
//   - Every amount is a POSITIVE magnitude, including expenses. The sign is a
//     display choice. `netProfit` is the one genuinely signed figure.
//   - `totals` is authoritative. Do not re-sum the lines; the server foots the
//     statement so it cannot disagree with itself.
// ---------------------------------------------------------------------------

/** One bucket of money at the three grains the statement prints. */
export type CorePnlAmount = {
  gross: number;
  gst: number;
  net: number;
};

/** A figure paired with the same figure a financial year earlier. */
export type CorePnlComparison = {
  current: CorePnlAmount;
  previous: CorePnlAmount;
};

export type CorePnlPeriod = {
  /** Year the FY ends in: 2026 means 1 Jul 2025 - 30 Jun 2026. */
  financialYear: number;
  /** Printed label, e.g. "FY 2025-26". */
  label: string;
  from: string;
  to: string;
  /** An explicit from/to window, not a financial year (Portfolio Summary only). */
  custom?: boolean;
};

/**
 * One category/subcategory row.
 *
 * The ids are the stable key — group and diff on those, never on the display
 * name. The old client-side version matched categories by normalising strings,
 * which merged or split lines depending on punctuation.
 */
export type CorePnlLine = CorePnlComparison & {
  categoryId: number;
  categoryName: string;
  subcategoryId: number;
  subcategoryName: string;
};

/**
 * A depreciation deduction. These have no transaction rows in the reporting
 * year — they come from the schedules written when each asset was saved — so
 * they are a separate band rather than an expense category.
 */
export type CorePnlDeductionLine = CorePnlComparison & {
  kind: "capital_works" | "capital_allowance" | string;
  label: string;
};

export type CorePnlSummary = {
  scope: { level: CoreGstScopeLevel; id: string; name: string };
  period: CorePnlPeriod;
  comparison: CorePnlPeriod;
  /** Always "invoice_date": the statement is unavoidably accruals basis. */
  dateBasis: string;
  income: CorePnlLine[];
  expenses: CorePnlLine[];
  deductions: CorePnlDeductionLine[];
  totals: {
    income: CorePnlComparison;
    expenses: CorePnlComparison;
    deductions: CorePnlComparison;
    /** Income - expenses - deductions. Negative is a loss. */
    netProfit: CorePnlComparison;
  };
};

function toPnlAmount(value: unknown): CorePnlAmount {
  const raw = (value ?? {}) as RawRecord;
  return {
    gross: toFloatValue(raw.gross),
    gst: toFloatValue(raw.gst),
    net: toFloatValue(raw.net),
  };
}

function toPnlComparison(raw: RawRecord): CorePnlComparison {
  return {
    current: toPnlAmount(raw.current),
    previous: toPnlAmount(raw.previous),
  };
}

function toPnlPeriod(value: unknown): CorePnlPeriod {
  const raw = (value ?? {}) as RawRecord;
  return {
    financialYear: toNumberValue(raw.financial_year ?? raw.financialYear) ?? 0,
    label: toStringValue(raw.label),
    from: toStringValue(raw.from),
    to: toStringValue(raw.to),
    ...(raw.custom === true ? { custom: true } : {}),
  };
}

function toPnlLines(value: unknown): CorePnlLine[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is RawRecord => typeof item === "object" && item !== null)
    .map((raw) => ({
      categoryId: toNumberValue(raw.category_id ?? raw.categoryId) ?? 0,
      categoryName: toStringValue(raw.category_name ?? raw.categoryName),
      subcategoryId: toNumberValue(raw.subcategory_id ?? raw.subcategoryId) ?? 0,
      subcategoryName: toStringValue(raw.subcategory_name ?? raw.subcategoryName),
      ...toPnlComparison(raw),
    }));
}

function toPnlDeductions(value: unknown): CorePnlDeductionLine[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is RawRecord => typeof item === "object" && item !== null)
    .map((raw) => ({
      kind: toStringValue(raw.kind),
      label: toStringValue(raw.label),
      ...toPnlComparison(raw),
    }));
}

export function normalizeCorePnlSummary(raw: RawRecord): CorePnlSummary {
  const scope = (raw.scope ?? {}) as RawRecord;
  const totals = (raw.totals ?? {}) as RawRecord;
  return {
    scope: {
      level: toGstScopeLevel(scope.level),
      id: toStringValue(scope.id),
      name: toStringValue(scope.name),
    },
    period: toPnlPeriod(raw.period),
    comparison: toPnlPeriod(raw.comparison),
    dateBasis: toStringValue(raw.date_basis ?? raw.dateBasis),
    income: toPnlLines(raw.income),
    expenses: toPnlLines(raw.expenses),
    deductions: toPnlDeductions(raw.deductions),
    totals: {
      income: toPnlComparison((totals.income ?? {}) as RawRecord),
      expenses: toPnlComparison((totals.expenses ?? {}) as RawRecord),
      deductions: toPnlComparison((totals.deductions ?? {}) as RawRecord),
      netProfit: toPnlComparison(
        (totals.net_profit ?? totals.netProfit ?? {}) as RawRecord,
      ),
    },
  };
}

export async function getCorePnlSummaryByProperty(
  token: string,
  propertyId: string,
  financialYear?: number,
) {
  const qs = financialYear ? `?financial_year=${financialYear}` : "";
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/pnl${qs}`,
    { token },
  );
  return normalizeCorePnlSummary(getJsonObject(payload));
}

// ---------------------------------------------------------------------------
// P&L trend (monthly income / expenses across one financial year)
// ---------------------------------------------------------------------------

/** One calendar month of the trend. `month` is "YYYY-MM". */
export type CorePnlTrendMonth = {
  month: string;
  income: number;
  /** Ex-GST, and includes depreciation (see `depreciation`). */
  expenses: number;
  /** The depreciation part of `expenses` (entity trend only). */
  depreciation?: number;
  /** income - expenses; signed, negative is a loss. Equals the P&L statement's net result. */
  netResult: number;
};

/**
 * GET /entities/{id}/pnl-trend. Shares the statement's row eligibility
 * server-side (money grain, revenue/expense only, rejected rows excluded), so
 * a month here foots to the P&L statement for the same window. Always twelve
 * rows, July to June, zero-filled.
 */
export type CorePnlTrend = {
  scope: { level: CoreGstScopeLevel; id: string; name: string };
  period: CorePnlPeriod;
  /** Always "invoice_date": accruals basis, like the statement. */
  dateBasis: string;
  months: CorePnlTrendMonth[];
  totals: { income: number; expenses: number; netResult: number };
  /** FY end-years with any eligible row, newest first. */
  availableFinancialYears: number[];
  transactionCount: number;
};

function toPnlTrendMonths(value: unknown): CorePnlTrendMonth[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is RawRecord => typeof item === "object" && item !== null)
    .map((raw) => ({
      month: toStringValue(raw.month),
      income: toFloatValue(raw.income),
      expenses: toFloatValue(raw.expenses),
      depreciation: toFloatValue(raw.depreciation),
      netResult: toFloatValue(raw.net_result ?? raw.netResult),
    }));
}

export function normalizeCorePnlTrend(raw: RawRecord): CorePnlTrend {
  const scope = (raw.scope ?? {}) as RawRecord;
  const totals = (raw.totals ?? {}) as RawRecord;
  const yearsRaw =
    raw.available_financial_years ?? raw.availableFinancialYears;
  const availableFinancialYears = Array.isArray(yearsRaw)
    ? yearsRaw
        .map((y) => toNumberValue(y))
        .filter((y): y is number => y !== null)
    : [];
  return {
    scope: {
      level: toGstScopeLevel(scope.level),
      id: toStringValue(scope.id),
      name: toStringValue(scope.name),
    },
    period: toPnlPeriod(raw.period),
    dateBasis: toStringValue(raw.date_basis ?? raw.dateBasis),
    months: toPnlTrendMonths(raw.months),
    totals: {
      income: toFloatValue(totals.income),
      expenses: toFloatValue(totals.expenses),
      netResult: toFloatValue(totals.net_result ?? totals.netResult),
    },
    availableFinancialYears,
    transactionCount:
      toNumberValue(raw.transaction_count ?? raw.transactionCount) ?? 0,
  };
}

export async function getCorePnlTrendByEntity(
  token: string,
  entityId: string,
  financialYear?: number,
) {
  const qs = financialYear ? `?financial_year=${financialYear}` : "";
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/pnl-trend${qs}`,
    { token },
  );
  return normalizeCorePnlTrend(getJsonObject(payload));
}

// ---------------------------------------------------------------------------
// Portfolio Summary (client-level report)
// ---------------------------------------------------------------------------

/**
 * GET /clients/{id}/portfolio-summary. One server aggregate behind the client
 * portal's printable Portfolio Summary: hero totals, twelve months, income and
 * expenses by category, depreciation bands, and By Entity / By Property rows.
 *
 * Money is GROSS at property-split grain with the P&L statement's eligibility,
 * minus rows awaiting review (counted in `excludedUnreviewedCount`). The
 * balance sheet is the latest RECORDED value whatever the year. Every total is
 * footed server-side — render them, never re-sum rows in the browser.
 *
 * Nullable numbers are `null` when unknown (no recorded value, unreadable
 * loan, no value to divide by, principal not recorded) and must print "—".
 */
export type CorePortfolioTotals = {
  entityCount: number;
  propertyCount: number;
  marketValue: number;
  propertiesMissingValue: number;
  loanBalance: number;
  loanCount: number;
  loansUnparseable: number;
  netEquity: number;
  lvrPercent: number | null;
  equityPercent: number | null;
  /**
   * Net Position: ALL-TIME income − expenses (positive = profit), whatever
   * period was asked for; market value and loans play no part. null when the
   * backend predates the field, so the UI prints "—", never a fake zero.
   */
  netPosition: number | null;
  income: number;
  expenses: number;
  depreciation: number;
  expensesAndDepreciation: number;
  /** Income − expenses, before depreciation. */
  cashFlow: number;
  /** Income − expenses − depreciation. Signed. */
  netResult: number;
  interest: number;
  /** Always null until principal repayments are recorded. */
  principal: number | null;
  profitCount: number;
  lossCount: number;
  netIncomeTotal: number;
  netLossTotal: number;
  transactionCount: number;
};

export type CorePortfolioMonth = CorePnlTrendMonth & { interest: number };

export type CorePortfolioCategoryLine = {
  categoryId: number;
  categoryName: string;
  accountCode: string | null;
  amount: number;
  isInterest: boolean;
};

export type CorePortfolioDepreciationLine = {
  kind: string;
  label: string;
  amount: number;
};

export type CorePortfolioEntityRow = {
  entityId: string;
  name: string;
  enabled: boolean;
  propertyCount: number;
  marketValue: number;
  propertiesMissingValue: number;
  loanBalance: number;
  loanCount: number;
  loansUnparseable: number;
  equity: number;
  lvrPercent: number | null;
  /** All-time income − expenses: its properties' plus its own off-property money. */
  netPosition: number | null;
  income: number;
  expenses: number;
  depreciation: number;
  interest: number;
  netResult: number;
};

export type CorePortfolioResult = "net_income" | "net_loss" | "break_even" | "no_activity";

export type CorePortfolioPropertyRow = {
  propertyId: string;
  name: string;
  entityId: string;
  entityName: string;
  enabled: boolean;
  marketValue: number | null;
  loanBalance: number | null;
  loanStatus: "none" | "recorded" | "unparseable" | string;
  equity: number | null;
  /** All-time income − expenses on this property. */
  netPosition: number | null;
  income: number;
  expenses: number;
  depreciation: number;
  interest: number;
  netResult: number;
  result: CorePortfolioResult;
  transactionCount: number;
};

export type CorePortfolioSummary = {
  scope: { level: CoreGstScopeLevel; id: string; name: string };
  period: CorePnlPeriod;
  /** "invoice_date": accruals basis, like the P&L statement. */
  dateBasis: string;
  /** "gross": GST-inclusive. */
  amountBasis: string;
  /** "latest_recorded": market value and loans are today's, for every year. */
  balanceBasis: string;
  /** "all_time": net_position ignores the period. */
  netPositionBasis: string;
  interestAccountCode: string;
  generatedAt: string;
  availableFinancialYears: number[];
  excludedUnreviewedCount: number;
  totals: CorePortfolioTotals;
  months: CorePortfolioMonth[];
  incomeByCategory: CorePortfolioCategoryLine[];
  expensesByCategory: CorePortfolioCategoryLine[];
  /**
   * The category × month matrix the category lines and months are folded
   * from, so a page can total any window inside the year (this month, this
   * quarter) without re-summing transactions. Empty from an older backend.
   */
  categoryMonths: CorePortfolioCategoryMonth[];
  depreciationByKind: CorePortfolioDepreciationLine[];
  entities: CorePortfolioEntityRow[];
  properties: CorePortfolioPropertyRow[];
};

export type CorePortfolioCategoryMonth = {
  categoryId: number;
  categoryName: string;
  accountCode: string | null;
  type: "revenue" | "expense";
  /** "YYYY-MM" */
  month: string;
  amount: number;
};

/** Unlike toFloatValue, keeps "unknown" distinct from zero. */
function toNullableFloatValue(value: unknown): number | null {
  if (value == null || value === "") return null;
  const asNumber =
    typeof value === "number" ? value : Number.parseFloat(toStringValue(value));
  return Number.isNaN(asNumber) ? null : asNumber;
}

function toRecordArray(value: unknown): RawRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is RawRecord => typeof item === "object" && item !== null,
  );
}

function toPortfolioResult(value: unknown): CorePortfolioResult {
  return value === "net_income" || value === "net_loss" || value === "break_even"
    ? value
    : "no_activity";
}

function toPortfolioCategoryLines(value: unknown): CorePortfolioCategoryLine[] {
  return toRecordArray(value).map((raw) => ({
    categoryId: toNumberValue(raw.category_id ?? raw.categoryId) ?? 0,
    categoryName: toStringValue(raw.category_name ?? raw.categoryName),
    accountCode: toNullableString(raw.account_code ?? raw.accountCode),
    amount: toFloatValue(raw.amount),
    isInterest: (raw.is_interest ?? raw.isInterest) === true,
  }));
}

export function normalizeCorePortfolioSummary(raw: RawRecord): CorePortfolioSummary {
  const scope = (raw.scope ?? {}) as RawRecord;
  const t = (raw.totals ?? {}) as RawRecord;
  const int = (v: unknown) => toNumberValue(v) ?? 0;
  const yearsRaw = raw.available_financial_years ?? raw.availableFinancialYears;

  return {
    scope: {
      level: toGstScopeLevel(scope.level),
      id: toStringValue(scope.id),
      name: toStringValue(scope.name),
    },
    period: toPnlPeriod(raw.period),
    dateBasis: toStringValue(raw.date_basis ?? raw.dateBasis),
    amountBasis: toStringValue(raw.amount_basis ?? raw.amountBasis),
    balanceBasis: toStringValue(raw.balance_basis ?? raw.balanceBasis),
    netPositionBasis: toStringValue(raw.net_position_basis ?? raw.netPositionBasis),
    interestAccountCode: toStringValue(raw.interest_account_code ?? raw.interestAccountCode),
    generatedAt: toStringValue(raw.generated_at ?? raw.generatedAt),
    availableFinancialYears: Array.isArray(yearsRaw)
      ? yearsRaw.map((y) => toNumberValue(y)).filter((y): y is number => y !== null)
      : [],
    excludedUnreviewedCount: int(raw.excluded_unreviewed_count ?? raw.excludedUnreviewedCount),
    totals: {
      entityCount: int(t.entity_count),
      propertyCount: int(t.property_count),
      marketValue: toFloatValue(t.market_value),
      propertiesMissingValue: int(t.properties_missing_value),
      loanBalance: toFloatValue(t.loan_balance),
      loanCount: int(t.loan_count),
      loansUnparseable: int(t.loans_unparseable),
      netEquity: toFloatValue(t.net_equity),
      lvrPercent: toNullableFloatValue(t.lvr_percent),
      equityPercent: toNullableFloatValue(t.equity_percent),
      netPosition: toNullableFloatValue(t.net_position),
      income: toFloatValue(t.income),
      expenses: toFloatValue(t.expenses),
      depreciation: toFloatValue(t.depreciation),
      expensesAndDepreciation: toFloatValue(t.expenses_and_depreciation),
      cashFlow: toFloatValue(t.cash_flow),
      netResult: toFloatValue(t.net_result),
      interest: toFloatValue(t.interest),
      principal: toNullableFloatValue(t.principal),
      profitCount: int(t.profit_count),
      lossCount: int(t.loss_count),
      netIncomeTotal: toFloatValue(t.net_income_total),
      netLossTotal: toFloatValue(t.net_loss_total),
      transactionCount: int(t.transaction_count),
    },
    months: toRecordArray(raw.months).map((m) => ({
      month: toStringValue(m.month),
      income: toFloatValue(m.income),
      expenses: toFloatValue(m.expenses),
      interest: toFloatValue(m.interest),
      netResult: toFloatValue(m.net_result ?? m.netResult),
    })),
    incomeByCategory: toPortfolioCategoryLines(raw.income_by_category ?? raw.incomeByCategory),
    expensesByCategory: toPortfolioCategoryLines(raw.expenses_by_category ?? raw.expensesByCategory),
    categoryMonths: toRecordArray(raw.category_months ?? raw.categoryMonths).map((c) => ({
      categoryId: toNumberValue(c.category_id ?? c.categoryId) ?? 0,
      categoryName: toStringValue(c.category_name ?? c.categoryName),
      accountCode: toNullableString(c.account_code ?? c.accountCode),
      type: c.type === "revenue" ? "revenue" : "expense",
      month: toStringValue(c.month),
      amount: toFloatValue(c.amount),
    })),
    depreciationByKind: toRecordArray(raw.depreciation_by_kind ?? raw.depreciationByKind).map(
      (d) => ({
        kind: toStringValue(d.kind),
        label: toStringValue(d.label),
        amount: toFloatValue(d.amount),
      }),
    ),
    entities: toRecordArray(raw.entities).map((e) => ({
      entityId: toStringValue(e.entity_id ?? e.entityId),
      name: toStringValue(e.name),
      enabled: e.enabled !== false,
      propertyCount: int(e.property_count),
      marketValue: toFloatValue(e.market_value),
      propertiesMissingValue: int(e.properties_missing_value),
      loanBalance: toFloatValue(e.loan_balance),
      loanCount: int(e.loan_count),
      loansUnparseable: int(e.loans_unparseable),
      equity: toFloatValue(e.equity),
      lvrPercent: toNullableFloatValue(e.lvr_percent),
      netPosition: toNullableFloatValue(e.net_position),
      income: toFloatValue(e.income),
      expenses: toFloatValue(e.expenses),
      depreciation: toFloatValue(e.depreciation),
      interest: toFloatValue(e.interest),
      netResult: toFloatValue(e.net_result),
    })),
    properties: toRecordArray(raw.properties).map((p) => ({
      propertyId: toStringValue(p.property_id ?? p.propertyId),
      name: toStringValue(p.name),
      entityId: toStringValue(p.entity_id ?? p.entityId),
      entityName: toStringValue(p.entity_name ?? p.entityName),
      enabled: p.enabled !== false,
      marketValue: toNullableFloatValue(p.market_value),
      loanBalance: toNullableFloatValue(p.loan_balance),
      loanStatus: toStringValue(p.loan_status) || "none",
      equity: toNullableFloatValue(p.equity),
      netPosition: toNullableFloatValue(p.net_position),
      income: toFloatValue(p.income),
      expenses: toFloatValue(p.expenses),
      depreciation: toFloatValue(p.depreciation),
      interest: toFloatValue(p.interest),
      netResult: toFloatValue(p.net_result),
      result: toPortfolioResult(p.result),
      transactionCount: int(p.transaction_count),
    })),
  };
}

export async function getCorePortfolioSummaryForClient(
  token: string,
  clientId: string,
  financialYear?: number,
  entityId?: string,
  propertyId?: string,
  /** An exact window (YYYY-MM-DD, inclusive); overrides financialYear. */
  range?: { from: string; to: string },
) {
  const params = new URLSearchParams();
  if (financialYear) params.set("financial_year", String(financialYear));
  if (entityId) params.set("entity_id", entityId);
  if (propertyId) params.set("property_id", propertyId);
  if (range) {
    params.set("from", range.from);
    params.set("to", range.to);
  }
  const qs = params.toString() ? `?${params.toString()}` : "";
  const payload = await coreApiRequest(
    `/clients/${encodeURIComponent(clientId)}/portfolio-summary${qs}`,
    { token },
  );
  return normalizeCorePortfolioSummary(getJsonObject(payload));
}

// -----------------------------------------------------------------------------
// Personal (private-use) spending summary
// -----------------------------------------------------------------------------

/**
 * Private, non-deductible spending totalled by category, for the Personal
 * Transactions panel on the property, entity and client pages.
 *
 * Aggregated server-side rather than by filtering a page's transactions array:
 * that array is one capped page at display grain, where the personal child of a
 * part-private bill is hidden and its container is typed 'expense'. Totalling
 * it client-side therefore both truncates and misses every partial split.
 *
 * Amounts are SIGNED: negative is money out, positive is money in (a row
 * confirmed against a credit on the bank statement). Print them as given — a
 * screen that applies its own sign shows a credit as money out.
 */
export type CorePersonalCategoryTotal = {
  categoryId: number;
  categoryName: string;
  subcategoryName: string;
  grossAmount: number;
  gstAmount: number;
  netAmount: number;
  count: number;
};

export type CorePersonalSummary = {
  scope: { level: CoreGstScopeLevel; id: string; name: string };
  /**
   * The window applied when the request named one (same params as the GST
   * summary). null means ALL TIME — no period asked for, or a backend that
   * predates period support and ignored it.
   */
  period: CoreGstPeriod | null;
  categories: CorePersonalCategoryTotal[];
  totalGross: number;
  totalGst: number;
  totalNet: number;
  count: number;
};

export function normalizeCorePersonalSummary(
  raw: RawRecord,
): CorePersonalSummary {
  const scope = toRecord(raw.scope);
  const categories = Array.isArray(raw.categories) ? raw.categories : [];
  const period =
    raw.period && typeof raw.period === "object"
      ? (raw.period as RawRecord)
      : null;
  return {
    scope: {
      level: (toStringValue(scope.level) || "entity") as CoreGstScopeLevel,
      id: toStringValue(scope.id),
      name: toStringValue(scope.name),
    },
    period: period
      ? {
          label: toStringValue(period.label),
          financialYear:
            toNumberValue(period.financial_year ?? period.financialYear) ?? 0,
          quarter: toNumberValue(period.quarter) ?? 0,
          from: toStringValue(period.from),
          to: toStringValue(period.to),
          custom: Boolean(period.custom),
        }
      : null,
    categories: categories
      .filter((c): c is RawRecord => typeof c === "object" && c !== null)
      .map((c) => ({
        categoryId: toNumberValue(c.category_id ?? c.categoryId) ?? 0,
        categoryName: toStringValue(c.category_name ?? c.categoryName),
        subcategoryName: toStringValue(c.subcategory_name ?? c.subcategoryName),
        grossAmount: toFloatValue(c.gross_amount ?? c.grossAmount),
        gstAmount: toFloatValue(c.gst_amount ?? c.gstAmount),
        netAmount: toFloatValue(c.net_amount ?? c.netAmount),
        count: toNumberValue(c.count) ?? 0,
      })),
    totalGross: toFloatValue(raw.total_gross ?? raw.totalGross),
    totalGst: toFloatValue(raw.total_gst ?? raw.totalGst),
    totalNet: toFloatValue(raw.total_net ?? raw.totalNet),
    count: toNumberValue(raw.count) ?? 0,
  };
}

export async function getCorePersonalSummaryForProperty(
  token: string,
  propertyId: string,
  query?: CoreGstQuery,
) {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/personal-summary${gstQueryString(query)}`,
    { token },
  );
  return normalizeCorePersonalSummary(getJsonObject(payload));
}

export async function getCorePersonalSummaryForEntity(
  token: string,
  entityId: string,
  query?: CoreGstQuery,
) {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/personal-summary${gstQueryString(query)}`,
    { token },
  );
  return normalizeCorePersonalSummary(getJsonObject(payload));
}

export async function getCorePersonalSummaryForClient(
  token: string,
  clientId: string,
  query?: CoreGstQuery,
) {
  const payload = await coreApiRequest(
    `/clients/${encodeURIComponent(clientId)}/personal-summary${gstQueryString(query)}`,
    { token },
  );
  return normalizeCorePersonalSummary(getJsonObject(payload));
}

// Narrows an untrusted query-param value to a CoreReviewStatus, or undefined
// when absent/invalid — used by BFF routes forwarding ?review_status=.
export function toCoreReviewStatusParam(
  value: string | null,
): CoreReviewStatus | undefined {
  const s = (value ?? "").trim().toLowerCase();
  if (
    s === "active" ||
    s === "unreviewed" ||
    s === "reviewed" ||
    s === "approved" ||
    s === "rejected"
  ) {
    return s;
  }
  return undefined;
}

// GET /transactions — the org-wide list behind the "All Transactions" page.
// This replaces a BFF fan-out that issued one upstream call per client, then
// per entity, then per property, and merged every row in Node memory.
export async function listCoreTransactionsForOrg(
  token: string,
  query: CoreTransactionListQuery = {},
) {
  const payload = await coreApiRequest(
    `/transactions${transactionListQueryString(query)}`,
    { token },
  );
  const items = getJsonArray(payload).map(normalizeCoreTransactionListItem);
  return toPaginated(payload, items, query.limit);
}

export async function listCoreTransactionsByClient(
  token: string,
  clientId: string,
  query: CoreTransactionListQuery = {},
) {
  const payload = await coreApiRequest(
    `/clients/${encodeURIComponent(clientId)}/transactions${transactionListQueryString(query)}`,
    { token },
  );
  const items = getJsonArray(payload).map(normalizeCoreTransactionListItem);
  return toPaginated(payload, items, query.limit);
}

export async function listCoreTransactionsByEntity(
  token: string,
  entityId: string,
  query: CoreTransactionListQuery = {},
) {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/transactions${transactionListQueryString(query)}`,
    { token },
  );
  const items = getJsonArray(payload).map(normalizeCoreTransactionListItem);
  return toPaginated(payload, items, query.limit);
}

export async function listCoreTransactionsByProperty(
  token: string,
  propertyId: string,
  query: CoreTransactionListQuery = {},
) {
  const payload = await coreApiRequest(
    `/properties/${encodeURIComponent(propertyId)}/transactions${transactionListQueryString(query)}`,
    { token },
  );
  const items = getJsonArray(payload).map(normalizeCorePropertyTransactionRow);
  return toPaginated(payload, items, query.limit);
}

// GET /transactions/facets — the filter dropdown options and the review-status
// tab counts for a scope. Both used to be derived in the browser from the fully
// loaded row array; under server pagination that array is one page, so they
// need their own aggregate.
export type CoreTransactionFacetOption = {
  id: string;
  name: string;
  /** Categories only — lets the grid tint each option revenue/expense. */
  type?: string;
};

export type CoreTransactionFacets = {
  reviewStatusCounts: Record<string, number>;
  clients: CoreTransactionFacetOption[];
  entities: CoreTransactionFacetOption[];
  properties: CoreTransactionFacetOption[];
  categories: CoreTransactionFacetOption[];
  types: string[];
};

function toFacetOptions(value: unknown): CoreTransactionFacetOption[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is RawRecord => typeof item === "object" && item !== null)
    .map((item) => {
      const type = toStringValue(item.type);
      return {
        id: toStringValue(item.id),
        name: toStringValue(item.name),
        ...(type ? { type } : {}),
      };
    })
    .filter((option) => option.id !== "");
}

export async function getCoreTransactionFacets(
  token: string,
  query: CoreTransactionListQuery = {},
): Promise<CoreTransactionFacets> {
  const payload = await coreApiRequest(
    `/transactions/facets${transactionListQueryString(query)}`,
    { token },
  );
  const record = getJsonObject(payload);

  const counts: Record<string, number> = {};
  const rawCounts = record.review_status_counts ?? record.reviewStatusCounts;
  if (typeof rawCounts === "object" && rawCounts !== null) {
    for (const [key, value] of Object.entries(rawCounts as RawRecord)) {
      counts[key] = toNumberValue(value) ?? 0;
    }
  }

  return {
    reviewStatusCounts: counts,
    clients: toFacetOptions(record.clients),
    entities: toFacetOptions(record.entities),
    properties: toFacetOptions(record.properties),
    categories: toFacetOptions(record.categories),
    types: Array.isArray(record.types)
      ? record.types.map((t) => toStringValue(t)).filter(Boolean)
      : [],
  };
}

// GET /transactions/totals — Income and Expense totals for exactly the set a
// list query describes (same scope, filters and review tab), minus its `type`
// filter: the two figures are themselves the type split. Each sums the amount
// the list rows display, so the cards above a list equal the rows below it.
export type CoreTransactionTotals = {
  income: number;
  expense: number;
  incomeCount: number;
  expenseCount: number;
};

export async function getCoreTransactionTotals(
  token: string,
  query: CoreTransactionListQuery = {},
): Promise<CoreTransactionTotals> {
  const payload = await coreApiRequest(
    `/transactions/totals${transactionListQueryString({ ...query, limit: undefined, offset: undefined })}`,
    { token },
  );
  const record = getJsonObject(payload);
  return {
    income: toNumberValue(record.income) ?? 0,
    expense: toNumberValue(record.expense) ?? 0,
    incomeCount: toNumberValue(record.income_count ?? record.incomeCount) ?? 0,
    expenseCount: toNumberValue(record.expense_count ?? record.expenseCount) ?? 0,
  };
}

export type CoreTransactionExportFormat = "csv" | "xlsx" | "pdf";

// Returns the upstream Response untouched so the BFF can stream the body
// through instead of buffering an export in Node memory.
export async function fetchCoreTransactionExport(
  token: string,
  format: CoreTransactionExportFormat,
  query: CoreTransactionListQuery = {},
): Promise<Response> {
  const qs = transactionListQueryString({ ...query, limit: undefined, offset: undefined });
  const separator = qs ? "&" : "?";
  return fetch(
    `${getCoreApiBaseUrl()}/transactions/export${qs}${separator}format=${encodeURIComponent(format)}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
  );
}

export async function getCoreTransaction(token: string, id: string) {
  const payload = await coreApiRequest(
    `/transactions/${encodeURIComponent(id)}`,
    { token },
  );
  return normalizeCoreTransactionDetail(getJsonObject(payload));
}

export async function createCoreTransactionForEntity(
  token: string,
  entityId: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/transactions`,
    { method: "POST", token, body },
  );
  return normalizeCoreTransactionDetail(getJsonObject(payload));
}

export async function updateCoreTransaction(
  token: string,
  id: string,
  body: Record<string, unknown>,
) {
  const payload = await coreApiRequest(
    `/transactions/${encodeURIComponent(id)}`,
    { method: "PATCH", token, body },
  );
  return normalizeCoreTransactionDetail(getJsonObject(payload));
}

// Approve / reject / reset one transaction. Accountant/admin only — the
// backend 403s clients. Returns the updated transaction detail with the
// reviewer stamp (reviewedBy/reviewedAt/reviewNote) applied.
export async function reviewCoreTransaction(
  token: string,
  id: string,
  action: CoreReviewAction,
  note?: string,
) {
  const body: Record<string, unknown> = { action };
  if (note !== undefined) body.note = note;
  const payload = await coreApiRequest(
    `/transactions/${encodeURIComponent(id)}/review`,
    { method: "POST", token, body },
  );
  return normalizeCoreTransactionDetail(getJsonObject(payload));
}

export type CoreBulkReviewResult = {
  id: string;
  ok: boolean;
  error: string | null;
};

export type CoreBulkReviewResponse = {
  updated: number;
  results: CoreBulkReviewResult[];
};

// Apply one review action to up to 200 transactions. Rows fail independently;
// inspect `results` for per-id errors.
export type CoreReminderAction = "mark-paid" | "dismiss" | "reopen";

/** POST /reminders/{id}/{action}. `id` is the reminder's transaction id. */
export async function setCoreReminderState(
  token: string,
  reminderId: string,
  action: CoreReminderAction,
  paymentTransactionId?: string,
): Promise<{ id: string; status: string; paidTransactionId: string | null }> {
  const payload = await coreApiRequest(
    `/reminders/${encodeURIComponent(reminderId)}/${action}`,
    {
      method: "POST",
      token,
      body: action === "mark-paid" ? { transaction_id: paymentTransactionId } : {},
    },
  );
  const record = getJsonObject(payload);
  return {
    id: toStringValue(record.id),
    status: toStringValue(record.status),
    paidTransactionId: toNullableString(record.paid_transaction_id),
  };
}

export async function bulkReviewCoreTransactions(
  token: string,
  ids: string[],
  action: CoreReviewAction,
  note?: string,
): Promise<CoreBulkReviewResponse> {
  const body: Record<string, unknown> = { ids, action };
  if (note !== undefined) body.note = note;
  const payload = await coreApiRequest("/transactions/review/bulk", {
    method: "POST",
    token,
    body,
  });
  const record = getJsonObject(payload);
  const resultsRaw = Array.isArray(record.results) ? record.results : [];
  return {
    updated: toNumberValue(record.updated) ?? 0,
    results: resultsRaw
      .filter((r): r is RawRecord => typeof r === "object" && r !== null)
      .map((r) => ({
        id: toStringValue(r.id),
        ok: Boolean(r.ok),
        error: toNullableString(r.error),
      })),
  };
}

export async function deleteCoreTransaction(token: string, id: string) {
  await coreApiRequest(`/transactions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
  });
}

// ── Bank Reconciliation ───────────────────────────────────────────────────────

export type ReconciliationTransaction = {
  date: string;
  description: string;
  payee: string | null;
  debit: number | null;
  credit: number | null;
  balance: number | null;
};

export type ReconciliationAccount = {
  bank: string;
  accountNumber: string;
  accountType: string;
  holder: string;
  statementPeriod: { from: string; to: string };
  // Exactly as printed on the statement; null when it prints none.
  openingBalance: number | null;
  closingBalance: number | null;
};

/** One CSV data row the backend could not parse and left out of the results. */
export type ReconciliationSkippedRow = { line: number; reason: string };

export type ReconciliationSummary = {
  totalTransactions: number;
  totalDebits: number;
  totalCredits: number;
  pagesProcessed: number;
  pagesSkipped: number;
  processingTimeSeconds: number;
  /** Only populated for CSV statements. */
  skippedRows: ReconciliationSkippedRow[];
};

export type ReconciliationListItem = {
  id: string;
  status: string;
  totalPages: number | null;
  failedPages: number[] | null;
  summary: ReconciliationSummary | null;
  createdAt: string;
  updatedAt: string;
};

export type ReconciliationDetail = ReconciliationListItem & {
  account: ReconciliationAccount | null;
  transactions: ReconciliationTransaction[];
  errorMessage: string | null;
};

export type ReconciliationMatch = {
  id: string;
  reconciliationId: string;
  bankTxIndex: number;
  transactionId: string | null;
  status: "confirmed" | "excluded";
  confirmedBy: string;
  confirmedAt: string;
};

function normalizeReconciliationSummary(raw: RawRecord): ReconciliationSummary {
  const skippedRaw = raw.skipped_rows ?? raw.skippedRows;
  return {
    totalTransactions: Number(raw.total_transactions ?? raw.totalTransactions ?? 0),
    totalDebits: Number(raw.total_debits ?? raw.totalDebits ?? 0),
    totalCredits: Number(raw.total_credits ?? raw.totalCredits ?? 0),
    pagesProcessed: Number(raw.pages_processed ?? raw.pagesProcessed ?? 0),
    pagesSkipped: Number(raw.pages_skipped ?? raw.pagesSkipped ?? 0),
    processingTimeSeconds: Number(raw.processing_time_seconds ?? raw.processingTimeSeconds ?? 0),
    skippedRows: Array.isArray(skippedRaw)
      ? (skippedRaw as RawRecord[]).map((r) => ({
          line: Number(r.line ?? 0),
          reason: String(r.reason ?? ""),
        }))
      : [],
  };
}

function normalizeReconciliationAccount(raw: RawRecord): ReconciliationAccount {
  const period = (raw.statement_period ?? raw.statementPeriod ?? {}) as RawRecord;
  return {
    bank: String(raw.bank ?? ""),
    accountNumber: String(raw.account_number ?? raw.accountNumber ?? ""),
    accountType: String(raw.account_type ?? raw.accountType ?? ""),
    holder: String(raw.holder ?? ""),
    statementPeriod: {
      from: String(period.from ?? ""),
      to: String(period.to ?? ""),
    },
    openingBalance: printedBalance(raw.opening_balance ?? raw.openingBalance),
    closingBalance: printedBalance(raw.closing_balance ?? raw.closingBalance),
  };
}

// A statement balance is either printed (a number) or absent (null) — the
// backend never derives one, so a missing value must not read as $0.00.
function printedBalance(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeReconciliationListItem(raw: RawRecord): ReconciliationListItem {
  const summaryRaw = raw.summary as RawRecord | null;
  return {
    id: String(raw.id ?? ""),
    status: String(raw.status ?? ""),
    totalPages: raw.total_pages != null ? Number(raw.total_pages) : null,
    failedPages: Array.isArray(raw.failed_pages) ? (raw.failed_pages as number[]) : null,
    summary: summaryRaw ? normalizeReconciliationSummary(summaryRaw) : null,
    createdAt: String(raw.created_at ?? ""),
    updatedAt: String(raw.updated_at ?? ""),
  };
}

export async function startReconciliation(
  token: string,
  s3Key: string,
  entityId: string,
  sessionId: string,
): Promise<{ jobId: string; reconciliationId: string }> {
  const payload = await coreApiRequest<{ job_id: string; reconciliation_id?: string }>(
    `/api/reconciliation`,
    {
      method: "POST",
      token,
      body: { s3_key: s3Key, entity_id: entityId, session_id: sessionId },
    },
  );
  const raw = payload as { job_id: string; reconciliation_id?: string };
  return { jobId: raw.job_id, reconciliationId: raw.reconciliation_id ?? "" };
}

export async function listReconciliations(
  token: string,
  entityId: string,
): Promise<ReconciliationListItem[]> {
  const payload = await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliations`,
    { token },
  );
  return getJsonArray(payload).map((r) =>
    normalizeReconciliationListItem(r as RawRecord),
  );
}

export async function getReconciliation(
  token: string,
  entityId: string,
  reconciliationId: string,
): Promise<ReconciliationDetail> {
  const payload = await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliations/${encodeURIComponent(reconciliationId)}`,
    { token },
  ) as RawRecord;

  const base = normalizeReconciliationListItem(payload);
  const accountRaw = payload.account as RawRecord | null;
  const txRaw = Array.isArray(payload.transactions) ? payload.transactions as RawRecord[] : [];

  return {
    ...base,
    account: accountRaw ? normalizeReconciliationAccount(accountRaw) : null,
    transactions: txRaw.map((t) => ({
      date: String(t.date ?? ""),
      description: String(t.description ?? ""),
      payee: t.payee != null ? String(t.payee) : null,
      debit: t.debit != null ? Number(t.debit) : null,
      credit: t.credit != null ? Number(t.credit) : null,
      balance: t.balance != null ? Number(t.balance) : null,
    })),
    errorMessage: payload.error_message != null ? String(payload.error_message) : null,
  };
}

function normalizeReconciliationMatch(raw: RawRecord): ReconciliationMatch {
  return {
    id: String(raw.id ?? ""),
    reconciliationId: String(raw.reconciliation_id ?? raw.reconciliationId ?? ""),
    bankTxIndex: Number(raw.bank_tx_index ?? raw.bankTxIndex ?? 0),
    transactionId: raw.transaction_id != null ? String(raw.transaction_id) : null,
    status: raw.status === "excluded" ? "excluded" : "confirmed",
    confirmedBy: String(raw.confirmed_by ?? raw.confirmedBy ?? ""),
    confirmedAt: String(raw.confirmed_at ?? raw.confirmedAt ?? ""),
  };
}

export async function listReconciliationMatches(
  token: string,
  entityId: string,
  reconciliationId: string,
): Promise<ReconciliationMatch[]> {
  const payload = await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliations/${encodeURIComponent(reconciliationId)}/matches`,
    { token },
  );
  return getJsonArray(payload).map((r) => normalizeReconciliationMatch(r as RawRecord));
}

export async function createReconciliationMatch(
  token: string,
  entityId: string,
  reconciliationId: string,
  body: { bankTxIndex: number; transactionId: string | null; status: "confirmed" | "excluded" },
): Promise<ReconciliationMatch> {
  const payload = await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliations/${encodeURIComponent(reconciliationId)}/matches`,
    {
      method: "POST",
      token,
      body: {
        bank_tx_index: body.bankTxIndex,
        transaction_id: body.transactionId,
        status: body.status,
      },
    },
  );
  return normalizeReconciliationMatch(getJsonObject(payload) as RawRecord);
}

export async function sendInviteEmail(
  token: string,
  body: { email: string; role: string; invite_link: string; personal_message?: string },
): Promise<void> {
  await coreApiRequest("/invitations/email", { method: "POST", token, body });
}

export async function sendWelcomeEmail(
  token: string,
  body: { email: string; dashboard_link: string },
): Promise<void> {
  await coreApiRequest("/invitations/welcome", { method: "POST", token, body });
}

export async function deleteReconciliationMatch(
  token: string,
  entityId: string,
  reconciliationId: string,
  bankTxIndex: number,
): Promise<void> {
  await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliations/${encodeURIComponent(reconciliationId)}/matches?bankTxIndex=${bankTxIndex}`,
    { method: "DELETE", token },
  );
}

// ── Reconciliation sessions ──────────────────────────────────────────────────

export type ReconciliationSessionStatus = "open" | "completed";

export type ReconciliationSession = {
  id: string;
  entityId: string;
  label: string;
  periodFrom: string | null;
  periodTo: string | null;
  status: ReconciliationSessionStatus;
  statementCount: number;
  /**
   * Free-text name of the bank account being reconciled (migration 0047).
   * `null` on a backend that predates the column, so render it as "—".
   */
  accountAffected: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type ReconciliationSessionDetail = ReconciliationSession & {
  statements: ReconciliationListItem[];
};

function normalizeReconciliationSession(raw: RawRecord): ReconciliationSession {
  const status = raw.status === "completed" ? "completed" : "open";
  const accountAffectedRaw = raw.account_affected ?? raw.accountAffected ?? null;
  return {
    id: String(raw.id ?? ""),
    entityId: String(raw.entity_id ?? raw.entityId ?? ""),
    label: String(raw.label ?? ""),
    periodFrom: raw.period_from != null ? String(raw.period_from) : null,
    periodTo: raw.period_to != null ? String(raw.period_to) : null,
    status,
    accountAffected:
      accountAffectedRaw != null && String(accountAffectedRaw) !== ""
        ? String(accountAffectedRaw)
        : null,
    statementCount: Number(raw.statement_count ?? raw.statementCount ?? 0),
    createdAt: String(raw.created_at ?? raw.createdAt ?? ""),
    updatedAt: String(raw.updated_at ?? raw.updatedAt ?? ""),
    completedAt: raw.completed_at != null ? String(raw.completed_at) : null,
  };
}

export async function listReconciliationSessions(
  token: string,
  entityId: string,
): Promise<ReconciliationSession[]> {
  const payload = await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliation-sessions`,
    { token },
  );
  return getJsonArray(payload).map((r) =>
    normalizeReconciliationSession(r as RawRecord),
  );
}

export async function createReconciliationSession(
  token: string,
  entityId: string,
  body: {
    label: string;
    periodFrom?: string | null;
    periodTo?: string | null;
    accountAffected?: string | null;
  },
): Promise<ReconciliationSession> {
  const payload = await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliation-sessions`,
    {
      method: "POST",
      token,
      body: {
        label: body.label,
        period_from: body.periodFrom ?? null,
        period_to: body.periodTo ?? null,
        // Ignored by a Go binary that predates migration 0047 (unknown JSON
        // keys are dropped), so this is safe to ship ahead of the backend.
        account_affected: body.accountAffected ?? null,
      },
    },
  );
  return normalizeReconciliationSession(getJsonObject(payload) as RawRecord);
}

export async function getReconciliationSession(
  token: string,
  entityId: string,
  sessionId: string,
): Promise<ReconciliationSessionDetail> {
  const payload = (await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliation-sessions/${encodeURIComponent(sessionId)}`,
    { token },
  )) as RawRecord;
  const base = normalizeReconciliationSession(payload);
  const statementsRaw = Array.isArray(payload.statements)
    ? (payload.statements as RawRecord[])
    : [];
  return {
    ...base,
    statements: statementsRaw.map(normalizeReconciliationListItem),
  };
}

export async function updateReconciliationSession(
  token: string,
  entityId: string,
  sessionId: string,
  body: {
    label?: string;
    periodFrom?: string | null;
    periodTo?: string | null;
    status?: ReconciliationSessionStatus;
    accountAffected?: string | null;
  },
): Promise<ReconciliationSession> {
  const reqBody: Record<string, unknown> = {};
  if (body.label !== undefined) reqBody.label = body.label;
  if (body.periodFrom !== undefined) reqBody.period_from = body.periodFrom;
  if (body.periodTo !== undefined) reqBody.period_to = body.periodTo;
  if (body.status !== undefined) reqBody.status = body.status;
  if (body.accountAffected !== undefined) {
    reqBody.account_affected = body.accountAffected;
  }
  const payload = await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliation-sessions/${encodeURIComponent(sessionId)}`,
    { method: "PATCH", token, body: reqBody },
  );
  return normalizeReconciliationSession(getJsonObject(payload) as RawRecord);
}

// ── Account ledger ───────────────────────────────────────────────────────────
//
// The ledger is a statement-shaped view of a completed reconciliation: one row
// per bank statement line, with a running balance anchored to the statement's
// opening balance. Note these paths carry the `/api` prefix, matching the other
// reconciliation endpoints upstream (the transaction endpoints do not).

export type CoreLedgerMatchStatus = "confirmed" | "excluded" | "unmatched";

export type CoreLedgerAccount = {
  reconciliationId: string;
  label: string;
  bank: string;
  accountNumber: string;
  accountType: string;
  holder: string;
  openingBalance: number;
  closingBalance: number;
  /** False for every CSV-sourced statement — the parser stores no account
   *  metadata, so the ledger has nothing to anchor its balance to until an
   *  accountant sets one. The page prompts rather than showing a fake zero. */
  hasOpeningBalance: boolean;
  statementFrom: string;
  statementTo: string;
  lineCount: number;
};

export type CoreLedgerRow = {
  bankTxIndex: number;
  distributionAccount: string;
  date: string;
  transactionType: string | null;
  transactionTypeLabel: string;
  name: string;
  description: string;
  categoryId: number | null;
  split: string;
  subcategoryId: number | null;
  subcategory: string;
  amount: number;
  balance: number;
  transactionId: string | null;
  matchStatus: CoreLedgerMatchStatus;
  /** "active", "reviewed" or "approved" — the ledger excludes anything awaiting
   *  review or rejected, so those three are all that can appear. */
  reviewStatus: string;
};

export type CoreLedgerCategory = {
  categoryId: number;
  categoryName: string;
  type: string;
};

export type CoreLedgerUnusedCategory = CoreLedgerCategory & { amount: number };

export type CoreLedgerResponse = {
  session: {
    id: string;
    label: string;
    status: ReconciliationSessionStatus;
    periodFrom: string | null;
    periodTo: string | null;
  };
  accounts: CoreLedgerAccount[];
  account: CoreLedgerAccount;
  period: { from: string | null; to: string | null };
  openingBalance: number;
  statementOpeningBalance: number;
  closingBalance: number;
  rows: CoreLedgerRow[];
  totals: { debits: number; credits: number; net: number };
  categories: CoreLedgerCategory[];
  unusedCategories: CoreLedgerUnusedCategory[];
  total: number;
  limit: number;
  offset: number;
  dateBasis: string;
};

export type CoreLedgerQuery = {
  reconciliationId?: string;
  from?: string;
  to?: string;
  categoryId?: number;
  type?: string;
  limit?: number;
  offset?: number;
};

export function ledgerQueryString(query: CoreLedgerQuery): string {
  const sp = new URLSearchParams();
  if (query.reconciliationId) sp.set("reconciliation_id", query.reconciliationId);
  if (query.from) sp.set("from", query.from);
  if (query.to) sp.set("to", query.to);
  if (query.categoryId != null) sp.set("category_id", String(query.categoryId));
  if (query.type) sp.set("type", query.type);
  if (query.limit != null) sp.set("limit", String(query.limit));
  if (query.offset != null) sp.set("offset", String(query.offset));
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

function normalizeLedgerAccount(raw: RawRecord): CoreLedgerAccount {
  return {
    reconciliationId: String(raw.reconciliation_id ?? ""),
    label: String(raw.label ?? ""),
    bank: String(raw.bank ?? ""),
    accountNumber: String(raw.account_number ?? ""),
    accountType: String(raw.account_type ?? ""),
    holder: String(raw.holder ?? ""),
    openingBalance: Number(raw.opening_balance ?? 0),
    closingBalance: Number(raw.closing_balance ?? 0),
    hasOpeningBalance: Boolean(raw.has_opening_balance),
    statementFrom: String(raw.statement_from ?? ""),
    statementTo: String(raw.statement_to ?? ""),
    lineCount: Number(raw.line_count ?? 0),
  };
}

function normalizeLedgerRow(raw: RawRecord): CoreLedgerRow {
  const status = String(raw.match_status ?? "unmatched");
  return {
    bankTxIndex: Number(raw.bank_tx_index ?? 0),
    distributionAccount: String(raw.distribution_account ?? ""),
    date: String(raw.date ?? ""),
    transactionType: raw.transaction_type != null ? String(raw.transaction_type) : null,
    transactionTypeLabel: String(raw.transaction_type_label ?? ""),
    name: String(raw.name ?? ""),
    description: String(raw.description ?? ""),
    categoryId: raw.category_id != null ? Number(raw.category_id) : null,
    split: String(raw.split ?? ""),
    subcategoryId: raw.subcategory_id != null ? Number(raw.subcategory_id) : null,
    subcategory: String(raw.subcategory ?? ""),
    amount: Number(raw.amount ?? 0),
    balance: Number(raw.balance ?? 0),
    transactionId: raw.transaction_id != null ? String(raw.transaction_id) : null,
    matchStatus:
      status === "confirmed" || status === "excluded"
        ? (status as CoreLedgerMatchStatus)
        : "unmatched",
    reviewStatus: String(raw.review_status ?? ""),
  };
}

function normalizeLedgerCategory(raw: RawRecord): CoreLedgerCategory {
  return {
    categoryId: Number(raw.category_id ?? 0),
    categoryName: String(raw.category_name ?? ""),
    type: String(raw.type ?? ""),
  };
}

export function normalizeCoreLedger(payload: RawRecord): CoreLedgerResponse {
  const session = (payload.session ?? {}) as RawRecord;
  const period = (payload.period ?? {}) as RawRecord;
  const totals = (payload.totals ?? {}) as RawRecord;
  const accounts = Array.isArray(payload.accounts)
    ? (payload.accounts as RawRecord[]).map(normalizeLedgerAccount)
    : [];

  return {
    session: {
      id: String(session.id ?? ""),
      label: String(session.label ?? ""),
      status: session.status === "completed" ? "completed" : "open",
      periodFrom: session.period_from != null ? String(session.period_from) : null,
      periodTo: session.period_to != null ? String(session.period_to) : null,
    },
    accounts,
    account: normalizeLedgerAccount((payload.account ?? {}) as RawRecord),
    period: {
      from: period.from != null ? String(period.from) : null,
      to: period.to != null ? String(period.to) : null,
    },
    openingBalance: Number(payload.opening_balance ?? 0),
    statementOpeningBalance: Number(payload.statement_opening_balance ?? 0),
    closingBalance: Number(payload.closing_balance ?? 0),
    rows: Array.isArray(payload.rows)
      ? (payload.rows as RawRecord[]).map(normalizeLedgerRow)
      : [],
    totals: {
      debits: Number(totals.debits ?? 0),
      credits: Number(totals.credits ?? 0),
      net: Number(totals.net ?? 0),
    },
    categories: Array.isArray(payload.categories)
      ? (payload.categories as RawRecord[]).map(normalizeLedgerCategory)
      : [],
    unusedCategories: Array.isArray(payload.unused_categories)
      ? (payload.unused_categories as RawRecord[]).map((r) => ({
          ...normalizeLedgerCategory(r),
          amount: Number(r.amount ?? 0),
        }))
      : [],
    total: Number(payload.total ?? 0),
    limit: Number(payload.limit ?? 0),
    offset: Number(payload.offset ?? 0),
    dateBasis: String(payload.date_basis ?? ""),
  };
}

export async function fetchCoreLedger(
  token: string,
  entityId: string,
  sessionId: string,
  query: CoreLedgerQuery = {},
): Promise<CoreLedgerResponse> {
  const payload = (await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliation-sessions/${encodeURIComponent(sessionId)}/ledger${ledgerQueryString(query)}`,
    { token },
  )) as RawRecord;
  return normalizeCoreLedger(payload);
}

/**
 * Returns the upstream Response untouched so the BFF can stream the body
 * through instead of buffering an export in Node memory — same contract as
 * fetchCoreTransactionExport.
 */
export async function fetchCoreLedgerExport(
  token: string,
  entityId: string,
  sessionId: string,
  format: CoreTransactionExportFormat,
  query: CoreLedgerQuery = {},
): Promise<Response> {
  const qs = ledgerQueryString({ ...query, limit: undefined, offset: undefined });
  const separator = qs ? "&" : "?";
  return fetch(
    `${getCoreApiBaseUrl()}/api/entities/${encodeURIComponent(entityId)}/reconciliation-sessions/${encodeURIComponent(sessionId)}/ledger/export${qs}${separator}format=${encodeURIComponent(format)}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
  );
}

export async function patchCoreLedgerEntryName(
  token: string,
  entityId: string,
  sessionId: string,
  bankTxIndex: number,
  body: { reconciliationId: string; name: string },
): Promise<{ bankTxIndex: number; name: string }> {
  const payload = (await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliation-sessions/${encodeURIComponent(sessionId)}/ledger/entries/${bankTxIndex}`,
    {
      method: "PATCH",
      token,
      body: { reconciliation_id: body.reconciliationId, name: body.name },
    },
  )) as RawRecord;
  return {
    bankTxIndex: Number(payload.bank_tx_index ?? bankTxIndex),
    name: String(payload.name ?? ""),
  };
}

export async function patchCoreReconciliationAccount(
  token: string,
  entityId: string,
  reconciliationId: string,
  body: { bank?: string; accountNumber?: string; openingBalance?: number },
): Promise<RawRecord> {
  const reqBody: Record<string, unknown> = {};
  if (body.bank !== undefined) reqBody.bank = body.bank;
  if (body.accountNumber !== undefined) reqBody.account_number = body.accountNumber;
  if (body.openingBalance !== undefined) reqBody.opening_balance = body.openingBalance;

  const payload = (await coreApiRequest(
    `/api/entities/${encodeURIComponent(entityId)}/reconciliations/${encodeURIComponent(reconciliationId)}/account`,
    { method: "PATCH", token, body: reqBody },
  )) as RawRecord;
  return payload;
}

export async function listCoreTransactionCategories(
  token: string,
  type?: CoreTransactionType,
) {
  const query = type ? `?type=${encodeURIComponent(type)}` : "";
  const payload = await coreApiRequest(`/transactions/categories${query}`, {
    token,
  });
  return getJsonArray(payload).map(normalizeCoreTransactionCategory);
}

export async function listCoreTransactionSubcategories(
  token: string,
  categoryId: number,
) {
  const payload = await coreApiRequest(
    `/transactions/categories/${encodeURIComponent(categoryId)}/sub-categories`,
    { token },
  );
  return getJsonArray(payload).map(normalizeCoreTransactionSubcategory);
}

// =============================================================================
// Reports (accountant activity)
//
// The backend serves accountant-scoped activity reports under /reports/*,
// derived from the audit_log. Responses are already camelCase and match the
// types below; the normalizers stay defensive (null/number coercion) per the
// conventions in this file.
// =============================================================================

export type ReportAction = "Added" | "Edited" | "Deleted";

export type ReportTimelineType = "added" | "edited" | "deleted" | "reclassified";

export type ReportSummary = {
  totalActions: number;
  clientsTouched: number;
  clientsTotal: number;
  recordsAdded: number;
  recordsEdited: number;
  recordsDeleted: number;
  categories: {
    transactions: number;
    properties: number;
    entities: number;
    documents: number;
    rules: number;
  };
};

export type ReportTimelineEvent = {
  id: string;
  clientId: string;
  clientName: string;
  action: string;
  detail: string;
  time: string;
  type: ReportTimelineType;
  timestamp: string;
};

export type ReportClient = {
  id: string;
  name: string;
  initials: string;
  entityType: string;
  portfolio: string;
  propertiesCount: number;
  entitiesCount: number;
  transactionsCount: number;
  totalActions: number;
  lastActivity: string;
};

type ReportRecordBase = {
  id: string;
  clientId: string;
  clientName: string;
  clientInitials: string;
  action: ReportAction;
  date: string;
  timestamp: string;
};

export type ReportTransaction = ReportRecordBase & {
  transactionName: string;
  category: string;
  property: string;
  amount: number;
};

export type ReportProperty = ReportRecordBase & {
  property: string;
  type: string;
  change: string;
};

export type ReportEntity = ReportRecordBase & {
  entityName: string;
  type: string;
  change: string;
};

export type ReportDocument = ReportRecordBase & {
  documentName: string;
  type: string;
  size: string;
};

export type ReportRule = ReportRecordBase & {
  ruleName: string;
  change: string;
};

export type ReportQuery = {
  period?: string;
  from?: string;
  to?: string;
  clientId?: string;
};

function reportQueryString(q: ReportQuery = {}) {
  const sp = new URLSearchParams();
  if (q.period) sp.set("period", q.period);
  if (q.from) sp.set("from", q.from);
  if (q.to) sp.set("to", q.to);
  if (q.clientId) sp.set("clientId", q.clientId);
  const s = sp.toString();
  return s ? `?${s}` : "";
}

function toReportAction(value: unknown): ReportAction {
  const s = toStringValue(value);
  return s === "Deleted" ? "Deleted" : s === "Edited" ? "Edited" : "Added";
}

function reportRecordBase(raw: RawRecord): ReportRecordBase {
  return {
    id: toStringValue(raw.id),
    clientId: toStringValue(raw.clientId ?? raw.client_id),
    clientName: toStringValue(raw.clientName ?? raw.client_name),
    clientInitials: toStringValue(raw.clientInitials ?? raw.client_initials),
    action: toReportAction(raw.action),
    date: toStringValue(raw.date),
    timestamp: toStringValue(raw.timestamp),
  };
}

function normalizeReportSummary(raw: RawRecord): ReportSummary {
  const cats = toRecord(raw.categories);
  return {
    totalActions: toNumberValue(raw.totalActions ?? raw.total_actions) ?? 0,
    clientsTouched: toNumberValue(raw.clientsTouched ?? raw.clients_touched) ?? 0,
    clientsTotal: toNumberValue(raw.clientsTotal ?? raw.clients_total) ?? 0,
    recordsAdded: toNumberValue(raw.recordsAdded ?? raw.records_added) ?? 0,
    recordsEdited: toNumberValue(raw.recordsEdited ?? raw.records_edited) ?? 0,
    recordsDeleted: toNumberValue(raw.recordsDeleted ?? raw.records_deleted) ?? 0,
    categories: {
      transactions: toNumberValue(cats.transactions) ?? 0,
      properties: toNumberValue(cats.properties) ?? 0,
      entities: toNumberValue(cats.entities) ?? 0,
      documents: toNumberValue(cats.documents) ?? 0,
      rules: toNumberValue(cats.rules) ?? 0,
    },
  };
}

function normalizeReportTimelineEvent(raw: RawRecord): ReportTimelineEvent {
  const type = toStringValue(raw.type);
  return {
    id: toStringValue(raw.id),
    clientId: toStringValue(raw.clientId ?? raw.client_id),
    clientName: toStringValue(raw.clientName ?? raw.client_name),
    action: toStringValue(raw.action),
    detail: toStringValue(raw.detail),
    time: toStringValue(raw.time),
    type: (["added", "edited", "deleted", "reclassified"].includes(type)
      ? type
      : "edited") as ReportTimelineType,
    timestamp: toStringValue(raw.timestamp),
  };
}

function normalizeReportClient(raw: RawRecord): ReportClient {
  return {
    id: toStringValue(raw.id),
    name: toStringValue(raw.name),
    initials: toStringValue(raw.initials),
    entityType: toStringValue(raw.entityType ?? raw.entity_type),
    portfolio: toStringValue(raw.portfolio),
    propertiesCount: toNumberValue(raw.propertiesCount ?? raw.properties_count) ?? 0,
    entitiesCount: toNumberValue(raw.entitiesCount ?? raw.entities_count) ?? 0,
    transactionsCount:
      toNumberValue(raw.transactionsCount ?? raw.transactions_count) ?? 0,
    totalActions: toNumberValue(raw.totalActions ?? raw.total_actions) ?? 0,
    lastActivity: toStringValue(raw.lastActivity ?? raw.last_activity),
  };
}

function normalizeReportTransaction(raw: RawRecord): ReportTransaction {
  return {
    ...reportRecordBase(raw),
    transactionName: toStringValue(raw.transactionName ?? raw.transaction_name),
    category: toStringValue(raw.category),
    property: toStringValue(raw.property),
    amount: toFloatValue(raw.amount),
  };
}

function normalizeReportProperty(raw: RawRecord): ReportProperty {
  return {
    ...reportRecordBase(raw),
    property: toStringValue(raw.property),
    type: toStringValue(raw.type),
    change: toStringValue(raw.change),
  };
}

function normalizeReportEntity(raw: RawRecord): ReportEntity {
  return {
    ...reportRecordBase(raw),
    entityName: toStringValue(raw.entityName ?? raw.entity_name),
    type: toStringValue(raw.type),
    change: toStringValue(raw.change),
  };
}

function normalizeReportDocument(raw: RawRecord): ReportDocument {
  return {
    ...reportRecordBase(raw),
    documentName: toStringValue(raw.documentName ?? raw.document_name),
    type: toStringValue(raw.type),
    size: toStringValue(raw.size),
  };
}

function normalizeReportRule(raw: RawRecord): ReportRule {
  return {
    ...reportRecordBase(raw),
    ruleName: toStringValue(raw.ruleName ?? raw.rule_name),
    change: toStringValue(raw.change),
  };
}

export async function getReportSummary(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(`/reports/summary${reportQueryString(q)}`, {
    token,
  });
  return normalizeReportSummary(getJsonObject(payload));
}

export async function listReportTimeline(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(`/reports/timeline${reportQueryString(q)}`, {
    token,
  });
  return getJsonArray(payload).map(normalizeReportTimelineEvent);
}

export async function listReportClients(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(`/reports/clients${reportQueryString(q)}`, {
    token,
  });
  return getJsonArray(payload).map(normalizeReportClient);
}

export async function getReportClient(
  token: string,
  id: string,
  q: ReportQuery = {},
) {
  const payload = await coreApiRequest(
    `/reports/clients/${encodeURIComponent(id)}${reportQueryString(q)}`,
    { token },
  );
  return normalizeReportClient(getJsonObject(payload));
}

export async function listReportTransactions(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(
    `/reports/transactions${reportQueryString(q)}`,
    { token },
  );
  return getJsonArray(payload).map(normalizeReportTransaction);
}

export async function listReportProperties(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(
    `/reports/properties${reportQueryString(q)}`,
    { token },
  );
  return getJsonArray(payload).map(normalizeReportProperty);
}

export async function listReportEntities(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(`/reports/entities${reportQueryString(q)}`, {
    token,
  });
  return getJsonArray(payload).map(normalizeReportEntity);
}

export async function listReportDocuments(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(
    `/reports/documents${reportQueryString(q)}`,
    { token },
  );
  return getJsonArray(payload).map(normalizeReportDocument);
}

export async function listReportRules(token: string, q: ReportQuery = {}) {
  const payload = await coreApiRequest(`/reports/rules${reportQueryString(q)}`, {
    token,
  });
  return getJsonArray(payload).map(normalizeReportRule);
}

// =============================================================================
// Depreciation (migration 0037)
//
// Schedules are computed and stored by the backend when an asset is saved. The
// frontend never recalculates them: there used to be a second engine in
// AssetDepreciationDetailPage.tsx and it disagreed with the backend about leap
// years and about where a schedule ends. One engine, in Go.
// =============================================================================

export type CoreDepreciationMethod = "prime_cost" | "diminishing_value";

export type CoreDepreciationYear = {
  fyStartYear: number;
  fyLabel: string;
  periodStart: string;
  periodEnd: string;
  daysHeld: number;
  openingAdjustableValue: number;
  /** Annual percentage, e.g. 2.5 for capital works or 40 for a 5-year DV asset. */
  rate: number;
  depreciation: number;
  closingAdjustableValue: number;
  /** The year of purchase and the stub at the end of the effective life. */
  isPartial: boolean;
};

export type CoreDepreciationSchedule = {
  id: string;
  transactionId: string;

  /**
   * The id the asset panels hold for this asset.
   *
   * A schedule hangs off the asset at MONEY grain, so on a part-private
   * purchase it belongs to the business CHILD. The panels list transactions at
   * display grain, which is the PARENT — so looking a panel row up by
   * `transactionId` never matched and every part-private asset rendered "—"
   * where its deduction belongs. Key by this instead.
   *
   * `transactionId` stays the money-grain id: it is what the per-transaction
   * and rebuild endpoints address.
   */
  displayTransactionId: string;

  propertyId: string;
  propertyName: string;
  entityId: string;
  entityName: string;
  clientId: string;

  assetName: string;
  assetClass: CoreAssetClass;
  depreciationMethod: CoreDepreciationMethod;
  effectiveLifeYears: number;
  startDate: string;

  costBase: number;
  personalPercentage: number;
  businessPercentage: number;
  /** Cost base after the private-use portion is removed — what the engine ran on. */
  depreciableAmount: number;
  annualRate: number;

  /** Whole-of-life figures; unaffected by any financial-year filter. */
  totalDepreciation: number;
  residualValue: number;
  /** The selected year's claim, or null when no `fy` was requested. */
  fyDepreciation: number | null;

  /**
   * Year ONE of the schedule, independent of any `fy` filter.
   *
   * This is the deduction the asset panels quote. They used to render the
   * transaction's gross amount, which is the depreciable cost base — the price
   * paid, not the amount claimable. `fyDepreciation` cannot stand in for it: a
   * list of assets bought in different years has no single `fy` that means
   * "year one" for all of them.
   *
   * Null when the schedule has no year rows yet, which is distinct from a
   * genuine $0 claim.
   */
  firstYearDepreciation: number | null;
  firstYearFyStartYear: number | null;
  /** e.g. "FY 2026-27", for labelling the column. */
  firstYearFyLabel: string;

  documentId: string | null;
  documentName: string;
  generatedAt: string;

  /**
   * The requested `fy` in context (client Depreciation report). Opening and
   * closing are null without `fy`, and ALSO null when the schedule has no row
   * for that year (bought later, or already written off) — the signal to
   * leave the asset out of that year's list. claimedBeforeFy is null without
   * `fy`. lastFyStartYear is the schedule's final year, whatever was asked.
   * All null from a backend that predates them.
   */
  fyOpeningValue: number | null;
  fyClosingValue: number | null;
  claimedBeforeFy: number | null;
  lastFyStartYear: number | null;

  /** Populated by the per-transaction and single-schedule endpoints only. */
  years: CoreDepreciationYear[];
};

export type CoreDepreciationTotals = {
  assetCount: number;
  capitalWorks: number;
  capitalAllowances: number;
  depreciation: number;
  depreciableAmount: number;
  closingValue: number;

  /**
   * Each asset's YEAR ONE, summed — the figure a property's depreciation card
   * headlines. Unaffected by any `fy` filter, unlike the three above it.
   *
   * `depreciation` with no `fy` is whole-of-life: the entire depreciable amount
   * spread over up to forty years, which on a property card was indistinguish-
   * able from what the assets cost. A single `fy` cannot replace it either,
   * because four assets bought in four financial years each start in their own.
   *
   * Two things about this number surprise people, and both are correct:
   * year one is PRORATED for anything not bought on 1 July (an asset bought
   * 1 January claims 181/365 of the annual amount), and the sum spans MIXED
   * financial years — so it is "what each asset claims in its own first year",
   * not any single tax year's deduction. The per-year figure is the P&L's
   * depreciation band.
   */
  firstYearCapitalWorks: number;
  firstYearCapitalAllowances: number;
  firstYearDepreciation: number;
};

/** One future year of a scope's claim (Div 43 / Div 40). */
export type CoreDepreciationProjectionYear = {
  fyStartYear: number;
  fyLabel: string;
  capitalWorks: number;
  capitalAllowances: number;
  depreciation: number;
};

export type CoreDepreciationList = {
  scope: { level: string; id: string; name: string };
  fyStartYear: number | null;
  fyLabel: string;
  totals: CoreDepreciationTotals;
  items: CoreDepreciationSchedule[];
  /**
   * The five years after `fy`, assuming nothing new is bought. null without
   * `fy`, or from a backend that predates it.
   */
  projection: CoreDepreciationProjectionYear[] | null;
};

function toDepreciationMethod(value: unknown): CoreDepreciationMethod {
  return value === "prime_cost" ? "prime_cost" : "diminishing_value";
}

function normalizeDepreciationYear(raw: RawRecord): CoreDepreciationYear {
  return {
    fyStartYear: toNumberValue(raw.fy_start_year ?? raw.fyStartYear) ?? 0,
    fyLabel: toStringValue(raw.fy_label ?? raw.fyLabel),
    periodStart: toStringValue(raw.period_start ?? raw.periodStart),
    periodEnd: toStringValue(raw.period_end ?? raw.periodEnd),
    daysHeld: toNumberValue(raw.days_held ?? raw.daysHeld) ?? 0,
    openingAdjustableValue:
      toFloatValue(raw.opening_adjustable_value ?? raw.openingAdjustableValue) ?? 0,
    rate: toFloatValue(raw.rate) ?? 0,
    depreciation: toFloatValue(raw.depreciation) ?? 0,
    closingAdjustableValue:
      toFloatValue(raw.closing_adjustable_value ?? raw.closingAdjustableValue) ?? 0,
    isPartial: Boolean(raw.is_partial ?? raw.isPartial),
  };
}

function normalizeDepreciationSchedule(raw: RawRecord): CoreDepreciationSchedule {
  const fyDep = toFloatValue(raw.fy_depreciation ?? raw.fyDepreciation);
  const rawFirstYearDep =
    raw.first_year_depreciation ?? raw.firstYearDepreciation;
  return {
    id: toStringValue(raw.id),
    transactionId: toStringValue(raw.transaction_id ?? raw.transactionId),
    // Falls back to the money-grain id so a response from a backend that
    // predates the field still keys correctly for every asset that is not
    // part-private — which is all of them until a split is entered.
    displayTransactionId:
      toStringValue(raw.display_transaction_id ?? raw.displayTransactionId) ||
      toStringValue(raw.transaction_id ?? raw.transactionId),
    propertyId: toStringValue(raw.property_id ?? raw.propertyId),
    propertyName: toStringValue(raw.property_name ?? raw.propertyName),
    entityId: toStringValue(raw.entity_id ?? raw.entityId),
    entityName: toStringValue(raw.entity_name ?? raw.entityName),
    clientId: toStringValue(raw.client_id ?? raw.clientId),

    assetName: toStringValue(raw.asset_name ?? raw.assetName),
    assetClass: toAssetClass(raw.asset_class ?? raw.assetClass) ?? "capital_allowance",
    depreciationMethod: toDepreciationMethod(
      raw.depreciation_method ?? raw.depreciationMethod,
    ),
    effectiveLifeYears:
      toFloatValue(raw.effective_life_years ?? raw.effectiveLifeYears) ?? 0,
    startDate: toStringValue(raw.start_date ?? raw.startDate),

    costBase: toFloatValue(raw.cost_base ?? raw.costBase) ?? 0,
    personalPercentage:
      toFloatValue(raw.personal_percentage ?? raw.personalPercentage) ?? 0,
    businessPercentage:
      toFloatValue(raw.business_percentage ?? raw.businessPercentage) ?? 100,
    depreciableAmount:
      toFloatValue(raw.depreciable_amount ?? raw.depreciableAmount) ?? 0,
    annualRate: toFloatValue(raw.annual_rate ?? raw.annualRate) ?? 0,

    totalDepreciation:
      toFloatValue(raw.total_depreciation ?? raw.totalDepreciation) ?? 0,
    residualValue: toFloatValue(raw.residual_value ?? raw.residualValue) ?? 0,
    fyDepreciation: fyDep,

    // Read through a null check rather than toFloatValue alone: that helper
    // folds a missing value to 0, which would report "no schedule generated"
    // as a $0 deduction.
    firstYearDepreciation:
      rawFirstYearDep == null ? null : toFloatValue(rawFirstYearDep),
    firstYearFyStartYear: toNumberValue(
      raw.first_year_fy_start_year ?? raw.firstYearFyStartYear,
    ),
    firstYearFyLabel: toStringValue(
      raw.first_year_fy_label ?? raw.firstYearFyLabel,
    ),

    documentId: toStringValue(raw.document_id ?? raw.documentId) || null,
    documentName: toStringValue(raw.document_name ?? raw.documentName),
    generatedAt: toStringValue(raw.generated_at ?? raw.generatedAt),

    fyOpeningValue: toNullableFloatValue(raw.fy_opening_value ?? raw.fyOpeningValue),
    fyClosingValue: toNullableFloatValue(raw.fy_closing_value ?? raw.fyClosingValue),
    claimedBeforeFy: toNullableFloatValue(raw.claimed_before_fy ?? raw.claimedBeforeFy),
    lastFyStartYear: toNumberValue(raw.last_fy_start_year ?? raw.lastFyStartYear),

    years: Array.isArray(raw.years)
      ? raw.years.map((y) => normalizeDepreciationYear(getJsonObject(y)))
      : [],
  };
}

function normalizeDepreciationList(payload: unknown): CoreDepreciationList {
  const record = getJsonObject(payload);
  const scope = getJsonObject(record.scope);
  const totals = getJsonObject(record.totals);
  const items = Array.isArray(record.items)
    ? record.items.map((i) => normalizeDepreciationSchedule(getJsonObject(i)))
    : [];

  /**
   * The first-year totals, or the same sum taken over `items` when the server
   * has not sent them yet.
   *
   * Normally totals are the server's job — a client that groups or hides lines
   * must not be able to move the bottom line. The fallback is safe here for one
   * specific reason: the depreciation list endpoints do not paginate, so
   * `items` is every schedule in the scope rather than a page of them, and the
   * arithmetic is identical to totalsFor's.
   *
   * It exists so the frontend can ship ahead of the App Runner deploy that adds
   * these fields. DELETE IT once that deploy has landed — leaving it in means a
   * future server-side change to how year one is totalled would be silently
   * papered over by a browser that disagrees.
   */
  const firstYearFallback = (assetClass?: CoreAssetClass) => {
    const sum = items
      .filter((i) => (assetClass ? i.assetClass === assetClass : true))
      .reduce((total, i) => total + (i.firstYearDepreciation ?? 0), 0);
    // Rounded the way totalsFor rounds it, so the fallback and the server
    // cannot differ by a floating-point cent.
    return Math.round(sum * 100) / 100;
  };

  const firstYearOr = (
    raw: unknown,
    assetClass?: CoreAssetClass,
  ): number =>
    raw == null ? firstYearFallback(assetClass) : toFloatValue(raw) ?? 0;

  return {
    scope: {
      level: toStringValue(scope.level),
      id: toStringValue(scope.id),
      name: toStringValue(scope.name),
    },
    fyStartYear: toNumberValue(record.fy_start_year ?? record.fyStartYear),
    fyLabel: toStringValue(record.fy_label ?? record.fyLabel),
    totals: {
      assetCount: toNumberValue(totals.asset_count ?? totals.assetCount) ?? 0,
      capitalWorks: toFloatValue(totals.capital_works ?? totals.capitalWorks) ?? 0,
      capitalAllowances:
        toFloatValue(totals.capital_allowances ?? totals.capitalAllowances) ?? 0,
      depreciation: toFloatValue(totals.depreciation) ?? 0,
      depreciableAmount:
        toFloatValue(totals.depreciable_amount ?? totals.depreciableAmount) ?? 0,
      closingValue: toFloatValue(totals.closing_value ?? totals.closingValue) ?? 0,

      firstYearCapitalWorks: firstYearOr(
        totals.first_year_capital_works ?? totals.firstYearCapitalWorks,
        "capital_works",
      ),
      firstYearCapitalAllowances: firstYearOr(
        totals.first_year_capital_allowances ?? totals.firstYearCapitalAllowances,
        "capital_allowance",
      ),
      firstYearDepreciation: firstYearOr(
        totals.first_year_depreciation ?? totals.firstYearDepreciation,
      ),
    },
    items,
    projection: Array.isArray(record.projection)
      ? record.projection.map((p) => {
          const y = getJsonObject(p);
          return {
            fyStartYear: toNumberValue(y.fy_start_year ?? y.fyStartYear) ?? 0,
            fyLabel: toStringValue(y.fy_label ?? y.fyLabel),
            capitalWorks: toFloatValue(y.capital_works ?? y.capitalWorks),
            capitalAllowances: toFloatValue(
              y.capital_allowances ?? y.capitalAllowances,
            ),
            depreciation: toFloatValue(y.depreciation),
          };
        })
      : null,
  };
}

/** `fy` is the July side of the financial year: 2025 means FY 2025-26. */
function fyQuery(fy?: number | null) {
  return fy == null ? "" : `?fy=${encodeURIComponent(String(fy))}`;
}

export type CoreDepreciationScopeLevel =
  | "transaction"
  | "property"
  | "entity"
  | "client"
  | "org";

function depreciationScopePath(level: CoreDepreciationScopeLevel, id: string) {
  const encoded = encodeURIComponent(id);
  switch (level) {
    case "transaction":
      return `/transactions/${encoded}/depreciation`;
    case "property":
      return `/properties/${encoded}/depreciation`;
    case "entity":
      return `/entities/${encoded}/depreciation`;
    // Org-wide takes no id: the backend reads the org from the caller's Cognito
    // claims, so there is nothing to put in the path and `id` is ignored.
    case "org":
      return `/depreciation`;
    default:
      return `/clients/${encoded}/depreciation`;
  }
}

export async function listCoreDepreciation(
  token: string,
  level: CoreDepreciationScopeLevel,
  id: string,
  fy?: number | null,
): Promise<CoreDepreciationList> {
  const payload = await coreApiRequest(
    `${depreciationScopePath(level, id)}${fyQuery(fy)}`,
    { token },
  );
  return normalizeDepreciationList(payload);
}

export async function getCoreDepreciationSchedule(
  token: string,
  scheduleId: string,
  fy?: number | null,
): Promise<CoreDepreciationSchedule> {
  const payload = await coreApiRequest(
    `/depreciation/${encodeURIComponent(scheduleId)}${fyQuery(fy)}`,
    { token },
  );
  return normalizeDepreciationSchedule(getJsonObject(payload));
}

export async function rebuildCoreDepreciation(token: string, transactionId: string) {
  await coreApiRequest(
    `/transactions/${encodeURIComponent(transactionId)}/depreciation/rebuild`,
    { method: "POST", token },
  );
}

/**
 * The generated schedule PDF, as a raw Response so the route handler can pipe
 * the body straight through rather than buffering it — the same shape as
 * fetchCoreTransactionExport.
 */
export async function fetchCoreDepreciationDocument(
  token: string,
  scheduleId: string,
): Promise<Response> {
  return fetch(
    `${getCoreApiBaseUrl()}/depreciation/${encodeURIComponent(scheduleId)}/document`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
  );
}

// =============================================================================
// Journal entries and the Chart of Accounts
// =============================================================================

/** One row of the Chart of Accounts master (backend migration 0042). */
export interface CoreChartAccount {
  id: number;
  accountCode: string;
  accountName: string;
  /** income | expense | asset | liability | equity */
  category: string;
  subcategory: string;
  /** "debit" or "credit" — which direction increases this account. */
  normalBalance: string;
  isActive: boolean;
  isSystem: boolean;
  /**
   * True for income/expense accounts, whose journal lines are projected into
   * `transaction` and therefore reach P&L, All Transactions and the GST
   * report. Balance-sheet accounts stay in the journal only — that is correct,
   * not a gap.
   */
  postable: boolean;
}

/** One of the six approved GST codes. */
export interface CoreGstCode {
  code: string;
  rate: number;
  /** "sales" or "purchases" — must agree with the account's category. */
  direction: string;
  basReportable: boolean;
  position: number;
}

export interface CoreJournalLine {
  id: number;
  lineNo: number;
  chartOfAccountId: number;
  accountCode: string;
  accountName: string;
  accountCategory: string;
  propertyId: string | null;
  propertyName: string | null;
  debit: number;
  credit: number;
  gstCode: string | null;
  gstAmount: number;
  description: string | null;
  name: string | null;
  posted: boolean;
  postedTransactionId: string | null;
  postedType: string | null;
  postedGross: number | null;
  postedNet: number | null;
}

export interface CoreJournalEntry {
  id: string;
  entryNo: string;
  orgId: string;
  entityId: string;
  entryDate: string;
  reference: string | null;
  memo: string | null;
  status: string;
  source: string;
  totalDebit: number;
  totalCredit: number;
  lineCount: number;
  isBalanced: boolean;
  lines: CoreJournalLine[];
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface CoreJournalEntrySummary {
  id: string;
  entryNo: string;
  entityId: string;
  entryDate: string;
  reference: string | null;
  memo: string | null;
  status: string;
  source: string;
  totalDebit: number;
  totalCredit: number;
  lineCount: number;
  isBalanced: boolean;
  propertyNames: string[];
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoreJournalEntryListQuery {
  from?: string;
  to?: string;
  search?: string;
  source?: string;
  sort?: string;
  dir?: string;
  limit?: number;
  offset?: number;
}

export interface CoreJournalImportIssue {
  line: number;
  field?: string;
  reason: string;
}

export interface CoreImportedEntry {
  index: number;
  lines: number[];
  status: string;
  entryId?: string;
  entryNo?: string;
  entryDate: string;
  reference?: string;
  totalDebit: number;
  totalCredit: number;
  lineCount: number;
  errors?: CoreJournalImportIssue[];
}

export interface CoreJournalImportResult {
  dryRun: boolean;
  imported: number;
  failed: number;
  entries: CoreImportedEntry[];
  issues: CoreJournalImportIssue[];
}

export function normalizeCoreChartAccount(raw: RawRecord): CoreChartAccount {
  return {
    id: toNumberValue(raw.id) ?? 0,
    accountCode: toStringValue(raw.account_code ?? raw.accountCode),
    accountName: toStringValue(raw.account_name ?? raw.accountName),
    category: toStringValue(raw.category),
    subcategory: toStringValue(raw.subcategory),
    normalBalance: toStringValue(raw.normal_balance ?? raw.normalBalance),
    isActive: raw.is_active !== false && raw.isActive !== false,
    isSystem: raw.is_system === true || raw.isSystem === true,
    postable: raw.postable === true,
  };
}

export function normalizeCoreGstCode(raw: RawRecord): CoreGstCode {
  return {
    code: toStringValue(raw.code),
    rate: toFloatValue(raw.rate),
    direction: toStringValue(raw.direction),
    basReportable: raw.bas_reportable !== false && raw.basReportable !== false,
    position: toNumberValue(raw.position) ?? 0,
  };
}

export function normalizeCoreJournalLine(raw: RawRecord): CoreJournalLine {
  return {
    id: toNumberValue(raw.id) ?? 0,
    lineNo: toNumberValue(raw.line_no ?? raw.lineNo) ?? 0,
    chartOfAccountId:
      toNumberValue(raw.chart_of_account_id ?? raw.chartOfAccountId) ?? 0,
    accountCode: toStringValue(raw.account_code ?? raw.accountCode),
    accountName: toStringValue(raw.account_name ?? raw.accountName),
    accountCategory: toStringValue(raw.account_category ?? raw.accountCategory),
    propertyId: toNullableString(raw.property_id ?? raw.propertyId),
    propertyName: toNullableString(raw.property_name ?? raw.propertyName),
    debit: toFloatValue(raw.debit),
    credit: toFloatValue(raw.credit),
    gstCode: toNullableString(raw.gst_code ?? raw.gstCode),
    gstAmount: toFloatValue(raw.gst_amount ?? raw.gstAmount),
    description: toNullableString(raw.description),
    name: toNullableString(raw.name),
    posted: raw.posted === true,
    postedTransactionId: toNullableString(
      raw.posted_transaction_id ?? raw.postedTransactionId,
    ),
    postedType: toNullableString(raw.posted_type ?? raw.postedType),
    postedGross: toNullableNumber(raw.posted_gross ?? raw.postedGross),
    postedNet: toNullableNumber(raw.posted_net ?? raw.postedNet),
  };
}

export function normalizeCoreJournalEntry(raw: RawRecord): CoreJournalEntry {
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  return {
    id: toStringValue(raw.id),
    entryNo: toStringValue(raw.entry_no ?? raw.entryNo),
    orgId: toStringValue(raw.org_id ?? raw.orgId),
    entityId: toStringValue(raw.entity_id ?? raw.entityId),
    entryDate: toStringValue(raw.entry_date ?? raw.entryDate),
    reference: toNullableString(raw.reference),
    memo: toNullableString(raw.memo),
    status: toStringValue(raw.status),
    source: toStringValue(raw.source),
    totalDebit: toFloatValue(raw.total_debit ?? raw.totalDebit),
    totalCredit: toFloatValue(raw.total_credit ?? raw.totalCredit),
    lineCount: toNumberValue(raw.line_count ?? raw.lineCount) ?? 0,
    isBalanced: raw.is_balanced === true || raw.isBalanced === true,
    lines: lines.map((l) => normalizeCoreJournalLine(toRecord(l))),
    createdBy: toNullableString(raw.created_by ?? raw.createdBy),
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedBy: toNullableString(raw.updated_by ?? raw.updatedBy),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
  };
}

export function normalizeCoreJournalEntrySummary(
  raw: RawRecord,
): CoreJournalEntrySummary {
  return {
    id: toStringValue(raw.id),
    entryNo: toStringValue(raw.entry_no ?? raw.entryNo),
    entityId: toStringValue(raw.entity_id ?? raw.entityId),
    entryDate: toStringValue(raw.entry_date ?? raw.entryDate),
    reference: toNullableString(raw.reference),
    memo: toNullableString(raw.memo),
    status: toStringValue(raw.status),
    source: toStringValue(raw.source),
    totalDebit: toFloatValue(raw.total_debit ?? raw.totalDebit),
    totalCredit: toFloatValue(raw.total_credit ?? raw.totalCredit),
    lineCount: toNumberValue(raw.line_count ?? raw.lineCount) ?? 0,
    isBalanced: raw.is_balanced === true || raw.isBalanced === true,
    propertyNames: toStringArray(raw.property_names ?? raw.propertyNames),
    createdBy: toNullableString(raw.created_by ?? raw.createdBy),
    createdByName: toNullableString(raw.created_by_name ?? raw.createdByName),
    createdAt: toStringValue(raw.created_at ?? raw.createdAt),
    updatedAt: toStringValue(raw.updated_at ?? raw.updatedAt),
  };
}

function normalizeCoreJournalIssue(raw: RawRecord): CoreJournalImportIssue {
  return {
    line: toNumberValue(raw.line) ?? 0,
    field: toStringValue(raw.field) || undefined,
    reason: toStringValue(raw.reason),
  };
}

export function normalizeCoreJournalImportResult(
  payload: unknown,
): CoreJournalImportResult {
  const raw = toRecord(payload);
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  const issues = Array.isArray(raw.issues) ? raw.issues : [];
  return {
    dryRun: raw.dry_run === true || raw.dryRun === true,
    imported: toNumberValue(raw.imported) ?? 0,
    failed: toNumberValue(raw.failed) ?? 0,
    entries: entries.map((e) => {
      const r = toRecord(e);
      const errs = Array.isArray(r.errors) ? r.errors : [];
      return {
        index: toNumberValue(r.index) ?? 0,
        lines: Array.isArray(r.lines)
          ? r.lines.map((l) => toNumberValue(l) ?? 0)
          : [],
        status: toStringValue(r.status),
        entryId: toStringValue(r.entry_id ?? r.entryId) || undefined,
        entryNo: toStringValue(r.entry_no ?? r.entryNo) || undefined,
        entryDate: toStringValue(r.entry_date ?? r.entryDate),
        reference: toStringValue(r.reference) || undefined,
        totalDebit: toFloatValue(r.total_debit ?? r.totalDebit),
        totalCredit: toFloatValue(r.total_credit ?? r.totalCredit),
        lineCount: toNumberValue(r.line_count ?? r.lineCount) ?? 0,
        errors: errs.map((x) => normalizeCoreJournalIssue(toRecord(x))),
      };
    }),
    issues: issues.map((x) => normalizeCoreJournalIssue(toRecord(x))),
  };
}

export async function listCoreChartOfAccounts(
  token: string,
  query: { category?: string; search?: string; postable?: boolean } = {},
): Promise<CoreChartAccount[]> {
  const sp = new URLSearchParams();
  if (query.category) sp.set("category", query.category);
  if (query.search) sp.set("search", query.search);
  if (query.postable) sp.set("postable", "true");
  const qs = sp.toString();
  const payload = await coreApiRequest(
    `/chart-of-accounts${qs ? `?${qs}` : ""}`,
    { token },
  );
  return getJsonArray(payload).map(normalizeCoreChartAccount);
}

export async function listCoreGstCodes(token: string): Promise<CoreGstCode[]> {
  const payload = await coreApiRequest("/gst-codes", { token });
  return getJsonArray(payload).map(normalizeCoreGstCode);
}

export async function listCoreJournalEntriesByEntity(
  token: string,
  entityId: string,
  query: CoreJournalEntryListQuery = {},
): Promise<CorePaginated<CoreJournalEntrySummary>> {
  const sp = new URLSearchParams();
  const put = (k: string, v: unknown) => {
    if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  };
  put("from", query.from);
  put("to", query.to);
  put("search", query.search);
  put("source", query.source);
  put("sort", query.sort);
  put("dir", query.dir);
  put("limit", query.limit);
  put("offset", query.offset);
  const qs = sp.toString();

  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/journal-entries${qs ? `?${qs}` : ""}`,
    { token },
  );
  const items = getJsonArray(payload).map(normalizeCoreJournalEntrySummary);
  return toPaginated(payload, items, query.limit);
}

export async function createCoreJournalEntry(
  token: string,
  entityId: string,
  body: Record<string, unknown>,
): Promise<CoreJournalEntry> {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/journal-entries`,
    { method: "POST", token, body },
  );
  return normalizeCoreJournalEntry(getJsonObject(payload));
}

export async function getCoreJournalEntry(
  token: string,
  entryId: string,
): Promise<CoreJournalEntry> {
  const payload = await coreApiRequest(
    `/journal-entries/${encodeURIComponent(entryId)}`,
    { token },
  );
  return normalizeCoreJournalEntry(getJsonObject(payload));
}

export async function updateCoreJournalEntry(
  token: string,
  entryId: string,
  body: Record<string, unknown>,
): Promise<CoreJournalEntry> {
  const payload = await coreApiRequest(
    `/journal-entries/${encodeURIComponent(entryId)}`,
    { method: "PATCH", token, body },
  );
  return normalizeCoreJournalEntry(getJsonObject(payload));
}

export async function deleteCoreJournalEntry(
  token: string,
  entryId: string,
): Promise<void> {
  await coreApiRequest(`/journal-entries/${encodeURIComponent(entryId)}`, {
    method: "DELETE",
    token,
  });
}

export async function importCoreJournalEntries(
  token: string,
  entityId: string,
  body: Record<string, unknown>,
  dryRun: boolean,
): Promise<CoreJournalImportResult> {
  const path = `/entities/${encodeURIComponent(entityId)}/journal-entries/import${
    dryRun ? "/validate" : ""
  }`;
  const payload = await coreApiRequest(path, { method: "POST", token, body });
  return normalizeCoreJournalImportResult(payload);
}

/** Raw General Ledger response, passed through with light normalisation. */
export interface CoreGeneralLedgerRow {
  date: string;
  sourceKind: string;
  sourceId: string;
  reference: string;
  description: string;
  name: string;
  contraAccounts: string[];
  gstCode: string | null;
  debit: number;
  credit: number;
  balance: number;
  reviewStatus: string | null;
  isAssetPurchase: boolean;
}

export interface CoreGeneralLedgerAccount {
  accountCode: string;
  accountName: string;
  category: string;
  subcategory: string;
  normalBalance: string;
  openingBalance: number;
  closingBalance: number;
  openingBalanceBasis: string;
  debits: number;
  credits: number;
  rows: CoreGeneralLedgerRow[];
}

export interface CoreGeneralLedger {
  scope: { level: string; id: string; name: string };
  period: { financialYear: number; label: string; from: string; to: string };
  account: CoreChartAccount | null;
  dateBasis: string;
  accounts: CoreGeneralLedgerAccount[];
  totals: { debits: number; credits: number };
  /**
   * Debits minus credits across every account. Non-zero by design: ordinary
   * transactions post only their P&L leg, with no cash or GST contra, so this
   * report is account activity and not a trial balance. The gap is the value of
   * all non-journalised activity, and it is shown rather than hidden.
   */
  unbalancedBy: number;
  unmappedRowCount: number;
  total: number;
  limit: number;
  offset: number;
}

function normalizeGeneralLedgerRow(raw: RawRecord): CoreGeneralLedgerRow {
  return {
    date: toStringValue(raw.date),
    sourceKind: toStringValue(raw.source_kind ?? raw.sourceKind),
    sourceId: toStringValue(raw.source_id ?? raw.sourceId),
    reference: toStringValue(raw.reference),
    description: toStringValue(raw.description),
    name: toStringValue(raw.name),
    contraAccounts: toStringArray(raw.contra_accounts ?? raw.contraAccounts),
    gstCode: toNullableString(raw.gst_code ?? raw.gstCode),
    debit: toFloatValue(raw.debit),
    credit: toFloatValue(raw.credit),
    balance: toFloatValue(raw.balance),
    reviewStatus: toNullableString(raw.review_status ?? raw.reviewStatus),
    isAssetPurchase:
      raw.is_asset_purchase === true || raw.isAssetPurchase === true,
  };
}

export function normalizeCoreGeneralLedger(payload: unknown): CoreGeneralLedger {
  const raw = toRecord(payload);
  const scope = toRecord(raw.scope);
  const period = toRecord(raw.period);
  const totals = toRecord(raw.totals);
  const accounts = Array.isArray(raw.accounts) ? raw.accounts : [];

  return {
    scope: {
      level: toStringValue(scope.level),
      id: toStringValue(scope.id),
      name: toStringValue(scope.name),
    },
    period: {
      financialYear: toNumberValue(period.financial_year ?? period.financialYear) ?? 0,
      label: toStringValue(period.label),
      from: toStringValue(period.from),
      to: toStringValue(period.to),
    },
    account: raw.account ? normalizeCoreChartAccount(toRecord(raw.account)) : null,
    dateBasis: toStringValue(raw.date_basis ?? raw.dateBasis),
    accounts: accounts.map((a) => {
      const r = toRecord(a);
      const rows = Array.isArray(r.rows) ? r.rows : [];
      return {
        accountCode: toStringValue(r.account_code ?? r.accountCode),
        accountName: toStringValue(r.account_name ?? r.accountName),
        category: toStringValue(r.category),
        subcategory: toStringValue(r.subcategory),
        normalBalance: toStringValue(r.normal_balance ?? r.normalBalance),
        openingBalance: toFloatValue(r.opening_balance ?? r.openingBalance),
        closingBalance: toFloatValue(r.closing_balance ?? r.closingBalance),
        openingBalanceBasis: toStringValue(
          r.opening_balance_basis ?? r.openingBalanceBasis,
        ),
        debits: toFloatValue(r.debits),
        credits: toFloatValue(r.credits),
        rows: rows.map((x) => normalizeGeneralLedgerRow(toRecord(x))),
      };
    }),
    totals: {
      debits: toFloatValue(totals.debits),
      credits: toFloatValue(totals.credits),
    },
    unbalancedBy: toFloatValue(raw.unbalanced_by ?? raw.unbalancedBy),
    unmappedRowCount: toNumberValue(raw.unmapped_row_count ?? raw.unmappedRowCount) ?? 0,
    total: toNumberValue(raw.total) ?? 0,
    limit: toNumberValue(raw.limit) ?? 0,
    offset: toNumberValue(raw.offset) ?? 0,
  };
}

export async function fetchCoreGeneralLedger(
  token: string,
  entityId: string,
  query: Record<string, string> = {},
): Promise<CoreGeneralLedger> {
  const qs = new URLSearchParams(query).toString();
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/general-ledger${qs ? `?${qs}` : ""}`,
    { token },
  );
  return normalizeCoreGeneralLedger(payload);
}

/**
 * Returns the raw upstream Response so the BFF can stream the body straight
 * through instead of buffering a whole export in memory.
 */
export async function fetchCoreGeneralLedgerExport(
  token: string,
  entityId: string,
  query: Record<string, string> = {},
): Promise<Response> {
  const qs = new URLSearchParams(query).toString();
  return fetch(
    `${getCoreApiBaseUrl()}/entities/${encodeURIComponent(entityId)}/general-ledger/export${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
  );
}

// =============================================================================
// Balance Sheet
// =============================================================================

export type CoreBalanceSheetLine = {
  code: string;
  name: string;
  amount: number;
  /** Present only when a comparison was asked for. */
  compareAmount?: number;
};

export type CoreBalanceSheetSection = {
  key: "assets" | "liabilities" | "equity";
  title: string;
  groups: {
    /** Null for Equity, which has no group level. */
    name: string | null;
    subgroups: { name: string; lines: CoreBalanceSheetLine[] }[];
  }[];
};

export type CoreBalanceSheet = {
  entityName: string;
  asAt: string;
  compareAsAt: string | null;
  sections: CoreBalanceSheetSection[];
  /** Balance sheet transactions left out: their typed category names no account. */
  unmappedCount: number;
  /** Transactions that reach neither the P&L nor the balance sheet. */
  unposted: CoreBalanceSheetUnposted;
};

export type CoreBalanceSheetUnposted = {
  count: number;
  total: number;
  /** At most 50, newest first; count and total cover them all. */
  items: {
    id: string;
    date: string;
    type: string;
    category: string;
    description: string;
    amount: number;
    reason: string;
  }[];
};

export type CoreOpeningBalance = {
  asAt: string;
  lines: { code: string; amount: number }[];
};

function rawRecords(value: unknown): RawRecord[] {
  return Array.isArray(value)
    ? value.filter((item): item is RawRecord => typeof item === "object" && item !== null)
    : [];
}

function normalizeCoreBalanceSheet(raw: RawRecord): CoreBalanceSheet {
  return {
    entityName: toStringValue(raw.entity_name),
    asAt: toStringValue(raw.as_at),
    compareAsAt: toNullableString(raw.compare_as_at),
    sections: rawRecords(raw.sections).map((section) => ({
      key: toStringValue(section.key) as CoreBalanceSheetSection["key"],
      title: toStringValue(section.title),
      groups: rawRecords(section.groups).map((group) => ({
        name: toNullableString(group.name),
        subgroups: rawRecords(group.subgroups).map((subgroup) => ({
          name: toStringValue(subgroup.name),
          lines: rawRecords(subgroup.lines).map((line) => ({
            code: toStringValue(line.code),
            name: toStringValue(line.name),
            amount: toFloatValue(line.amount),
            ...(line.compare_amount == null
              ? {}
              : { compareAmount: toFloatValue(line.compare_amount) }),
          })),
        })),
      })),
    })),
    unmappedCount: toNumberValue(raw.unmapped_count) ?? 0,
    unposted: (() => {
      const u = (raw.unposted ?? {}) as RawRecord;
      return {
        count: toNumberValue(u.count) ?? 0,
        total: toFloatValue(u.total),
        items: rawRecords(u.items).map((item) => ({
          id: toStringValue(item.id),
          date: toStringValue(item.date),
          type: toStringValue(item.type),
          category: toStringValue(item.category),
          description: toStringValue(item.description),
          amount: toFloatValue(item.amount),
          reason: toStringValue(item.reason),
        })),
      };
    })(),
  };
}

export async function fetchCoreBalanceSheet(
  token: string,
  entityId: string,
  query: Record<string, string>,
): Promise<CoreBalanceSheet> {
  const qs = new URLSearchParams(query).toString();
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/balance-sheet${qs ? `?${qs}` : ""}`,
    { token },
  );
  return normalizeCoreBalanceSheet(getJsonObject(payload));
}

/** Returns the raw upstream Response so the BFF can stream the file through. */
export async function fetchCoreBalanceSheetExport(
  token: string,
  entityId: string,
  query: Record<string, string>,
): Promise<Response> {
  const qs = new URLSearchParams(query).toString();
  return fetch(
    `${getCoreApiBaseUrl()}/entities/${encodeURIComponent(entityId)}/balance-sheet/export${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
  );
}

function normalizeCoreOpeningBalance(raw: RawRecord): CoreOpeningBalance {
  return {
    asAt: toStringValue(raw.as_at),
    lines: rawRecords(raw.lines).map((line) => ({
      code: toStringValue(line.code),
      amount: toFloatValue(line.amount),
    })),
  };
}

export async function fetchCoreOpeningBalance(
  token: string,
  entityId: string,
): Promise<CoreOpeningBalance> {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/opening-balance`,
    { token },
  );
  return normalizeCoreOpeningBalance(getJsonObject(payload));
}

export async function saveCoreOpeningBalance(
  token: string,
  entityId: string,
  body: { as_at: string; lines: { code: string; amount: number }[] },
): Promise<CoreOpeningBalance> {
  const payload = await coreApiRequest(
    `/entities/${encodeURIComponent(entityId)}/opening-balance`,
    { method: "PUT", token, body },
  );
  return normalizeCoreOpeningBalance(getJsonObject(payload));
}

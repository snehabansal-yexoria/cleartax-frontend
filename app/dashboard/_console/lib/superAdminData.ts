"use client";

import { useCallback, useMemo } from "react";
import type { CoreOrganization } from "@/src/lib/coreApi";
import { apiGet } from "./api";
import { SHOW_SAMPLE_DATA, isSampleId, sampleAdmins, sampleOrganisations } from "./sampleData";
import { useResource } from "./useResource";

/** GET /api/organizations/list (normalised CoreOrganization) */
export type Organisation = CoreOrganization;

/** A row of GET /api/users/me/invited (for a super admin: every admin). */
export type InvitedUser = {
  id: string;
  email: string;
  role: string;
  status: string;
  name: string;
  organizationName: string;
  invitedByEmail: string;
  createdAt: string | null;
  /** The user's organisation id, when the API sends it (matched by name otherwise). */
  organizationId?: string;
  /** false when the user's organisation is suspended, when the API sends it. */
  organizationIsActive?: boolean | null;
};

export type OrgStatus = "active" | "onboarding" | "suspended";

export type OrganisationRow = Organisation & {
  admins: InvitedUser[];
  status: OrgStatus;
};

/** GET /api/users/me */
export type CurrentUser = {
  id: string;
  email: string;
  fullName: string;
  role: string;
  orgId: string;
  orgName: string;
  status: string;
  phoneNumber?: string;
};

export function isPendingStatus(status: string) {
  return ["INVITED", "PENDING", "FORCE_CHANGE_PASSWORD"].includes(String(status).toUpperCase());
}

const normalise = (value: string) => String(value ?? "").trim().toLowerCase();

/**
 * Real rows first, then the sample rows (when sample data is on). A sample row
 * is skipped if a real row has the same key, so nothing is listed twice. If the
 * API fails while sample data is on, the sample rows still render.
 */
async function withSamples<T>(load: () => Promise<T[]>, samples: () => T[], key: (row: T) => string) {
  if (!SHOW_SAMPLE_DATA) return load();
  try {
    const real = await load();
    const taken = new Set(real.map((row) => normalise(key(row))));
    return [...real, ...samples().filter((row) => !taken.has(normalise(key(row))))];
  } catch {
    return samples();
  }
}

async function loadOrganisations() {
  return withSamples(async () => {
    // include_inactive keeps suspended organisations listed (with their status)
    // so the super admin can see and reactivate them.
    const data = await apiGet<{ organizations: Organisation[] }>("/api/organizations/list?include_inactive=true");
    return data.organizations ?? [];
  }, sampleOrganisations, (org) => org.name);
}

type RawRecord = Record<string, unknown>;

const text = (value: unknown) => (value == null ? "" : String(value));
const optionalBool = (...values: unknown[]) => {
  for (const value of values) if (typeof value === "boolean") return value;
  return null;
};
const optionalNumber = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * Cross-organisation user rows may carry the organisation's id and whether it
 * is active (organisation_is_active). Read whichever spelling the API used;
 * absent values stay undefined so callers fall back to the organisations list.
 */
function normaliseInvited(raw: RawRecord): InvitedUser {
  const orgId = text(raw.organizationId ?? raw.organisation_id ?? raw.organization_id ?? raw.org_id ?? raw.orgId);
  const orgActive = optionalBool(
    raw.organizationIsActive,
    raw.organisationIsActive,
    raw.organisation_is_active,
    raw.organization_is_active,
    raw.org_is_active,
  );
  return {
    ...(raw as unknown as InvitedUser),
    ...(orgId ? { organizationId: orgId } : {}),
    ...(orgActive != null ? { organizationIsActive: orgActive } : {}),
  };
}

async function loadAdmins() {
  return withSamples(async () => {
    const data = await apiGet<{ users: RawRecord[] }>("/api/users/me/invited");
    return (data.users ?? []).map(normaliseInvited).filter((user) => user.role === "admin");
  }, sampleAdmins, (admin) => admin.email);
}

/** GET /api/organizations/{id} returns the core API's raw (snake_case) organisation. */
function normaliseRawOrganisation(raw: RawRecord): Organisation {
  return {
    id: text(raw.id ?? raw.org_id),
    name: text(raw.org_name ?? raw.name),
    email: text(raw.org_email ?? raw.email),
    tenantCode: text(raw.tenant_code),
    contactNumber: text(raw.contact_number),
    addressLine1: text(raw.address_line1),
    city: text(raw.city),
    state: text(raw.state),
    postalCode: text(raw.postal_code),
    country: text(raw.country),
    subscriptionPlan: text(raw.subscription_plan),
    maxUsersAllowed: optionalNumber(raw.max_users_allowed),
    isActive: optionalBool(raw.is_active, raw.isActive),
    createdAt: text(raw.created_at) || null,
    timeZone: text(raw.time_zone),
    fyStartMonth: optionalNumber(raw.fy_start_month),
    storageLimitGb: optionalNumber(raw.storage_limit_gb),
    trialEndsAt: text(raw.trial_ends_at) || null,
    logoKey: text(raw.logo_key) || null,
  };
}

async function loadMe() {
  return apiGet<CurrentUser>("/api/users/me");
}

export function useOrganisations() {
  return useResource("super:orgs", loadOrganisations);
}

export function useAdmins() {
  return useResource("super:admins", loadAdmins);
}

export function useCurrentUser() {
  return useResource("me", loadMe, 10 * 60 * 1000);
}

/**
 * One organisation as a joined row. Normally it comes from the shared list;
 * if the list doesn't have it (e.g. a core API that drops suspended
 * organisations from the list), it is read on its own via
 * GET /api/organizations/{id}, which returns it whatever its status, so a
 * suspended organisation's pages never turn into "not found". The key starts
 * with "super:orgs" so invalidateResource("super:orgs") refreshes it too.
 */
export function useOrganisationRow(orgId: string) {
  const orgs = useOrganisations();
  const admins = useAdmins();
  const rows = useMemo(() => joinOrganisations(orgs.data, admins.data), [orgs.data, admins.data]);
  const listed = rows.find((row) => row.id === orgId) ?? null;
  const needsSingle = Boolean(orgId) && !listed && !isSampleId(orgId) && (orgs.data !== undefined || Boolean(orgs.error));
  const single = useResource(needsSingle ? `super:orgs:one:${orgId}` : null, async () =>
    normaliseRawOrganisation(await apiGet<RawRecord>(`/api/organizations/${encodeURIComponent(orgId)}`)),
  );
  const fallback = useMemo(
    () => (single.data && single.data.id ? joinOrganisations([single.data], admins.data)[0] ?? null : null),
    [single.data, admins.data],
  );
  const row = listed ?? fallback;
  const loading = orgs.isLoading || admins.isLoading || (needsSingle && single.isLoading);
  return { row, rows, loading, error: orgs.error };
}

/**
 * Status of any organisation by id (preferred) or name, from the shared
 * organisations list. Used to label rows of a suspended organisation.
 */
export function useOrgStatusLookup() {
  const orgs = useOrganisations();
  const maps = useMemo(() => {
    const byId = new Map<string, Organisation>();
    const byName = new Map<string, Organisation>();
    for (const org of orgs.data ?? []) {
      byId.set(org.id, org);
      byName.set(normalise(org.name), org);
    }
    return { byId, byName };
  }, [orgs.data]);
  const find = useCallback(
    (ref: { id?: string | null; name?: string | null }) =>
      (ref.id ? maps.byId.get(ref.id) : undefined) ?? (ref.name ? maps.byName.get(normalise(ref.name)) : undefined) ?? null,
    [maps],
  );
  const isSuspended = useCallback(
    (ref: { id?: string | null; name?: string | null; isActive?: boolean | null }) =>
      ref.isActive === false || find(ref)?.isActive === false,
    [find],
  );
  return { find, isSuspended };
}

/**
 * Join organisations with the admins invited into them. The invited-users API
 * returns the organisation by name (and by id when it sends one), so the match
 * is on id when present, else on name.
 * Suspended = the organisation is inactive; onboarding = no admin has signed in yet.
 */
export function joinOrganisations(orgs: Organisation[] = [], admins: InvitedUser[] = []): OrganisationRow[] {
  return orgs.map((org) => {
    const orgAdmins = admins.filter((admin) =>
      admin.organizationId ? admin.organizationId === org.id : normalise(admin.organizationName) === normalise(org.name),
    );
    const hasActive = orgAdmins.some((admin) => !isPendingStatus(admin.status));
    const status: OrgStatus = org.isActive === false ? "suspended" : hasActive ? "active" : "onboarding";
    return { ...org, admins: orgAdmins, status };
  });
}

/** The newest admin who has accepted; otherwise the newest invite. */
export function currentAdmin(row: OrganisationRow) {
  const newestFirst = [...row.admins].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return newestFirst.find((admin) => !isPendingStatus(admin.status)) ?? newestFirst[0] ?? null;
}

/** One admin taking over an organisation: the previous admin (if any) and the new one. */
export type AdminChange = { id: string; orgId: string; orgName: string; from: InvitedUser | null; to: InvitedUser; at: string | null };

/** Every admin hand-over across the given organisations, newest first. */
export function adminChanges(rows: OrganisationRow[]): AdminChange[] {
  return rows
    .flatMap((row) => {
      const ordered = [...row.admins].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      return ordered.map((admin, index) => ({
        id: `${row.id}:${admin.id}`,
        orgId: row.id,
        orgName: row.name,
        from: ordered[index - 1] ?? null,
        to: admin,
        at: admin.createdAt,
      }));
    })
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export function orgAddress(org: Organisation) {
  const locality = [org.city, [org.state, org.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [org.addressLine1, locality].filter(Boolean).join(", ");
}

export const ORG_STATUS_LABEL: Record<OrgStatus, { label: string; tone: "green" | "amber" | "red" }> = {
  active: { label: "Active", tone: "green" },
  onboarding: { label: "Onboarding", tone: "amber" },
  suspended: { label: "Suspended", tone: "red" },
};

/* ---------------------------------------------------------------- periods */

export type PeriodId = "last-12" | "fy-current" | "quarter" | "month" | "all";
export type Period = { id: PeriodId; label: string; from: Date | null };

export function getPeriod(id: PeriodId, now = new Date()): Period {
  const fyStartYear = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  switch (id) {
    case "fy-current":
      return { id, label: `FY ${fyStartYear}–${String(fyStartYear + 1).slice(2)}`, from: new Date(fyStartYear, 6, 1) };
    case "quarter":
      return { id, label: "This quarter", from: new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1) };
    case "month":
      return { id, label: "This month", from: new Date(now.getFullYear(), now.getMonth(), 1) };
    case "all":
      return { id, label: "All time", from: null };
    default:
      return { id: "last-12", label: "Last 12 months", from: new Date(now.getFullYear() - 1, now.getMonth() + 1, 1) };
  }
}

export function inPeriod(value: string | null | undefined, period: Period) {
  if (!period.from) return true;
  if (!value) return false;
  const time = new Date(value).getTime();
  return !Number.isNaN(time) && time >= period.from.getTime();
}

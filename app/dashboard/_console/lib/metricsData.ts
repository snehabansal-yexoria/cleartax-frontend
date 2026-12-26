"use client";

import { apiGet } from "./api";
import { SHOW_SAMPLE_DATA, orgMetrics, orgPeople, platformMetrics, type OrgMetrics, type SampleRm } from "./sampleData";
import { useCallback, useMemo } from "react";
import { useResource } from "./useResource";

/** Responses of the core API's platformmetrics package. */
export type OrgMetricsRow = OrgMetrics & { org_id: string; org_name: string };
export type PlatformMetricsResponse = {
  totals: OrgMetrics;
  orgs: OrgMetricsRow[];
  months: string[];
  equity_history_basis: string;
};
export type OrgMetricsResponse = OrgMetricsRow & { months: string[]; equity_history_basis: string };
export type PeopleRm = SampleRm & { email?: string; accountant_ids: string[] };
export type PeopleAccountant = {
  id: string;
  name: string;
  email?: string;
  rm_ids: string[];
  clients: number;
  properties: number;
  equity: number;
};
export type OrgPeopleResponse = { rms: PeopleRm[]; accountants: PeopleAccountant[]; unassigned: PeopleRm };

export function usePlatformMetrics() {
  return useResource("super:platform-metrics", () => apiGet<PlatformMetricsResponse>("/api/platform/metrics"));
}

export function useOrgMetrics(orgId: string | null | undefined) {
  return useResource(orgId ? `org:${orgId}:metrics` : null, () =>
    apiGet<OrgMetricsResponse>(`/api/orgs/${encodeURIComponent(orgId ?? "")}/metrics`),
  );
}

export function useOrgPeople(orgId: string | null | undefined) {
  return useResource(orgId ? `org:${orgId}:people` : null, () =>
    apiGet<OrgPeopleResponse>(`/api/orgs/${encodeURIComponent(orgId ?? "")}/people`),
  );
}

const isSample = (id: string) => id.startsWith("sample-");

/**
 * Real metrics for an org when the API has them; sample figures only when the
 * org is a sample org or the API returned nothing and SHOW_SAMPLE_DATA is on.
 */
export function metricsFor(orgId: string, real: OrgMetrics | undefined | null): OrgMetrics | null {
  if (real && !isSample(orgId)) return real;
  return SHOW_SAMPLE_DATA ? orgMetrics(orgId) : null;
}

/** Platform totals: real totals plus sample orgs' figures when samples are shown. */
export function platformTotals(data: PlatformMetricsResponse | undefined, orgIds: string[]): OrgMetrics | null {
  if (!data) return platformMetrics(orgIds);
  const sampleIds = orgIds.filter(isSample);
  const sample = SHOW_SAMPLE_DATA && sampleIds.length ? platformMetrics(sampleIds) : null;
  if (!sample) return data.totals;
  const t = data.totals;
  const add = (a: number, b: number) => Math.round((a + b) * 100) / 100;
  return {
    accountants: t.accountants + sample.accountants,
    rms: t.rms + sample.rms,
    clients: t.clients + sample.clients,
    properties: t.properties + sample.properties,
    entities: t.entities + sample.entities,
    equity: add(t.equity, sample.equity),
    documents: t.documents + sample.documents,
    bankAccounts: t.bankAccounts + sample.bankAccounts,
    clientsByMonth: t.clientsByMonth.map((v, i) => v + (sample.clientsByMonth[i] ?? 0)),
    equityByMonth: t.equityByMonth.map((v, i) => add(v, sample.equityByMonth[i] ?? 0)),
  };
}

/** People rows: real RMs when the API has any, else sample. */
export function peopleFor(orgId: string, real: OrgPeopleResponse | undefined): SampleRm[] {
  if (real && !isSample(orgId) && (real.rms.length > 0 || !SHOW_SAMPLE_DATA)) {
    const rows: SampleRm[] = real.rms.map(({ id, name, accountants, clients, properties, equity }) => ({
      id, name, accountants, clients, properties, equity,
    }));
    const u = real.unassigned;
    if (u && (u.clients > 0 || u.properties > 0 || u.accountants > 0)) {
      rows.push({ id: `${orgId}-unassigned`, name: u.name, accountants: u.accountants, clients: u.clients, properties: u.properties, equity: u.equity });
    }
    return rows;
  }
  return orgPeople(orgId);
}

/** Sum a list of org metrics; null when the list is empty. */
export function sumOrgMetrics(list: (OrgMetrics | null | undefined)[]): OrgMetrics | null {
  const all = list.filter((item): item is OrgMetrics => Boolean(item));
  if (all.length === 0) return null;
  const cents = (v: number) => Math.round(v * 100) / 100;
  const sum = (pick: (m: OrgMetrics) => number, money = false) => {
    const total = all.reduce((acc, item) => acc + pick(item), 0);
    return money ? cents(total) : total;
  };
  return {
    accountants: sum((m) => m.accountants),
    rms: sum((m) => m.rms),
    clients: sum((m) => m.clients),
    properties: sum((m) => m.properties),
    entities: sum((m) => m.entities),
    equity: sum((m) => m.equity, true),
    documents: sum((m) => m.documents),
    bankAccounts: sum((m) => m.bankAccounts),
    clientsByMonth: Array.from({ length: 12 }, (_, i) => sum((m) => m.clientsByMonth[i] ?? 0)),
    equityByMonth: Array.from({ length: 12 }, (_, i) => sum((m) => m.equityByMonth[i] ?? 0, true)),
  };
}

/**
 * Platform metrics as a per-org lookup: `metricsOf(orgId)` returns real figures
 * from GET /platform/metrics, falling back to sample figures per metricsFor.
 */
export function usePlatformMetricsLookup() {
  const resource = usePlatformMetrics();
  const byId = useMemo(() => new Map((resource.data?.orgs ?? []).map((row) => [row.org_id, row])), [resource.data]);
  const metricsOf = useCallback((orgId: string) => metricsFor(orgId, byId.get(orgId)), [byId]);
  return { ...resource, metricsOf };
}

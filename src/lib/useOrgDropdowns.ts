"use client";

import { useEffect, useState } from "react";
import { fetchMasterData, myOrgId, type ApiOrgList } from "@/app/dashboard/_console/lib/masterDataApi";

/**
 * The organisation's own dropdown lists (Data settings → GET
 * /api/orgs/{orgId}/master-data): modes of transaction, property types and
 * property statuses. Each caller passes its old hard-coded list as the
 * fallback, which is shown only while loading, on failure, or when the org's
 * list is empty.
 */
export type DropdownOption = { value: string; label: string };

export type OrgDropdowns = {
  modes: DropdownOption[] | null;
  propertyTypes: DropdownOption[] | null;
  propertyStatuses: DropdownOption[] | null;
};

let cache: Promise<OrgDropdowns> | null = null;

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

function toOptions(list: ApiOrgList | undefined, value: (id: string, name: string) => string): DropdownOption[] | null {
  if (!list || list.values.length === 0) return null;
  return list.values.map((v) => ({ value: value(v.id, v.name), label: v.name }));
}

async function load(): Promise<OrgDropdowns> {
  const lists = await fetchMasterData(await myOrgId());
  const find = (id: string) => lists.find((l) => l.id === id);
  return {
    // Built-in modes are md-<key>; the stored value is the key with underscores
    // (bank_transfer). Custom values store a slug of their name.
    modes: toOptions(find("modes"), (id, name) => (id.startsWith("md-") ? id.slice(3).replace(/-/g, "_") : slug(name))),
    // Property types are a DB enum: pt-<enum value>.
    propertyTypes: toOptions(find("property-types"), (id) => id.replace(/^pt-/, "")),
    // Statuses are stored as their display text.
    propertyStatuses: toOptions(find("property-statuses"), (_id, name) => name),
  };
}

/** Load once per page session; a failure is retried on the next mount. */
export function useOrgDropdowns(): OrgDropdowns {
  const [state, setState] = useState<OrgDropdowns>({ modes: null, propertyTypes: null, propertyStatuses: null });
  useEffect(() => {
    let cancelled = false;
    if (!cache) cache = load();
    cache.then(
      (data) => !cancelled && setState(data),
      () => {
        cache = null;
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

/** The org's list, else the fallback; the current value stays selectable either way. */
export function pickOptions(org: DropdownOption[] | null, fallback: DropdownOption[], current?: string): DropdownOption[] {
  const base = org ?? fallback;
  if (!current || base.some((o) => o.value === current)) return base;
  const known = fallback.find((o) => o.value === current);
  return [...base, known ?? { value: current, label: current }];
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { getSession } from "@/src/lib/session";
import { resetPermissionsCache } from "@/src/lib/permissions";

/**
 * Org-level role permissions editor. Reads the catalogue (GET /api/permissions/catalogue)
 * and the org's stored overrides (GET /api/orgs/{orgId}/permissions, migration 0062),
 * saves with PUT. The core API applies these overrides on every gated route
 * (internal/permissions) and in GET /me/permissions.
 */

type CatalogueKey = { key: string; group: string; label: string; defaultRoles: string[]; locked?: boolean };
type Bucket = "screens" | "reports" | "exports";
type RoleRow = { role: string } & Record<Bucket, Record<string, unknown>>;

const ROLES: { id: string; label: string }[] = [
  { id: "admin", label: "Admin" },
  { id: "relationship_manager", label: "Relationship manager" },
  { id: "accountant", label: "Accountant" },
  { id: "client", label: "Client" },
];
const GROUP_LABEL: Record<string, string> = {
  screens: "Screens",
  reports: "Reports",
  exports: "Exports",
  records: "Records",
  admin: "Administration",
};
const PREFIX: Record<Bucket, string> = { screens: "screen.", reports: "report.", exports: "export." };

function bucketFor(key: string): Bucket {
  if (key.startsWith("report.")) return "reports";
  if (key.startsWith("export.")) return "exports";
  return "screens";
}

function truthy(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return !["none", "hidden", "off", "no", "false", "deny", ""].includes(v.trim().toLowerCase());
  return false;
}

/** Stored value for key in a role row (full key, or the bucket's short key), or undefined. */
function storedValue(row: RoleRow | undefined, key: string): boolean | undefined {
  if (!row) return undefined;
  const bucket = bucketFor(key);
  for (const b of ["screens", "reports", "exports"] as Bucket[]) {
    const obj = row[b] ?? {};
    if (key in obj) return truthy(obj[key]);
  }
  const short = key.slice(PREFIX[bucket].length);
  const obj = row[bucket] ?? {};
  if (key.startsWith(PREFIX[bucket])) {
    if (short in obj) return truthy(obj[short]);
    const hyphen = short.replace(/_/g, "-");
    if (hyphen in obj) return truthy(obj[hyphen]);
  }
  return undefined;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const session = (await getSession()) as { getIdToken(): { getJwtToken(): string } } | null;
  if (!session) throw new Error("Your session has expired. Please sign in again.");
  const headers: Record<string, string> = { Authorization: `Bearer ${session.getIdToken().getJwtToken()}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && (data.error || data.message)) || `Request failed (${res.status})`);
  return data as T;
}

export function PermissionsEditor({ orgId, orgName }: { orgId: string; orgName?: string }) {
  const [catalogue, setCatalogue] = useState<CatalogueKey[]>([]);
  const [grid, setGrid] = useState<Record<string, Record<string, boolean>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      call<{ keys: CatalogueKey[] }>("GET", "/api/permissions/catalogue"),
      call<{ roles: RoleRow[] }>("GET", `/api/orgs/${encodeURIComponent(orgId)}/permissions`),
    ])
      .then(([cat, perms]) => {
        if (cancelled) return;
        const keys = cat.keys ?? [];
        const byRole = new Map((perms.roles ?? []).map((r) => [r.role, r]));
        const next: Record<string, Record<string, boolean>> = {};
        for (const { id } of ROLES) {
          next[id] = {};
          for (const k of keys) {
            const stored = k.locked ? undefined : storedValue(byRole.get(id), k.key);
            next[id][k.key] = stored ?? k.defaultRoles.includes(id);
          }
        }
        setCatalogue(keys);
        setGrid(next);
        setError(null);
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Couldn't load permissions"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const groups = useMemo(() => {
    const out: [string, CatalogueKey[]][] = [];
    for (const k of catalogue) {
      if (k.key === "platform.read") continue; // super admin only
      const g = out.find(([name]) => name === k.group);
      if (g) g[1].push(k);
      else out.push([k.group, [k]]);
    }
    return out;
  }, [catalogue]);

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const roles = ROLES.map(({ id }) => {
        const row: RoleRow = { role: id, screens: {}, reports: {}, exports: {} };
        for (const k of catalogue) {
          if (k.locked) continue;
          row[bucketFor(k.key)][k.key] = Boolean(grid[id]?.[k.key]);
        }
        return row;
      });
      await call("PUT", `/api/orgs/${encodeURIComponent(orgId)}/permissions`, { roles });
      resetPermissionsCache();
      setSaved("Permissions saved. They apply on each user's next request.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save permissions");
    } finally {
      setSaving(false);
    }
  }

  function resetDefaults() {
    const next: Record<string, Record<string, boolean>> = {};
    for (const { id } of ROLES) {
      next[id] = {};
      for (const k of catalogue) next[id][k.key] = k.defaultRoles.includes(id);
    }
    setGrid(next);
  }

  if (loading) return <p className="p-6 text-sm text-slate-500">Loading permissions…</p>;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Permissions</h1>
          <p className="text-sm text-slate-600">
            What each role can see and do{orgName ? ` in ${orgName}` : ""}. Super admins always have full access.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" onClick={resetDefaults} disabled={saving}>
            Reset to defaults
          </button>
          <button
            type="button"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            onClick={save}
            disabled={saving || catalogue.length === 0}
          >
            {saving ? "Saving…" : "Save permissions"}
          </button>
        </div>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {saved ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{saved}</p> : null}
      {groups.map(([group, keys]) => (
        <section key={group} className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[640px] table-fixed text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left">
                <th className="w-[40%] px-4 py-2 font-semibold">{GROUP_LABEL[group] ?? group}</th>
                {ROLES.map((r) => (
                  <th key={r.id} className="w-[15%] px-3 py-2 text-center font-medium">{r.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.key} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">
                    {k.label}
                    {k.locked ? <span className="ml-2 text-xs text-slate-400">(locked)</span> : null}
                  </td>
                  {ROLES.map((r) => (
                    <td key={r.id} className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        aria-label={`${r.label}: ${k.label}`}
                        checked={Boolean(grid[r.id]?.[k.key])}
                        disabled={k.locked || saving}
                        onChange={(e) =>
                          setGrid((g) => ({ ...g, [r.id]: { ...g[r.id], [k.key]: e.target.checked } }))
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

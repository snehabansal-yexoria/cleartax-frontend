"use client";

import { useEffect, useState } from "react";
import { getSession } from "@/src/lib/session";

/**
 * Client side of the Go permission catalogue (internal/permissions). The core
 * API is the security boundary (it returns 403 on gated routes); this only
 * hides what the caller's role can't use.
 *
 * Fail-open: if GET /api/me/permissions fails (e.g. the Go deploy hasn't
 * landed yet → 404) everything stays visible, exactly as before.
 */

export type MyPermissions = { role: string; orgId: string; permissions: string[] };

interface SessionWithIdToken {
  getIdToken(): { getJwtToken(): string };
}

let cached: Promise<MyPermissions | null> | null = null;

async function load(): Promise<MyPermissions | null> {
  try {
    const session = (await getSession()) as SessionWithIdToken | null;
    if (!session) return null;
    const res = await fetch("/api/me/permissions", {
      headers: { Authorization: `Bearer ${session.getIdToken().getJwtToken()}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as MyPermissions;
    return Array.isArray(data?.permissions) ? data : null;
  } catch {
    return null;
  }
}

export function fetchMyPermissions(force = false): Promise<MyPermissions | null> {
  if (!cached || force) cached = load();
  return cached;
}

/** Drop the cache (after login/logout or a permissions save). */
export function resetPermissionsCache() {
  cached = null;
}

export type PermissionsState = {
  loading: boolean;
  /** null = unknown (not loaded / unavailable) → treat as allowed. */
  data: MyPermissions | null;
  can: (key: string | undefined | null) => boolean;
};

export function usePermissions(): PermissionsState {
  const [state, setState] = useState<{ loading: boolean; data: MyPermissions | null }>({ loading: true, data: null });
  useEffect(() => {
    let cancelled = false;
    fetchMyPermissions().then((data) => {
      if (!cancelled) setState({ loading: false, data });
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const set = state.data ? new Set(state.data.permissions) : null;
  return {
    ...state,
    can: (key) => !key || !set || set.has(key),
  };
}

/**
 * Screen permission for a dashboard path, or null when the path isn't gated.
 * Longest prefix wins. Workspace/super-admin paths are not listed: super_admin
 * holds every key.
 */
const PATH_PERMISSIONS: [string, string][] = [
  ["/dashboard/admin/accountants", "screen.accountants"],
  ["/dashboard/admin/clients", "screen.clients"],
  ["/dashboard/admin/invite", "screen.invite"],
  ["/dashboard/admin/bulk-upload", "screen.bulk_upload"],
  ["/dashboard/admin/portfolio", "report.portfolio"],
  ["/dashboard/admin/transactions", "report.transactions"],
  ["/dashboard/admin/properties", "report.properties"],
  ["/dashboard/admin/entities", "report.entities"],
  ["/dashboard/admin/audit-trail", "auditlog.read"],
  ["/dashboard/admin/data-settings", "screen.data_settings"],
  ["/dashboard/admin/organisation", "screen.organisation"],
  ["/dashboard/admin/access-control", "screen.access_control"],
  ["/dashboard/admin/security-logs", "security.read"],
  ["/dashboard/admin/permissions", "settings.permissions"],
  ["/dashboard/accountant/clients", "screen.clients"],
  ["/dashboard/accountant/transactions", "screen.transactions"],
  ["/dashboard/accountant/task", "screen.tasks"],
  ["/dashboard/accountant/reports", "screen.reports"],
  ["/dashboard/client/transactions", "screen.transactions"],
  ["/dashboard/client/entities", "screen.entities"],
  ["/dashboard/client/properties", "screen.properties"],
  ["/dashboard/client/insights", "screen.portfolio"],
  ["/dashboard/client/reports", "screen.reports"],
];

export function permissionForPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const clean = path.split(/[?#]/)[0];
  let best: [string, string] | null = null;
  for (const entry of PATH_PERMISSIONS) {
    if ((clean === entry[0] || clean.startsWith(entry[0] + "/")) && (!best || entry[0].length > best[0].length)) best = entry;
  }
  return best ? best[1] : null;
}

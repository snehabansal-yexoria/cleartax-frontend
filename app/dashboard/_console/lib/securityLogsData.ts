"use client";

/**
 * Real data for Security logs and Action timing:
 *   GET /api/orgs/{orgId}/security/sign-ins   (admin: own org; super admin: any)
 *   GET /api/platform/security/sign-ins       (super admin: admins, all orgs)
 *   GET /api/orgs/{orgId}/action-timing
 *   GET /api/platform/action-timing           (super admin: all orgs)
 * While SHOW_SAMPLE_DATA is on, an error or an empty result falls back to the
 * sample rows in securityLogs.ts.
 */

import { apiGet } from "./api";
import { SHOW_SAMPLE_DATA } from "./sampleData";
import { ACTIONS, SIGN_INS, type ActionLog, type ActionResult, type SignIn } from "./securityLogs";
import { useResource } from "./useResource";

export type LogRange = "hour" | "today" | "7d" | "30d";

type ApiSignIn = {
  id: string;
  at: string;
  who: string;
  email?: string;
  role: string;
  org: string;
  ok: boolean;
  reason?: string;
  device: string;
  ip: string;
};

type ApiAction = {
  id: string;
  clicked_at: string;
  who: string;
  role: string;
  org: string;
  action: string;
  page: string;
  api: string;
  delay_ms: number;
  processing_ms: number | null;
  result: ActionResult;
};

type Page<T> = { items: T[]; next_cursor: string | null };

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function formatSignInTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
  return `${day}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatClickTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function toSignIn(row: ApiSignIn): SignIn {
  return {
    id: row.id,
    at: formatSignInTime(row.at),
    who: row.who || row.email || "Unknown",
    role: row.role || "—",
    org: row.org || "—",
    ok: row.ok,
    reason: row.ok ? undefined : row.reason || "Other",
    device: row.device || "Unknown",
    ip: row.ip || "—",
  };
}

export function toActionLog(row: ApiAction): ActionLog {
  return {
    id: row.id,
    clickedAt: formatClickTime(row.clicked_at),
    who: row.who || "Unknown",
    role: row.role || "—",
    org: row.org || "—",
    action: row.action || row.api,
    page: row.page || "—",
    api: row.api,
    delayMs: row.delay_ms,
    processingMs: row.processing_ms,
    result: row.result,
  };
}

export function rangeStart(range: LogRange, now = new Date()) {
  const d = new Date(now);
  if (range === "hour") d.setHours(d.getHours() - 1);
  else if (range === "today") d.setHours(0, 0, 0, 0);
  else d.setDate(d.getDate() - (range === "7d" ? 7 : 30));
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

let myOrgId: Promise<string> | null = null;

/** The signed-in admin's organisation id (GET /api/users/me/organization). */
function loadMyOrgId() {
  myOrgId ??= apiGet<{ organization?: { id?: string } }>("/api/users/me/organization")
    .then((res) => {
      const id = res.organization?.id;
      if (!id) throw new Error("Organisation not found");
      return id;
    })
    .catch((error) => {
      myOrgId = null;
      throw error;
    });
  return myOrgId;
}

async function basePath(scope: "admin" | "super_admin") {
  return scope === "admin" ? `/api/orgs/${encodeURIComponent(await loadMyOrgId())}` : "/api/platform";
}

export type LogsResult<T> = { rows: T[]; isSample: boolean; isLoading: boolean; error?: Error };

function withFallback<T>(res: { data?: T[]; error?: Error; isLoading: boolean }, sample: T[]): LogsResult<T> {
  if (res.isLoading) return { rows: [], isSample: false, isLoading: true };
  const rows = res.data ?? [];
  if (SHOW_SAMPLE_DATA && (res.error || rows.length === 0)) {
    return { rows: sample, isSample: true, isLoading: false };
  }
  return { rows, isSample: false, isLoading: false, error: res.error };
}

export function useSignIns(scope: "admin" | "super_admin", range: LogRange): LogsResult<SignIn> {
  const from = rangeStart(range);
  const res = useResource(`security:sign-ins:${scope}:${range}`, async () => {
    const page = await apiGet<Page<ApiSignIn>>(
      `${await basePath(scope)}/security/sign-ins?limit=500&from=${encodeURIComponent(from)}`,
      "Load sign-in log",
    );
    return page.items.map(toSignIn);
  }, 30_000);
  return withFallback(res, SIGN_INS);
}

export function useActionTiming(scope: "admin" | "super_admin", range: LogRange): LogsResult<ActionLog> {
  const from = rangeStart(range);
  const res = useResource(`security:action-timing:${scope}:${range}`, async () => {
    const page = await apiGet<Page<ApiAction>>(
      `${await basePath(scope)}/action-timing?limit=500&from=${encodeURIComponent(from)}`,
      "Load action timing",
    );
    return page.items.map(toActionLog);
  }, 30_000);
  return withFallback(res, ACTIONS);
}

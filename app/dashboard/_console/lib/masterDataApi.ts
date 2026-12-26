"use client";

import { getSession } from "@/src/lib/session";
import type { ListId, ListValue, OrgList } from "./workspaceData";

/** One list as GET /api/orgs/{orgId}/master-data returns it (OrgList plus flags). */
export type ApiListValue = ListValue & { locked: boolean; custom: boolean; group?: string };
export type ApiOrgList = Omit<OrgList, "values"> & { fixed: boolean; values: ApiListValue[] };

interface SessionWithIdToken {
  getIdToken(): { getJwtToken(): string };
}

async function authHeaders(): Promise<Record<string, string>> {
  const session = (await getSession()) as SessionWithIdToken | null;
  if (!session) throw new Error("Your session has expired. Please sign in again.");
  return { Authorization: `Bearer ${session.getIdToken().getJwtToken()}` };
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers = await authHeaders();
  const res = await fetch(path, {
    method,
    headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && (data.error || data.message)) || `Request failed (${res.status})`);
  return data as T;
}

const base = (orgId: string) => `/api/orgs/${encodeURIComponent(orgId)}/master-data`;

/** The signed-in user's organisation id (admin pages have no orgId in the URL). */
export async function myOrgId(): Promise<string> {
  const data = await call<{ organization?: { id?: string } | null }>("GET", "/api/users/me/organization");
  const id = data?.organization?.id;
  if (!id) throw new Error("No organisation found for your account.");
  return id;
}

export async function fetchMasterData(orgId: string): Promise<ApiOrgList[]> {
  const data = await call<{ lists: ApiOrgList[] }>("GET", base(orgId));
  return data?.lists ?? [];
}

export type ValueInput = { name?: string; type?: string; code?: string; parent?: string };

export const createListValue = (orgId: string, listId: ListId, input: ValueInput) =>
  call<ApiListValue>("POST", `${base(orgId)}/${listId}`, input);

export const updateListValue = (orgId: string, listId: ListId, valueId: string, input: ValueInput) =>
  call<ApiListValue>("PATCH", `${base(orgId)}/${listId}/${encodeURIComponent(valueId)}`, input);

/** `replacement`: the value id the deleted value's records move to (required when it is in use). */
export const deleteListValue = (orgId: string, listId: ListId, valueId: string, replacement?: string) =>
  call<void>(
    "DELETE",
    `${base(orgId)}/${listId}/${encodeURIComponent(valueId)}${replacement ? `?replacement=${encodeURIComponent(replacement)}` : ""}`,
  );

export const saveListOrder = (orgId: string, listId: ListId, ids: string[]) => call<void>("PUT", `${base(orgId)}/${listId}/order`, { ids });

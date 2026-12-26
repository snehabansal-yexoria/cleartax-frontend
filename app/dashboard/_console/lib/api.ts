"use client";

import { getSession } from "@/src/lib/session";

interface SessionWithIdToken {
  getIdToken(): { getJwtToken(): string };
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function getIdToken(): Promise<string> {
  const session = (await getSession()) as SessionWithIdToken | null;
  if (!session) throw new ApiError("Your session has expired. Please sign in again.", 401);
  return session.getIdToken().getJwtToken();
}

/** "Users & roles" style label for the current page, sent as X-Client-Page. */
export function currentPageLabel(): string {
  if (typeof window === "undefined") return "";
  const parts = window.location.pathname
    .split("/")
    .filter((p) => p && p !== "dashboard" && !/^[0-9a-f-]{8,}$/i.test(p) && !/^\d+$/.test(p));
  const last = parts[parts.length - 1] || "Dashboard";
  return last.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()).slice(0, 120);
}

/**
 * Action-timing headers: the click time (unix ms), the page, and an optional
 * human action name. The BFF forwards them to the Go RequestTiming middleware.
 */
export function clientTimingHeaders(action?: string, clickedAt = Date.now()): Record<string, string> {
  const headers: Record<string, string> = { "X-Client-Time": String(clickedAt) };
  const page = currentPageLabel();
  if (page) headers["X-Client-Page"] = page;
  if (action) headers["X-Client-Action"] = action.slice(0, 120);
  return headers;
}

type RequestOptions = RequestInit & { action?: string };

async function request<T>(path: string, { action, ...init }: RequestOptions = {}): Promise<T> {
  const clickedAt = Date.now();
  const token = await getIdToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  for (const [name, value] of Object.entries(clientTimingHeaders(action, clickedAt))) {
    if (!headers.has(name)) headers.set(name, value);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, { ...init, headers });
  const text = await response.text();
  let payload: unknown = null;

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const record = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const message = String(record.details || record.error || response.statusText || "Request failed");
    throw new ApiError(message, response.status);
  }

  return payload as T;
}

export function apiGet<T>(path: string, action?: string) {
  return request<T>(path, { action });
}

export function apiPost<T>(path: string, body: unknown, action?: string) {
  return request<T>(path, { method: "POST", body: JSON.stringify(body), action });
}

export function apiPatch<T>(path: string, body: unknown, action?: string) {
  return request<T>(path, { method: "PATCH", body: JSON.stringify(body), action });
}

export function apiPut<T>(path: string, body: unknown, action?: string) {
  return request<T>(path, { method: "PUT", body: JSON.stringify(body), action });
}

/** Run async work over a list with a fixed number of requests in flight. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

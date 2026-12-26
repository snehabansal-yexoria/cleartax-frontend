"use client";

import { apiGet, apiPut } from "./api";
import { invalidateResource, useResource } from "./useResource";

/** GET /api/settings/features — readable by every signed-in role. */
export type FeatureSettings = {
  maintenance_banner: string;
  allow_new_org_creation: boolean;
  feature_flags: Record<string, boolean>;
};

const FEATURES_KEY = "platform:features";

/**
 * Feature flags + maintenance banner from System settings. Refreshes every
 * minute; on error (e.g. backend not yet deployed) it returns undefined data,
 * so callers must treat "no data" as defaults.
 */
export function useFeatureSettings() {
  return useResource<FeatureSettings>(FEATURES_KEY, () => apiGet<FeatureSettings>("/api/settings/features"), 60 * 1000);
}

/** True when the named flag is on. Unknown / not loaded = false. */
export function useFeatureFlag(name: string): boolean {
  return useFeatureSettings().data?.feature_flags?.[name] === true;
}

export type PlatformSetting = {
  key: string;
  type: "bool" | "int" | "string" | "flags";
  label: string;
  description: string;
  value: unknown;
  default: unknown;
  stored: unknown;
  updated_by: string | null;
  updated_at: string | null;
};

const SETTINGS_KEY = "platform:settings";

export function usePlatformSettings() {
  return useResource<{ settings: PlatformSetting[] }>(SETTINGS_KEY, () =>
    apiGet<{ settings: PlatformSetting[] }>("/api/platform/settings"),
  );
}

export async function savePlatformSettings(changes: Record<string, unknown>) {
  const res = await apiPut<{ settings: PlatformSetting[] }>("/api/platform/settings", changes, "Save system settings");
  invalidateResource(SETTINGS_KEY);
  invalidateResource(FEATURES_KEY);
  return res;
}

export type PlatformHealth = {
  status: "ok" | "degraded" | "down";
  checked_at: string;
  version: string;
  database: {
    status: "ok" | "down";
    latency_ms: number;
    error?: string;
    pool: {
      max_conns: number;
      total_conns: number;
      idle_conns: number;
      acquired_conns: number;
      acquire_count: number;
      empty_acquire_count: number;
      canceled_acquire_count: number;
    };
    migration_version: number | null;
    migration_dirty: boolean | null;
  };
  integrations: {
    name: string;
    label: string;
    configured: boolean;
    status: "ok" | "degraded" | "not_configured" | "unknown";
    failures_1h: number;
    failures_24h: number;
    last_failure_at: string | null;
    last_error: string | null;
    last_activity_at?: string | null;
  }[];
  jobs: {
    name: string;
    label: string;
    schedule: string;
    enabled: boolean;
    last_status: string | null;
    last_started_at: string | null;
    last_finished_at: string | null;
    last_error: string | null;
    last_detail: unknown;
    last_success_at: string | null;
    failures_24h: number;
  }[];
  recent_errors: {
    http_5xx_total_24h: number;
    http_5xx_by_route: { method: string; route: string; count: number; last_at: string; last_status: number }[];
    integration_failures: {
      id: number;
      occurred_at: string;
      integration: string;
      operation: string;
      error: string | null;
      request_id: string | null;
    }[];
  };
  errors?: string[];
};

export function usePlatformHealth() {
  return useResource<PlatformHealth>("platform:health", () => apiGet<PlatformHealth>("/api/platform/health"), 30 * 1000);
}

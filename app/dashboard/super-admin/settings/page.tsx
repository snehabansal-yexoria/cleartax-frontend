"use client";

import { useState } from "react";
import { Card, EmptyState, PageHeader } from "../../_console/components/ui";
import { savePlatformSettings, usePlatformSettings, type PlatformSetting } from "../../_console/lib/platformSettings";

type Draft = Record<string, unknown>;

const FLAG_NAME = /^[a-z][a-z0-9_]{0,63}$/;

function when(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" });
}

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export default function SystemSettingsPage() {
  const settings = usePlatformSettings();
  const rows = settings.data?.settings ?? [];
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [newFlag, setNewFlag] = useState("");

  const valueOf = (s: PlatformSetting) => (s.key in draft ? draft[s.key] : s.value);
  const set = (key: string, value: unknown) => {
    setMessage(null);
    setDraft((d) => ({ ...d, [key]: value }));
  };
  const changes = Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => {
      const s = rows.find((r) => r.key === key);
      return s && !same(s.value, value);
    }),
  );
  const dirty = Object.keys(changes).length > 0;

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await savePlatformSettings(changes);
      setDraft({});
      setMessage({ tone: "ok", text: "Settings saved. Other servers pick them up within 30 seconds." });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Failed to save settings" });
    } finally {
      setSaving(false);
    }
  }

  function input(s: PlatformSetting) {
    const id = `setting-${s.key}`;
    const value = valueOf(s);
    switch (s.type) {
      case "bool":
        return (
          <label htmlFor={id} style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
            <input id={id} type="checkbox" checked={value === true} onChange={(e) => set(s.key, e.target.checked)} />
            {value === true ? "On" : "Off"}
          </label>
        );
      case "int":
        return (
          <input
            id={id}
            className="cpc-input"
            type="number"
            min={1}
            step={1}
            style={{ maxWidth: 160 }}
            value={typeof value === "number" ? value : String(value ?? "")}
            onChange={(e) => set(s.key, e.target.value === "" ? "" : Math.trunc(Number(e.target.value)))}
          />
        );
      case "string":
        return (
          <textarea
            id={id}
            className="cpc-textarea"
            rows={2}
            maxLength={500}
            placeholder="Empty = no banner"
            value={String(value ?? "")}
            onChange={(e) => set(s.key, e.target.value)}
          />
        );
      case "flags": {
        const flags = (value && typeof value === "object" ? value : {}) as Record<string, boolean>;
        const names = Object.keys(flags).sort();
        const trimmed = newFlag.trim().toLowerCase();
        return (
          <div style={{ display: "grid", gap: 8 }}>
            {names.length === 0 ? <span className="cpc-card-meta">No flags yet.</span> : null}
            {names.map((name) => (
              <label key={name} style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={flags[name]} onChange={(e) => set(s.key, { ...flags, [name]: e.target.checked })} />
                <code>{name}</code>
              </label>
            ))}
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="cpc-input"
                aria-label="New flag name"
                placeholder="new_flag_name"
                style={{ maxWidth: 240 }}
                value={newFlag}
                onChange={(e) => setNewFlag(e.target.value)}
              />
              <button
                type="button"
                className="cpc-btn cpc-btn-sm"
                disabled={!FLAG_NAME.test(trimmed) || trimmed in flags}
                onClick={() => {
                  set(s.key, { ...flags, [trimmed]: false });
                  setNewFlag("");
                }}
              >
                Add flag
              </button>
            </div>
          </div>
        );
      }
    }
  }

  return (
    <>
      <PageHeader
        title="System settings"
        subtitle="Platform-wide settings. Changes are audit-logged and take effect within 30 seconds."
        crumbs={[{ label: "Dashboard", href: "/dashboard/super-admin" }, { label: "System settings" }]}
      />

      <Card
        title="Settings"
        meta={message ? <span style={{ color: message.tone === "ok" ? "#0f6b4f" : "#a32d24" }}>{message.text}</span> : undefined}
        actions={
          <>
            <button type="button" className="cpc-btn" disabled={!dirty || saving} onClick={() => setDraft({})}>
              Discard
            </button>
            <button type="button" className="cpc-btn cpc-btn-primary" disabled={!dirty || saving} onClick={save}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </>
        }
      >
        {settings.error ? (
          <EmptyState title="Could not load settings">{settings.error.message}</EmptyState>
        ) : settings.isLoading ? (
          <EmptyState title="Loading settings…" />
        ) : (
          <div style={{ display: "grid", gap: 20 }}>
            {rows.map((s) => (
              <div key={s.key} style={{ display: "grid", gap: 6 }}>
                <label htmlFor={`setting-${s.key}`} style={{ fontWeight: 600 }}>
                  {s.label}
                </label>
                <span className="cpc-card-meta">
                  {s.description} Default: <code>{JSON.stringify(s.default)}</code>
                  {s.updated_at ? ` · Last changed ${when(s.updated_at)}${s.updated_by ? ` by ${s.updated_by}` : ""}` : " · Using default"}
                </span>
                {input(s)}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

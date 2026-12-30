"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { Organisation } from "../lib/superAdminData";
import { updateOrganisation, uploadOrgLogo } from "../lib/orgAdminApi";
import { isSampleId } from "../lib/sampleData";
import { invalidateResource } from "../lib/useResource";
import { Dialog } from "./Dialog";
import { Field, Notice } from "./ui";

export const TIME_ZONE_OPTIONS = [
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Brisbane",
  "Australia/Adelaide",
  "Australia/Darwin",
  "Australia/Perth",
  "Australia/Hobart",
];

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type Values = {
  name: string;
  email: string;
  contactNumber: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  timeZone: string;
  fyStartMonth: string;
  storageLimitGb: string;
  trialEndsAt: string;
};

function toValues(org: Organisation | null): Values {
  return {
    name: org?.name ?? "",
    email: org?.email ?? "",
    contactNumber: org?.contactNumber ?? "",
    addressLine1: org?.addressLine1 ?? "",
    city: org?.city ?? "",
    state: org?.state ?? "",
    postalCode: org?.postalCode ?? "",
    timeZone: org?.timeZone || "",
    fyStartMonth: org?.fyStartMonth ? String(org.fyStartMonth) : "",
    storageLimitGb: org?.storageLimitGb != null ? String(org.storageLimitGb) : "",
    trialEndsAt: org?.trialEndsAt ?? "",
  };
}

/** Edit an organisation's details + 0061 settings via PATCH /api/organizations/{id}. */
export function EditOrganisationDialog({ open, onClose, organisation }: { open: boolean; onClose: () => void; organisation: Organisation | null }) {
  const [values, setValues] = useState<Values>(() => toValues(organisation));
  const [logo, setLogo] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setValues(toValues(organisation));
      setLogo(null);
      setError("");
    }
  }, [open, organisation]);

  const set = (key: keyof Values) => (event: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: event.target.value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organisation) return;
    setSaving(true);
    setError("");
    try {
      if (isSampleId(organisation.id)) {
        onClose();
        return;
      }
      const body: Record<string, unknown> = {
        org_name: values.name.trim(),
        org_email: values.email.trim(),
        contact_number: values.contactNumber.trim(),
        address_line1: values.addressLine1.trim(),
        city: values.city.trim(),
        state: values.state.trim(),
        postal_code: values.postalCode.trim(),
        time_zone: values.timeZone,
      };
      // The API rejects an empty date; leave it unchanged when blank.
      if (values.trialEndsAt) body.trial_ends_at = values.trialEndsAt;
      if (values.fyStartMonth) body.fy_start_month = Number(values.fyStartMonth);
      if (values.storageLimitGb !== "") body.storage_limit_gb = Number(values.storageLimitGb);
      await updateOrganisation(organisation.id, body);
      if (logo) await uploadOrgLogo(organisation.id, logo);
      invalidateResource("super:orgs");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't save the organisation.");
    } finally {
      setSaving(false);
    }
  }

  const input = (key: keyof Values, label: string, type = "text") => (
    <Field label={label} htmlFor={`eo-${key}`}>
      <input id={`eo-${key}`} className="cpc-input" type={type} value={values[key]} onChange={set(key)} />
    </Field>
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit organisation"
      subtitle={organisation?.name}
      footer={
        <>
          <button type="button" className="cpc-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="edit-org-form" className="cpc-btn cpc-btn-primary" disabled={saving || !values.name.trim()}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      <form id="edit-org-form" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "1em" }} noValidate>
        <div className="cpc-form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          {input("name", "Legal name *")}
          {input("email", "Contact email", "email")}
          {input("contactNumber", "Phone")}
          {input("addressLine1", "Address")}
          {input("city", "City")}
          {input("state", "State")}
          {input("postalCode", "Postcode")}
          <Field label="Time zone" htmlFor="eo-tz">
            <select id="eo-tz" className="cpc-select" value={values.timeZone} onChange={set("timeZone")}>
              <option value="">Not set</option>
              {TIME_ZONE_OPTIONS.map((tz) => (
                <option key={tz}>{tz}</option>
              ))}
            </select>
          </Field>
          <Field label="FY starts" htmlFor="eo-fy">
            <select id="eo-fy" className="cpc-select" value={values.fyStartMonth} onChange={set("fyStartMonth")}>
              <option value="">Not set</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={String(i + 1)}>
                  1 {m}
                </option>
              ))}
            </select>
          </Field>
          {input("storageLimitGb", "Storage limit (GB)", "number")}
          {input("trialEndsAt", "Trial ends", "date")}
          <Field label="Logo" htmlFor="eo-logo">
            <input id="eo-logo" className="cpc-input" type="file" accept=".png,.jpg,.jpeg,.svg,.webp" onChange={(e) => setLogo(e.target.files?.[0] ?? null)} />
          </Field>
        </div>
        {error ? <Notice tone="red" title="Not saved">{error}</Notice> : null}
      </form>
    </Dialog>
  );
}

/**
 * Suspend (is_active=false) or reactivate an organisation via
 * PATCH /api/organizations/{id} → core PATCH /organisations/{id}. Nothing else
 * changes and no data is deleted. Throws if the core API answers with the
 * organisation still in the old state, so a silent no-op never looks like a
 * success.
 */
export async function setOrganisationActive(orgId: string, active: boolean, reason?: string) {
  const trimmed = reason?.trim();
  const saved = await updateOrganisation(
    orgId,
    { is_active: active, ...(trimmed ? { reason: trimmed } : {}) },
    active ? "Reactivate organisation" : "Suspend organisation",
  );
  // Refresh the list, any single-organisation read, its members and the admins list.
  invalidateResource("super:orgs");
  invalidateResource(`org-users:${orgId}`);
  invalidateResource("super:admins");
  const savedActive = saved && typeof saved === "object" ? (saved as Record<string, unknown>).is_active : undefined;
  if (typeof savedActive === "boolean" && savedActive !== active) {
    throw new Error(
      active
        ? "The server didn't reactivate the organisation. Try again, or contact support if it keeps happening."
        : "The server didn't suspend the organisation. Try again, or contact support if it keeps happening.",
    );
  }
}

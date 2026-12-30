"use client";

import { useState, type ReactNode } from "react";
import { ORG_STATUS_LABEL, useOrgStatusLookup, type OrgStatus } from "../lib/superAdminData";
import { Dialog } from "./Dialog";
import { setOrganisationActive } from "./EditOrganisationDialog";
import { Badge, Field, Notice } from "./ui";

/** What suspension means, for tooltips and banners. */
export const SUSPENDED_HINT = "This organisation is suspended. Its users can't sign in or use the app.";

/** The organisation's status pill: Active (green), Onboarding (amber) or Suspended (red). */
export function OrgStatusBadge({ status, inTitle }: { status: OrgStatus; inTitle?: boolean }) {
  const { label, tone } = ORG_STATUS_LABEL[status];
  return (
    <span
      title={status === "suspended" ? SUSPENDED_HINT : undefined}
      style={inTitle ? { fontSize: "0.54em", verticalAlign: "middle", marginLeft: "0.75em", display: "inline-flex" } : { display: "inline-flex" }}
    >
      <Badge tone={tone} dot>
        {label}
      </Badge>
    </span>
  );
}

/** Red "Suspended" label for a row (user, client, admin, event) of a suspended organisation. */
export function SuspendedTag({ title = SUSPENDED_HINT }: { title?: string }) {
  return (
    <span title={title} style={{ display: "inline-flex" }}>
      <Badge tone="red" dot>
        Suspended
      </Badge>
    </span>
  );
}

/**
 * Red "Suspended" label for a row that only knows its organisation by id or
 * name (and maybe an is-active flag from the API). Renders nothing when the
 * organisation is active or unknown.
 */
export function OrgSuspendedTag({ orgId, orgName, isActive }: { orgId?: string | null; orgName?: string | null; isActive?: boolean | null }) {
  const { isSuspended } = useOrgStatusLookup();
  return isSuspended({ id: orgId, name: orgName, isActive }) ? <SuspendedTag /> : null;
}

/** A name/label with the red Suspended tag beside it. */
export function WithSuspendedTag({ suspended, children }: { suspended: boolean; children: ReactNode }) {
  if (!suspended) return <>{children}</>;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5em", flexWrap: "wrap" }}>
      {children}
      <SuspendedTag />
    </div>
  );
}

type OrgRef = { id: string; name: string; isActive?: boolean | null };

/**
 * Confirm suspending or reactivating an organisation, with an optional reason
 * for the audit log. Errors stay in the dialog.
 */
export function OrgActiveDialog({
  open,
  onClose,
  organisation,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  organisation: OrgRef | null;
  onDone?: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reactivate = organisation?.isActive === false;
  const name = organisation?.name ?? "this organisation";

  function close() {
    if (busy) return;
    setReason("");
    setError("");
    onClose();
  }

  async function confirm() {
    if (!organisation) return;
    setBusy(true);
    setError("");
    try {
      await setOrganisationActive(organisation.id, reactivate, reason);
      setReason("");
      setBusy(false);
      onClose();
      onDone?.(reactivate ? `${name} reactivated. Its users can sign in again.` : `${name} suspended. Its users are signed out and can't sign in.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't change the organisation's status.");
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={reactivate ? `Reactivate ${name}?` : `Suspend ${name}?`}
      footer={
        <>
          <button type="button" className="cpc-btn" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={reactivate ? "cpc-btn cpc-btn-primary" : "cpc-btn cpc-btn-danger"} onClick={confirm} disabled={busy || !organisation}>
            {busy ? (reactivate ? "Reactivating…" : "Suspending…") : reactivate ? "Reactivate organisation" : "Suspend organisation"}
          </button>
        </>
      }
    >
      {reactivate ? (
        <Notice tone="green" title="Everyone in this organisation can sign in again">
          Admins, accountants and clients get back exactly what they had. Users you disabled one by one stay disabled.
        </Notice>
      ) : (
        <Notice tone="red" title="Everyone in this organisation loses access">
          Admins, accountants and clients are signed out, can&apos;t sign in, and every request from them is refused. Nothing is deleted: reactivate any time to restore it as it was.
        </Notice>
      )}
      <Field label="Reason (saved to the audit log)" htmlFor="org-active-reason">
        <textarea
          id="org-active-reason"
          className="cpc-textarea"
          rows={3}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={reactivate ? "Optional" : "e.g. Subscription not paid"}
        />
      </Field>
      {error ? (
        <Notice tone="red" title={reactivate ? "Not reactivated" : "Not suspended"}>
          {error}
        </Notice>
      ) : null}
    </Dialog>
  );
}

/**
 * Red banner for every super admin page about a suspended organisation, with
 * the Reactivate action. Renders nothing while the organisation is active.
 */
export function SuspendedOrgBanner({ organisation, onDone }: { organisation: OrgRef | null; onDone?: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  if (organisation?.isActive !== false) return null;
  return (
    <>
      <Notice
        tone="red"
        title={`${organisation.name} is suspended`}
        action={
          <button type="button" className="cpc-btn cpc-btn-primary" onClick={() => setOpen(true)}>
            Reactivate
          </button>
        }
      >
        Its users can&apos;t sign in or use the app. Nothing has been deleted: reactivate it and everything is as before.
      </Notice>
      <OrgActiveDialog open={open} onClose={() => setOpen(false)} organisation={organisation} onDone={onDone} />
    </>
  );
}

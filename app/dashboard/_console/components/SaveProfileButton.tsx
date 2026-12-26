"use client";

import { useState } from "react";
import { saveMyProfile } from "../lib/orgAdminApi";
import { invalidateResource } from "../lib/useResource";
import type { ProfileValues } from "./ProfileForm";

/** "Save changes" for the console profile pages: PATCH /api/users/me (name + phone only). */
export function SaveProfileButton({ values, dirty }: { values: ProfileValues | undefined; dirty: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="cpc-btn cpc-btn-primary"
        disabled={!dirty || busy || !values}
        title={error ?? undefined}
        onClick={async () => {
          if (!values) return;
          setBusy(true);
          setError(null);
          try {
            await saveMyProfile(values);
            invalidateResource("me");
          } catch (err) {
            setError(err instanceof Error ? err.message : "Couldn't save");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Saving…" : "Save changes"}
      </button>
      {error ? <span role="alert" style={{ color: "var(--cpc-red, #b42318)", fontSize: "0.85em" }}>{error}</span> : null}
    </>
  );
}

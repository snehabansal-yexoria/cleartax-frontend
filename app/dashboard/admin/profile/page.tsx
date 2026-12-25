"use client";

import { useMemo } from "react";
import ConsoleScope from "../_components/ConsoleScope";
import MfaSettings from "../../../components/MfaSettings";
import { PersonalDetailsFields, splitName, useFormState } from "../../_console/components/ProfileForm";
import { Card, Notice, PageHeader, Skeleton } from "../../_console/components/ui";
import { ProfilePhoto } from "../../_console/components/ProfilePhoto";
import { SaveProfileButton } from "../../_console/components/SaveProfileButton";
import { useCurrentUser } from "../../_console/lib/superAdminData";

export default function AdminProfilePage() {
  const me = useCurrentUser();
  const initial = useMemo(() => (me.data ? { ...splitName(me.data.fullName), email: me.data.email, phone: me.data.phoneNumber ?? "" } : undefined), [me.data]);
  const form = useFormState(initial);
  const name = [form.values?.firstName, form.values?.lastName].filter(Boolean).join(" ") || me.data?.email || "Admin";

  return (
    <ConsoleScope>
      <div
        style={{
          maxWidth: "78em",
          display: "flex",
          flexDirection: "column",
          gap: "1.45em",
        }}
      >
        <PageHeader
          title="My profile"
          subtitle="Your own details and sign-in security."
          actions={
            <>
              <button type="button" className="cpc-btn" disabled={!form.dirty} onClick={form.reset}>
                Discard
              </button>
              <SaveProfileButton values={form.values} dirty={form.dirty} />
            </>
          }
        />

        {me.error ? (
          <Notice tone="red" title="Couldn't load your profile">
            {me.error.message}
          </Notice>
        ) : null}

        <div className="cpc-profile-grid">
          <Card title="Personal details">
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "1.15em",
              }}
            >
              <div
                style={{
                  display: "flex",
                  gap: "1em",
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <ProfilePhoto name={name} />
              </div>
              {me.isLoading ? <Skeleton height="6em" /> : <PersonalDetailsFields idPrefix="ad" values={form.values} onChange={form.set} />}
            </div>
          </Card>

          {me.data?.email ? <MfaSettings email={me.data.email} /> : <Skeleton height="16em" />}
        </div>
      </div>
    </ConsoleScope>
  );
}

"use client";

import { useRef, useState } from "react";
import { ApiError, apiGet, apiPost } from "../lib/api";
import { invalidateResource, useResource } from "../lib/useResource";
import { Avatar } from "./ui";

const KEY = "me:avatar";
const MAX_BYTES = 5 * 1024 * 1024;

async function loadAvatar(): Promise<string | null> {
  try {
    const data = await apiGet<{ url: string | null }>("/api/users/me/avatar");
    return data?.url ?? null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** Presign, PUT the file to S3, then save the key on the user (users.avatar_key). */
async function uploadAvatar(file: File) {
  const presign = await apiPost<{ upload_url: string; avatar_key: string; content_type: string }>(
    "/api/users/me/avatar/presign",
    { filename: file.name },
    "Upload photo",
  );
  const put = await fetch(presign.upload_url, { method: "PUT", body: file, headers: { "Content-Type": presign.content_type } });
  if (!put.ok) throw new Error(`Photo upload failed (${put.status})`);
  await apiPost("/api/users/me/avatar", { avatar_key: presign.avatar_key }, "Save photo");
}

/** Large avatar (photo when set, initials otherwise) with Upload / Remove controls. */
export function ProfilePhoto({ name }: { name: string }) {
  const avatar = useResource(KEY, loadAvatar);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      invalidateResource(KEY);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't update your photo");
    } finally {
      setBusy(false);
    }
  }

  const url = avatar.data ?? null;
  return (
    <>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- presigned S3 URL, not optimisable
        <img src={url} alt="" className="cpc-avatar cpc-avatar-lg" style={{ objectFit: "cover" }} />
      ) : (
        <Avatar name={name} large />
      )}
      <button type="button" className="cpc-btn cpc-btn-sm" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Saving…" : url ? "Change photo" : "Upload photo"}
      </button>
      {url ? (
        <button type="button" className="cpc-btn cpc-btn-sm" disabled={busy} onClick={() => run(() => apiPost("/api/users/me/avatar", { avatar_key: "" }, "Remove photo"))}>
          Remove
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept=".png,.jpg,.jpeg,.webp"
        style={{ display: "none" }}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          if (file.size > MAX_BYTES) {
            setError("Photo must be 5 MB or smaller.");
            return;
          }
          void run(() => uploadAvatar(file));
        }}
      />
      {error ? (
        <span role="alert" className="cpc-small" style={{ color: "#b42318" }}>
          {error}
        </span>
      ) : null}
    </>
  );
}

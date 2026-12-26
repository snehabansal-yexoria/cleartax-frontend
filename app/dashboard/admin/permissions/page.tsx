"use client";

import { useEffect, useState } from "react";
import { PermissionsEditor } from "../../_console/components/PermissionsEditor";
import { myOrgId } from "../../_console/lib/masterDataApi";

/** Admin: edit what each role in their own organisation can use. */
export default function AdminPermissionsPage() {
  const [orgId, setOrgId] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    myOrgId()
      .then(setOrgId)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load your organisation"));
  }, []);
  if (error) return <p role="alert" className="p-6 text-sm text-red-700">{error}</p>;
  if (!orgId) return <p className="p-6 text-sm text-slate-500">Loading…</p>;
  return <PermissionsEditor orgId={orgId} />;
}

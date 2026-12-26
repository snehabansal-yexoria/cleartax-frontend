"use client";

/** Shown in place of a page the caller's role has no permission for. */
export function NoAccess({ permission }: { permission?: string | null }) {
  return (
    <div role="alert" className="mx-auto my-16 max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h2 className="text-lg font-semibold text-slate-900">You don&apos;t have access</h2>
      <p className="mt-2 text-sm text-slate-600">
        Your role doesn&apos;t include this screen. Ask your organisation admin if you need it.
      </p>
      {permission ? <p className="mt-3 text-xs text-slate-400">Permission: {permission}</p> : null}
    </div>
  );
}

"use client";

import { apiGet, apiPatch, apiPost, mapWithConcurrency } from "./api";
import { invalidateResource, useResource } from "./useResource";

/** One member of an organisation, from GET /api/orgs/{orgId}/users. */
export type OrgUser = {
  id: string;
  email: string;
  full_name: string | null;
  phone_number: string | null;
  role: string;
  role_id: number;
  status: "active" | "invited" | "disabled";
  invitation_id: string | null;
  invite_expires_at: string | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  sign_in_count: number;
  clients_count: number | null;
  assigned_accountant_name: string | null;
  reports_to: string | null;
  /** The owning organisation; false when it is suspended. Absent on older core APIs. */
  organisation_id?: string;
  organisation_is_active?: boolean;
};

export type UserAuthInfo = {
  phone: string | null;
  mfa_enabled: boolean | null;
  mfa_methods: string[];
  last_login: string | null;
  cognito_status: string | null;
};

export type AdminChangeRecord = {
  id: string;
  org_id: string;
  org_name: string | null;
  previous_admin_user_id: string | null;
  previous_admin_email: string | null;
  new_admin_email: string;
  previous_admin_action: "kept" | "deactivated" | "none";
  reason: string | null;
  changed_by: string | null;
  changed_by_name: string | null;
  created_at: string;
  /** false when the organisation is suspended. Absent on older core APIs. */
  organisation_is_active?: boolean;
};

const enc = encodeURIComponent;

export function useOrgUsers(orgId: string | null | undefined) {
  return useResource(orgId ? `org-users:${orgId}` : null, async () => {
    const data = await apiGet<{ items: OrgUser[] }>(`/api/orgs/${enc(orgId!)}/users`);
    return data.items ?? [];
  });
}

export function refreshOrgUsers(orgId: string) {
  invalidateResource(`org-users:${orgId}`);
}

export function updateOrgUser(orgId: string, userId: string, body: { role?: string; status?: "active" | "disabled"; reason?: string }) {
  return apiPatch<null>(`/api/orgs/${enc(orgId)}/users/${enc(userId)}`, body, body.status ? `User ${body.status}` : "Change role");
}

export function resendInvite(orgId: string, userId: string) {
  return apiPost<{ success: boolean; email: string }>(`/api/orgs/${enc(orgId)}/users/${enc(userId)}/resend-invite`, {}, "Resend invite");
}

export function cancelInvite(orgId: string, userId: string) {
  return apiPost<{ success: boolean; email: string }>(`/api/orgs/${enc(orgId)}/users/${enc(userId)}/cancel-invite`, {}, "Cancel invite");
}

export function resetMfa(orgId: string, userId: string, reason = "") {
  return apiPost<{ success: boolean }>(`/api/orgs/${enc(orgId)}/users/${enc(userId)}/mfa-reset`, { reason }, "Reset MFA");
}

export function getUserAuth(orgId: string, userId: string) {
  return apiGet<UserAuthInfo>(`/api/orgs/${enc(orgId)}/users/${enc(userId)}/auth`);
}

export function useUserAuth(orgId: string | null | undefined, userId: string | null | undefined) {
  return useResource(orgId && userId ? `user-auth:${orgId}:${userId}` : null, () => getUserAuth(orgId!, userId!));
}

export function recordAdminChange(
  orgId: string,
  body: { previous_admin_user_id?: string | null; new_admin_email: string; previous_admin_action: "kept" | "deactivated" | "none"; reason?: string },
) {
  return apiPost<AdminChangeRecord>(`/api/orgs/${enc(orgId)}/admin-changes`, body, "Change admin");
}

export function useAllAdminChanges() {
  return useResource("admin-changes:all", async () => {
    const data = await apiGet<{ items: AdminChangeRecord[] }>("/api/admin-changes");
    return data.items ?? [];
  });
}

export function updateOrganisation(orgId: string, body: Record<string, unknown>, action = "Edit organisation") {
  return apiPatch<Record<string, unknown>>(`/api/organizations/${enc(orgId)}`, body, action);
}

/** Presign, PUT the file to S3, then save the key on the organisation. */
export async function uploadOrgLogo(orgId: string, file: File) {
  const presign = await apiPost<{ upload_url: string; logo_key: string; content_type: string }>(
    `/api/organizations/${enc(orgId)}/logo/presign`,
    { filename: file.name },
    "Upload logo",
  );
  const put = await fetch(presign.upload_url, { method: "PUT", body: file, headers: { "Content-Type": presign.content_type } });
  if (!put.ok) throw new Error(`Logo upload failed (${put.status})`);
  await updateOrganisation(orgId, { logo_key: presign.logo_key }, "Save logo");
  return presign.logo_key;
}

/** Save the signed-in user's own name / phone (PATCH /api/users/me). */
export function saveMyProfile(values: { firstName: string; lastName: string; phone: string }) {
  const fullName = [values.firstName, values.lastName].map((s) => s.trim()).filter(Boolean).join(" ");
  return apiPatch<{ success: boolean }>("/api/users/me", { fullName, phoneNumber: values.phone }, "Save profile");
}

/**
 * Sign-in details (MFA, phone, last login) for many users at once, four
 * requests in flight. Failures (e.g. sample rows) are simply left out.
 */
export function useAuthForUsers(pairs: { orgId: string; userId: string }[]) {
  const key = pairs.length ? `user-auth-batch:${pairs.map((p) => `${p.orgId}/${p.userId}`).sort().join(",")}` : null;
  return useResource(key, async () => {
    const out: Record<string, UserAuthInfo> = {};
    await mapWithConcurrency(pairs, 4, async ({ orgId, userId }) => {
      try {
        out[userId] = await getUserAuth(orgId, userId);
      } catch {
        // leave missing
      }
    });
    return out;
  });
}

/** Console role labels ↔ roles.role_name. */
export const ROLE_TO_API: Record<string, string> = {
  Admin: "admin",
  "Relationship manager": "regional_manager",
  Accountant: "accountant",
  Client: "client",
};

export function roleLabel(role: string): "Admin" | "Relationship manager" | "Accountant" | "Client" {
  switch (role) {
    case "admin":
    case "super_admin":
      return "Admin";
    case "regional_manager":
      return "Relationship manager";
    case "accountant":
      return "Accountant";
    default:
      return "Client";
  }
}

export function accountLabel(status: OrgUser["status"]): "Active" | "Invited" | "Disabled" {
  return status === "disabled" ? "Disabled" : status === "invited" ? "Invited" : "Active";
}

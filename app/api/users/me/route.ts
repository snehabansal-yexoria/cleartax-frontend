import { NextResponse } from "next/server";
import { normalizeRoleName } from "@/src/lib/roleNames";
import {
  findDirectoryUserByIdentity,
  type DirectoryUser,
  type VerifiedTokenLike,
} from "@/src/lib/userDirectory";
import { verifyToken } from "@/src/lib/verifyToken";
import { pool } from "@/src/lib/db";
import { findCognitoUsername } from "@/src/lib/cognitoAdmin";
import { accessBlockCodeFromBody, accessBlockedResponse } from "@/src/lib/accessBlock";
import { enforceAccess } from "@/src/lib/accessStatus";
import {
  CognitoIdentityProviderClient,
  AdminUpdateUserAttributesCommand,
} from "@aws-sdk/client-cognito-identity-provider";

const appAccessKeyId = process.env.APP_ACCESS_KEY_ID;
const appSecretAccessKey = process.env.APP_SECRET_ACCESS_KEY;
const cognitoUserPoolId = process.env.COGNITO_USER_POOL_ID;

const cognitoClient = new CognitoIdentityProviderClient({
  region: process.env.APP_REGION || process.env.AWS_REGION || "ap-southeast-2",
  ...(appAccessKeyId && appSecretAccessKey
    ? {
        credentials: {
          accessKeyId: appAccessKeyId,
          secretAccessKey: appSecretAccessKey,
        },
      }
    : {}),
});

function getBackendUrl() {
  const base =
    process.env.CORE_API_BASE_URL || process.env.NEXT_PUBLIC_CORE_API_BASE_URL;
  if (!base) throw new Error("CORE_API_BASE_URL is not configured");
  return base.replace(/\/+$/, "");
}

export async function GET(req: Request) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) {
      return NextResponse.json({ error: "No token" }, { status: 401 });
    }

    const token = authHeader.split(" ")[1] || "";

    // Every dashboard page loads this, so it doubles as the "is this user's
    // organisation suspended / account disabled?" check. It runs alongside the
    // upstream call rather than before it, to keep the page load as fast as it
    // was; the email comes only from a verified token.
    const accessCheck = (async () => {
      const verified = token ? ((await verifyToken(token)) as VerifiedTokenLike | null) : null;
      return verified?.email ? enforceAccess(verified.email, { token }) : null;
    })().catch(() => null);

    const upstream = await fetch(`${getBackendUrl()}/users/me`, {
      headers: {
        Authorization: authHeader,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    const body = await upstream.text();
    const data = body ? JSON.parse(body) : null;

    const blocked = await accessCheck;
    if (blocked) return blocked;

    if (!upstream.ok) {
      const blockCode = accessBlockCodeFromBody(upstream.status, data);
      if (blockCode) return accessBlockedResponse(blockCode);
      return NextResponse.json(data ?? { error: upstream.statusText }, {
        status: upstream.status,
      });
    }

    // Directory enrichment fills gaps in older backends (no role name, no
    // full name, no phone_number field). It costs a token verification plus a
    // direct DB round-trip on every call — and this route runs on every page
    // load — so it is skipped once the backend already sends all three.
    const needsDirectory =
      !(data?.role_name || data?.role) ||
      !(data?.full_name || data?.fullName) ||
      !(data && "phone_number" in data);

    const decoded =
      token && needsDirectory
        ? ((await verifyToken(token)) as VerifiedTokenLike | null)
        : null;

    // Best-effort. If the direct DB lookup fails (e.g. the DB isn't reachable
    // from this host), degrade to the backend's data instead of failing the
    // whole request.
    let directoryUser: DirectoryUser | null = null;
    if (needsDirectory) {
      try {
        directoryUser = await findDirectoryUserByIdentity({
          id: decoded?.sub || data?.id,
          email: decoded?.email || data?.email,
        });
      } catch (dirErr) {
        console.error(
          "Directory lookup failed; using backend data only:",
          dirErr,
        );
      }
    }
    const role = normalizeRoleName(
      data.role_name || data.role || directoryUser?.role,
    );

    // Go backend returns snake_case; normalize to the camelCase shape the
    // frontend already consumes (see dashboard/layout.tsx, LoginComponent).
    return NextResponse.json({
      id: data.id || directoryUser?.id || decoded?.sub || "",
      email: data.email || directoryUser?.email || decoded?.email || "",
      fullName:
        data.full_name ||
        data.fullName ||
        directoryUser?.fullName ||
        decoded?.name ||
        "",
      role,
      roleId: data.role_id ?? directoryUser?.roleId ?? null,
      orgId: data.org_id || data.orgId || directoryUser?.orgId || "",
      orgName: data.org_name || data.orgName || directoryUser?.orgName || "",
      status: data.status || directoryUser?.status || "",
      phoneNumber:
        data.phone_number ||
        data.phone ||
        data.phoneNumber ||
        directoryUser?.phoneNumber ||
        "",
      // Go /users/me already returns these; the client profile shows the
      // assigned accountant from them instead of a hardcoded name.
      assignedAccountantId: data.assigned_accountant_id || "",
      assignedAccountantName: data.assigned_accountant_name || "",
      assignedAccountantEmail: data.assigned_accountant_email || "",
    });
  } catch (error) {
    console.error("Proxy /users/me error:", error);
    return NextResponse.json(
      { error: "Failed to fetch current user" },
      { status: 500 },
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) {
      return NextResponse.json({ error: "No token" }, { status: 401 });
    }

    const token = authHeader.split(" ")[1] || "";
    const decoded = token
      ? ((await verifyToken(token)) as VerifiedTokenLike | null)
      : null;

    if (!decoded || (!decoded.sub && !decoded.email)) {
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 },
      );
    }

    // Writes go to Cognito and Postgres directly: refuse a suspended
    // organisation's users and disabled accounts before touching either.
    const blocked = await enforceAccess(decoded.email, { token });
    if (blocked) return blocked;

    // 1. Fetch current user from Go backend to get the exact database user ID
    const meRes = await fetch(`${getBackendUrl()}/users/me`, {
      headers: {
        Authorization: authHeader,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    let userId = "";
    if (meRes.ok) {
      const meBody = await meRes.text();
      const meData = meBody ? JSON.parse(meBody) : null;
      userId = meData?.id || "";
    }

    // Fallback: search by email/sub in local database directory
    if (!userId) {
      const directoryUser = await findDirectoryUserByIdentity({
        id: decoded.sub,
        email: decoded.email,
      });
      userId = directoryUser?.id || "";
    }

    if (!userId) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const { phoneNumber, fullName } = body;

    let responseData: Record<string, string | undefined> | null = null;

    // Cognito phone number update if phoneNumber is specified
    if (phoneNumber !== undefined) {
      const sanitizedPhone = String(phoneNumber).trim().replace(/[^\d+]/g, "");

      if (sanitizedPhone) {
        if (!sanitizedPhone.startsWith("+")) {
          return NextResponse.json(
            { error: "Phone number must start with '+' and include country code (e.g. +61491570156 or +919876543210)." },
            { status: 400 }
          );
        }

        try {
          await cognitoClient.send(
            new AdminUpdateUserAttributesCommand({
              UserPoolId: cognitoUserPoolId,
              // Invitees get random Cognito usernames; resolve by email.
              Username:
                (await findCognitoUsername(decoded.email || "").catch(() => null)) ||
                decoded.email,
              UserAttributes: [
                { Name: "phone_number", Value: sanitizedPhone },
              ],
            })
          );
        } catch (cognitoErr: unknown) {
          console.error("Cognito phone number update error:", cognitoErr);
          return NextResponse.json(
            {
              error:
                (cognitoErr instanceof Error && cognitoErr.message) ||
                "Failed to update phone number in Cognito.",
            },
            { status: 400 }
          );
        }
      }
    }

    // Call Go backend PATCH /users/{id} to update in Cognito/backend database ONLY if fullName is provided
    if (fullName !== undefined) {
      const updateBody = {
        full_name: fullName
      };

      const res = await fetch(
        `${getBackendUrl()}/users/${encodeURIComponent(userId)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(updateBody),
          cache: "no-store",
        },
      );

      const responseText = await res.text();
      responseData = responseText ? JSON.parse(responseText) : null;

      if (!res.ok) {
        const blockCode = accessBlockCodeFromBody(res.status, responseData);
        if (blockCode) return accessBlockedResponse(blockCode);
        return NextResponse.json(
          responseData ?? { error: res.statusText },
          { status: res.status },
        );
      }
    }

    // 4. Sync the updated full_name with local Postgres database to avoid inconsistencies
    if (fullName) {
      await pool
        .query(
          `UPDATE users
         SET full_name = $1
         WHERE id = $2 OR lower(email) = $3`,
          [fullName, userId, (decoded.email || "").toLowerCase()],
        )
        .catch((err) => {
          console.error("Failed to sync updated full name to PG db:", err);
        });
    }

    // Sync the updated phone_number with local Postgres database
    if (phoneNumber !== undefined) {
      const sanitizedPhone = String(phoneNumber).trim().replace(/[^\d+]/g, "");
      await pool
        .query(
          `UPDATE users
         SET phone_number = $1
         WHERE id = $2 OR lower(email) = $3`,
          [sanitizedPhone, userId, (decoded.email || "").toLowerCase()],
        )
        .catch((err) => {
          console.error("Failed to sync updated phone number to PG db:", err);
        });
    }

    return NextResponse.json({
      success: true,
      user: {
        id: responseData?.id || userId,
        email: responseData?.email || decoded.email || "",
        fullName: responseData?.full_name || responseData?.fullName || fullName || "",
        phoneNumber: phoneNumber !== undefined ? String(phoneNumber).trim().replace(/[^\d+]/g, "") : (responseData?.phone_number || responseData?.phone || responseData?.phoneNumber || ""),
      },
    });
  } catch (error) {
    console.error("Proxy PATCH /users/me error:", error);
    return NextResponse.json(
      { error: "Failed to update user profile" },
      { status: 500 },
    );
  }
}


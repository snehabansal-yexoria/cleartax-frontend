import { randomBytes } from "crypto";
import {
  AdminGetUserCommand,
  AdminSetUserMFAPreferenceCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";

// Same credentials as src/lib/invitations.ts (APP_ACCESS_KEY_ID /
// APP_SECRET_ACCESS_KEY, APP_REGION). Needs cognito-idp:ListUsers,
// AdminGetUser, AdminSetUserPassword, AdminSetUserMFAPreference on the pool.
const appAccessKeyId = process.env.APP_ACCESS_KEY_ID;
const appSecretAccessKey = process.env.APP_SECRET_ACCESS_KEY;

const client = new CognitoIdentityProviderClient({
  region: process.env.APP_REGION || process.env.AWS_REGION,
  ...(appAccessKeyId && appSecretAccessKey
    ? { credentials: { accessKeyId: appAccessKeyId, secretAccessKey: appSecretAccessKey } }
    : {}),
});

const poolId = () => process.env.COGNITO_USER_POOL_ID;

/** Cognito usernames are random (see generateCognitoUsername), so look up by email. */
export async function findCognitoUsername(email: string): Promise<string | null> {
  const safe = email.trim().toLowerCase().replace(/"/g, "");
  const res = await client.send(
    new ListUsersCommand({ UserPoolId: poolId(), Filter: `email = "${safe}"`, Limit: 1 }),
  );
  return res.Users?.[0]?.Username ?? null;
}

export type CognitoAuthInfo = {
  found: boolean;
  phone: string | null;
  mfaEnabled: boolean;
  mfaMethods: string[];
  cognitoStatus: string | null;
};

export async function getCognitoAuthInfo(email: string): Promise<CognitoAuthInfo> {
  const username = await findCognitoUsername(email);
  if (!username) return { found: false, phone: null, mfaEnabled: false, mfaMethods: [], cognitoStatus: null };
  const user = await client.send(new AdminGetUserCommand({ UserPoolId: poolId(), Username: username }));
  const phone = user.UserAttributes?.find((a) => a.Name === "phone_number")?.Value ?? null;
  const methods = user.UserMFASettingList ?? [];
  return {
    found: true,
    phone,
    mfaEnabled: methods.length > 0,
    mfaMethods: methods,
    cognitoStatus: user.UserStatus ?? null,
  };
}

/** Turn off SMS + TOTP MFA so the user re-enrols at next sign-in. */
export async function resetCognitoMfa(email: string): Promise<boolean> {
  const username = await findCognitoUsername(email);
  if (!username) return false;
  await client.send(
    new AdminSetUserMFAPreferenceCommand({
      UserPoolId: poolId(),
      Username: username,
      SMSMfaSettings: { Enabled: false, PreferredMfa: false },
      SoftwareTokenMfaSettings: { Enabled: false, PreferredMfa: false },
    }),
  );
  return true;
}

/**
 * Issue a fresh temporary password for an invitee who has not set one yet
 * (Cognito status FORCE_CHANGE_PASSWORD). Returns null when the user already
 * set a password — re-inviting them would lock them out.
 */
export async function reissueTemporaryPassword(email: string): Promise<string | null> {
  const username = await findCognitoUsername(email);
  if (!username) return null;
  const user = await client.send(new AdminGetUserCommand({ UserPoolId: poolId(), Username: username }));
  if (user.UserStatus !== "FORCE_CHANGE_PASSWORD") return null;
  const temp = `${randomBytes(6).toString("base64url")}A1!`;
  await client.send(
    new AdminSetUserPasswordCommand({ UserPoolId: poolId(), Username: username, Password: temp, Permanent: false }),
  );
  return temp;
}

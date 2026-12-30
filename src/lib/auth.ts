import {
  ConfirmForgotPasswordCommand,
  ForgotPasswordCommand,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
  RevokeTokenCommand,
  type AuthenticationResultType,
  type ChallengeNameType,
  type InitiateAuthCommandOutput,
  type RespondToAuthChallengeCommandOutput,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  CognitoUser,
  CognitoUserAttribute,
  CognitoUserSession,
  CognitoIdToken,
  CognitoAccessToken,
  CognitoRefreshToken,
} from "amazon-cognito-identity-js";
import { userPool, cognitoIdp, clientId } from "./cognito";
import { failureReasonFromCognitoError, reportAuthEvent } from "./authEvents";
import {
  AccessBlockedError,
  checkAccessStatus,
  isAccessBlockCode,
  type AccessBlockCode,
} from "./accessGuard";
import { logout } from "./logout";

// The login flow is driven directly through the AWS SDK rather than
// amazon-cognito-identity-js because that library cannot handle the EMAIL_OTP
// challenge (it has no awareness of it at any version). Once authentication
// completes we bridge the tokens back into amazon-cognito-identity-js's cache
// (see bridgeSession) so session.ts and mfa.ts keep working unchanged.

export type LoginResult =
  | { type: "SUCCESS"; idToken: string; accessToken: string }
  | { type: "EMAIL_OTP_REQUIRED"; session: string; username: string }
  | { type: "TOTP_REQUIRED"; session: string; username: string }
  | { type: "SELECT_MFA"; session: string; username: string }
  | {
    type: "NEW_PASSWORD_REQUIRED";
    session: string;
    username: string;
    userAttributes: Record<string, string>;
  };

// Populate amazon-cognito-identity-js's localStorage cache so getCurrentUser()
// / getSession() resolve to this user afterwards. setSignInUserSession calls
// cacheTokens() internally; RefreshToken must be present or silent refresh
// later breaks.
function bridgeSession(username: string, r: AuthenticationResultType) {
  const session = new CognitoUserSession({
    IdToken: new CognitoIdToken({ IdToken: r.IdToken ?? "" }),
    AccessToken: new CognitoAccessToken({ AccessToken: r.AccessToken ?? "" }),
    RefreshToken: new CognitoRefreshToken({ RefreshToken: r.RefreshToken ?? "" }),
  });

  const user = new CognitoUser({ Username: username, Pool: userPool });
  user.setSignInUserSession(session);
}

// Throw away tokens Cognito just issued to a user we are not letting in: clear
// any local session/cookies, and revoke the refresh token (best effort) so the
// tokens cannot be refreshed from anywhere.
function discardTokens(r: AuthenticationResultType) {
  try {
    logout();
  } catch {
    // nothing stored yet for this user; the revoke below still runs
  }
  if (r.RefreshToken) {
    void cognitoIdp
      .send(new RevokeTokenCommand({ ClientId: clientId, Token: r.RefreshToken }))
      .catch(() => undefined);
  }
}

// Cognito accepted the credentials; now ask our API whether this user's
// organisation is suspended or their account disabled. Runs BEFORE the session
// is bridged into local storage, so a blocked user never holds a session or an
// idToken cookie. A failed status check (network, 5xx, route not deployed)
// fails open — every API still refuses a blocked user server-side.
async function blockedCodeFor(r: AuthenticationResultType): Promise<AccessBlockCode | null> {
  if (!r.IdToken) return null;
  const access = await checkAccessStatus(r.IdToken);
  return isAccessBlockCode(access.status) ? access.status : null;
}

// Translate an InitiateAuth / RespondToAuthChallenge response into the typed
// step the UI handles. Challenges can chain (e.g. SELECT_MFA_TYPE -> EMAIL_OTP)
// so every responder funnels back through here — which makes this the single
// place a completed sign-in (password or MFA) is checked for an access block.
async function mapAuthResponse(
  res: InitiateAuthCommandOutput | RespondToAuthChallengeCommandOutput,
  username: string,
): Promise<LoginResult> {
  if (res.AuthenticationResult) {
    const blocked = await blockedCodeFor(res.AuthenticationResult);
    if (blocked) {
      reportAuthEvent({ event_type: "login.failed", email: username, failure_reason: blocked });
      discardTokens(res.AuthenticationResult);
      throw new AccessBlockedError(blocked);
    }

    bridgeSession(username, res.AuthenticationResult);
    return {
      type: "SUCCESS",
      idToken: res.AuthenticationResult.IdToken ?? "",
      accessToken: res.AuthenticationResult.AccessToken ?? "",
    };
  }

  const session = res.Session ?? "";

  switch (res.ChallengeName) {
    case "EMAIL_OTP":
      return { type: "EMAIL_OTP_REQUIRED", session, username };
    case "SOFTWARE_TOKEN_MFA":
      return { type: "TOTP_REQUIRED", session, username };
    case "SELECT_MFA_TYPE":
      return { type: "SELECT_MFA", session, username };
    case "NEW_PASSWORD_REQUIRED": {
      let userAttributes: Record<string, string> = {};
      const raw = res.ChallengeParameters?.userAttributes;
      if (raw) {
        try {
          userAttributes = JSON.parse(raw);
        } catch {
          userAttributes = {};
        }
      }
      delete userAttributes.email;
      delete userAttributes.email_verified;
      delete userAttributes.phone_number_verified;
      delete userAttributes.sub;
      return { type: "NEW_PASSWORD_REQUIRED", session, username, userAttributes };
    }
    default:
      throw new Error(
        `Unsupported sign-in challenge: ${res.ChallengeName ?? "unknown"}`,
      );
  }
}

export async function login(
  email: string,
  password: string,
): Promise<LoginResult> {
  let res: InitiateAuthCommandOutput;
  try {
    res = await cognitoIdp.send(
      new InitiateAuthCommand({
        AuthFlow: "USER_PASSWORD_AUTH",
        ClientId: clientId,
        AuthParameters: { USERNAME: email, PASSWORD: password },
      }),
    );
  } catch (error) {
    const reason = failureReasonFromCognitoError(error, "password");
    reportAuthEvent({ event_type: "login.failed", email, failure_reason: reason });
    // Cognito's "User is disabled." gets the same message as a disabled account.
    if (reason === "account_disabled") throw new AccessBlockedError("account_disabled");
    throw error;
  }

  const result = await mapAuthResponse(res, email);
  if (result.type === "SUCCESS") reportAuthEvent({ event_type: "login.success", email });
  return result;
}

async function respondToChallenge(
  challengeName: ChallengeNameType,
  session: string,
  username: string,
  responses: Record<string, string>,
): Promise<LoginResult> {
  let res: RespondToAuthChallengeCommandOutput;
  try {
    res = await cognitoIdp.send(
      new RespondToAuthChallengeCommand({
        ClientId: clientId,
        ChallengeName: challengeName,
        Session: session,
        ChallengeResponses: { USERNAME: username, ...responses },
      }),
    );
  } catch (error) {
    const reason = failureReasonFromCognitoError(error, "mfa");
    reportAuthEvent({ event_type: "login.failed", email: username, failure_reason: reason });
    if (reason === "account_disabled") throw new AccessBlockedError("account_disabled");
    throw error;
  }

  const result = await mapAuthResponse(res, username);
  if (result.type === "SUCCESS") reportAuthEvent({ event_type: "login.success", email: username });
  return result;
}

// Complete a login paused on the email-OTP challenge.
export function respondEmailOtp(
  session: string,
  username: string,
  code: string,
) {
  return respondToChallenge("EMAIL_OTP", session, username, {
    EMAIL_OTP_CODE: code,
  });
}

// Complete a login paused on the TOTP (authenticator app) challenge.
export function respondTotp(session: string, username: string, code: string) {
  return respondToChallenge("SOFTWARE_TOKEN_MFA", session, username, {
    SOFTWARE_TOKEN_MFA_CODE: code,
  });
}

// Answer a SELECT_MFA_TYPE challenge (a user with both email + TOTP enabled);
// returns the follow-on EMAIL_OTP / SOFTWARE_TOKEN_MFA challenge.
export function selectMfa(
  session: string,
  username: string,
  answer: "EMAIL_OTP" | "SOFTWARE_TOKEN_MFA",
) {
  return respondToChallenge("SELECT_MFA_TYPE", session, username, {
    ANSWER: answer,
  });
}

export async function completeNewPassword(
  session: string,
  username: string,
  newPassword: string,
  attributes: Record<string, string>,
): Promise<{ idToken: string }> {
  const responses: Record<string, string> = { NEW_PASSWORD: newPassword };
  for (const [name, value] of Object.entries(attributes)) {
    responses[`userAttributes.${name}`] = value;
  }

  const res = await cognitoIdp.send(
    new RespondToAuthChallengeCommand({
      ClientId: clientId,
      ChallengeName: "NEW_PASSWORD_REQUIRED",
      Session: session,
      ChallengeResponses: { USERNAME: username, ...responses },
    }),
  );

  reportAuthEvent({ event_type: "password.set", email: username });

  // The password is set either way, but a blocked user gets no token back, so
  // the caller cannot accept the invitation (/api/invitations/accept) for a
  // suspended organisation; it shows the AccessBlockedError message instead.
  if (res.AuthenticationResult) {
    const blocked = await blockedCodeFor(res.AuthenticationResult);
    if (blocked) {
      discardTokens(res.AuthenticationResult);
      throw new AccessBlockedError(blocked);
    }
  }

  // The existing UX asks the user to log in again afterwards, so we only need
  // the id token (if any) for the best-effort invitation acceptance.
  return { idToken: res.AuthenticationResult?.IdToken ?? "" };
}

// Start a self-service password reset for an already-active user. Cognito emails
// a confirmation code (the message is configured on the user pool's verification
// template). Like login, this uses the public client id with no SecretHash
// because the app client has no secret. Throws InvalidParameterException for
// users still in FORCE_CHANGE_PASSWORD (invited but never activated).
export async function requestPasswordReset(email: string): Promise<void> {
  await cognitoIdp.send(
    new ForgotPasswordCommand({ ClientId: clientId, Username: email }),
  );
}

// Finish the reset by exchanging the emailed code for a new password. Cognito
// enforces the pool's password policy here (InvalidPasswordException) and the
// code's validity (CodeMismatchException / ExpiredCodeException).
export async function confirmPasswordReset(
  email: string,
  code: string,
  newPassword: string,
): Promise<void> {
  await cognitoIdp.send(
    new ConfirmForgotPasswordCommand({
      ClientId: clientId,
      Username: email,
      ConfirmationCode: code,
      Password: newPassword,
    }),
  );
}

export function signUp(params: {
  email: string;
  password: string;
  fullName: string;
  role: string;
  tenantCode?: string;
}) {
  const attributes = [
    new CognitoUserAttribute({
      Name: "email",
      Value: params.email,
    }),
    new CognitoUserAttribute({
      Name: "name",
      Value: params.fullName,
    }),
    new CognitoUserAttribute({
      Name: "custom:role",
      Value: params.role,
    }),
  ];

  const tenantCode = String(params.tenantCode || "").trim().toUpperCase();

  if (tenantCode) {
    attributes.push(
      new CognitoUserAttribute({
        Name: "custom:tenant_code",
        Value: tenantCode,
      }),
    );
  }

  return new Promise((resolve, reject) => {
    userPool.signUp(params.email, params.password, attributes, [], (err, result) => {
      if (err) {
        reject(err);
        return;
      }

      resolve(result);
    });
  });
}
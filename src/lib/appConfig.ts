// Public origin the app is served from. Used to build links embedded in emails
// (invite link, welcome email). No trailing slash — links are built as
// `${APP_BASE_URL}/path`.
export const APP_BASE_URL = "https://app.yexoria.com";

// Controls whether the invite UIs render the raw invite link + backup temporary
// password to the admin. Hidden for now (the invitee receives them by email).
// Flip to `true` to re-expose those sections; all the logic stays wired up.
export const SHOW_INVITE_CREDENTIALS: boolean = false;

// Trial lock for buddy-mode (app.yexoria.com): hides "Forgot password?" and
// client invites, which the Yexoria team handles for trial accounts, and
// blocks client invites in /api/invite-user. Flip to `false` to bring both back.
export const TRIAL_LOCKS: boolean = true;
export const TRIAL_FORGOT_NOTE = "Forgot your password? Contact the Yexoria team.";
export const TRIAL_INVITE_NOTE = "Adding clients is managed by the Yexoria team during your trial.";

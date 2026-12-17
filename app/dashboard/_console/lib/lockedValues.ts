/**
 * Data-settings values the app's code depends on. Changing or deleting one
 * could break calculations and reports, so nobody can edit them in the admin
 * panel: only the IT team can, in code. Until the data-settings API returns a
 * `locked` flag per value, this list decides which values are locked.
 */
const LOCKED_SUB_CATEGORIES = new Set(["Council rates", "Body corporate", "Water rates", "Repairs"]);
const LOCKED_ACCOUNT_CODES = new Set(["4000", "4010", "6110", "6140", "6180", "6230"]);

export const LOCKED_MESSAGE =
  "This value is locked because the app's logic depends on it. Ask your super admin or IT team to change it.";

/** `listId` is the list's id; `nameOrCode` is the value's name, or for account codes its code ("4000" or "4000 · Gross rent"). */
export function isLockedValue(listId: string, nameOrCode: string) {
  if (listId === "sub-categories") return LOCKED_SUB_CATEGORIES.has(nameOrCode);
  if (listId === "account-codes") return LOCKED_ACCOUNT_CODES.has(nameOrCode.split(" ")[0]);
  return false;
}

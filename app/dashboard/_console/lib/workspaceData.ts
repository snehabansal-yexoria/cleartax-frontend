/**
 * Sample data for the super admin's organisation workspace and the
 * platform audit log. None of these have backend endpoints yet, so the
 * screens show this data (switched off with SHOW_SAMPLE_DATA).
 */
import { SHOW_SAMPLE_DATA, seededRandom } from "./sampleData";

export { SHOW_SAMPLE_DATA };

/* ------------------------------------------------------------- users */

export type WsRole = "Admin" | "Relationship manager" | "Accountant" | "Client";
export type WsAccount = "Active" | "Invited" | "Disabled";
export type WsUser = {
  id: string;
  name: string;
  email: string;
  role: WsRole;
  account: WsAccount;
  lastSignIn: string;
  created: string;
  clients?: number;
  reportsTo?: string;
  sample: boolean;
};

const SAMPLE_PEOPLE: [string, string, WsRole, WsAccount, string, string, number?][] = [
  ["Rahul Mehta", "rahul", "Relationship manager", "Active", "Today, 9:40 am", "14 Feb 2024"],
  ["Emma Clarke", "emma", "Relationship manager", "Active", "Yesterday, 4:12 pm", "3 Mar 2024"],
  ["Daniel Wu", "daniel", "Relationship manager", "Active", "Today, 8:55 am", "3 Mar 2024"],
  ["Akash Sharma", "akash", "Accountant", "Active", "Today, 9:12 am", "5 Mar 2024", 11],
  ["Aisha Khan", "aisha", "Accountant", "Active", "Today, 8:47 am", "5 Mar 2024", 10],
  ["Satnam Singh", "satnam", "Accountant", "Active", "Today, 10:05 am", "5 Mar 2024", 9],
  ["Priya Rajan", "priya.r", "Accountant", "Active", "Today, 8:30 am", "2 Apr 2024", 8],
  ["Michael Chen", "michael", "Accountant", "Active", "12 Oct, 4:18 pm", "20 Jun 2024", 5],
  ["Nina Wong", "nina", "Accountant", "Invited", "Never", "2 Oct 2026", 0],
  ["Liam O’Connor", "liam", "Accountant", "Disabled", "2 Sept, 3:44 pm", "11 Jan 2025", 0],
  ["Sneha Bansal", "sneha", "Client", "Active", "Today, 7:58 am", "1 Apr 2024"],
  ["Grace Thompson", "grace", "Client", "Active", "Today, 11:02 am", "6 May 2024"],
  ["Raj Patel", "raj", "Client", "Active", "Yesterday, 8:15 pm", "6 May 2024"],
  ["Zoe Adams", "zoe", "Client", "Invited", "Never", "9 Oct 2026"],
  ["Ben Carter", "ben", "Client", "Disabled", "1 Aug, 10:20 am", "9 May 2024"],
];

/** Sample people for an organisation, with emails on the organisation's domain. */
export function sampleUsers(orgEmail: string | null | undefined): WsUser[] {
  if (!SHOW_SAMPLE_DATA) return [];
  const domain = (orgEmail?.split("@")[1] || "example.com.au").toLowerCase();
  return SAMPLE_PEOPLE.map(([name, local, role, account, lastSignIn, created, clients]) => ({
    id: `sample-user-${local}`,
    name,
    email: role === "Client" ? `${local}@email.com` : `${local}@${domain}`,
    role,
    account,
    lastSignIn,
    created,
    clients,
    reportsTo: role === "Accountant" ? ["Rahul Mehta", "Emma Clarke", "Daniel Wu"][name.length % 3] : undefined,
    sample: true,
  }));
}

/* ------------------------------------------- data settings & values */

export type ListId =
  | "categories"
  | "sub-categories"
  | "account-codes"
  | "property-types"
  | "property-statuses"
  | "entity-types"
  | "document-types"
  | "modes";

export type ListValue = {
  id: string;
  name: string;
  /** Account codes only. */
  code?: string;
  /** Transaction categories only: Revenue, Expense or Capital. */
  type?: string;
  /** Sub-categories only: the category it sits under. */
  parent?: string;
  used: number;
  /** null for a built-in value nobody has changed. */
  changedAt: string | null;
  changedBy: string;
};

export type OrgList = {
  id: ListId;
  name: string;
  noun: string;
  add: boolean;
  edit: boolean;
  del: boolean;
  values: ListValue[];
};

export const CATEGORY_TYPES = ["Revenue", "Expense", "Capital"];

type Seed = { id: ListId; name: string; noun: string; add: boolean; edit: boolean; del: boolean; rows: [string, number, string?][] };

const LIST_SEEDS: Seed[] = [
  {
    id: "categories",
    name: "Transaction categories",
    noun: "category",
    add: true,
    edit: true,
    del: false,
    rows: [
      ["Rental income", 1842, "Revenue"],
      ["Other income", 214, "Revenue"],
      ["Interest / loan repayments", 512, "Expense"],
      ["Maintenance", 684, "Expense"],
      ["Management fees", 312, "Expense"],
      ["Rates & strata", 602, "Expense"],
      ["Insurance", 96, "Expense"],
      ["Other expenses", 187, "Expense"],
      ["Land tax", 0, "Expense"],
    ],
  },
  {
    id: "sub-categories",
    name: "Sub-categories",
    noun: "sub-category",
    add: true,
    edit: true,
    del: true,
    rows: [
      ["Repairs", 402, "Maintenance"],
      ["Gardening", 0, "Maintenance"],
      ["Pest control", 61, "Maintenance"],
      ["Council rates", 284, "Rates & strata"],
      ["Body corporate", 318, "Rates & strata"],
      ["Water rates", 211, "Rates & strata"],
      ["Landlord insurance", 74, "Insurance"],
      ["Letting fees", 58, "Management fees"],
    ],
  },
  {
    id: "account-codes",
    name: "Account codes",
    noun: "account code",
    add: true,
    edit: false,
    del: false,
    rows: [
      ["Gross rent", 1790, "4000"],
      ["Other rental income", 214, "4010"],
      ["Body corporate fees", 318, "6110"],
      ["Council rates", 284, "6140"],
      ["Interest on loans", 512, "6180"],
      ["Repairs & maintenance", 684, "6230"],
      ["Travel to inspect property", 12, "6260"],
      ["Land tax", 0, "6420"],
    ],
  },
  { id: "property-types", name: "Property types", noun: "property type", add: false, edit: false, del: false, rows: [["House", 92], ["Apartment", 71], ["Townhouse", 38], ["Commercial", 17]] },
  {
    id: "property-statuses",
    name: "Property statuses",
    noun: "property status",
    add: true,
    edit: true,
    del: false,
    rows: [["Rented", 141], ["Vacant", 19], ["Available for rent", 12], ["Self occupied", 23], ["Listed for sale", 9], ["Under renovation", 14]],
  },
  { id: "entity-types", name: "Entity types", noun: "entity type", add: false, edit: false, del: false, rows: [["Individual", 48], ["Trust", 39], ["Company", 22], ["SMSF", 18], ["Partnership", 11], ["Joint", 5]] },
  {
    id: "document-types",
    name: "Document types",
    noun: "document type",
    add: true,
    edit: true,
    del: true,
    rows: [["Bank statement", 512], ["Invoice", 301], ["Rates notice", 122], ["Lease agreement", 84], ["Insurance policy", 49], ["Depreciation schedule", 26]],
  },
  { id: "modes", name: "Modes of transaction", noun: "mode", add: true, edit: true, del: true, rows: [["Bank transfer", 3204], ["Direct debit", 942], ["Card", 488], ["Cash", 61], ["Cheque", 12]] },
];

/**
 * The lists one organisation uses, with when its admin last changed each value.
 * Sample data until a per-organisation data-settings API exists: counts and
 * change dates vary by organisation but stay the same between visits.
 */
export function orgLists(orgId: string, adminName: string | null | undefined, now = new Date()): OrgList[] {
  if (!SHOW_SAMPLE_DATA) return [];
  const random = seededRandom(`lists:${orgId}`);
  const editor = adminName || "Organisation admin";
  const scale = 0.4 + random() * 1.2;
  return LIST_SEEDS.map((seed) => ({
    id: seed.id,
    name: seed.name,
    noun: seed.noun,
    add: seed.add,
    edit: seed.edit,
    del: seed.del,
    values: seed.rows.map(([name, used, extra], index) => {
      const daysAgo = Math.round(random() * 420);
      const changedAt = new Date(now.getTime() - daysAgo * 86_400_000);
      changedAt.setHours(9 + Math.floor(random() * 8), Math.floor(random() * 60), 0, 0);
      return {
        id: `${seed.id}-${index}`,
        name,
        code: seed.id === "account-codes" ? extra : undefined,
        type: seed.id === "categories" ? extra : undefined,
        parent: seed.id === "sub-categories" ? extra : undefined,
        used: Math.round(used * scale),
        changedAt: changedAt.toISOString(),
        changedBy: editor,
      };
    }),
  }));
}

/** Newest change in a list, for the "last changed" column. */
export function lastChange(list: OrgList) {
  return list.values.reduce<ListValue | null>(
    (latest, value) => (value.changedAt && (!latest?.changedAt || value.changedAt > latest.changedAt) ? value : latest),
    null,
  );
}

/* ----------------------------------------------------------- audit */

export type AuditKind = "Data change" | "Export" | "Failed access" | "Admin action" | "Sign-in";
export type AuditEvent = {
  id: string;
  daysAgo: number;
  time: string;
  kind: AuditKind;
  org: string;
  /** Real events: the organisation's id, to label suspended organisations. */
  orgId?: string;
  who: string;
  role: string;
  what: string;
  module: string;
  before: string;
  after: string;
  /** Real events: each changed field with its old and new value. */
  changes?: { field: string; before: string; after: string }[];
};

const E = (
  id: number,
  daysAgo: number,
  time: string,
  kind: AuditKind,
  org: string,
  who: string,
  role: string,
  what: string,
  module: string,
  before: string,
  after: string,
): AuditEvent => ({ id: `evt-${id}`, daysAgo, time, kind, org, who, role, what, module, before, after });

export const SAMPLE_AUDIT: AuditEvent[] = SHOW_SAMPLE_DATA
  ? [
      E(1, 0, "14:22", "Admin action", "Sunrise Accounting Co.", "Sam Carter", "Super admin", "Account disabled · Liam O’Connor", "Users & roles", "Active", "Disabled"),
      E(2, 0, "13:58", "Export", "Harbour Tax Partners", "James O’Neill", "Admin", "Transactions report · FY 25–26", "Reports", "—", "transactions.xlsx · 4,210 rows"),
      E(3, 0, "12:40", "Failed access", "Coastal Ledger Group", "grace@coastalledger.com.au", "Accountant", "Wrong password, 3 attempts", "Sign-in", "—", "Locked for 15 min"),
      E(4, 0, "11:05", "Data change", "Sunrise Accounting Co.", "Priya Kapoor", "Admin", "Transaction categories · order", "Data settings", "Maintenance 3rd", "Maintenance 4th"),
      E(5, 0, "10:31", "Admin action", "Swan River Advisory", "Sam Carter", "Super admin", "Account code 6430 · Strata special levy added", "Data settings", "—", "6430 · Strata special levy"),
      E(6, 0, "09:47", "Failed access", "Sunrise Accounting Co.", "michael@sunrise.com.au", "Accountant", "Opened Bank accounts without permission", "Permissions", "—", "Blocked"),
      E(7, 0, "09:12", "Data change", "Sunrise Accounting Co.", "Akash Sharma", "Accountant", "TXN-1842 · 4 Park Ave", "Transactions", "Unclassified", "Maintenance · $850"),
      E(8, 1, "18:20", "Admin action", "Capital Ledger Co.", "Sam Carter", "Super admin", "Admin changed", "Organisations", "Anita Desai", "Ravi Iyer"),
      E(9, 1, "16:02", "Export", "Sunrise Accounting Co.", "Priya Kapoor", "Admin", "Accountant efficiency", "Reports", "—", "efficiency.pdf"),
      E(10, 1, "15:40", "Admin action", "Sunrise Accounting Co.", "Sam Carter", "Super admin", "Sub-categories · rules", "Data settings", "Admin can delete: Locked", "Admin can delete: Allowed"),
      E(11, 1, "11:18", "Sign-in", "Adelaide Hills Accounting", "priya@adelaidehills.com.au", "Admin", "First sign-in", "Sign-in", "—", "Signed in"),
      E(12, 3, "09:30", "Data change", "Harbour Tax Partners", "Mei Lin", "Accountant", "Property 12 Bay St · status", "Properties", "Vacant", "Rented"),
      E(13, 9, "17:05", "Admin action", "Coastal Ledger Group", "Sam Carter", "Super admin", "Role changed · Hannah Scott", "Users & roles", "Accountant", "Relationship manager"),
      E(14, 21, "10:12", "Export", "Swan River Advisory", "Oliver Brooks", "Admin", "Clients list", "Clients", "—", "clients.csv · 168 rows"),
      E(15, 45, "14:44", "Failed access", "Harbour Tax Partners", "unknown", "—", "Sign-in from unknown device", "Sign-in", "—", "Blocked"),
    ]
  : [];

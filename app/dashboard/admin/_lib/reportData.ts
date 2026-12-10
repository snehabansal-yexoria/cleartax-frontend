/**
 * Sample organisation data for the admin report pages (portfolio, transactions,
 * properties, entities). One generator feeds every page so clients,
 * properties, entities and transactions agree with each other.
 *
 * Replace with the reporting API once it exists; the shapes below are what
 * the pages need.
 */

export const ACCOUNTANTS = ["Akash Sharma", "Satnam Singh", "Priya Rajan", "Jessica Tran", "Michael Chen"] as const;

export const ENTITY_TYPES = ["Discretionary trust", "Unit trust", "SMSF", "Company (Pty Ltd)", "Individual", "Partnership"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const PROPERTY_TYPES = ["Residential", "Commercial", "Vacant land", "Under construction"] as const;
export const PROPERTY_STATUSES = ["Rented", "Vacant", "Self-occupied", "Available for rent", "Under renovation", "Listed for sale"] as const;

export type TxSource = "Bank" | "Reconciliation" | "Manual";
export const TX_SOURCES: TxSource[] = ["Bank", "Reconciliation", "Manual"];

export const INCOME_CATEGORIES = ["Rental income", "Other income"];
export const EXPENSE_CATEGORIES = ["Interest / loan", "Maintenance", "Management fees", "Rates & strata", "Insurance", "Other expenses"];

export type ReportClient = { id: string; name: string; email: string; accountant: string };
export type ReportEntity = {
  id: string;
  name: string;
  type: EntityType;
  clientId: string;
  client: string;
  accountant: string;
  propertyIds: string[];
  value: number;
  transactions: number;
};
export type ReportProperty = {
  id: string;
  address: string;
  suburb: string;
  state: string;
  type: (typeof PROPERTY_TYPES)[number];
  status: (typeof PROPERTY_STATUSES)[number];
  clientId: string;
  client: string;
  accountant: string;
  entityId: string;
  entity: string;
  value: number;
  loan: number;
  rentPerYear: number;
};
export type ReportTransaction = {
  id: string;
  date: string; // yyyy-mm-dd
  clientId: string;
  client: string;
  property: string;
  kind: "Income" | "Expense";
  category: string;
  amount: number; // positive; kind gives the sign
  addedBy: string;
  source: TxSource;
  reviewed: boolean;
};

const CLIENT_NAMES = [
  "Sneha Bansal", "Raj Patel", "Li Chen", "Mark Williams", "David Thomas", "Sarah Jackson", "Thomas Perez", "John Harris",
  "Olivia Ramirez", "Robert Walker", "Maria King", "Linda Flores", "Richard Williams", "Barbara Garcia", "Joseph Rodriguez",
  "Susan Lopez", "Margaret Moore", "Daniel Lee", "Patricia White", "Matthew Clark", "Jennifer Robinson", "Elizabeth Scott",
  "Mark Hill", "Dorothy Johnson",
];
const STREETS = ["Maple St", "Park Ave", "River Rd", "Coast Dr", "Hill Ct", "Church St", "Harbour Rd", "Oak Ave", "Beach Rd", "Pine Rd", "View St", "High St", "Collins St", "George St", "King St"];
const SUBURBS: [string, string][] = [
  ["Sydney", "NSW"], ["Parramatta", "NSW"], ["Melbourne", "VIC"], ["Richmond", "VIC"], ["Brisbane", "QLD"],
  ["Southport", "QLD"], ["Perth", "WA"], ["Fremantle", "WA"], ["Adelaide", "SA"], ["Hobart", "TAS"],
];

/** Small deterministic random generator so the sample data is the same on every visit. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function pick<T>(random: () => number, list: readonly T[]): T {
  return list[Math.floor(random() * list.length)];
}

function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function build() {
  const random = seeded(20260610);
  const clients: ReportClient[] = CLIENT_NAMES.map((name, index) => ({
    id: `c${index + 1}`,
    name,
    email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@email.com`,
    accountant: ACCOUNTANTS[index % ACCOUNTANTS.length],
  }));

  const entities: ReportEntity[] = [];
  const properties: ReportProperty[] = [];
  clients.forEach((client, clientIndex) => {
    const surname = client.name.split(" ").slice(-1)[0];
    const entityCount = 1 + Math.floor(random() * 4);
    for (let e = 0; e < entityCount; e += 1) {
      const type = e === 0 && clientIndex % 3 === 0 ? "Discretionary trust" : pick(random, ENTITY_TYPES);
      const name =
        type === "Individual"
          ? client.name
          : type === "SMSF"
            ? `${surname} Super Fund`
            : type === "Company (Pty Ltd)"
              ? `${surname} Holdings Pty Ltd`
              : type === "Partnership"
                ? `${surname} & Co Partnership`
                : type === "Unit trust"
                  ? `${surname} Unit Trust`
                  : `${surname} Family Trust`;
      entities.push({
        id: `e${entities.length + 1}`,
        name: entities.some((item) => item.name === name) ? `${name} No. ${e + 1}` : name,
        type,
        clientId: client.id,
        client: client.name,
        accountant: client.accountant,
        propertyIds: [],
        value: 0,
        transactions: 0,
      });
    }
    const own = entities.filter((item) => item.clientId === client.id);
    const propertyCount = 1 + Math.floor(random() * 8);
    for (let p = 0; p < propertyCount; p += 1) {
      const type = random() < 0.7 ? "Residential" : pick(random, PROPERTY_TYPES);
      const [suburb, state] = pick(random, SUBURBS);
      const base = type === "Commercial" ? 1_400_000 : type === "Vacant land" ? 420_000 : type === "Under construction" ? 650_000 : 780_000;
      const value = Math.round((base * (0.55 + random() * 1.3)) / 5000) * 5000;
      const entity = own[Math.floor(random() * own.length)];
      const status = type === "Vacant land" ? "Vacant" : type === "Under construction" ? "Under renovation" : random() < 0.62 ? "Rented" : pick(random, PROPERTY_STATUSES);
      const property: ReportProperty = {
        id: `p${properties.length + 1}`,
        address: `${1 + Math.floor(random() * 98)} ${pick(random, STREETS)}`,
        suburb,
        state,
        type,
        status,
        clientId: client.id,
        client: client.name,
        accountant: client.accountant,
        entityId: entity.id,
        entity: entity.name,
        value,
        loan: Math.round((value * (0.2 + random() * 0.55)) / 5000) * 5000,
        rentPerYear: status === "Rented" ? Math.round((value * (0.032 + random() * 0.02)) / 100) * 100 : 0,
      };
      properties.push(property);
      entity.propertyIds.push(property.id);
      entity.value += value;
    }
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const transactions: ReportTransaction[] = [];
  for (let i = 0; i < 420; i += 1) {
    const property = pick(random, properties);
    const income = random() < 0.42;
    const daysAgo = Math.floor(Math.pow(random(), 1.4) * 365);
    const date = new Date(today);
    date.setDate(date.getDate() - daysAgo);
    const category = income ? (random() < 0.88 ? "Rental income" : "Other income") : pick(random, EXPENSE_CATEGORIES);
    const amount = income
      ? Math.round((property.rentPerYear / 12 || 900 + random() * 2400) / 10) * 10
      : Math.round((category === "Interest / loan" ? 1200 + random() * 3600 : 80 + random() * 1500) / 10) * 10;
    const sourceRoll = random();
    transactions.push({
      id: `t${i + 1}`,
      date: isoDay(date),
      clientId: property.clientId,
      client: property.client,
      property: `${property.address}, ${property.suburb}`,
      kind: income ? "Income" : "Expense",
      category,
      amount,
      addedBy: property.accountant,
      source: sourceRoll < 0.52 ? "Bank" : sourceRoll < 0.84 ? "Reconciliation" : "Manual",
      reviewed: daysAgo > 14 ? random() < 0.86 : random() < 0.4,
    });
    const entity = entities.find((item) => item.id === property.entityId);
    if (entity) entity.transactions += 1;
  }
  transactions.sort((a, b) => b.date.localeCompare(a.date));

  return { clients, entities, properties, transactions };
}

let cache: ReturnType<typeof build> | null = null;

/** All sample report data, built once. */
export function reportData() {
  if (!cache) cache = build();
  return cache;
}

/** Documents and bank statements each accountant has reconciled (sample). */
export function reconciledByAccountant(days: number) {
  const scale = Math.max(days / 365, 0.05);
  const base: Record<string, [number, number]> = {
    "Akash Sharma": [612, 248],
    "Satnam Singh": [438, 196],
    "Priya Rajan": [521, 231],
    "Jessica Tran": [356, 162],
    "Michael Chen": [174, 88],
  };
  return ACCOUNTANTS.map((name) => ({
    name,
    documents: Math.round(base[name][0] * scale),
    statements: Math.round(base[name][1] * scale),
  })).sort((a, b) => b.documents + b.statements - (a.documents + a.statements));
}

export function money(value: number) {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${sign}$${Math.round(abs / 1000)}K`;
  return `${sign}$${abs.toLocaleString("en-AU")}`;
}

export function exactMoney(value: number) {
  return `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-AU", { maximumFractionDigits: 0 })}`;
}

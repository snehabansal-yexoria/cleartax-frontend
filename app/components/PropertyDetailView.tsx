"use client";

import Link from "next/link";
import { usePathname, useRouter, useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Skeleton } from "boneyard-js/react";
import ToggleSwitch from "@/app/components/ToggleSwitch";
import InactiveReasonModal from "@/app/components/InactiveReasonModal";
import { PropertyDetailSkeleton } from "@/app/components/PortalSkeletons";
import ProfitLossTrendCard from "@/app/components/ProfitLossTrendCard";
import {
  AllTransactionsView,
  TransactionRulesView,
} from "@/app/components/TransactionsFeature";
import DocumentsListView from "@/app/components/DocumentsListView";
import FinancialYearPicker from "@/app/components/ui/FinancialYearPicker";
import { gstOutcomeLabel } from "@/app/components/useGstSummary";
import ValidatedDateInput from "@/app/components/ValidatedDateInput";
import {
  assetItemName,
  personalCategoryLabel,
  useAssetTransactions,
  usePersonalSummary,
} from "@/app/components/usePersonalAndAssetTransactions";
import {
  pnlChangePct,
  pnlLineLabel,
  usePnlSummary,
} from "@/app/components/usePnlSummary";
import { getSession } from "@/src/lib/session";
import { formatCurrency as globalFormatCurrency } from "@/src/lib/currency";
import { isSellingCostCategory } from "@/app/components/capital-gain/capitalGainApi";
import type {
  CoreEntity,
  CoreGstSummary,
  CoreProperty,
  CorePropertyTransactionRow,
  CoreSettlementEntry,
  CoreCostBaseEntry,
} from "@/src/lib/coreApi";
import { displayDateAU, formatDateAU, localISODate } from "@/src/lib/dates";

interface SessionWithIdToken {
  getIdToken(): {
    getJwtToken(): string;
  };
}

/**
 * Australian financial year a date falls in: FY2026 = 1 Jul 2025 - 30 Jun 2026.
 * July onwards belongs to the next FY.
 */
function auFinancialYearOf(date: Date): number {
  return date.getMonth() >= 6 ? date.getFullYear() + 1 : date.getFullYear();
}

/** BAS quarter (1-4) a date falls in. Q1 is Jul-Sep. */
function auQuarterOf(date: Date): number {
  const m = date.getMonth();
  if (m >= 6 && m <= 8) return 1; // Jul-Sep
  if (m >= 9) return 2; // Oct-Dec
  if (m <= 2) return 3; // Jan-Mar
  return 4; // Apr-Jun
}

/** Whole-financial-year option in the GST period selector. */
const GST_FULL_YEAR = 0;

const GST_QUARTER_LABELS: Record<number, string> = {
  1: "Q1 · Jul–Sep",
  2: "Q2 · Oct–Dec",
  3: "Q3 · Jan–Mar",
  4: "Q4 · Apr–Jun",
};

/**
 * One line of the "Amount Settled By" funding table, under Settlement Entries.
 *
 * `entryId` empty means the row exists only in the browser and has never been
 * saved; the save POSTs those and PATCHes the rest.
 *
 * `amount` is the gross (GST-inclusive) figure and `gst` the GST inside it;
 * the Net Total column is derived from the two at render time and never
 * stored on the row, so it cannot drift from what was typed.
 */
type FundingRow = {
  key: string;
  entryId: string;
  name: string;
  amount: string;
  gst: string;
  description: string;
};

function fundingRowGross(row: FundingRow): number {
  return parseFloat(row.amount) || 0;
}

function fundingRowGst(row: FundingRow): number {
  return parseFloat(row.gst) || 0;
}

function fundingRowNet(row: FundingRow): number {
  return fundingRowGross(row) - fundingRowGst(row);
}

function formatAud(value: number): string {
  return `A$ ${value.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Every money figure on the Property Cost Base screen is a gross / GST / net
 * triple, and every total is taken column by column so gross is only ever
 * added to gross. The old grand total added the auto-filled NET to the manual
 * GROSS, a number that matched neither column.
 */
type MoneyTriple = { gross: number; gst: number; net: number };

const ZERO_TRIPLE: MoneyTriple = { gross: 0, gst: 0, net: 0 };

function addTriples(a: MoneyTriple, b: MoneyTriple): MoneyTriple {
  return { gross: a.gross + b.gross, gst: a.gst + b.gst, net: a.net + b.net };
}

function subtractTriples(a: MoneyTriple, b: MoneyTriple): MoneyTriple {
  return { gross: a.gross - b.gross, gst: a.gst - b.gst, net: a.net - b.net };
}

function sumTriples(rows: MoneyTriple[]): MoneyTriple {
  return rows.reduce(addTriples, ZERO_TRIPLE);
}

function fundingRowTriple(row: FundingRow): MoneyTriple {
  return { gross: fundingRowGross(row), gst: fundingRowGst(row), net: fundingRowNet(row) };
}

/**
 * One manually entered cost base line — now the WHOLE of the cost base.
 *
 * The auto-filled table that used to sit above these rows is gone: a
 * transaction categorised as Property Cost renders under Settlement Entries
 * instead. That made persistence mandatory rather than optional — these rows
 * were browser state with no table behind them, so leaving them that way would
 * mean a property's entire cost base vanished on reload and the settlement
 * difference measured against nothing. They are now `property_cost_base`
 * (migration 0049), and the row carries the same `key` / `entryId` pair as
 * FundingRow: `entryId` empty means the row exists only in the browser and has
 * never been saved, so the save POSTs those and PATCHes the rest.
 *
 * Net is derived from gross and GST at render time, the same way the funding
 * table works, so the three cannot disagree.
 */
type ManualCostBaseRow = {
  key: string;
  entryId: string;
  category: string;
  description: string;
  date: string;
  gross: string;
  gst: string;
};

function manualCostBaseRowTriple(row: ManualCostBaseRow): MoneyTriple {
  const gross = parseFloat(row.gross) || 0;
  const gst = parseFloat(row.gst) || 0;
  return { gross, gst, net: gross - gst };
}

const TRIPLE_COLUMN_HEADERS = ["Total Gross", "Total GST", "Total Net"] as const;

/**
 * A stacked summary of money triples: a column header row, one row per
 * figure, a divider, then the emphasised result row. Renders the dark Grand
 * Total card and the light Settlement Difference box from the same layout so
 * the three columns line up identically in both.
 */
function TripleSummary({
  tone,
  rows,
  result,
}: {
  tone: "dark" | "light";
  rows: Array<{ label: string; value: MoneyTriple }>;
  result: { label: string; value: MoneyTriple };
}) {
  const dark = tone === "dark";
  const text = dark ? "#ffffff" : "#1c244b";
  const muted = dark ? "rgba(255, 255, 255, 0.7)" : "#64748b";
  const divider = dark ? "rgba(255, 255, 255, 0.15)" : "#e2e8f0";
  const accent = dark ? "#f4a117" : "#b45309";
  const numeric = {
    textAlign: "right" as const,
    whiteSpace: "nowrap" as const,
    fontFamily: dark ? "monospace" : undefined,
  };

  return (
    <div style={{
      display: "grid",
      gridTemplateColumns: "minmax(0, 1fr) repeat(3, minmax(110px, max-content))",
      columnGap: "20px",
      rowGap: "12px",
      alignItems: "center",
    }}>
      <span />
      {TRIPLE_COLUMN_HEADERS.map((header) => (
        <span key={header} style={{ ...numeric, fontFamily: undefined, fontSize: "11px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: muted }}>
          {header}
        </span>
      ))}
      {rows.map((row) => (
        <div key={row.label} style={{ display: "contents" }}>
          <span style={{ fontSize: "14px", fontWeight: 700, color: text, opacity: dark ? 0.9 : 1 }}>{row.label}</span>
          <span style={{ ...numeric, fontSize: "14px", fontWeight: 700, color: text, opacity: dark ? 0.9 : 1 }}>{formatAud(row.value.gross)}</span>
          <span style={{ ...numeric, fontSize: "14px", fontWeight: 700, color: text, opacity: dark ? 0.9 : 1 }}>{formatAud(row.value.gst)}</span>
          <span style={{ ...numeric, fontSize: "14px", fontWeight: 700, color: text, opacity: dark ? 0.9 : 1 }}>{formatAud(row.value.net)}</span>
        </div>
      ))}
      <div style={{ gridColumn: "1 / -1", height: "1px", backgroundColor: divider, margin: "2px 0" }} />
      <span style={{ fontSize: dark ? "18px" : "16px", fontWeight: 800, color: text }}>{result.label}</span>
      <span style={{ ...numeric, fontSize: dark ? "20px" : "18px", fontWeight: 800, color: accent }}>{formatAud(result.value.gross)}</span>
      <span style={{ ...numeric, fontSize: dark ? "20px" : "18px", fontWeight: 800, color: accent }}>{formatAud(result.value.gst)}</span>
      <span style={{ ...numeric, fontSize: dark ? "20px" : "18px", fontWeight: 800, color: accent }}>{formatAud(result.value.net)}</span>
    </div>
  );
}

/**
 * The funding sources every settlement statement starts from. They are seeded
 * into the grid as UNSAVED rows when a property has no entries yet — nothing is
 * written until the accountant hits Save, so merely opening the page never
 * creates six rows in the database.
 */
const DEFAULT_FUNDING_SOURCE_NAMES = [
  "Deposit",
  "Loan",
  "Bank / Trust Account",
  "Surplus Fund Refund",
  "Personal Fund for Capital Expense",
  "Personal Fund for Revenue Expense",
];

/** The settlement-funding cost_base categories (migration 0050), by name. */
function isFundingCategoryName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return DEFAULT_FUNDING_SOURCE_NAMES.some((f) => f.toLowerCase() === n);
}

let fundingDraftKeySeq = 0;
function nextFundingDraftKey() {
  fundingDraftKeySeq += 1;
  return `funding-draft-${fundingDraftKeySeq}`;
}

function settlementEntryToRow(entry: CoreSettlementEntry): FundingRow {
  return {
    key: entry.id,
    entryId: entry.id,
    name: entry.entryType,
    amount: entry.amount.toFixed(2),
    gst: entry.gstAmount.toFixed(2),
    description: entry.description || "",
  };
}

function defaultFundingRows(): FundingRow[] {
  return DEFAULT_FUNDING_SOURCE_NAMES.map((name) => ({
    key: nextFundingDraftKey(),
    entryId: "",
    name,
    amount: "0.00",
    gst: "0.00",
    description: "",
  }));
}

let costBaseDraftKeySeq = 0;
function nextCostBaseDraftKey() {
  costBaseDraftKeySeq += 1;
  return `cost-base-draft-${costBaseDraftKeySeq}`;
}

function costBaseEntryToRow(entry: CoreCostBaseEntry): ManualCostBaseRow {
  return {
    key: entry.id,
    entryId: entry.id,
    category: entry.category,
    description: entry.description || "",
    date: entry.date || "",
    gross: entry.grossAmount.toFixed(2),
    gst: entry.gstAmount.toFixed(2),
  };
}

export type PropertyDetailViewProps = {
  propertyId: string;
  entityId?: string;
  backHref: string;
  backLabel: string;
  editPropertyHref: string;
  reviewFormHref?: string;
};

type PropertyTab = "transactions" | "documents" | "rules";

const propertyTabs: { id: PropertyTab; label: string }[] = [
  { id: "transactions", label: "Transactions" },
  { id: "documents", label: "Documents" },
  { id: "rules", label: "Transaction Rules" },
];

function titleCase(value: string) {
  if (!value) return "";
  return value
    .split(/[_\s-]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function formatCurrency(value: number) {
  return globalFormatCurrency(value);
}

function formatDate(value: string) {
  return formatDateAU(value, "-");
}

function getLoanAmount(property: CoreProperty | null) {
  if (!property?.loanDetails) return 0;
  const raw =
    property.loanDetails.loan_amount ??
    property.loanDetails.loanAmount ??
    property.loanDetails.amount;
  const value = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
  return Number.isFinite(value) ? value : 0;
}

export default function PropertyDetailView({
  propertyId,
  entityId,
  backHref,
  backLabel,
  editPropertyHref,
  reviewFormHref,
}: PropertyDetailViewProps) {
  const router = useRouter();
  const params = useParams<{ clientId?: string }>();
  const clientId = params?.clientId ?? "";
  const [property, setProperty] = useState<CoreProperty | null>(null);
  const [entity, setEntity] = useState<CoreEntity | null>(null);
  const [transactions, setTransactions] = useState<CorePropertyTransactionRow[]>(
    [],
  );
  // The server's row count for this property, from the paginated response's
  // `total`. "Total Transactions" used to print `transactions.length`, which is
  // the size of ONE page — so a property with more rows than the page cap
  // under-reported, and the number quietly changed meaning as the cap changed.
  const [transactionTotal, setTransactionTotal] = useState<number | null>(null);
  const [currentTab, setCurrentTab] = useState<PropertyTab>("transactions");
  const [isLoading, setIsLoading] = useState(true);
  const [showPnLStatement, setShowPnLStatement] = useState(false);
  // Capital Gain › Add More links here with ?view=pnl#property-cost-base.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("view") !== "pnl") return;
    const open = window.setTimeout(() => setShowPnLStatement(true), 0);
    const scroll = window.setTimeout(() => {
      document.getElementById("property-cost-base")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 700);
    return () => {
      window.clearTimeout(open);
      window.clearTimeout(scroll);
    };
  }, []);
  const [pnlFinancialYear, setPnlFinancialYear] = useState(() => auFinancialYearOf(new Date()));
  const [compareWithPrevious, setCompareWithPrevious] = useState(false);
  const [isAddBalanceOpen, setIsAddBalanceOpen] = useState(false);
  const [isSubmittingBalance, setIsSubmittingBalance] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [addBalanceType, setAddBalanceType] = useState<"revenue" | "expense">("revenue");
  const [categoriesList, setCategoriesList] = useState<any[]>([]);
  const [subcategoriesList, setSubcategoriesList] = useState<any[]>([]);
  const [selectedCatId, setSelectedCatId] = useState<string>("");
  const [selectedSubcatId, setSelectedSubcatId] = useState<string>("");
  const [balanceDate, setBalanceDate] = useState(() => localISODate());
  const [balanceGross, setBalanceGross] = useState("");
  const [balanceGst, setBalanceGst] = useState("");
  const [balanceDesc, setBalanceDesc] = useState("");
  const [balanceError, setBalanceError] = useState("");
  const [contractDate, setContractDate] = useState("");
  const [settlementDate, setSettlementDate] = useState("");
  const [showCostBase, setShowCostBase] = useState(true);
  // The property's cost base, backed by property_cost_base (0049). Starts
  // empty: it used to be seeded with three invented rows (Building & Pest $660,
  // Conveyancing $1,320, Loan Establishment $600) that footed into the grand
  // total and the settlement difference as if they were real money.
  const [manualCostBaseRows, setManualCostBaseRows] = useState<ManualCostBaseRow[]>([]);
  // Selling costs come from the Capital Gain flow. They are listed with the cost
  // base but are not grid rows: a grid row counts towards the total and the
  // Settlement Difference, and the save deletes any loaded id it no longer has.
  const [sellingCostEntries, setSellingCostEntries] = useState<CoreCostBaseEntry[]>([]);
  const [isCostBaseEntriesLoading, setIsCostBaseEntriesLoading] = useState(true);
  const [isSavingCostBase, setIsSavingCostBase] = useState(false);
  const [costBaseEntryError, setCostBaseEntryError] = useState("");
  const [costBaseSaved, setCostBaseSaved] = useState(false);
  // Ids that were on screen when the grid last loaded, so the save can tell a
  // removed row from one that was never there. Same diffing as the funding grid.
  const loadedCostBaseIdsRef = useRef<string[]>([]);

  const applyCostBaseItems = (items: CoreCostBaseEntry[]) => {
    const manual = items.filter((item) => !isSellingCostCategory(item.category));
    setManualCostBaseRows(manual.map(costBaseEntryToRow));
    setSellingCostEntries(items.filter((item) => isSellingCostCategory(item.category)));
    loadedCostBaseIdsRef.current = manual.map((item) => item.id);
  };
  // Real cost_base transactions for this property, loaded separately from the
  // page's `transactions` array: that one is a single unfiltered page capped by
  // the API, so cost base rows past the cap would silently disappear.
  const [costBaseTransactions, setCostBaseTransactions] = useState<CorePropertyTransactionRow[]>([]);
  const [isCostBaseLoading, setIsCostBaseLoading] = useState(true);
  const [costBaseError, setCostBaseError] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [enabledError, setEnabledError] = useState<string | null>(null);
  const [isTogglingEnabled, setIsTogglingEnabled] = useState(false);
  const [isInactiveModalOpen, setIsInactiveModalOpen] = useState(false);
  const [isPersonalExpanded, setIsPersonalExpanded] = useState(false);
  const [isAssetExpanded, setIsAssetExpanded] = useState(false);
  const [isGstSummaryOpen, setIsGstSummaryOpen] = useState(false);
  const [isActionsDropdownOpen, setIsActionsDropdownOpen] = useState(false);
  const [isFyDropdownOpen, setIsFyDropdownOpen] = useState(false);
  const [isPeriodDropdownOpen, setIsPeriodDropdownOpen] = useState(false);
  const [isPnlFyDropdownOpen, setIsPnlFyDropdownOpen] = useState(false);
  // Settlement funding lines, backed by property_settlement_entry (0040).
  //
  // `entryId` is empty on a row added but not yet saved — that is what tells
  // the save which rows to POST and which to PATCH, the same diffing the
  // borrowing cost grid uses. The amount stays a string so an input can hold a
  // half-typed value without the difference recalculating against NaN.
  const [fundingSources, setFundingSources] = useState<FundingRow[]>([]);
  const [isSettlementLoading, setIsSettlementLoading] = useState(true);
  const [isSavingSettlement, setIsSavingSettlement] = useState(false);
  const [settlementError, setSettlementError] = useState("");
  const [settlementSaved, setSettlementSaved] = useState(false);
  // Entry ids present at load, diffed against the grid on save to find deletes.
  const loadedSettlementIdsRef = useRef<string[]>([]);
  const borrowingCostHref = editPropertyHref.replace(/\/edit$/, "/borrowing-cost");
  // GST comes from the server aggregate, not from the `transactions` array on
  // this page: that list is capped at 100 rows by the API and carries no period
  // filter, so totalling it client-side silently under-reports a BAS.
  const [gstSummary, setGstSummary] = useState<CoreGstSummary | null>(null);
  const [isGstLoading, setIsGstLoading] = useState(false);
  const [gstError, setGstError] = useState<string | null>(null);
  const [gstFinancialYear, setGstFinancialYear] = useState(() =>
    auFinancialYearOf(new Date()),
  );
  const [gstQuarter, setGstQuarter] = useState(() => auQuarterOf(new Date()));
  const pathname = usePathname();
  // The client dashboard reuses this view; only accountants manage the flag.
  const isClientView = (pathname || "").startsWith("/dashboard/client");

  async function handleToggleEnabled(next: boolean, reason?: string) {
    if (!sessionToken || !property || isTogglingEnabled) return;

    const previous = property;
    setEnabledError(null);
    setIsTogglingEnabled(true);
    setProperty({ ...property, enabled: next });
    try {
      const res = await fetch(`/api/properties/${encodeURIComponent(propertyId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          enabled: next,
          ...(next === false && reason ? { inactiveReason: reason } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.message || data.error || `Failed to ${next ? "activate" : "deactivate"} property`,
        );
      }
      setProperty({ ...previous, ...data });
    } catch (err) {
      setProperty(previous);
      setEnabledError(
        err instanceof Error
          ? err.message
          : `Failed to ${next ? "activate" : "deactivate"} property. Please try again.`,
      );
    } finally {
      setIsTogglingEnabled(false);
    }
  }

  function handleExportCsv() {
    if (!property) return;
    const esc = (value: string | number | null | undefined) => {
      const s = value == null ? "" : String(value);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const money = (value: number) => value.toFixed(2);
    const isoDate = (value: string | null | undefined) => (value ? value.slice(0, 10) : "");

    const lines: string[] = [];
    lines.push("--- PROPERTY SUMMARY ---");
    // The three money columns are the P&L's figures for the selected financial
    // year, the same ones the summary cards show — so the file cannot contradict
    // the screen. The year is named in its own column because these are no longer
    // all-time totals, and a reader of the CSV has no dropdown to consult.
    lines.push([
      "Property Name", "Entity", "Property Type", "Location",
      "Estimated Market Value", "Loan Value", "Acquisition Date",
      "Total Transactions", "Financial Year",
      "Total Income", "Total Expenses (incl. depreciation)", "Net Profit / (Loss)",
    ].map(esc).join(","));
    lines.push([
      esc(property.name),
      esc(entity?.name || ""),
      esc(titleCase(property.propertyType)),
      esc(property.locationText),
      money(property.estimatedMarketValue),
      money(loanAmount),
      isoDate(property.purchaseDate),
      String(transactionCount),
      esc(`FY ${pnlFinancialYear - 1}-${String(pnlFinancialYear).slice(-2)}`),
      // Empty rather than 0.00 when the statement has not loaded: an exported
      // zero is indistinguishable from a real one once it is in a spreadsheet.
      pnlReady ? money(pnlTotals.incomeCurrent) : "",
      pnlReady ? money(pnlTotals.expenseCurrent) : "",
      pnlReady ? money(pnlTotals.netCurrent) : "",
    ].join(","));
    lines.push("");
    lines.push("--- TRANSACTIONS ---");
    lines.push([
      "Invoice Date", "Type", "Category", "Subcategory", "Description",
      "Gross Amount", "GST Amount", "Net Amount",
      "Split %", "Split Gross", "Split GST", "Split Net", "Review Status",
    ].map(esc).join(","));
    for (const row of transactions) {
      lines.push([
        isoDate(row.invoiceDate),
        esc(titleCase(row.transactionType)),
        esc(row.categoryName),
        esc(row.subcategoryName),
        esc(row.description || ""),
        money(row.transactionGrossAmount),
        money(row.transactionGstAmount),
        money(row.transactionNetAmount),
        money(row.splitPercentage),
        money(row.splitGrossAmount),
        money(row.splitGstAmount),
        money(row.splitNetAmount),
        esc(row.reviewStatus),
      ].join(","));
    }

    const safeName =
      (property.name || propertyId).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "Property";
    const url = URL.createObjectURL(
      new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName}_Export_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "transactions" || tab === "documents" || tab === "rules") {
      setCurrentTab(tab);
    }
  }, []);

  useEffect(() => {
    if (!isActionsDropdownOpen) return;
    const handleClose = () => setIsActionsDropdownOpen(false);
    window.addEventListener("click", handleClose);
    return () => window.removeEventListener("click", handleClose);
  }, [isActionsDropdownOpen]);

  useEffect(() => {
    if (!isFyDropdownOpen && !isPeriodDropdownOpen && !isPnlFyDropdownOpen) return;
    const handleClose = () => {
      setIsFyDropdownOpen(false);
      setIsPeriodDropdownOpen(false);
      setIsPnlFyDropdownOpen(false);
    };
    window.addEventListener("click", handleClose);
    return () => window.removeEventListener("click", handleClose);
  }, [isFyDropdownOpen, isPeriodDropdownOpen, isPnlFyDropdownOpen]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        if (!session) {
          router.replace("/login/user");
          return;
        }
        const token = session.getIdToken().getJwtToken();
        if (!cancelled) setSessionToken(token);

        const [propertyRes, transactionsRes] = await Promise.all([
          fetch(`/api/properties/${encodeURIComponent(propertyId)}`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
          fetch(`/api/properties/${encodeURIComponent(propertyId)}/transactions`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);

        if (cancelled) return;
        if (!propertyRes.ok) {
          setErrorMessage("Failed to load property.");
          return;
        }

        const loadedProperty = (await propertyRes.json()) as CoreProperty;
        setProperty(loadedProperty);
        // Both dates are real columns (migrations 0019 and 0059), saved by the
        // Cost Base panel's Save button.
        setSettlementDate((loadedProperty.settlementDate ?? "").slice(0, 10));
        setContractDate((loadedProperty.contractDate ?? "").slice(0, 10));
        if (transactionsRes.ok) {
          const data = (await transactionsRes.json()) as {
            items?: CorePropertyTransactionRow[];
            total?: number;
          };
          setTransactions(data.items || []);
          // coreApi's toPaginated falls back to items.length on a backend that
          // predates pagination, so `total` is always present — but it is typed
          // optional, and null here means "fall back to the page length" rather
          // than printing a confident zero.
          setTransactionTotal(
            typeof data.total === "number" ? data.total : null,
          );
        }

        const entityRes = await fetch(
          `/api/entities/${encodeURIComponent(loadedProperty.entityId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!cancelled && entityRes.ok) {
          setEntity((await entityRes.json()) as CoreEntity);
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load property detail:", error);
          setErrorMessage("Unexpected error loading property.");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    if (propertyId) load();
    return () => {
      cancelled = true;
    };
  }, [propertyId, router, refreshTrigger]);

  // Load categories for Add Balance modal
  useEffect(() => {
    if (!isAddBalanceOpen || !sessionToken) return;

    let active = true;
    async function fetchCategories() {
      try {
        const res = await fetch(`/api/transactions/categories?type=${encodeURIComponent(addBalanceType)}`, {
          headers: { Authorization: `Bearer ${sessionToken}` }
        });
        if (res.ok && active) {
          const data = await res.json();
          setCategoriesList(data.items || []);
          setSelectedCatId("");
          setSubcategoriesList([]);
          setSelectedSubcatId("");
        }
      } catch (err) {
        console.error("Failed to load categories:", err);
      }
    }
    fetchCategories();
    return () => { active = false; };
  }, [isAddBalanceOpen, addBalanceType, sessionToken]);

  // Load subcategories for Add Balance modal
  useEffect(() => {
    if (!isAddBalanceOpen || !sessionToken || !selectedCatId) {
      setSubcategoriesList([]);
      setSelectedSubcatId("");
      return;
    }

    let active = true;
    async function fetchSubcategories() {
      try {
        const res = await fetch(`/api/transactions/categories/${encodeURIComponent(selectedCatId)}/sub-categories`, {
          headers: { Authorization: `Bearer ${sessionToken}` }
        });
        if (res.ok && active) {
          const data = await res.json();
          setSubcategoriesList(data.items || []);
          setSelectedSubcatId("");
        }
      } catch (err) {
        console.error("Failed to load subcategories:", err);
      }
    }
    fetchSubcategories();
    return () => { active = false; };
  }, [isAddBalanceOpen, selectedCatId, sessionToken]);

  const loanAmount = useMemo(() => getLoanAmount(property), [property]);

  // The statement comes from the server: GET /api/properties/{id}/pnl returns
  // one line per category with both financial years already summed, the
  // depreciation deduction from the stored schedules, and footed totals.
  //
  // It replaces a useMemo that summed this page's `transactions` array, which
  // is one 50-row page of DISPLAY-grain rows seeded with hardcoded FY2026 and
  // FY2027 figures. That version deducted the private slice of every
  // part-private bill (it summed containers, not the money grain), expensed
  // capital purchases in full in their purchase year, added expenses to income
  // because the API returns non-negative magnitudes, and reported one page as a
  // whole year.
  //
  // Loaded on mount, not on statement open: the hero cards above read these same
  // totals, so gating the fetch on `showPnLStatement` would leave them empty
  // until the statement had been visited once. This is the argument the GST
  // summary already makes for its own stat cards below. The cost is one request
  // whose size is bounded by the number of categories the property uses — tens —
  // rather than by its transaction count.
  const pnl = usePnlSummary(propertyId, pnlFinancialYear);

  // Expenses and depreciation are printed as separate bands but deducted
  // together, so the cards and the chart read the combined figure — otherwise
  // income minus expenses would not equal the net profit shown beside them.
  const pnlTotals = useMemo(() => {
    const t = pnl.summary?.totals;
    const sum = (a: number | undefined, b: number | undefined) => (a ?? 0) + (b ?? 0);
    return {
      // Ex-GST (net), the same figure as the statement's Net Profit / (Loss)
      // and the balance sheet's Current Year Profit.
      incomeCurrent: t?.income.current.net ?? 0,
      incomePrevious: t?.income.previous.net ?? 0,
      expenseCurrent: sum(t?.expenses.current.net, t?.deductions.current.net),
      expensePrevious: sum(t?.expenses.previous.net, t?.deductions.previous.net),
      // Signed: negative is a loss. The server subtracts; nothing here re-derives it.
      netCurrent: t?.netProfit.current.net ?? 0,
      netPrevious: t?.netProfit.previous.net ?? 0,
    };
  }, [pnl.summary]);

  /**
   * Has the statement actually arrived?
   *
   * pnlTotals coalesces every missing figure to 0, which is right for arithmetic
   * and wrong for display: a property whose statement is still in flight, or
   * whose request failed, would render a confident "A$ 0.00" — indistinguishable
   * from a property that genuinely earned and spent nothing. The hook's own rule,
   * stated where it clears its data on error: a confident wrong total on a tax
   * screen is worse than an empty one.
   */
  const pnlReady = !pnl.isLoading && !pnl.error && pnl.summary !== null;

  // Top five deductions by value, for the breakdown bars. Depreciation is
  // included because on most rental properties it is one of the largest.
  const pnlTopExpenses = useMemo(() => {
    const rows = [
      ...(pnl.summary?.expenses ?? []).map((line) => ({
        label: pnlLineLabel(line),
        amount: line.current.gross,
      })),
      ...(pnl.summary?.deductions ?? []).map((line) => ({
        label: line.label,
        amount: line.current.gross,
      })),
    ];
    return rows.sort((a, b) => b.amount - a.amount).slice(0, 5);
  }, [pnl.summary]);

  // Written from the server response, so the file and the screen cannot
  // disagree. The previous version re-derived every figure from the raw
  // transaction array, which meant the export reproduced the statement's bugs
  // independently rather than inheriting them.
  const handleExportPnLCsv = () => {
    const summary = pnl.summary;
    if (!property || !summary) return;

    const esc = (value: string | number | null | undefined) => {
      const s = value == null ? "" : String(value);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const money = (value: number) => value.toFixed(2);
    const changeCell = (current: number, previous: number) => {
      const pct = pnlChangePct(current, previous);
      return pct === null ? "-" : `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
    };

    const lines: string[] = [];
    lines.push(`--- PROFIT & LOSS STATEMENT - ${property.name} ---`);
    lines.push(`Reporting Period: ${summary.period.from} to ${summary.period.to} (${summary.period.label})`);
    // Stated explicitly: the backend only has invoice_date, so these figures
    // are accruals basis and must not be transcribed onto a cash-basis return.
    lines.push(`Basis: accruals (dated by ${summary.dateBasis})`);
    lines.push("");

    const header = ["Category"];
    if (compareWithPrevious) header.push(`${summary.comparison.label} Gross`);
    header.push("Gross", "GST", "Net");
    if (compareWithPrevious) header.push("Change %");
    lines.push(header.map(esc).join(","));

    const bandRow = (
      label: string,
      current: { gross: number; gst: number; net: number },
      previous: { gross: number; gst: number; net: number },
    ) => {
      const cells: (string | number)[] = [label];
      if (compareWithPrevious) cells.push(money(previous.gross));
      cells.push(money(current.gross), money(current.gst), money(current.net));
      if (compareWithPrevious) cells.push(changeCell(current.gross, previous.gross));
      return cells.map(esc).join(",");
    };

    lines.push("01 INCOME");
    for (const line of summary.income) {
      lines.push(bandRow(pnlLineLabel(line), line.current, line.previous));
    }
    lines.push(bandRow("Total Income", summary.totals.income.current, summary.totals.income.previous));

    lines.push("");
    lines.push("02 EXPENSE");
    for (const line of summary.expenses) {
      lines.push(bandRow(pnlLineLabel(line), line.current, line.previous));
    }
    lines.push(bandRow("Total Expense", summary.totals.expenses.current, summary.totals.expenses.previous));

    if (summary.deductions.length > 0) {
      lines.push("");
      lines.push("03 DEPRECIATION");
      for (const line of summary.deductions) {
        lines.push(bandRow(line.label, line.current, line.previous));
      }
      lines.push(bandRow(
        "Total Depreciation",
        summary.totals.deductions.current,
        summary.totals.deductions.previous,
      ));
    }

    lines.push("");
    lines.push(bandRow(
      "Net Profit / (Loss)",
      summary.totals.netProfit.current,
      summary.totals.netProfit.previous,
    ));

    const safeName = (property.name || propertyId).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "Property";
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `Profit_Loss_${safeName}_${summary.period.financialYear}_Export.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleGrossChange = (val: string) => {
    setBalanceGross(val);
    const num = parseFloat(val);
    if (!Number.isNaN(num)) {
      setBalanceGst((num / 11).toFixed(2));
    } else {
      setBalanceGst("");
    }
  };

  // Cost base transactions and settlement entries, both scoped to this
  // property. Kept out of the page's main load so a slow cost base read never
  // blocks the header, and re-run on refreshTrigger so an Add Balance write
  // shows up without a reload.
  useEffect(() => {
    if (!sessionToken || !propertyId) return;
    let cancelled = false;

    async function loadCostBase() {
      setIsCostBaseLoading(true);
      setCostBaseError("");
      try {
        const res = await fetch(
          `/api/properties/${encodeURIComponent(propertyId)}/transactions` +
          `?type=cost_base&grain=top&limit=200`,
          { headers: { Authorization: `Bearer ${sessionToken}` } },
        );
        if (cancelled) return;
        if (!res.ok) {
          setCostBaseError("Failed to load cost base transactions.");
          return;
        }
        const data = (await res.json()) as { items?: CorePropertyTransactionRow[] };
        if (!cancelled) {
          // Rejected rows are not cost base — they are entries the reviewer
          // threw out — and they are excluded everywhere else on this page.
          setCostBaseTransactions(
            (data.items || []).filter((row) => row.reviewStatus !== "rejected"),
          );
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load cost base transactions:", error);
          setCostBaseError("Failed to load cost base transactions.");
        }
      } finally {
        if (!cancelled) setIsCostBaseLoading(false);
      }
    }

    loadCostBase();
    return () => {
      cancelled = true;
    };
  }, [propertyId, sessionToken, refreshTrigger]);

  useEffect(() => {
    if (!sessionToken || !propertyId) return;
    let cancelled = false;

    async function loadSettlement() {
      setIsSettlementLoading(true);
      try {
        const res = await fetch(
          `/api/properties/${encodeURIComponent(propertyId)}/settlement-entries`,
          { headers: { Authorization: `Bearer ${sessionToken}` } },
        );
        if (cancelled) return;
        if (!res.ok) {
          // A property that has never been settled has no rows rather than an
          // error, so a failure here is a real one — surface it instead of
          // silently showing the six defaults as if they were saved.
          setSettlementError("Failed to load settlement entries.");
          setFundingSources(defaultFundingRows());
          loadedSettlementIdsRef.current = [];
          return;
        }
        const data = (await res.json()) as { items?: CoreSettlementEntry[] };
        if (cancelled) return;
        const items = data.items || [];
        setFundingSources(
          items.length > 0 ? items.map(settlementEntryToRow) : defaultFundingRows(),
        );
        loadedSettlementIdsRef.current = items.map((item) => item.id);
        setSettlementError("");
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load settlement entries:", error);
          setSettlementError("Failed to load settlement entries.");
          setFundingSources(defaultFundingRows());
          loadedSettlementIdsRef.current = [];
        }
      } finally {
        if (!cancelled) setIsSettlementLoading(false);
      }
    }

    loadSettlement();
    return () => {
      cancelled = true;
    };
  }, [propertyId, sessionToken]);

  // The manual cost base rows. Unlike the funding grid there are no seeded
  // defaults to fall back on: an empty cost base is the normal state for a
  // property nobody has itemised yet, so a failure must read as a failure and
  // not as "nothing recorded".
  useEffect(() => {
    if (!sessionToken || !propertyId) return;
    let cancelled = false;

    async function loadCostBaseEntries() {
      setIsCostBaseEntriesLoading(true);
      try {
        const res = await fetch(
          `/api/properties/${encodeURIComponent(propertyId)}/cost-base`,
          { headers: { Authorization: `Bearer ${sessionToken}` } },
        );
        if (cancelled) return;
        if (!res.ok) {
          setCostBaseEntryError("Failed to load cost base entries.");
          loadedCostBaseIdsRef.current = [];
          return;
        }
        const data = (await res.json()) as { items?: CoreCostBaseEntry[] };
        if (cancelled) return;
        if (cancelled) return;
        applyCostBaseItems(data.items || []);
        setCostBaseEntryError("");
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load cost base entries:", error);
          setCostBaseEntryError("Failed to load cost base entries.");
          loadedCostBaseIdsRef.current = [];
        }
      } finally {
        if (!cancelled) setIsCostBaseEntriesLoading(false);
      }
    }

    loadCostBaseEntries();
    return () => {
      cancelled = true;
    };
  }, [propertyId, sessionToken]);

  /**
   * The property's real cost base transactions.
   *
   * Migration 0032 made `cost_base` a first-class transaction type with five
   * seeded categories, so this is a plain filtered read. What it replaces was a
   * literal array — Property Purchase $500,000, Legal Fees $5,500, Stamp Duty
   * $10,000 — that a loop then overwrote in place if a loaded transaction's
   * category name happened to contain "purchase" / "stamp" / "legal". With no
   * match the invented figures rendered as if they were real, and a cost base
   * category outside those three words never got a row at all.
   */
  const costBaseAutoRowsAll = useMemo(() => {
    return costBaseTransactions
      // Selling Cost transactions belong to the sale (Capital Gain, step 2),
      // never to the purchase settlement.
      .filter((t) => !isSellingCostCategory(t.categoryName || ""))
      .map((t) => {
      // Prefer the split figures: they are this property's slice of a bill that
      // may be shared with another property. transaction* is the whole bill.
      const grossVal = t.splitGrossAmount ?? t.transactionGrossAmount;
      const gstVal = t.splitGstAmount ?? t.transactionGstAmount;
      const netVal = t.splitNetAmount ?? t.transactionNetAmount;

      return {
        id: t.transactionId,
        category: t.subcategoryName && t.subcategoryName !== "General"
          ? `${t.categoryName} — ${t.subcategoryName}`
          : t.categoryName,
        description: t.description || "",
        date: t.invoiceDate,
        // ruleId is the only provenance the list response carries: a rule fires
        // during reconciliation, so a row with one came in off a bank line
        // rather than being typed in. There is no reconciliation_id on this
        // endpoint to be more precise than that.
        source: t.ruleId != null ? "Reconciliation" : "Manual Entry",
        gross: Math.abs(grossVal),
        gst: Math.abs(gstVal),
        net: Math.abs(netVal),
        isFunding: isFundingCategoryName(t.categoryName || ""),
      };
    });
  }, [costBaseTransactions]);

  // What the property cost (Property Cost group) vs how it was paid: a cost
  // base transaction under a settlement-funding category (Deposit, Loan, …)
  // is funding, so it counts with Amount Settled By, not as a cost.
  const costBaseAutoRows = useMemo(() => costBaseAutoRowsAll.filter((r) => !r.isFunding), [costBaseAutoRowsAll]);
  const fundingTxnRows = useMemo(() => costBaseAutoRowsAll.filter((r) => r.isFunding), [costBaseAutoRowsAll]);

  /**
   * The one place these figures are totalled. Every table footer, summary card,
   * settlement box and CSV line reads from here, so they cannot disagree.
   *
   * There is deliberately no `grand` any more. It used to mean auto + manual,
   * but the two halves no longer belong to the same section: `manual` IS the
   * cost base, and `propertyCost` (the cost_base transactions) is now a group
   * under Settlement Entries. A single "grand total" spanning both would be the
   * same category error as the old one that added auto NET to manual GROSS.
   */
  const costBaseTotals = useMemo(() => {
    const propertyCost = sumTriples(costBaseAutoRows);
    const manual = sumTriples(manualCostBaseRows.map(manualCostBaseRowTriple));
    // Total Property Cost Base for CGT: manual items + transaction items,
    // added. Mark as Sold uses the same total (server-side).
    const total = addTriples(manual, propertyCost);
    return { propertyCost, manual, total };
  }, [costBaseAutoRows, manualCostBaseRows]);

  const fundingTotals = useMemo(
    () => addTriples(sumTriples(fundingSources.map(fundingRowTriple)), sumTriples(fundingTxnRows)),
    [fundingSources, fundingTxnRows],
  );

  /**
   * Settlement Difference = Property Cost (from transactions) − Amount Settled
   * By. It is 0 when the purchase is fully funded (deposit + loan + bank …).
   * The manual Property Cost Base is not part of it: that is the CGT cost
   * base, a different question. (Changed 2026-12-22 at the client's request;
   * it used to be manual − (Property Cost + funding), comparing two unrelated
   * figures.)
   */
  const settlementDifference = useMemo(
    () => subtractTriples(costBaseTotals.propertyCost, fundingTotals),
    [costBaseTotals, fundingTotals],
  );

  const handleExportCostBaseCsv = () => {
    if (!property) return;
    const esc = (value: string | number | null | undefined) => {
      const s = value == null ? "" : String(value);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const money = (value: number) => value.toFixed(2);

    const lines: string[] = [];
    lines.push(`--- PROPERTY COST BASE - ${property.name} ---`);
    lines.push(`Contract Date: ${formatDisplayDate(contractDate)}`);
    lines.push(`Settlement Date: ${formatDisplayDate(settlementDate)}`);
    lines.push("");

    const triple = (t: MoneyTriple) => [money(t.gross), money(t.gst), money(t.net)];

    // The export follows the screen's grouping exactly. It used to lead with the
    // auto-filled transactions as part of the cost base; those are now a group
    // under Settlement Entries, and a CSV that still grouped them the old way
    // would foot to a different set of subtotals than the page it came from.
    lines.push("--- PROPERTY COST BASE (MANUAL) ---");
    lines.push(["Category", "Description", "Gross", "GST", "Net"].map(esc).join(","));
    for (const r of manualCostBaseRows) {
      lines.push([r.category, r.description || "", ...triple(manualCostBaseRowTriple(r))].map(esc).join(","));
    }
    lines.push(["Property Cost Base (manual)", "", ...triple(costBaseTotals.manual)].map(esc).join(","));
    lines.push(["Property Cost (from transactions)", "", ...triple(costBaseTotals.propertyCost)].map(esc).join(","));
    lines.push(["Total Property Cost Base (for CGT)", "", ...triple(costBaseTotals.total)].map(esc).join(","));
    lines.push("");

    // Settlement entries are exported here and nowhere else: neither group is a
    // transaction the other reports read — the funding lines are their own
    // table, and the Property Cost lines are excluded from P&L by type.
    lines.push("--- SETTLEMENT ENTRIES: PROPERTY COST (FROM TRANSACTIONS) ---");
    lines.push(["Date", "Category", "Description", "Source", "Gross", "GST", "Net"].map(esc).join(","));
    for (const r of costBaseAutoRows) {
      lines.push([
        formatDisplayDate((r.date || "").slice(0, 10)),
        r.category,
        r.description,
        `Source: ${r.source}`,
        money(r.gross), money(r.gst), money(r.net),
      ].map(esc).join(","));
    }
    lines.push(["Total Property Cost", "", "", "", ...triple(costBaseTotals.propertyCost)].map(esc).join(","));
    lines.push("");

    lines.push("--- SETTLEMENT ENTRIES: AMOUNT SETTLED BY ---");
    lines.push(["Funding Source", "Description", "Gross", "GST", "Net"].map(esc).join(","));
    for (const r of fundingSources) {
      lines.push([r.name, r.description || "", ...triple(fundingRowTriple(r))].map(esc).join(","));
    }
    for (const r of fundingTxnRows) {
      lines.push([r.category, `${r.description} (from transactions)`.trim(), ...triple(r)].map(esc).join(","));
    }
    lines.push(["Total Amount Settled By", "", ...triple(fundingTotals)].map(esc).join(","));
    lines.push("");

    lines.push(["", "", "Gross", "GST", "Net"].map(esc).join(","));
    lines.push(["Property Cost (from transactions)", "", ...triple(costBaseTotals.propertyCost)].map(esc).join(","));
    lines.push(["- Amount Settled By", "", ...triple(fundingTotals)].map(esc).join(","));
    lines.push(["Settlement Difference", "", ...triple(settlementDifference)].map(esc).join(","));

    const safeName = (property.name || propertyId).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "Property";
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `Cost_Base_${safeName}_Export.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const formatDisplayDate = (dateStr: string) => formatDateAU(dateStr, "-");

  const handleAddManualCostBaseRow = () => {
    setCostBaseSaved(false);
    setManualCostBaseRows(prev => [
      ...prev,
      { key: nextCostBaseDraftKey(), entryId: "", category: "", description: "", date: "", gross: "", gst: "" }
    ]);
  };

  // Removes the row from the grid only. The entry itself is deleted on save, so
  // a mis-click is recoverable by leaving the page without saving.
  const handleDeleteManualCostBaseRow = (key: string) => {
    setCostBaseSaved(false);
    setManualCostBaseRows(prev => prev.filter(r => r.key !== key));
  };

  const handleUpdateManualCostBaseRow = (key: string, field: "category" | "description" | "date" | "gross" | "gst", value: string) => {
    setCostBaseSaved(false);
    setManualCostBaseRows(prev => prev.map(r => r.key === key ? { ...r, [field]: value } : r));
  };

  const handleAddFundingSource = () => {
    setSettlementSaved(false);
    setFundingSources(prev => [
      ...prev,
      { key: nextFundingDraftKey(), entryId: "", name: "", amount: "0.00", gst: "0.00", description: "" }
    ]);
  };

  // Removes the row from the grid only. The entry itself is deleted on save, so
  // a mis-click is recoverable by leaving the page without saving.
  const handleDeleteFundingSource = (key: string) => {
    setSettlementSaved(false);
    setFundingSources(prev => prev.filter(r => r.key !== key));
  };

  const handleUpdateFundingSource = (key: string, field: "name" | "amount" | "gst" | "description", val: string) => {
    setSettlementSaved(false);
    setFundingSources(prev => prev.map(r => r.key === key ? { ...r, [field]: val } : r));
  };

  /**
   * Reconciles the settlement grid against the entries behind it: POST the
   * rows with no id, PATCH the rest, DELETE the ids that were loaded but are no
   * longer on screen, then re-read so new rows pick up their ids.
   *
   * Without that re-read a second save would create a duplicate of everything
   * just added — the same failure mode the borrowing cost grid guards against.
   */
  const handleSaveSettlement = async () => {
    if (!sessionToken || isSavingSettlement) return;

    for (const row of fundingSources) {
      if (!row.name.trim()) {
        setSettlementError("Every funding source needs a name.");
        return;
      }
      const amount = Number.parseFloat(row.amount);
      if (row.amount.trim() !== "" && !Number.isFinite(amount)) {
        setSettlementError(`"${row.name.trim()}" has a gross amount that is not a number.`);
        return;
      }
      const gst = Number.parseFloat(row.gst);
      if (row.gst.trim() !== "" && !Number.isFinite(gst)) {
        setSettlementError(`"${row.name.trim()}" has a GST amount that is not a number.`);
        return;
      }
      // Same rule the backend enforces, checked here so the message names the
      // row instead of coming back as a bare "gst_amount cannot exceed amount".
      const grossValue = fundingRowGross(row);
      const gstValue = fundingRowGst(row);
      if (gstValue !== 0 && (grossValue * gstValue < 0 || Math.abs(gstValue) > Math.abs(grossValue) + 0.005)) {
        setSettlementError(`"${row.name.trim()}" has GST larger than, or the opposite sign to, its gross amount.`);
        return;
      }
    }

    setIsSavingSettlement(true);
    setSettlementError("");
    setSettlementSaved(false);

    try {
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      };
      const base = `/api/properties/${encodeURIComponent(propertyId)}/settlement-entries`;

      const remainingIds = new Set(
        fundingSources.map((row) => row.entryId).filter(Boolean),
      );
      const deletedIds = loadedSettlementIdsRef.current.filter(
        (id) => !remainingIds.has(id),
      );

      const body = (row: FundingRow, index: number) => ({
        entry_type: row.name.trim(),
        amount: fundingRowGross(row),
        gst_amount: fundingRowGst(row),
        description: row.description.trim() || null,
        // Position is the grid order, so a reordered or newly inserted row
        // comes back where the accountant left it.
        position: index,
      });

      const responses = await Promise.all([
        ...fundingSources.map((row, index) =>
          row.entryId
            ? fetch(`${base}/${encodeURIComponent(row.entryId)}`, {
              method: "PATCH",
              headers: authHeaders,
              body: JSON.stringify(body(row, index)),
            })
            : fetch(base, {
              method: "POST",
              headers: authHeaders,
              body: JSON.stringify(body(row, index)),
            }),
        ),
        ...deletedIds.map((id) =>
          fetch(`${base}/${encodeURIComponent(id)}`, {
            method: "DELETE",
            headers: authHeaders,
          }),
        ),
      ]);

      const failed = responses.filter((res) => !res.ok);
      if (failed.length > 0) {
        const detail = (await failed[0].json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        setSettlementError(
          detail?.message || detail?.error || "Failed to save settlement entries.",
        );
        return;
      }

      const reread = await fetch(base, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      if (reread.ok) {
        const data = (await reread.json()) as { items?: CoreSettlementEntry[] };
        const items = data.items || [];
        setFundingSources(items.map(settlementEntryToRow));
        loadedSettlementIdsRef.current = items.map((item) => item.id);
      }

      setSettlementSaved(true);
      setTimeout(() => setSettlementSaved(false), 3000);
    } catch (error) {
      console.error("Failed to save settlement entries:", error);
      setSettlementError("Failed to save settlement entries.");
    } finally {
      setIsSavingSettlement(false);
    }
  };

  /**
   * Reconciles the cost base grid against the entries behind it — the same
   * POST-new / PATCH-existing / DELETE-missing pass as handleSaveSettlement,
   * against property_cost_base.
   *
   * The re-read at the end is what stops a second save duplicating everything
   * just added: without it the new rows still carry an empty entryId and would
   * POST again.
   */
  const handleSaveCostBase = async () => {
    if (!sessionToken || isSavingCostBase) return;

    if (contractDate && settlementDate && contractDate > settlementDate) {
      setCostBaseEntryError("The contract date can't be after the settlement date.");
      return;
    }

    for (const row of manualCostBaseRows) {
      if (!row.category.trim()) {
        setCostBaseEntryError("Every cost base row needs a category.");
        return;
      }
      if (row.gross.trim() !== "" && !Number.isFinite(Number.parseFloat(row.gross))) {
        setCostBaseEntryError(`"${row.category.trim()}" has a gross amount that is not a number.`);
        return;
      }
      if (row.gst.trim() !== "" && !Number.isFinite(Number.parseFloat(row.gst))) {
        setCostBaseEntryError(`"${row.category.trim()}" has a GST amount that is not a number.`);
        return;
      }
      // Same rule the backend enforces, checked here so the message names the
      // row instead of coming back as a bare "gst_amount cannot exceed amount".
      const { gross, gst } = manualCostBaseRowTriple(row);
      if (gst !== 0 && (gross * gst < 0 || Math.abs(gst) > Math.abs(gross) + 0.005)) {
        setCostBaseEntryError(`"${row.category.trim()}" has GST larger than, or the opposite sign to, its gross amount.`);
        return;
      }
    }

    setIsSavingCostBase(true);
    setCostBaseEntryError("");
    setCostBaseSaved(false);

    try {
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      };
      const base = `/api/properties/${encodeURIComponent(propertyId)}/cost-base`;

      // The dates go first: a rejected date then leaves the rows unsaved too,
      // rather than half the panel. A settlement date can't be cleared, only changed.
      const datePatch: Record<string, string> = {};
      if (contractDate !== (property?.contractDate ?? "").slice(0, 10)) {
        datePatch.contract_date = contractDate;
      }
      if (settlementDate && settlementDate !== (property?.settlementDate ?? "").slice(0, 10)) {
        datePatch.settlement_date = settlementDate;
      }
      if (Object.keys(datePatch).length > 0) {
        const dateRes = await fetch(`/api/properties/${encodeURIComponent(propertyId)}`, {
          method: "PATCH",
          headers: authHeaders,
          body: JSON.stringify(datePatch),
        });
        if (!dateRes.ok) {
          const detail = (await dateRes.json().catch(() => null)) as {
            error?: string;
            message?: string;
          } | null;
          setCostBaseEntryError(detail?.message || detail?.error || "Failed to save the contract and settlement dates.");
          return;
        }
        setProperty((prev) =>
          prev ? { ...prev, contractDate: contractDate || null, settlementDate: settlementDate || prev.settlementDate } : prev,
        );
      }

      const remainingIds = new Set(
        manualCostBaseRows.map((row) => row.entryId).filter(Boolean),
      );
      const deletedIds = loadedCostBaseIdsRef.current.filter(
        (id) => !remainingIds.has(id),
      );

      const body = (row: ManualCostBaseRow, index: number) => {
        const { gross, gst } = manualCostBaseRowTriple(row);
        return {
          category: row.category.trim(),
          description: row.description.trim() || null,
          date: row.date,
          gross_amount: gross,
          gst_amount: gst,
          // Position is the grid order, so a reordered or newly inserted row
          // comes back where the accountant left it.
          position: index,
        };
      };

      const responses = await Promise.all([
        ...manualCostBaseRows.map((row, index) =>
          row.entryId
            ? fetch(`${base}/${encodeURIComponent(row.entryId)}`, {
              method: "PATCH",
              headers: authHeaders,
              body: JSON.stringify(body(row, index)),
            })
            : fetch(base, {
              method: "POST",
              headers: authHeaders,
              body: JSON.stringify(body(row, index)),
            }),
        ),
        ...deletedIds.map((id) =>
          fetch(`${base}/${encodeURIComponent(id)}`, {
            method: "DELETE",
            headers: authHeaders,
          }),
        ),
      ]);

      const failed = responses.filter((res) => !res.ok);
      if (failed.length > 0) {
        const detail = (await failed[0].json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        setCostBaseEntryError(
          detail?.message || detail?.error || "Failed to save cost base entries.",
        );
        return;
      }

      const reread = await fetch(base, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      if (reread.ok) {
        const data = (await reread.json()) as { items?: CoreCostBaseEntry[] };
        applyCostBaseItems(data.items || []);
      }

      setCostBaseSaved(true);
      setTimeout(() => setCostBaseSaved(false), 3000);
    } catch (error) {
      console.error("Failed to save cost base entries:", error);
      setCostBaseEntryError("Failed to save cost base entries.");
    } finally {
      setIsSavingCostBase(false);
    }
  };

  const handleAddBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!property) return;
    if (!selectedCatId || !selectedSubcatId || !balanceDate || !balanceGross) {
      setBalanceError("Please fill out all required fields.");
      return;
    }

    setIsSubmittingBalance(true);
    setBalanceError("");

    try {
      const grossNum = parseFloat(balanceGross);
      const gstNum = parseFloat(balanceGst) || 0;

      const body = {
        type: addBalanceType,
        category_id: Number(selectedCatId),
        subcategory_id: Number(selectedSubcatId),
        invoice_date: balanceDate,
        gross_amount: addBalanceType === "expense" ? -Math.abs(grossNum) : Math.abs(grossNum),
        gst_amount: addBalanceType === "expense" ? -Math.abs(gstNum) : Math.abs(gstNum),
        description: balanceDesc.trim() || null,
        is_asset_purchase: false,
        splits: [{ property_id: propertyId, split_percentage: 100 }]
      };

      const res = await fetch(`/api/entities/${encodeURIComponent(property.entityId)}/transactions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`
        },
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || data.error || "Failed to save balance.");
      }

      setIsAddBalanceOpen(false);
      setBalanceGross("");
      setBalanceGst("");
      setBalanceDesc("");
      setRefreshTrigger(prev => prev + 1);
    } catch (err: any) {
      setBalanceError(err.message || "Failed to save balance.");
    } finally {
      setIsSubmittingBalance(false);
    }
  };

  // The hero cards' Total Income / Total Expenses / Net Profit used to be summed
  // HERE, from the `transactions` array, while the P&L statement below read the
  // server aggregate. Two computations over different inputs cannot agree, and
  // they disagreed in six independent ways — every one of them making the cards
  // read higher or lower than the statement they sit above:
  //
  //   PERIOD       the cards summed all time; the statement is one financial year
  //   PAGING       the cards summed ONE page of rows and called it a total
  //   GRAIN        containers of part-private bills were summed whole, so the
  //                private slice was deducted (pnlRowFilter takes has_children
  //                = false, the money grain from migration 0036)
  //   CAPITAL      asset purchases were expensed in their purchase year instead
  //                of being depreciated over their effective life
  //   REJECTED     transactions the accountant had refused still counted
  //   DEPRECIATION the Div 40/43 deduction was missing entirely
  //
  // So the cards now read `pnlTotals`, the same server figures the statement
  // prints. All that is left of the old summary is the row COUNT, and that comes
  // from the response envelope's `total` rather than the length of one page.
  const transactionCount = transactionTotal ?? transactions.length;

  // Every GST figure below comes from GET /properties/{id}/gst-summary. It is
  // deliberately NOT derived from `transactions`: that array is capped at 100
  // rows server-side, spans all time rather than the selected BAS quarter, and
  // would need to replicate the type/review-status bucketing rules (1B counts
  // cost_base but not personal; rejected rows are excluded) that the aggregate
  // already applies.
  const gstSales = gstSummary?.gstOnSales ?? 0;
  const gstPurchases = gstSummary?.gstOnPurchases ?? 0;
  const totalIncomeVal = gstSummary?.salesNet ?? 0;
  const totalSalesVal = gstSummary?.g1TotalSales ?? 0;

  // Kept as purchases - sales to preserve this modal's existing sign
  // convention, where a positive value reads as a refund from the ATO.
  const refundOrPayment = gstPurchases - gstSales;
  // The label comes from the server's outcome: the sign above alone reads a
  // nil period (both zero) as "Refund Due".
  const gstOutcomeText = gstOutcomeLabel(gstSummary?.outcome ?? "nil");

  const gstPeriodLabel = gstSummary?.period.label ?? "";

  const loadGstSummary = useCallback(async () => {
    if (!sessionToken || !propertyId) return;
    setIsGstLoading(true);
    setGstError(null);
    try {
      const params = new URLSearchParams({
        financial_year: String(gstFinancialYear),
      });
      if (gstQuarter !== 0) params.set("quarter", String(gstQuarter));

      const res = await fetch(
        `/api/properties/${encodeURIComponent(propertyId)}/gst-summary?${params.toString()}`,
        { headers: { Authorization: `Bearer ${sessionToken}` } },
      );
      if (!res.ok) {
        throw new Error(`Could not load the GST summary (${res.status}).`);
      }
      setGstSummary((await res.json()) as CoreGstSummary);
    } catch (err) {
      setGstSummary(null);
      setGstError(
        err instanceof Error ? err.message : "Could not load the GST summary.",
      );
    } finally {
      setIsGstLoading(false);
    }
  }, [sessionToken, propertyId, gstFinancialYear, gstQuarter]);

  // Loaded on mount, not on modal open: the GST-on-purchase/sales stat cards
  // above the fold read the same figures, so they must be populated before the
  // modal is ever opened.
  useEffect(() => {
    void loadGstSummary();
  }, [loadGstSummary]);

  const formatGst = (val: number) => {
    const formatted = Math.abs(val).toLocaleString("en-AU", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `A$ ${formatted}`;
  };

  const handleExportGstCsv = () => {
    if (!property) return;
    const lines = [
      `GST Summary - ${property.name || 'Property'}`,
      gstPeriodLabel
        ? `${gstPeriodLabel} (${gstSummary?.period.from} to ${gstSummary?.period.to})`
        : `Current period`,
      `Accruals basis - dated by invoice date`,
      ``,
      `Code,Field,Amount`,
      `G1,Total Sales,${formatGst(totalSalesVal)}`,
      `1A,GST on Sales,${formatGst(gstSales)}`,
      `1B,GST on Purchases,${formatGst(gstPurchases)}`,
      `9,Refund / Payment Due,${formatGst(Math.abs(refundOrPayment))}`,
      ``,
      `${gstOutcomeText},,${formatGst(Math.abs(refundOrPayment))}`
    ];

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `GST_Summary_${(property.name || "Property").replace(/\s+/g, "_")}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Both panels read the server rather than this page's `transactions` array.
  //
  // That array is one capped page of split-level rows at display grain, so
  // filtering it for personal spending missed every partial private-use split
  // (the personal child is hidden there and its container is typed 'expense')
  // and truncated the rest. Neither hook invents a fallback: empty is empty.
  //
  // The property scope sums per-property SLICES, so a bill split across two
  // properties contributes only its own share here.
  const personal = usePersonalSummary("property", propertyId);
  const assets = useAssetTransactions("property", propertyId);

  const personalBreakdown = useMemo(() => {
    const categories = personal.summary?.categories ?? [];
    return {
      // Already signed by the API.
      expenses: categories.map((c) => ({
        category: personalCategoryLabel(c),
        amount: c.grossAmount,
      })),
      totalExpense: personal.summary?.totalGross ?? 0,
    };
  }, [personal.summary]);

  const assetTransactionsList = useMemo(
    () =>
      assets.rows.map((t) => ({
        id: t.id,
        description: assetItemName(t),
        category: t.categoryName || "—",
        property: t.propertyNames?.[0] || property?.name || "—",
        date: formatDate(t.invoiceDate),
        // The purchase price, signed as money out. The year-one deduction is
        // quoted on the All Transactions grid and in the depreciation module,
        // not in this panel.
        amount: -(t.grossAmount ?? 0),
      })),
    [assets.rows, property],
  );

  /**
   * Every money figure on this page prints to the cent.
   *
   * This used to be `Math.round(...)` with maximumFractionDigits: 0, which made
   * the three summary cards disagree with the statement directly beneath them:
   * the P&L API returns NUMERIC(14,2) figures and the statement table prints
   * them with formatPLAmount, so a property whose net profit was 122,580.96
   * read "A$ 122,581" on the card and "122,580.96" in the table. The API is the
   * authority and it is already exact — rounding here was inventing a figure.
   *
   * The locale is pinned to en-AU rather than left to the browser, matching
   * formatAud and formatGst above: a viewer with a de-DE locale would otherwise
   * get "122.580,96" on these cards and "122,580.96" everywhere else.
   */
  const formatAmount = (num: number) => {
    const absVal = Math.abs(num).toLocaleString("en-AU", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (num < 0) {
      return `-A$ ${absVal}`;
    }
    return `A$ ${absVal}`;
  };

  /**
   * A summary-card figure, or an em dash until the server's statement is in hand.
   * See pnlReady: pnlTotals coalesces absent figures to 0, and a confident
   * "A$ 0" reads as "this property earned nothing" rather than "still loading".
   */
  const pnlCardAmount = (value: number) => (pnlReady ? formatAmount(value) : "—");


  if (isLoading) {
    return (
      <Skeleton
        name="property-detail-page"
        loading
        fallback={<PropertyDetailSkeleton />}
      >
        <PropertyDetailSkeleton />
      </Skeleton>
    );
  }

  if (!property) {
    return (
      <section className="client-detail-page property-detail-page property-detail-shell">
        <Link href={backHref} className="entity-wizard-back">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          Back to {backLabel}
        </Link>
        <p className="entity-wizard-error">
          {errorMessage || "Property not found."}
        </p>
      </section>
    );
  }

  const entityDisabled = entity?.enabled === false;
  const propertyDisabled = property.enabled === false;
  const writesBlocked = entityDisabled || propertyDisabled;

  return (
    <>
      <style>{`
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        .dropdown-item-hover:hover {
          background-color: #f1f5f9 !important;
        }
      `}</style>
      <section className="client-detail-page property-detail-page property-detail-shell">
        {showPnLStatement ? (
          <>
            {/* P&L Back Button */}
            <div style={{ marginBottom: "20px" }}>
              <button
                onClick={() => setShowPnLStatement(false)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  background: "none",
                  border: "none",
                  color: "#475569",
                  fontSize: "14px",
                  fontWeight: 600,
                  cursor: "pointer",
                  padding: 0
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "16px", height: "16px", stroke: "currentColor", strokeWidth: 2.5, fill: "none" }}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
                </svg>
                Back to Property
              </button>
            </div>

            {/* P&L Header */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "28px" }}>
              <div>
                <h1 style={{ margin: 0, fontSize: "28px", fontWeight: 800, color: "#1c244b" }}>Profit & Loss Statement</h1>
                <p style={{ margin: "4px 0 0 0", fontSize: "14px", color: "#64748b", fontWeight: 500 }}>
                  {/* No invented entity name. This header sits above a tax
                      statement; "Smith & Co." appearing on a property whose
                      entity has not loaded is worse than the entity being
                      absent. */}
                  {[property.name, entity?.name, titleCase(property.propertyType)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                {/* The same control the hero summary cards carry, bound to the
                same pnlFinancialYear — so the cards and this statement can never
                report different years. */}
                <FinancialYearPicker
                  value={pnlFinancialYear}
                  onChange={setPnlFinancialYear}
                  isOpen={isPnlFyDropdownOpen}
                  setIsOpen={setIsPnlFyDropdownOpen}
                />

                {/* Compare Toggle */}
                <button
                  type="button"
                  onClick={() => setCompareWithPrevious(!compareWithPrevious)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    backgroundColor: "#ffffff",
                    padding: "0 24px 0 16px",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "9999px",
                    height: "44px",
                    cursor: "pointer",
                    outline: "none",
                    transition: "all 0.2s ease",
                    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)"
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = "#94a3b8";
                    e.currentTarget.style.backgroundColor = "#f8fafc";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = "#cbd5e1";
                    e.currentTarget.style.backgroundColor = "#ffffff";
                  }}
                >
                  {/* Switch Pill */}
                  <span
                    style={{
                      width: "46px",
                      height: "24px",
                      borderRadius: "999px",
                      backgroundColor: compareWithPrevious ? "#12b76a" : "#cbd5e1",
                      display: "inline-flex",
                      alignItems: "center",
                      padding: "2px",
                      transition: "background-color 0.2s ease"
                    }}
                  >
                    {/* Knob */}
                    <span
                      style={{
                        width: "20px",
                        height: "20px",
                        borderRadius: "50%",
                        backgroundColor: "#ffffff",
                        boxShadow: "0 1px 3px rgba(0, 0, 0, 0.2)",
                        transition: "transform 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                        transform: compareWithPrevious ? "translateX(22px)" : "translateX(0)"
                      }}
                    />
                  </span>

                  {/* Text */}
                  <span
                    style={{
                      fontSize: "15px",
                      fontWeight: 700,
                      color: "#1c244b",
                      whiteSpace: "nowrap"
                    }}
                  >
                    Compare with previous year
                  </span>
                </button>

                {/* Export Button. Disabled until the statement has loaded —
                    the CSV is written from the same response the screen
                    renders, so there is nothing to export before then. */}
                <button
                  onClick={handleExportPnLCsv}
                  disabled={!pnl.summary}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "0 16px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    backgroundColor: "#ffffff",
                    color: pnl.summary ? "#334155" : "#94a3b8",
                    fontSize: "14px",
                    fontWeight: 700,
                    height: "40px",
                    cursor: pnl.summary ? "pointer" : "not-allowed",
                    transition: "all 0.2s"
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "16px", height: "16px" }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                  </svg>
                  Export P&L
                </button>

                {/* Add Balance Button */}
                <button
                  onClick={() => setIsAddBalanceOpen(true)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "0 16px",
                    borderRadius: "8px",
                    border: "none",
                    backgroundColor: "#28336e",
                    color: "#ffffff",
                    fontSize: "14px",
                    fontWeight: 700,
                    height: "40px",
                    cursor: "pointer",
                    transition: "all 0.2s"
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = '#1f2753';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = '#28336e';
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" style={{ width: "12px", height: "12px" }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                  </svg>
                  Add Balance
                </button>
              </div>
            </div>

            {/* P&L load failure. The statement is cleared rather than left
                stale — a confident wrong total on a tax screen is worse than
                none — so this replaces the numbers instead of sitting above
                them. */}
            {pnl.error && (
              <div style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "16px",
                padding: "16px 20px",
                marginBottom: "24px",
                borderRadius: "12px",
                border: "1.5px solid #fecaca",
                backgroundColor: "#fef2f2"
              }}>
                <span style={{ fontSize: "13.5px", fontWeight: 600, color: "#b91c1c" }}>
                  {pnl.error}
                </span>
                <button
                  type="button"
                  onClick={pnl.reload}
                  style={{
                    padding: "8px 14px",
                    borderRadius: "8px",
                    border: "1px solid #fecaca",
                    backgroundColor: "#ffffff",
                    color: "#b91c1c",
                    fontSize: "13px",
                    fontWeight: 700,
                    cursor: "pointer",
                    flexShrink: 0
                  }}
                >
                  Try again
                </button>
              </div>
            )}

            {(() => {
              if (pnl.isLoading && !pnl.summary) {
                const placeholder = (height: string) => ({
                  height,
                  borderRadius: "16px",
                  backgroundColor: "#e2e8f0",
                  opacity: 0.6
                });
                return (
                  <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "20px" }}>
                      {[0, 1, 2].map((i) => (
                        <div key={`pnl-card-skeleton-${i}`} style={placeholder("108px")} />
                      ))}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1.7fr 1fr", gap: "24px", alignItems: "start" }}>
                      <div style={placeholder("420px")} />
                      <div style={placeholder("420px")} />
                    </div>
                  </div>
                );
              }

              const summary = pnl.summary;
              if (!summary) return null;

              const formatPLAmount = (num: number) =>
                num.toLocaleString("en-AU", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2
                });

              const {
                incomeCurrent,
                incomePrevious,
                expenseCurrent,
                expensePrevious,
                netCurrent,
                netPrevious
              } = pnlTotals;

              const incomeChangePct = pnlChangePct(incomeCurrent, incomePrevious);
              const expenseChangePct = pnlChangePct(expenseCurrent, expensePrevious);
              const netChangeDiff = netCurrent - netPrevious;

              // A change line is only drawn when there is a prior year to
              // compare against. The old version rendered a hardcoded "▲ 0.0%"
              // and a hardcoded "▼ Loss widened" regardless of direction, so a
              // brand-new property reported confident movement against nothing.
              const changeLine = (pct: number | null, higherIsGood: boolean) => {
                if (pct === null) {
                  return (
                    <div style={{ fontSize: "13px", fontWeight: 700, color: "#94a3b8", marginTop: "8px" }}>
                      No {summary.comparison.label} figure
                    </div>
                  );
                }
                const good = pct >= 0 ? higherIsGood : !higherIsGood;
                return (
                  <div style={{
                    fontSize: "13px",
                    fontWeight: 700,
                    color: good ? "#10b981" : "#ef4444",
                    marginTop: "8px",
                    display: "flex",
                    alignItems: "center",
                    gap: "4px"
                  }}>
                    {pct >= 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}% vs {summary.comparison.label}
                  </div>
                );
              };

              const isEmpty =
                summary.income.length === 0 &&
                summary.expenses.length === 0 &&
                summary.deductions.length === 0;

              const columnCount = compareWithPrevious ? 6 : 4;

              const amountCells = (
                current: { gross: number; gst: number; net: number },
                previous: { gross: number; gst: number; net: number },
                bold: boolean,
                color: string,
                higherIsGood: boolean
              ) => {
                const pct = pnlChangePct(current.gross, previous.gross);
                const cellBase = {
                  textAlign: "right" as const,
                  padding: bold ? "14px 8px" : "12px 8px",
                  fontSize: "13.5px",
                  fontWeight: bold ? 700 : 600,
                  color: bold ? color : "#475569"
                };
                return (
                  <>
                    {compareWithPrevious && (
                      <td style={cellBase}>{formatPLAmount(previous.gross)}</td>
                    )}
                    <td style={cellBase}>{formatPLAmount(current.gross)}</td>
                    <td style={{ ...cellBase, fontWeight: bold ? 700 : 500, color: bold ? color : "#64748b" }}>
                      {formatPLAmount(current.gst)}
                    </td>
                    <td style={{ ...cellBase, color: bold ? color : "#1e293b" }}>
                      {formatPLAmount(current.net)}
                    </td>
                    {compareWithPrevious && (
                      <td style={{
                        textAlign: "right",
                        padding: bold ? "14px 8px" : "12px 8px",
                        fontSize: "13px",
                        fontWeight: 700,
                        color: pct === null
                          ? "#94a3b8"
                          : (pct >= 0) === higherIsGood ? "#10b981" : "#ef4444"
                      }}>
                        {pct === null ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`}
                      </td>
                    )}
                  </>
                );
              };

              const bandHeader = (key: string, label: string) => (
                <tr key={key} style={{ backgroundColor: "#f8fafc" }}>
                  <td colSpan={columnCount} style={{ padding: "8px 8px", fontSize: "12px", fontWeight: 800, color: "#1c244b" }}>
                    {label}
                  </td>
                </tr>
              );

              const detailRow = (
                key: string,
                label: string,
                current: { gross: number; gst: number; net: number },
                previous: { gross: number; gst: number; net: number },
                higherIsGood: boolean
              ) => (
                <tr key={key} style={{ borderBottom: "1px solid #f1f5f9" }}>
                  <td style={{ padding: "12px 8px 12px 16px", fontSize: "13.5px", fontWeight: 500, color: "#334155" }}>
                    {label}
                  </td>
                  {amountCells(current, previous, false, "#334155", higherIsGood)}
                </tr>
              );

              const totalRow = (
                key: string,
                label: string,
                current: { gross: number; gst: number; net: number },
                previous: { gross: number; gst: number; net: number },
                color: string,
                higherIsGood: boolean
              ) => (
                <tr key={key} style={{ borderBottom: "1.5px solid #e2e8f0" }}>
                  <td style={{ padding: "14px 8px", fontSize: "13.5px", fontWeight: 700, color }}>{label}</td>
                  {amountCells(current, previous, true, color, higherIsGood)}
                </tr>
              );

              const spacerRow = (key: string) => (
                <tr key={key} style={{ backgroundColor: "#f8fafc", height: "10px" }}>
                  <td colSpan={columnCount} style={{ padding: 0 }}></td>
                </tr>
              );

              const maxExpenseVal = pnlTopExpenses.length > 0
                ? Math.max(pnlTopExpenses[0].amount, 1)
                : 1;
              const maxChartVal = Math.max(incomeCurrent, expenseCurrent, 1);

              return (
                <>
                  {/* P&L Metric Cards */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "20px", marginBottom: "24px" }}>
                    {/* TOTAL INCOME */}
                    <div style={{
                      backgroundColor: "#ffffff",
                      border: "1.5px solid #e2e8f0",
                      borderRadius: "16px",
                      padding: "20px 24px",
                      boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)",
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "center"
                    }}>
                      <div style={{ fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em" }}>TOTAL INCOME</div>
                      <div style={{ fontSize: "28px", fontWeight: 800, color: "#10b981", marginTop: "4px" }}>
                        A$ {formatPLAmount(incomeCurrent)}
                      </div>
                      {changeLine(incomeChangePct, true)}
                    </div>

                    {/* TOTAL EXPENSES — expenses plus depreciation, so that
                        income minus this equals the net profit beside it. The
                        table below keeps the two bands separate. */}
                    <div style={{
                      backgroundColor: "#ffffff",
                      border: "1.5px solid #e2e8f0",
                      borderRadius: "16px",
                      padding: "20px 24px",
                      boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)",
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "center"
                    }}>
                      <div style={{ fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                        TOTAL EXPENSES{summary.deductions.length > 0 ? " (INCL. DEPRECIATION)" : ""}
                      </div>
                      <div style={{ fontSize: "28px", fontWeight: 800, color: "#ef4444", marginTop: "4px" }}>
                        A$ {formatPLAmount(expenseCurrent)}
                      </div>
                      {changeLine(expenseChangePct, false)}
                    </div>

                    {/* NET PROFIT / (LOSS) — the one genuinely signed figure. */}
                    <div style={{
                      backgroundColor: "#28336e",
                      borderRadius: "16px",
                      padding: "20px 24px",
                      boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.1)",
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "center"
                    }}>
                      <div style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>NET PROFIT / (LOSS)</div>
                      <div style={{ fontSize: "28px", fontWeight: 800, color: "#ffffff", marginTop: "4px" }}>
                        {netCurrent < 0 ? "-" : ""}A$ {formatPLAmount(Math.abs(netCurrent))}
                      </div>
                      <div style={{
                        fontSize: "13px",
                        fontWeight: 700,
                        color: netChangeDiff >= 0 ? "#4ade80" : "#fca5a5",
                        marginTop: "8px",
                        display: "flex",
                        alignItems: "center",
                        gap: "4px"
                      }}>
                        {netChangeDiff >= 0 ? "▲" : "▼"} A$ {formatPLAmount(Math.abs(netChangeDiff))} vs {summary.comparison.label}
                      </div>
                    </div>
                  </div>

                  {/* P&L Layout Content */}
                  <div style={{ display: "grid", gridTemplateColumns: "1.7fr 1fr", gap: "24px", alignItems: "start" }}>
                    {/* Table Column */}
                    <div style={{
                      backgroundColor: "#ffffff",
                      borderRadius: "16px",
                      border: "1.5px solid #e2e8f0",
                      padding: "24px",
                      boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)"
                    }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
                        <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 800, color: "#1c244b" }}>Statement of Profit &amp; Loss</h3>
                        <span style={{
                          fontSize: "11px",
                          fontWeight: 700,
                          backgroundColor: "#f1f5f9",
                          color: "#475569",
                          padding: "4px 10px",
                          borderRadius: "9999px"
                        }}>
                          Reporting period: {formatDisplayDate(summary.period.from)} &ndash; {formatDisplayDate(summary.period.to)}
                        </span>
                      </div>

                      <table style={{ width: "100%", borderCollapse: "collapse" }}>
                        <thead>
                          <tr style={{ borderBottom: "1.5px solid #e2e8f0" }}>
                            <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em" }}>Category</th>
                            {compareWithPrevious && (
                              <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em" }}>{summary.comparison.label}</th>
                            )}
                            <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em" }}>Gross</th>
                            <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em" }}>GST</th>
                            <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em" }}>Net</th>
                            {compareWithPrevious && (
                              <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em" }}>Change</th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {isEmpty ? (
                            <tr>
                              <td colSpan={columnCount} style={{ padding: "48px 8px", textAlign: "center", fontSize: "13.5px", fontWeight: 600, color: "#64748b" }}>
                                No income or expenses recorded for {summary.period.label}.
                              </td>
                            </tr>
                          ) : (
                            <>
                              {bandHeader("band-income", "01 INCOME")}
                              {summary.income.map((line) =>
                                detailRow(
                                  `income-${line.categoryId}-${line.subcategoryId}`,
                                  pnlLineLabel(line),
                                  line.current,
                                  line.previous,
                                  true
                                )
                              )}
                              {totalRow(
                                "total-income",
                                "Total Income",
                                summary.totals.income.current,
                                summary.totals.income.previous,
                                "#10b981",
                                true
                              )}

                              {spacerRow("spacer-expense")}
                              {bandHeader("band-expense", "02 EXPENSE")}
                              {summary.expenses.map((line) =>
                                detailRow(
                                  `expense-${line.categoryId}-${line.subcategoryId}`,
                                  pnlLineLabel(line),
                                  line.current,
                                  line.previous,
                                  false
                                )
                              )}
                              {totalRow(
                                "total-expense",
                                "Total Expense",
                                summary.totals.expenses.current,
                                summary.totals.expenses.previous,
                                "#ef4444",
                                false
                              )}

                              {/* Depreciation is its own band: these lines have
                                  no transactions in the reporting year, only a
                                  schedule written when the asset was saved. */}
                              {summary.deductions.length > 0 && (
                                <>
                                  {spacerRow("spacer-depreciation")}
                                  {bandHeader("band-depreciation", "03 DEPRECIATION")}
                                  {summary.deductions.map((line) =>
                                    detailRow(
                                      `deduction-${line.kind}`,
                                      line.label,
                                      line.current,
                                      line.previous,
                                      false
                                    )
                                  )}
                                  {totalRow(
                                    "total-depreciation",
                                    "Total Depreciation",
                                    summary.totals.deductions.current,
                                    summary.totals.deductions.previous,
                                    "#ef4444",
                                    false
                                  )}
                                </>
                              )}

                              {/* Net Profit / (Loss) */}
                              <tr style={{ backgroundColor: "#28336e", color: "#ffffff" }}>
                                <td style={{ padding: "16px 12px", fontSize: "14px", fontWeight: 800, borderBottomLeftRadius: "8px", borderTopLeftRadius: "8px" }}>Net Profit / (Loss)</td>
                                {compareWithPrevious && (
                                  <td style={{ textAlign: "right", padding: "16px 12px", fontSize: "14px", fontWeight: 800 }}>
                                    {formatPLAmount(summary.totals.netProfit.previous.gross)}
                                  </td>
                                )}
                                <td style={{ textAlign: "right", padding: "16px 12px", fontSize: "14px", fontWeight: 800 }}>
                                  {formatPLAmount(summary.totals.netProfit.current.gross)}
                                </td>
                                <td style={{ textAlign: "right", padding: "16px 12px", fontSize: "14px", fontWeight: 800 }}>
                                  {formatPLAmount(summary.totals.netProfit.current.gst)}
                                </td>
                                <td style={{ textAlign: "right", padding: "16px 12px", fontSize: "14px", fontWeight: 800, borderBottomRightRadius: compareWithPrevious ? "0" : "8px", borderTopRightRadius: compareWithPrevious ? "0" : "8px" }}>
                                  {formatPLAmount(summary.totals.netProfit.current.net)}
                                </td>
                                {compareWithPrevious && (
                                  <td style={{ textAlign: "right", padding: "16px 12px", borderBottomRightRadius: "8px", borderTopRightRadius: "8px" }}>
                                    <span style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: "2px",
                                      backgroundColor: netChangeDiff < 0 ? "#ef4444" : "#10b981",
                                      color: "#ffffff",
                                      padding: "2px 8px",
                                      borderRadius: "4px",
                                      fontSize: "11px",
                                      fontWeight: 800
                                    }}>
                                      {netChangeDiff < 0 ? "▼" : "▲"} A$ {formatPLAmount(Math.abs(netChangeDiff))}
                                    </span>
                                  </td>
                                )}
                              </tr>
                            </>
                          )}
                        </tbody>
                      </table>

                      {/* The backend has only invoice_date, so this statement
                          is accruals basis. Said out loud so nobody transcribes
                          it onto a cash-basis return. */}
                      <p style={{ margin: "16px 0 0 0", fontSize: "11.5px", color: "#94a3b8", fontWeight: 600 }}>
                        Accruals basis &mdash; dated by invoice date. Asset purchases are excluded from expenses and
                        claimed through the depreciation schedule.
                      </p>
                    </div>

                    {/* Right Side Column (Breakdown & Chart) */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
                      {/* Expense Breakdown */}
                      <div style={{
                        backgroundColor: "#ffffff",
                        borderRadius: "16px",
                        border: "1.5px solid #e2e8f0",
                        padding: "24px",
                        boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)"
                      }}>
                        <h3 style={{ margin: 0, fontSize: "15px", fontWeight: 800, color: "#1c244b" }}>Expense Breakdown</h3>
                        <p style={{ margin: "4px 0 16px 0", fontSize: "12px", color: "#64748b", fontWeight: 600 }}>
                          Top categories for {summary.period.label}
                        </p>

                        {pnlTopExpenses.length === 0 ? (
                          <p style={{ margin: 0, fontSize: "13px", color: "#94a3b8", fontWeight: 600 }}>
                            No expenses recorded.
                          </p>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                            {pnlTopExpenses.map((exp, idx) => (
                              <div key={`exp-breakdown-${idx}`} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12.5px", fontWeight: 700, color: "#334155" }}>
                                  <span style={{ maxWidth: "60%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{exp.label}</span>
                                  <span style={{ color: "#1e293b", fontFamily: "monospace" }}>A$ {formatPLAmount(exp.amount)}</span>
                                </div>
                                <div style={{ width: "100%", height: "8px", backgroundColor: "#f1f5f9", borderRadius: "9999px", overflow: "hidden" }}>
                                  <div style={{ width: `${(exp.amount / maxExpenseVal) * 100}%`, height: "100%", backgroundColor: "#28336e", borderRadius: "9999px" }}></div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Income vs Expense Bar Chart */}
                      <div style={{
                        backgroundColor: "#ffffff",
                        borderRadius: "16px",
                        border: "1.5px solid #e2e8f0",
                        padding: "24px",
                        boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)"
                      }}>
                        <h3 style={{ margin: 0, fontSize: "15px", fontWeight: 800, color: "#1c244b" }}>Income vs Expense</h3>
                        <p style={{ margin: "4px 0 20px 0", fontSize: "12px", color: "#64748b", fontWeight: 600 }}>{summary.period.label}</p>

                        <div style={{ display: "flex", justifyContent: "space-around", alignItems: "flex-end", height: "160px", paddingBottom: "10px", borderBottom: "1px solid #f1f5f9" }}>
                          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "6px" }}>
                            <span style={{ fontSize: "11px", fontWeight: 800, color: "#10b981" }}>A$ {formatPLAmount(incomeCurrent)}</span>
                            <div style={{
                              width: "36px",
                              height: `${(incomeCurrent / maxChartVal) * 120}px`,
                              backgroundColor: "#10b981",
                              borderTopLeftRadius: "6px",
                              borderTopRightRadius: "6px",
                              transition: "height 0.3s ease"
                            }}></div>
                            <span style={{ fontSize: "12px", fontWeight: 700, color: "#64748b", marginTop: "4px" }}>Income</span>
                          </div>

                          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "6px" }}>
                            <span style={{ fontSize: "11px", fontWeight: 800, color: "#ef4444" }}>A$ {formatPLAmount(expenseCurrent)}</span>
                            <div style={{
                              width: "36px",
                              height: `${(expenseCurrent / maxChartVal) * 120}px`,
                              backgroundColor: "#ef4444",
                              borderTopLeftRadius: "6px",
                              borderTopRightRadius: "6px",
                              transition: "height 0.3s ease"
                            }}></div>
                            <span style={{ fontSize: "12px", fontWeight: 700, color: "#64748b", marginTop: "4px" }}>Expense</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}

            {/* Divider */}
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              margin: "40px 0 24px 0",
              position: "relative"
            }}>
              <div style={{
                position: "absolute",
                left: 0,
                right: 0,
                height: "1px",
                backgroundColor: "#e2e8f0",
                zIndex: 1
              }}></div>
              <span style={{
                position: "relative",
                zIndex: 2,
                backgroundColor: "#f8fafc",
                padding: "0 16px",
                fontSize: "11px",
                fontWeight: 700,
                color: "#94a3b8",
                textTransform: "uppercase",
                letterSpacing: "0.1em"
              }}>
                Property Cost Base Extension
              </span>
            </div>

            {/* Property Cost Base Section */}
            <div id="property-cost-base" style={{
              backgroundColor: "#ffffff",
              borderRadius: "16px",
              border: "1.5px solid #e2e8f0",
              padding: "24px",
              boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)",
              marginBottom: "32px"
            }}>
              {/* Header */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "20px" }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: "18px", fontWeight: 800, color: "#1c244b" }}>Property Cost Base</h2>
                  <p style={{ margin: "4px 0 0 0", fontSize: "13px", color: "#64748b", fontWeight: 500 }}>
                    Entered by hand: what this property cost to acquire and improve. Transactions categorised as Property Cost are itemised under Settlement Entries &mdash; {property.name}
                  </p>
                </div>
                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    onClick={handleExportCostBaseCsv}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "8px 14px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      backgroundColor: "#ffffff",
                      color: "#334155",
                      fontSize: "13px",
                      fontWeight: 700,
                      cursor: "pointer",
                      height: "36px"
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "14px", height: "14px" }}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                    </svg>
                    Export Property Cost Base
                  </button>
                  <button
                    onClick={() => setShowCostBase(!showCostBase)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "8px 14px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      backgroundColor: "#ffffff",
                      color: "#334155",
                      fontSize: "13px",
                      fontWeight: 700,
                      cursor: "pointer",
                      height: "36px"
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "14px", height: "14px", transform: showCostBase ? "rotate(0deg)" : "rotate(180deg)", transition: "transform 0.2s" }}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
                    </svg>
                    {showCostBase ? "Hide Property Cost Base" : "Show Property Cost Base"}
                  </button>
                </div>
              </div>

              {showCostBase && (
                <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
                  {/* Dates Row */}
                  <div style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "24px",
                    padding: "16px 20px",
                    backgroundColor: "#f8fafc",
                    borderRadius: "12px",
                    border: "1px solid #e2e8f0"
                  }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ fontSize: "13px", fontWeight: 700, color: "#475569" }}>Contract Date</span>
                      <ValidatedDateInput
                        value={contractDate}
                        max={settlementDate || undefined}
                        onChange={(e) => setContractDate(e.target.value)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: "6px",
                          border: "1px solid #cbd5e1",
                          fontSize: "13px",
                          fontWeight: 600,
                          backgroundColor: "#ffffff"
                        }}
                      />
                      <span style={{
                        fontSize: "12px",
                        fontWeight: 700,
                        backgroundColor: "#dbeafe",
                        color: "#2563eb",
                        padding: "6px 10px",
                        borderRadius: "6px",
                        fontFamily: "monospace"
                      }}>
                        {formatDisplayDate(contractDate)}
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ fontSize: "13px", fontWeight: 700, color: "#475569" }}>Settlement Date</span>
                      <ValidatedDateInput
                        value={settlementDate}
                        min={contractDate || undefined}
                        onChange={(e) => setSettlementDate(e.target.value)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: "6px",
                          border: "1px solid #cbd5e1",
                          fontSize: "13px",
                          fontWeight: 600,
                          backgroundColor: "#ffffff"
                        }}
                      />
                      <span style={{
                        fontSize: "12px",
                        fontWeight: 700,
                        backgroundColor: "#dbeafe",
                        color: "#2563eb",
                        padding: "6px 10px",
                        borderRadius: "6px",
                        fontFamily: "monospace"
                      }}>
                        {formatDisplayDate(settlementDate)}
                      </span>
                    </div>

                    {/* Notice */}
                    <div style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "8px",
                      marginLeft: "auto",
                      maxWidth: "40%",
                      fontSize: "12px",
                      color: "#64748b",
                      lineHeight: 1.4
                    }}>

                    </div>
                  </div>

                  {/* Cost Base rows — manual, and the whole of the cost base.
                      The auto-filled table that used to sit above these is now
                      a group under Settlement Entries: a transaction typed as
                      Property Cost is a settlement statement line, not an
                      estimate, and mixing the two here meant the section was
                      half derived and half typed with one total over both. */}
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <h3 style={{ margin: 0, fontSize: "14px", fontWeight: 800, color: "#1c244b" }}>Cost Base Items</h3>
                        <span style={{
                          fontSize: "11px",
                          fontWeight: 700,
                          backgroundColor: "#f1f5f9",
                          color: "#475569",
                          padding: "2px 8px",
                          borderRadius: "4px"
                        }}>Manual Entry</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddManualCostBaseRow}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          padding: "6px 12px",
                          borderRadius: "8px",
                          border: "1px solid #cbd5e1",
                          backgroundColor: "#ffffff",
                          color: "#1c244b",
                          fontSize: "12.5px",
                          fontWeight: 700,
                          cursor: "pointer"
                        }}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" style={{ width: "10px", height: "10px" }}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                        </svg>
                        Add Category
                      </button>
                    </div>

                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead>
                        <tr style={{ borderBottom: "1.5px solid #e2e8f0" }}>
                          <th style={{ textAlign: "left", padding: "8px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", width: "24%" }}>Category</th>
                          <th style={{ textAlign: "left", padding: "8px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", width: "30%" }}>Description</th>
                          <th style={{ textAlign: "left", padding: "8px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", width: "13%" }}>Date</th>
                          <th style={{ textAlign: "right", padding: "8px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", width: "14%" }}>Gross</th>
                          <th style={{ textAlign: "right", padding: "8px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", width: "14%" }}>GST</th>
                          <th style={{ textAlign: "right", padding: "8px 8px", fontSize: "11px", fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", width: "14%" }}>Net</th>
                          <th style={{ width: "4%" }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {manualCostBaseRows.map((row) => (
                          <tr key={`cost-base-manual-`} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "8px 8px" }}>
                              <input
                                type="text"
                                value={row.category}
                                placeholder="Category Name"
                                onChange={(e) => handleUpdateManualCostBaseRow(row.key, "category", e.target.value)}
                                style={{
                                  width: "100%",
                                  boxSizing: "border-box",
                                  padding: "8px 12px",
                                  borderRadius: "8px",
                                  border: "1px solid #cbd5e1",
                                  fontSize: "13px",
                                  fontWeight: 500,
                                  outline: "none"
                                }}
                              />
                            </td>
                            <td style={{ padding: "8px 8px" }}>
                              <input
                                type="text"
                                value={row.description || ""}
                                placeholder="Description"
                                onChange={(e) => handleUpdateManualCostBaseRow(row.key, "description", e.target.value)}
                                style={{
                                  width: "100%",
                                  boxSizing: "border-box",
                                  padding: "8px 12px",
                                  borderRadius: "8px",
                                  border: "1px solid #cbd5e1",
                                  fontSize: "13px",
                                  fontWeight: 500,
                                  outline: "none"
                                }}
                              />
                            </td>
                            <td style={{ padding: "8px 8px" }}>
                              <input
                                type="date"
                                value={row.date}
                                aria-label="Date"
                                onChange={(e) => handleUpdateManualCostBaseRow(row.key, "date", e.target.value)}
                                style={{
                                  width: "100%",
                                  boxSizing: "border-box",
                                  padding: "8px 8px",
                                  borderRadius: "8px",
                                  border: "1px solid #cbd5e1",
                                  fontSize: "13px",
                                  fontWeight: 500,
                                  outline: "none"
                                }}
                              />
                            </td>
                            <td style={{ padding: "8px 8px", textAlign: "right" }}>
                              <input
                                type="number"
                                step="0.01"
                                value={row.gross}
                                placeholder="0.00"
                                aria-label="Gross amount"
                                onChange={(e) => handleUpdateManualCostBaseRow(row.key, "gross", e.target.value)}
                                style={{
                                  width: "100%",
                                  boxSizing: "border-box",
                                  padding: "8px 12px",
                                  borderRadius: "8px",
                                  border: "1px solid #cbd5e1",
                                  fontSize: "13px",
                                  fontWeight: 500,
                                  textAlign: "right",
                                  outline: "none"
                                }}
                              />
                            </td>
                            <td style={{ padding: "8px 8px", textAlign: "right" }}>
                              <input
                                type="number"
                                step="0.01"
                                value={row.gst}
                                placeholder="0.00"
                                aria-label="GST amount"
                                onChange={(e) => handleUpdateManualCostBaseRow(row.key, "gst", e.target.value)}
                                style={{
                                  width: "100%",
                                  boxSizing: "border-box",
                                  padding: "8px 12px",
                                  borderRadius: "8px",
                                  border: "1px solid #cbd5e1",
                                  fontSize: "13px",
                                  fontWeight: 500,
                                  textAlign: "right",
                                  outline: "none"
                                }}
                              />
                            </td>
                            {/* Net is gross less GST, derived as the other two are typed. */}
                            <td style={{ padding: "8px 20px 8px 8px", textAlign: "right", fontSize: "13px", fontWeight: 600, color: "#1e293b", whiteSpace: "nowrap" }}>
                              {formatAud(manualCostBaseRowTriple(row).net)}
                            </td>
                            <td style={{ padding: "8px 8px", textAlign: "center" }}>
                              <button
                                type="button"
                                onClick={() => handleDeleteManualCostBaseRow(row.key)}
                                style={{
                                  background: "none",
                                  border: "none",
                                  color: "#ef4444",
                                  cursor: "pointer",
                                  padding: "4px",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  borderRadius: "4px"
                                }}
                                title="Delete row"
                              >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "16px", height: "16px" }}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                                </svg>
                              </button>
                            </td>
                          </tr>
                        ))}
                        {manualCostBaseRows.length === 0 && (
                          <tr>
                            <td colSpan={7} style={{ padding: "24px 8px", fontSize: "13px", color: "#94a3b8", textAlign: "center" }}>
                              {isCostBaseEntriesLoading
                                ? "Loading cost base items…"
                                : costBaseEntryError
                                  ? costBaseEntryError
                                  : "No cost base items yet. Use “Add Category” to record what the property cost. Transactions typed as Property Cost appear under Settlement Entries below."}
                            </td>
                          </tr>
                        )}
                        <tr style={{ borderTop: "1.5px solid #cbd5e1" }}>
                          <td colSpan={3} style={{ padding: "14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b" }}>Property Cost Base (manual)</td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                            {formatAud(costBaseTotals.manual.gross)}
                          </td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                            {formatAud(costBaseTotals.manual.gst)}
                          </td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                            {formatAud(costBaseTotals.manual.net)}
                          </td>
                          <td></td>
                        </tr>
                        <tr>
                          <td colSpan={3} style={{ padding: "6px 8px", fontSize: "13px", color: "#475569" }}>+ Property Cost (from transactions, under Settlement Entries)</td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", color: "#475569", whiteSpace: "nowrap" }}>{formatAud(costBaseTotals.propertyCost.gross)}</td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", color: "#475569", whiteSpace: "nowrap" }}>{formatAud(costBaseTotals.propertyCost.gst)}</td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", color: "#475569", whiteSpace: "nowrap" }}>{formatAud(costBaseTotals.propertyCost.net)}</td>
                          <td></td>
                        </tr>
                        <tr style={{ borderTop: "1.5px solid #cbd5e1", backgroundColor: "#f8fafc" }}>
                          <td colSpan={3} style={{ padding: "14px 8px", fontSize: "13px", fontWeight: 800, color: "#1c244b" }}>Total Property Cost Base (for CGT)</td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>{formatAud(costBaseTotals.total.gross)}</td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>{formatAud(costBaseTotals.total.gst)}</td>
                          <td style={{ textAlign: "right", padding: "14px 20px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>{formatAud(costBaseTotals.total.net)}</td>
                          <td></td>
                        </tr>
                        {sellingCostEntries.length > 0 && (
                          <>
                            <tr>
                              <td colSpan={7} style={{ padding: "16px 8px 6px", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
                                Selling costs: not part of the total above. They are deducted from the selling amount in the Capital Gain flow.
                              </td>
                            </tr>
                            {sellingCostEntries.map((entry) => (
                              <tr key={entry.id} style={{ borderTop: "1px solid #f1f5f9", fontSize: "13px", color: "#334155" }}>
                                <td style={{ padding: "8px 12px", fontWeight: 600 }}>
                                  {entry.category}{entry.subcategory ? ` · ${entry.subcategory}` : ""}
                                </td>
                                <td style={{ padding: "8px 12px" }}>{entry.description || "—"}</td>
                                <td style={{ padding: "8px 8px" }}>{entry.date ? formatDisplayDate(entry.date.slice(0, 10)) : "—"}</td>
                                <td style={{ textAlign: "right", padding: "8px 20px 8px 8px" }}>{formatAud(entry.grossAmount)}</td>
                                <td style={{ textAlign: "right", padding: "8px 20px 8px 8px" }}>{formatAud(entry.gstAmount)}</td>
                                <td style={{ textAlign: "right", padding: "8px 20px 8px 8px" }}>{formatAud(entry.netAmount)}</td>
                                <td></td>
                              </tr>
                            ))}
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Save — these rows are real records now (0049), so nothing
                      is written until this is pressed and a half-typed row
                      never reaches the database. */}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "12px" }}>
                    {costBaseEntryError && (
                      <span style={{ fontSize: "13px", fontWeight: 600, color: "#d92d20", marginRight: "auto" }}>
                        {costBaseEntryError}
                      </span>
                    )}
                    {costBaseSaved && !costBaseEntryError && (
                      <span style={{ fontSize: "13px", fontWeight: 600, color: "#059669", marginRight: "auto" }}>
                        Cost base saved.
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveCostBase}
                      disabled={isSavingCostBase || isCostBaseEntriesLoading}
                      style={{
                        padding: "9px 20px",
                        borderRadius: "8px",
                        border: "none",
                        backgroundColor: "#28336e",
                        color: "#ffffff",
                        fontSize: "13px",
                        fontWeight: 700,
                        cursor: isSavingCostBase || isCostBaseEntriesLoading ? "not-allowed" : "pointer",
                        opacity: isSavingCostBase || isCostBaseEntriesLoading ? 0.6 : 1
                      }}
                    >
                      {isSavingCostBase ? "Saving…" : "Save Cost Base"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Settlement Entries Section — two groups.
                Property Cost is DERIVED from cost_base transactions and read
                only; Amount Settled By is the editable funding table. They are
                subtotalled separately and never merged: one is what the
                settlement had to cover, the other is where the money came from,
                and a single list over both would total expenditure against
                funding. The money itself stays in `transaction` — nothing here
                is copied into property_settlement_entry, so an edit, a delete
                or a review rejection upstream needs no sync to stay correct. */}
            <div style={{
              backgroundColor: "#ffffff",
              borderRadius: "16px",
              border: "1.5px solid #e2e8f0",
              padding: "24px",
              boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)",
              marginBottom: "40px"
            }}>
              {/* Header */}
              <div style={{ marginBottom: "20px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
                  <h2 style={{ margin: 0, fontSize: "18px", fontWeight: 800, color: "#1c244b" }}>
                    Settlement Entries
                  </h2>
                </div>
                <div style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "12.5px",
                  color: "#64748b",
                  fontWeight: 500
                }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: "14px", height: "14px", color: "#94a3b8", flexShrink: 0 }}>
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" strokeLinecap="round" strokeLinejoin="round" />
                    <line x1="12" y1="16" x2="12.01" y2="16" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>
                    The settlement statement: what the settlement had to cover, and how it was funded. Transactions categorised as Property Cost — through Add Transaction or reconciliation — appear here automatically. These values are used for settlement reconciliation and journal creation. They do not affect Profit &amp; Loss.
                  </span>
                </div>
              </div>

              {/* Property Cost group — derived, read only. Edited where the
                  money actually lives: the transaction itself. */}
              <div style={{ marginBottom: "28px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
                  <h3 style={{ margin: 0, fontSize: "15px", fontWeight: 800, color: "#1c244b" }}>
                    Property Cost
                  </h3>
                  <span style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    backgroundColor: "#f1f5f9",
                    color: "#475569",
                    padding: "2px 8px",
                    borderRadius: "4px"
                  }}>From transactions</span>
                </div>

                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ borderBottom: "1.5px solid #e2e8f0" }}>
                      <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "20%" }}>Category</th>
                      <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "24%" }}>Description</th>
                      <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "12%" }}>Source</th>
                      <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "15%" }}>Gross</th>
                      <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "14%" }}>GST</th>
                      <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "15%" }}>Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {costBaseAutoRows.map((row) => (
                      <tr key={`settlement-property-cost-${row.id}`} style={{ borderBottom: "1px solid #f1f5f9" }}>
                        <td style={{ padding: "12px 8px", fontSize: "13px", fontWeight: 600, color: "#334155" }}>{row.category}</td>
                        <td style={{ padding: "12px 8px", fontSize: "13px", color: row.description ? "#475569" : "#94a3b8" }}>
                          {row.description || "—"}
                        </td>
                        <td style={{ padding: "12px 8px", fontSize: "12px", color: "#64748b" }}>{row.source}</td>
                        <td style={{ textAlign: "right", padding: "12px 8px", fontSize: "13px", fontWeight: 600, color: "#475569", whiteSpace: "nowrap" }}>
                          {formatAud(row.gross)}
                        </td>
                        <td style={{ textAlign: "right", padding: "12px 8px", fontSize: "13px", color: "#64748b", whiteSpace: "nowrap" }}>
                          {formatAud(row.gst)}
                        </td>
                        <td style={{ textAlign: "right", padding: "12px 8px", fontSize: "13px", fontWeight: 600, color: "#1e293b", whiteSpace: "nowrap" }}>
                          {formatAud(row.net)}
                        </td>
                      </tr>
                    ))}
                    {costBaseAutoRows.length === 0 && (
                      <tr>
                        <td colSpan={6} style={{ padding: "24px 8px", fontSize: "13px", color: "#94a3b8", textAlign: "center" }}>
                          {isCostBaseLoading
                            ? "Loading Property Cost transactions…"
                            : costBaseError
                              ? costBaseError
                              : "No Property Cost transactions for this property yet. Categorise one as “Property Cost Base” in Add Transaction or reconciliation and it appears here."}
                        </td>
                      </tr>
                    )}
                    {costBaseAutoRows.length > 0 && (
                      <tr style={{ borderTop: "1.5px solid #cbd5e1" }}>
                        <td colSpan={3} style={{ padding: "14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b" }}>Total Property Cost</td>
                        <td style={{ textAlign: "right", padding: "14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                          {formatAud(costBaseTotals.propertyCost.gross)}
                        </td>
                        <td style={{ textAlign: "right", padding: "14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                          {formatAud(costBaseTotals.propertyCost.gst)}
                        </td>
                        <td style={{ textAlign: "right", padding: "14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                          {formatAud(costBaseTotals.propertyCost.net)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Subheader */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <h3 style={{ margin: 0, fontSize: "15px", fontWeight: 800, color: "#1c244b" }}>
                    Amount Settled By
                  </h3>
                  <span style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    backgroundColor: "#f1f5f9",
                    color: "#475569",
                    padding: "2px 8px",
                    borderRadius: "4px"
                  }}>Manual Entry</span>
                </div>
                <button
                  type="button"
                  onClick={handleAddFundingSource}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    padding: "6px 14px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    backgroundColor: "#ffffff",
                    color: "#1c244b",
                    fontSize: "12.5px",
                    fontWeight: 750,
                    cursor: "pointer",
                    transition: "all 0.15s ease"
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = "#f8fafc";
                    e.currentTarget.style.borderColor = "#94a3b8";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = "#ffffff";
                    e.currentTarget.style.borderColor = "#cbd5e1";
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" style={{ width: "10px", height: "10px" }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                  </svg>
                  Add Category
                </button>
              </div>

              {/* Table / List */}
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ borderBottom: "1.5px solid #e2e8f0" }}>
                    <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "23%" }} >
                      FUNDING SOURCE
                    </th>
                    <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "27%" }} >
                      DESCRIPTION
                    </th>
                    <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "16%" }} >
                      GROSS AMOUNT (AUD)
                    </th>
                    <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "14%" }} >
                      GST AMOUNT (AUD)
                    </th>
                    <th style={{ textAlign: "right", padding: "10px 8px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.05em", width: "16%" }} >
                      NET TOTAL (AUD)
                    </th>
                    <th style={{ width: "40px" }}></th>
                  </tr>
                </thead>
                <tbody>
                  {fundingSources.length === 0 && fundingTxnRows.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ padding: "24px 8px", fontSize: "13px", color: "#94a3b8", textAlign: "center" }}>
                        {isSettlementLoading ? "Loading settlement entries…" : "No funding sources yet. Use “Add Category” to record how this settlement was funded."}
                      </td>
                    </tr>
                  )}
                  {fundingSources.map((row) => (
                    <tr key={row.key} style={{ borderBottom: "1px solid #f8fafc" }}>
                      <td style={{ padding: "12px 8px", verticalAlign: "middle" }}>
                        <input
                          type="text"
                          value={row.name}
                          placeholder="Funding Category Name"
                          onChange={(e) => handleUpdateFundingSource(row.key, "name", e.target.value)}
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: "8px 12px",
                            borderRadius: "8px",
                            border: "1px solid #cbd5e1",
                            fontSize: "13.5px",
                            fontWeight: 600,
                            color: "#334155",
                            outline: "none"
                          }}
                        />
                      </td>
                      <td style={{ padding: "12px 8px", verticalAlign: "middle" }}>
                        <input
                          type="text"
                          value={row.description}
                          placeholder="Optional note"
                          onChange={(e) => handleUpdateFundingSource(row.key, "description", e.target.value)}
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: "8px 12px",
                            borderRadius: "8px",
                            border: "1px solid #cbd5e1",
                            fontSize: "13.5px",
                            fontWeight: 500,
                            color: "#334155",
                            outline: "none"
                          }}
                        />
                      </td>
                      <td style={{ padding: "12px 8px", textAlign: "right", verticalAlign: "middle" }}>
                        <input
                          type="number"
                          step="0.01"
                          value={row.amount}
                          onChange={(e) => handleUpdateFundingSource(row.key, "amount", e.target.value)}
                          placeholder="0.00"
                          aria-label="Gross amount"
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: "8px 14px",
                            borderRadius: "8px",
                            border: "1px solid #e2e8f0",
                            backgroundColor: "#ffffff",
                            color: "#1e293b",
                            fontSize: "14px",
                            fontWeight: 500,
                            textAlign: "right",
                            outline: "none",
                            transition: "all 0.2s ease"
                          }}
                          onFocus={(e) => {
                            e.target.style.borderColor = "#28336e";
                            e.target.style.boxShadow = "0 0 0 3px rgba(40, 51, 110, 0.08)";
                          }}
                          onBlur={(e) => {
                            e.target.style.borderColor = "#e2e8f0";
                            e.target.style.boxShadow = "none";
                          }}
                        />
                      </td>
                      <td style={{ padding: "12px 8px", textAlign: "right", verticalAlign: "middle" }}>
                        <input
                          type="number"
                          step="0.01"
                          value={row.gst}
                          onChange={(e) => handleUpdateFundingSource(row.key, "gst", e.target.value)}
                          placeholder="0.00"
                          aria-label="GST amount"
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: "8px 14px",
                            borderRadius: "8px",
                            border: "1px solid #e2e8f0",
                            backgroundColor: "#ffffff",
                            color: "#1e293b",
                            fontSize: "14px",
                            fontWeight: 500,
                            textAlign: "right",
                            outline: "none",
                            transition: "all 0.2s ease"
                          }}
                          onFocus={(e) => {
                            e.target.style.borderColor = "#28336e";
                            e.target.style.boxShadow = "0 0 0 3px rgba(40, 51, 110, 0.08)";
                          }}
                          onBlur={(e) => {
                            e.target.style.borderColor = "#e2e8f0";
                            e.target.style.boxShadow = "none";
                          }}
                        />
                      </td>
                      {/* Net is gross less GST, derived as the other two are typed. */}
                      <td style={{ padding: "12px 22px 12px 8px", textAlign: "right", verticalAlign: "middle", fontSize: "14px", fontWeight: 600, color: "#1e293b", whiteSpace: "nowrap" }}>
                        {formatAud(fundingRowNet(row))}
                      </td>
                      <td style={{ padding: "12px 8px", textAlign: "center", verticalAlign: "middle" }}>
                        <button
                          type="button"
                          onClick={() => handleDeleteFundingSource(row.key)}
                          style={{
                            background: "none",
                            border: "none",
                            color: "#ef4444",
                            cursor: "pointer",
                            padding: "4px"
                          }}
                          title="Remove funding source"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "16px", height: "16px" }}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                          </svg>
                        </button>
                      </td>
                    </tr>
                  ))}
                  {fundingTxnRows.map((row) => (
                    <tr key={`funding-txn-${row.id}`} style={{ borderBottom: "1px solid #f8fafc" }}>
                      <td style={{ padding: "12px 8px", fontSize: "13px", fontWeight: 600, color: "#334155" }}>{row.category}</td>
                      <td style={{ padding: "12px 8px", fontSize: "12px", color: "#64748b" }}>
                        {row.description ? `${row.description} · ` : ""}From transactions
                      </td>
                      <td style={{ textAlign: "right", padding: "12px 22px 12px 8px", fontSize: "13px", color: "#475569", whiteSpace: "nowrap" }}>{formatAud(row.gross)}</td>
                      <td style={{ textAlign: "right", padding: "12px 22px 12px 8px", fontSize: "13px", color: "#64748b", whiteSpace: "nowrap" }}>{formatAud(row.gst)}</td>
                      <td style={{ textAlign: "right", padding: "12px 22px 12px 8px", fontSize: "13px", color: "#1e293b", whiteSpace: "nowrap" }}>{formatAud(row.net)}</td>
                      <td></td>
                    </tr>
                  ))}
                  {(fundingSources.length > 0 || fundingTxnRows.length > 0) && (
                    <tr style={{ borderTop: "1.5px solid #cbd5e1" }}>
                      <td colSpan={2} style={{ padding: "14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b" }}>Total</td>
                      <td style={{ textAlign: "right", padding: "14px 22px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                        {formatAud(fundingTotals.gross)}
                      </td>
                      <td style={{ textAlign: "right", padding: "14px 22px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                        {formatAud(fundingTotals.gst)}
                      </td>
                      <td style={{ textAlign: "right", padding: "14px 22px 14px 8px", fontSize: "13px", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}>
                        {formatAud(fundingTotals.net)}
                      </td>
                      <td></td>
                    </tr>
                  )}
                </tbody>
              </table>

              {/* Save — nothing is written until this is pressed, so opening the
                  page never persists the six seeded funding sources. */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "12px", marginTop: "16px" }}>
                {settlementError && (
                  <span style={{ fontSize: "13px", fontWeight: 600, color: "#d92d20", marginRight: "auto" }}>
                    {settlementError}
                  </span>
                )}
                {settlementSaved && !settlementError && (
                  <span style={{ fontSize: "13px", fontWeight: 600, color: "#059669", marginRight: "auto" }}>
                    Settlement entries saved.
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSaveSettlement}
                  disabled={isSavingSettlement || isSettlementLoading}
                  style={{
                    padding: "9px 20px",
                    borderRadius: "8px",
                    border: "none",
                    backgroundColor: "#28336e",
                    color: "#ffffff",
                    fontSize: "13px",
                    fontWeight: 700,
                    cursor: isSavingSettlement || isSettlementLoading ? "not-allowed" : "pointer",
                    opacity: isSavingSettlement || isSettlementLoading ? 0.6 : 1
                  }}
                >
                  {isSavingSettlement ? "Saving…" : "Save Settlement Entries"}
                </button>
              </div>

              {/* Summary Box */}
              <div style={{
                marginTop: "24px",
                backgroundColor: "#f8fafc",
                borderRadius: "12px",
                border: "1px solid #f1f5f9",
                padding: "20px 24px",
              }}>
                {/* The cost base first, then everything under Settlement
                    Entries (Property Cost + Amount Settled By) deducted from
                    it. The result is the gap. */}
                <TripleSummary
                  tone="light"
                  rows={[
                    { label: "Property Cost (from transactions)", value: costBaseTotals.propertyCost },
                    { label: "− Amount Settled By", value: fundingTotals },
                  ]}
                  result={{ label: "Settlement Difference", value: settlementDifference }}
                />
              </div>
            </div>

            {/* Add Balance Modal */}
            {isAddBalanceOpen && (
              <div style={{
                position: "fixed",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: "rgba(15, 23, 42, 0.6)",
                backdropFilter: "blur(4px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 9999
              }} onClick={() => setIsAddBalanceOpen(false)}>
                <div style={{
                  backgroundColor: "#ffffff",
                  borderRadius: "16px",
                  width: "100%",
                  maxWidth: "500px",
                  boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
                  overflow: "hidden"
                }} onClick={(e) => e.stopPropagation()}>

                  {/* Modal Header */}
                  <div style={{
                    backgroundColor: "#28336e",
                    padding: "20px 24px",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    color: "#ffffff"
                  }}>
                    <h2 style={{ margin: 0, fontSize: "18px", fontWeight: 800 }}>Add Balance Record</h2>
                    <button
                      onClick={() => setIsAddBalanceOpen(false)}
                      style={{
                        background: "rgba(255, 255, 255, 0.15)",
                        border: "none",
                        borderRadius: "50%",
                        width: "30px",
                        height: "30px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "#ffffff",
                        cursor: "pointer"
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "16px", height: "16px" }}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>

                  {/* Modal Body */}
                  <form onSubmit={handleAddBalanceSubmit} style={{ padding: "24px", display: "flex", flexDirection: "column", gap: "16px" }}>

                    {balanceError && (
                      <div style={{ color: "#ef4444", fontSize: "13px", fontWeight: 700, backgroundColor: "#fef2f2", padding: "10px", borderRadius: "8px", border: "1px solid #fee2e2" }}>
                        {balanceError}
                      </div>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                      {/* Date */}
                      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "#475569" }}>Invoice Date *</span>
                        <ValidatedDateInput
                          required
                          value={balanceDate}
                          onChange={(e) => setBalanceDate(e.target.value)}
                          style={{ padding: "8px 12px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "14px", fontWeight: 600 }}
                        />
                      </label>

                      {/* Type */}
                      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "#475569" }}>Type *</span>
                        <select
                          value={addBalanceType}
                          onChange={(e) => setAddBalanceType(e.target.value as any)}
                          style={{
                            padding: "8px 32px 8px 12px",
                            borderRadius: "8px",
                            border: "1px solid #cbd5e1",
                            fontSize: "14px",
                            fontWeight: 600,
                            height: "38px",
                            backgroundColor: "#ffffff",
                            backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2364748b' stroke-width='2.5'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
                            backgroundRepeat: "no-repeat",
                            backgroundPosition: "right 10px center",
                            backgroundSize: "14px 14px",
                            appearance: "none",
                            WebkitAppearance: "none",
                            cursor: "pointer",
                            outline: "none",
                            transition: "all 0.2s ease",
                            color: "#1e293b",
                          }}
                          onFocus={(e) => {
                            e.currentTarget.style.borderColor = "#28336e";
                            e.currentTarget.style.boxShadow = "0 0 0 3px rgba(40, 51, 110, 0.12)";
                          }}
                          onBlur={(e) => {
                            e.currentTarget.style.borderColor = "#cbd5e1";
                            e.currentTarget.style.boxShadow = "none";
                          }}
                        >
                          <option value="revenue">Income</option>
                          <option value="expense">Expense</option>
                        </select>
                      </label>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                      {/* Category */}
                      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "#475569" }}>Category *</span>
                        <select
                          required
                          value={selectedCatId}
                          onChange={(e) => setSelectedCatId(e.target.value)}
                          style={{
                            padding: "8px 32px 8px 12px",
                            borderRadius: "8px",
                            border: "1px solid #cbd5e1",
                            fontSize: "14px",
                            fontWeight: 600,
                            height: "38px",
                            backgroundColor: "#ffffff",
                            backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2364748b' stroke-width='2.5'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
                            backgroundRepeat: "no-repeat",
                            backgroundPosition: "right 10px center",
                            backgroundSize: "14px 14px",
                            appearance: "none",
                            WebkitAppearance: "none",
                            cursor: "pointer",
                            outline: "none",
                            transition: "all 0.2s ease",
                            color: "#1e293b",
                          }}
                          onFocus={(e) => {
                            e.currentTarget.style.borderColor = "#28336e";
                            e.currentTarget.style.boxShadow = "0 0 0 3px rgba(40, 51, 110, 0.12)";
                          }}
                          onBlur={(e) => {
                            e.currentTarget.style.borderColor = "#cbd5e1";
                            e.currentTarget.style.boxShadow = "none";
                          }}
                        >
                          <option value="">Select Category</option>
                          {categoriesList.map((cat) => (
                            <option key={cat.id} value={cat.id}>{cat.name}</option>
                          ))}
                        </select>
                      </label>

                      {/* Subcategory */}
                      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "#475569" }}>Subcategory *</span>
                        <select
                          required
                          disabled={!selectedCatId}
                          value={selectedSubcatId}
                          onChange={(e) => setSelectedSubcatId(e.target.value)}
                          style={{
                            padding: "8px 32px 8px 12px",
                            borderRadius: "8px",
                            border: "1px solid #cbd5e1",
                            fontSize: "14px",
                            fontWeight: 600,
                            height: "38px",
                            backgroundColor: "#ffffff",
                            backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2364748b' stroke-width='2.5'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
                            backgroundRepeat: "no-repeat",
                            backgroundPosition: "right 10px center",
                            backgroundSize: "14px 14px",
                            appearance: "none",
                            WebkitAppearance: "none",
                            cursor: selectedCatId ? "pointer" : "not-allowed",
                            outline: "none",
                            transition: "all 0.2s ease",
                            color: "#1e293b",
                            opacity: selectedCatId ? 1 : 0.6
                          }}
                          onFocus={(e) => {
                            e.currentTarget.style.borderColor = "#28336e";
                            e.currentTarget.style.boxShadow = "0 0 0 3px rgba(40, 51, 110, 0.12)";
                          }}
                          onBlur={(e) => {
                            e.currentTarget.style.borderColor = "#cbd5e1";
                            e.currentTarget.style.boxShadow = "none";
                          }}
                        >
                          <option value="">Select Subcategory</option>
                          {subcategoriesList.map((sub) => (
                            <option key={sub.id} value={sub.id}>{sub.name}</option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                      {/* Gross Amount */}
                      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "#475569" }}>Gross Amount (A$) *</span>
                        <input
                          type="number"
                          step="0.01"
                          required
                          placeholder="e.g. 100.00"
                          value={balanceGross}
                          onChange={(e) => handleGrossChange(e.target.value)}
                          style={{ padding: "8px 12px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "14px", fontWeight: 600 }}
                        />
                      </label>

                      {/* GST Amount */}
                      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "#475569" }}>GST Amount (A$)</span>
                        <input
                          type="number"
                          step="0.01"
                          placeholder="Calculated automatically"
                          value={balanceGst}
                          onChange={(e) => setBalanceGst(e.target.value)}
                          style={{ padding: "8px 12px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "14px", fontWeight: 600 }}
                        />
                      </label>
                    </div>

                    {/* Description */}
                    <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      <span style={{ fontSize: "12px", fontWeight: 700, color: "#475569" }}>Description</span>
                      <input
                        type="text"
                        placeholder="e.g. Monthly rental statement"
                        value={balanceDesc}
                        onChange={(e) => setBalanceDesc(e.target.value)}
                        style={{ padding: "8px 12px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "14px", fontWeight: 600 }}
                      />
                    </label>

                    {/* Submit Actions */}
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px", marginTop: "10px" }}>
                      <button
                        type="button"
                        onClick={() => setIsAddBalanceOpen(false)}
                        style={{ padding: "10px 16px", borderRadius: "8px", border: "1.5px solid #cbd5e1", backgroundColor: "#ffffff", color: "#475569", fontSize: "14px", fontWeight: 700, cursor: "pointer" }}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSubmittingBalance}
                        style={{ padding: "10px 16px", borderRadius: "8px", border: "none", backgroundColor: "#28336e", color: "#ffffff", fontSize: "14px", fontWeight: 700, cursor: isSubmittingBalance ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", gap: "6px", opacity: isSubmittingBalance ? 0.7 : 1 }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = '#1f2753';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = '#28336e';
                        }}
                      >
                        {isSubmittingBalance ? "Saving..." : "Save Balance"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <Link href={backHref} className="entity-wizard-back">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 6l-6 6 6 6" />
              </svg>
              Back to {backLabel}
            </Link>

            {enabledError && (
              <p className="entity-wizard-error" role="alert">
                {enabledError}
              </p>
            )}

            <div className={`entity-disabled-notice${writesBlocked ? " is-visible" : ""}`} role="status">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="entity-reconciled-notice-icon" width={20} height={20}>
                <circle cx="12" cy="12" r="10" />
                <path d="M8 12h8" />
              </svg>
              <div>
                <strong>{entityDisabled ? "Entity Inactive" : "Property Inactive"}</strong>
                <p>
                  {entityDisabled
                    ? "The parent entity is inactive. All changes are blocked until it is activated."
                    : "This property is inactive. All changes are blocked until it is activated."}
                </p>
              </div>
            </div>

            <header className="client-detail-entities property-hero-card">
              <div className="property-hero-top">
                <div>
                  <h1>
                    {property.name}
                    <span className={`entity-disabled-badge${propertyDisabled ? " is-visible" : ""}`} title="This property is inactive and cannot be modified">
                      Inactive
                    </span>
                  </h1>
                  <p>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 21s7-5.1 7-11a7 7 0 1 0-14 0c0 5.9 7 11 7 11Z" />
                      <circle cx="12" cy="10" r="2.5" />
                    </svg>
                    {property.locationText}
                  </p>
                </div>
                <div className="property-hero-actions" style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '12px' }}>
                  {/* A sold property stays enabled, because bills for it keep
                      arriving, so Sold sits beside Active rather than replacing it. */}
                  {property.soldDate ? (
                    <div
                      title={`Sold on ${formatDate(property.soldDate)}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '8px 16px',
                        borderRadius: '9999px',
                        backgroundColor: '#fef3c7',
                        color: '#92400e',
                        fontSize: '14px',
                        fontWeight: 700,
                        height: '42px',
                        boxSizing: 'border-box',
                      }}
                    >
                      Sold
                    </div>
                  ) : null}
                  {/* Active/Inactive Pill Button */}
                  {!isClientView ? (
                    <button
                      type="button"
                      disabled={entityDisabled || isTogglingEnabled}
                      onClick={() => {
                        if (propertyDisabled) {
                          handleToggleEnabled(true);
                        } else {
                          setIsInactiveModalOpen(true);
                        }
                      }}
                      title={
                        entityDisabled
                          ? "Activate the entity first"
                          : propertyDisabled
                            ? "Activate this property"
                            : "Deactivate this property"
                      }
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '8px 16px',
                        borderRadius: '9999px',
                        border: 'none',
                        backgroundColor: propertyDisabled ? '#f3f4f6' : '#e6f4ea',
                        color: propertyDisabled ? '#4b5563' : '#137333',
                        fontSize: '14px',
                        fontWeight: 700,
                        cursor: entityDisabled || isTogglingEnabled ? 'not-allowed' : 'pointer',
                        opacity: entityDisabled || isTogglingEnabled ? 0.6 : 1,
                        transition: 'all 0.2s',
                        height: '42px',
                      }}
                      onMouseEnter={(e) => {
                        if (!entityDisabled && !isTogglingEnabled) {
                          e.currentTarget.style.backgroundColor = propertyDisabled ? '#e5e7eb' : '#d4edda';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!entityDisabled && !isTogglingEnabled) {
                          e.currentTarget.style.backgroundColor = propertyDisabled ? '#f3f4f6' : '#e6f4ea';
                        }
                      }}
                    >
                      {isTogglingEnabled ? (
                        <span style={{
                          display: 'inline-block',
                          width: '10px',
                          height: '10px',
                          border: '2px solid currentColor',
                          borderTopColor: 'transparent',
                          borderRadius: '50%',
                          animation: 'spin 1s linear infinite',
                        }} />
                      ) : (
                        <span style={{
                          width: '8px',
                          height: '8px',
                          borderRadius: '50%',
                          backgroundColor: propertyDisabled ? '#9ca3af' : '#10b981',
                        }} />
                      )}
                      {propertyDisabled ? "Inactive" : "Active"}
                    </button>
                  ) : (
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '8px 16px',
                        borderRadius: '9999px',
                        backgroundColor: propertyDisabled ? '#f3f4f6' : '#e6f4ea',
                        color: propertyDisabled ? '#4b5563' : '#137333',
                        fontSize: '14px',
                        fontWeight: 700,
                        height: '42px',
                      }}
                    >
                      <span style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '50%',
                        backgroundColor: propertyDisabled ? '#9ca3af' : '#10b981',
                      }} />
                      {propertyDisabled ? "Inactive" : "Active"}
                    </div>
                  )}

                  {/* Borrowing Cost Button */}
                  <Link
                    href={borrowingCostHref}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '10px 20px',
                      border: '1.5px solid #d0d5dd',
                      borderRadius: '10px',
                      backgroundColor: '#ffffff',
                      color: '#233069',
                      fontSize: '14px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      height: '42px',
                      textDecoration: 'none',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = '#f9fafb';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = '#ffffff';
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: "16px", height: "16px", flexShrink: 0 }}>
                      <line x1="3" y1="22" x2="21" y2="22" />
                      <line x1="6" y1="18" x2="6" y2="11" />
                      <line x1="10" y1="18" x2="10" y2="11" />
                      <line x1="14" y1="18" x2="14" y2="11" />
                      <line x1="18" y1="18" x2="18" y2="11" />
                      <polygon points="12 2 20 7 4 7" />
                    </svg>
                    Borrowing Cost
                  </Link>

                  {/* GST Summary Button */}
                  <button
                    type="button"
                    onClick={() => setIsGstSummaryOpen(true)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '10px 20px',
                      border: '1.5px solid #233069',
                      borderRadius: '10px',
                      backgroundColor: '#e8ebfa',
                      color: '#233069',
                      fontSize: '14px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      height: '42px',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = '#d8def7';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = '#e8ebfa';
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "16px", height: "16px", flexShrink: 0 }}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    GST Summary
                  </button>

                  {/* View P&L Statement Button */}
                  <button
                    type="button"
                    onClick={() => setShowPnLStatement(true)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '10px 20px',
                      border: 'none',
                      borderRadius: '10px',
                      backgroundColor: '#28336e',
                      color: '#ffffff',
                      fontSize: '14px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      height: '42px',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = '#1f2753';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = '#28336e';
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "16px", height: "16px", flexShrink: 0 }}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 3v18h18" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M18.75 7.5l-5.25 5.25-3-3L4.5 15.75" />
                    </svg>
                    View P&L Statement
                  </button>

                  {/* Mark as Sold → Capital Gain flow (accountant only) */}
                  {!isClientView ? (
                    <Link
                      href={`${pathname}/capital-gain`}
                      title="Work out the capital gain or loss for selling this property"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '10px 18px',
                        border: '1.5px solid #f4a117',
                        borderRadius: '10px',
                        backgroundColor: '#f4a117',
                        color: '#1c244b',
                        fontSize: '14px',
                        fontWeight: 700,
                        height: '42px',
                        boxSizing: 'border-box',
                        textDecoration: 'none',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" style={{ width: "16px", height: "16px", flexShrink: 0 }} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 11l9-7 9 7M5 9.5V20h14V9.5" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l2 2 4-4" />
                      </svg>
                      {property.soldDate ? "View Capital Gain" : "Mark as Sold"}
                    </Link>
                  ) : null}

                  {/* Three Dots Actions Dropdown Button */}
                  {(!isClientView || !writesBlocked) && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsActionsDropdownOpen(prev => !prev);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: '10px 14px',
                          border: '1.5px solid #d0d5dd',
                          borderRadius: '10px',
                          backgroundColor: '#ffffff',
                          color: '#475467',
                          cursor: 'pointer',
                          transition: 'all 0.2s',
                          height: '42px',
                          width: '42px',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = '#f9fafb';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = '#ffffff';
                        }}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 17 17" fill="none">
                          <path d="M3.54245 9.49163C4.09013 9.49163 4.53411 9.04765 4.53411 8.49997C4.53411 7.95228 4.09013 7.5083 3.54245 7.5083C2.99477 7.5083 2.55078 7.95228 2.55078 8.49997C2.55078 9.04765 2.99477 9.49163 3.54245 9.49163Z" fill="#1B2559" />
                          <path d="M8.49948 9.49163C9.04716 9.49163 9.49115 9.04765 9.49115 8.49997C9.49115 7.95228 9.04716 7.5083 8.49948 7.5083C7.9518 7.5083 7.50781 7.95228 7.50781 8.49997C7.50781 9.04765 7.9518 9.49163 8.49948 9.49163Z" fill="#1B2559" />
                          <path d="M13.4585 9.49163C14.0061 9.49163 14.4501 9.04765 14.4501 8.49997C14.4501 7.95228 14.0061 7.5083 13.4585 7.5083C12.9108 7.5083 12.4668 7.95228 12.4668 8.49997C12.4668 9.04765 12.9108 9.49163 13.4585 9.49163Z" fill="#1B2559" />
                        </svg>
                      </button>

                      {isActionsDropdownOpen && (
                        <div style={{
                          position: 'absolute',
                          top: '100%',
                          right: 0,
                          marginTop: '8px',
                          backgroundColor: '#ffffff',
                          border: '1.5px solid #d0d5dd',
                          borderRadius: '12px',
                          boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
                          zIndex: 100,
                          padding: '8px',
                          minWidth: '180px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                        }} onClick={(e) => e.stopPropagation()}>
                          {!writesBlocked && (
                            <>
                              <Link
                                href={editPropertyHref}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  padding: '10px 12px',
                                  borderRadius: '6px',
                                  color: '#1e295d',
                                  fontSize: '14px',
                                  fontWeight: 600,
                                  textDecoration: 'none',
                                  cursor: 'pointer',
                                  transition: 'background 0.2s',
                                }}
                                onClick={() => setIsActionsDropdownOpen(false)}
                                className="dropdown-item-hover"
                              >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '16px', height: '16px', marginRight: '10px', color: '#1e295d', flexShrink: 0 }}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                </svg>
                                Edit Details
                              </Link>
                              <Link
                                href={
                                  reviewFormHref ||
                                  editPropertyHref.replace(/\/edit$/, "/logit-form-review")
                                }
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  padding: '10px 12px',
                                  borderRadius: '6px',
                                  color: '#1e295d',
                                  fontSize: '14px',
                                  fontWeight: 600,
                                  textDecoration: 'none',
                                  cursor: 'pointer',
                                  transition: 'background 0.2s',
                                }}
                                onClick={() => setIsActionsDropdownOpen(false)}
                                className="dropdown-item-hover"
                              >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '16px', height: '16px', marginRight: '10px', color: '#1e295d', flexShrink: 0 }}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                                </svg>
                                Review Form
                              </Link>
                            </>
                          )}
                          {!isClientView && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsActionsDropdownOpen(false);
                                handleExportCsv();
                              }}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                width: '100%',
                                border: 'none',
                                background: 'none',
                                padding: '10px 12px',
                                borderRadius: '6px',
                                color: '#1e295d',
                                fontSize: '14px',
                                fontWeight: 600,
                                textAlign: 'left',
                                cursor: 'pointer',
                                transition: 'background 0.2s',
                              }}
                              className="dropdown-item-hover"
                            >
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '16px', height: '16px', marginRight: '10px', color: '#1e295d', flexShrink: 0 }}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                              </svg>
                              Export CSV
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              <dl className="property-hero-facts">
                <div>
                  <dt>Entity</dt>
                  <dd>{entity?.name || "-"}</dd>
                </div>
                <div>
                  <dt>Property Type</dt>
                  <dd>{titleCase(property.propertyType)}</dd>
                </div>
                <div>
                  <dt>Market Value</dt>
                  <dd>{formatCurrency(property.estimatedMarketValue)}</dd>
                </div>
                <div>
                  <dt>Purchase Amount</dt>
                  <dd>{formatCurrency(property.purchaseAmount)}</dd>
                </div>
                <div>
                  <dt>Loan Value</dt>
                  <dd>{formatCurrency(loanAmount)}</dd>
                </div>
                <div>
                  <dt>Acquisition Date</dt>
                  <dd>{formatDate(property.purchaseDate)}</dd>
                </div>
                {property.soldDate ? (
                  <>
                    <div>
                      <dt>Sold Date</dt>
                      <dd>{formatDate(property.soldDate)}</dd>
                    </div>
                    <div>
                      <dt>Selling Amount</dt>
                      <dd>{formatCurrency(property.sellingAmount ?? 0)}</dd>
                    </div>
                  </>
                ) : null}
                <div>
                  <dt>Total Transactions</dt>
                  <dd>{transactionCount}</dd>
                </div>
              </dl>
            </header>

            {/* These three cards are the P&L's footed totals for the selected
            financial year, not a separate sum over this page's transactions — so
            opening the statement below shows the same Total Income, Total Expense
            and net result the cards report. The year is chosen here, and the
            statement header carries the same control bound to the same state. */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '13px', fontWeight: 700, color: '#1c244b' }}>
                  Profit &amp; Loss summary
                </span>
                {/* Keyed off pnlReady, the same flag the cards use, so the period
                line and the figures beneath it can never tell different stories —
                the first render has neither loaded nor failed, and would
                otherwise print a confident year above three em dashes. */}
                <span style={{ fontSize: '12px', fontWeight: 500, color: pnl.error ? '#b91c1c' : '#64748b' }}>
                  {pnl.error
                    ? pnl.error
                    : !pnlReady
                      ? "Loading the statement…"
                      : `Financial year ending 30 June ${pnlFinancialYear}`}
                </span>
              </div>
              <FinancialYearPicker
                value={pnlFinancialYear}
                onChange={setPnlFinancialYear}
                isOpen={isPnlFyDropdownOpen}
                setIsOpen={setIsPnlFyDropdownOpen}
              />
            </div>

            <div className="client-stat-grid property-metric-grid">
              <article className="client-stat-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#eef2ff', borderColor: '#c7d2fe' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 600, color: '#4338ca' }}>Total Income</span>
                  <strong style={{ fontSize: '28px', fontWeight: 800, color: '#1e1b4b', marginTop: '4px' }}>
                    {pnlCardAmount(pnlTotals.incomeCurrent)}
                  </strong>
                </div>
                <span className="client-stat-icon" style={{ background: '#1e1b4b', color: '#ffffff', borderRadius: '9px', width: '46px', height: '46px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '22px', height: '22px' }}>
                    <line x1="12" y1="1" x2="12" y2="23"></line>
                    <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                  </svg>
                </span>
              </article>
              <article className="client-stat-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {/* Expenses AND depreciation. The statement prints them as
                  separate bands but deducts them together, so a card showing only
                  the expense band would not reconcile with the net profit beside
                  it. */}
                  <span style={{ fontSize: '14px', fontWeight: 600, color: '#454a55' }}>
                    Total Expenses
                    <span style={{ fontWeight: 500, color: '#94a3b8' }}> incl. depreciation</span>
                  </span>
                  <strong style={{ fontSize: '28px', fontWeight: 800, color: '#000000', marginTop: '4px' }}>
                    {pnlCardAmount(pnlTotals.expenseCurrent)}
                  </strong>
                </div>
                <span className="client-stat-icon" style={{ background: '#f1f5f9', color: '#475569', borderRadius: '9px', width: '46px', height: '46px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '22px', height: '22px' }}>
                    <line x1="12" y1="1" x2="12" y2="23"></line>
                    <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                  </svg>
                </span>
              </article>
              <article className="client-stat-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fffbeb', borderColor: '#fde68a' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 600, color: '#b45309' }}>Net Profit / (Loss)</span>
                  {/* Signed by the server (Income − Expenses − Depreciation) and
                  never re-derived here, so the card cannot disagree with the
                  statement's footing. Grey while it is still unknown rather than
                  green, which would read as a profit. */}
                  <strong style={{ fontSize: '28px', fontWeight: 800, color: !pnlReady ? '#94a3b8' : pnlTotals.netCurrent >= 0 ? '#15803d' : '#b91c1c', marginTop: '4px' }}>
                    {pnlCardAmount(pnlTotals.netCurrent)}
                  </strong>
                </div>
                <span className="client-stat-icon" style={{ background: '#f59e0b', color: '#ffffff', borderRadius: '9px', width: '46px', height: '46px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '22px', height: '22px' }}>
                    <polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline>
                    <polyline points="17 6 23 6 23 12"></polyline>
                  </svg>
                </span>
              </article>
            </div>

            {/* GST Summary Cards Row */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px', marginTop: '18px', marginBottom: '18px' }}>
              <article style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '20px 28px', border: '1px solid #fee2e2', borderRadius: '10px', background: '#fef2f2', boxShadow: '0 8px 20px rgba(16, 24, 40, 0.05)' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#b91c1c', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    GST ON PURCHASE
                  </span>
                  {gstPeriodLabel && (
                    <span style={{ fontSize: '11px', fontWeight: 600, color: '#b91c1c', opacity: 0.75 }}>
                      {gstPeriodLabel}
                    </span>
                  )}
                  <strong style={{ fontSize: '28px', fontWeight: 800, color: '#000000', marginTop: '4px' }}>
                    A$ {gstPurchases.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                </div>
                <span className="client-stat-icon" style={{ background: '#ef4444', color: '#ffffff', borderRadius: '9px', width: '46px', height: '46px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '20px', height: '20px' }}>
                    <circle cx="9" cy="21" r="1" />
                    <circle cx="20" cy="21" r="1" />
                    <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                  </svg>
                </span>
              </article>
              <article style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '20px 28px', border: '1px solid #dcfce7', borderRadius: '10px', background: '#f0fdf4', boxShadow: '0 8px 20px rgba(16, 24, 40, 0.05)' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#15803d', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    GST ON SALES
                  </span>
                  {gstPeriodLabel && (
                    <span style={{ fontSize: '11px', fontWeight: 600, color: '#15803d', opacity: 0.75 }}>
                      {gstPeriodLabel}
                    </span>
                  )}
                  <strong style={{ fontSize: '28px', fontWeight: 800, color: '#000000', marginTop: '4px' }}>
                    A$ {gstSales.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                </div>
                <span className="client-stat-icon" style={{ background: '#12b76a', color: '#ffffff', borderRadius: '9px', width: '46px', height: '46px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: '20px', height: '20px' }}>
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </span>
              </article>
            </div>

            {/* Personal & Asset Transactions Sections */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px', marginBottom: '24px' }}>
              {/* Left Column: Personal Transactions */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <button
                  type="button"
                  onClick={() => setIsPersonalExpanded(!isPersonalExpanded)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '16px 20px',
                    border: '1px solid #dde4f2',
                    borderRadius: '12px',
                    background: '#ffffff',
                    boxShadow: '0 4px 12px rgba(16, 24, 40, 0.04)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontFamily: 'inherit',
                    transition: 'all 0.2s ease',
                    outline: 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <span style={{ background: '#e0e7ff', color: '#4f46e5', borderRadius: '8px', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '18px', height: '18px' }}>
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                    </span>
                    <div>
                      <strong style={{ display: 'block', fontSize: '15px', color: '#101828', fontWeight: 700 }}>Personal Transactions</strong>
                      <span style={{ display: 'block', fontSize: '12px', color: '#667085', marginTop: '2px' }}>Expense & revenue totals by category</span>
                    </div>
                  </div>
                  <span style={{ color: '#667085', display: 'flex', alignItems: 'center' }}>
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{
                        width: '16px',
                        height: '16px',
                        transform: isPersonalExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease',
                      }}
                    >
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </span>
                </button>

                {isPersonalExpanded && (
                  <div
                    style={{
                      background: '#ffffff',
                      border: '1px solid #dde4f2',
                      borderRadius: '12px',
                      padding: '24px',
                      boxShadow: '0 4px 12px rgba(16, 24, 40, 0.04)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '24px',
                    }}
                  >
                    {/* Private spending by category. No revenue half: a
                        personal transaction is money out by definition, so the
                        section that used to sit here could only be empty.
                        Amounts are this property's slice of each bill. */}
                    <div>
                      <h4 style={{ margin: '0 0 16px 0', fontSize: '14px', fontWeight: 700, color: '#b91c1c', borderBottom: '1px solid #f2f4f7', paddingBottom: '8px' }}>
                        Private spending
                      </h4>
                      {personal.isLoading ? (
                        <p style={{ margin: 0, fontSize: '13px', color: '#667085' }}>Loading…</p>
                      ) : personal.error ? (
                        <p style={{ margin: 0, fontSize: '13px', color: '#b42318' }}>{personal.error}</p>
                      ) : personalBreakdown.expenses.length === 0 ? (
                        <p style={{ margin: 0, fontSize: '13px', color: '#667085' }}>
                          No personal transactions recorded for this property.
                        </p>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                          {personalBreakdown.expenses.map((item, idx) => (
                            <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', color: '#344054' }}>
                              <span>{item.category}</span>
                              <strong style={{ fontWeight: 600, color: '#101828' }}>{formatAmount(item.amount)}</strong>
                            </div>
                          ))}
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', borderTop: '1px solid #eaecf0', paddingTop: '12px', color: '#101828' }}>
                            <strong style={{ fontWeight: 700 }}>Total</strong>
                            <strong style={{ fontWeight: 800 }}>{formatAmount(personalBreakdown.totalExpense)}</strong>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column: Asset Transactions */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <button
                  type="button"
                  onClick={() => setIsAssetExpanded(!isAssetExpanded)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '18px 24px',
                    border: '1px solid #dde4f2',
                    borderRadius: '16px',
                    background: '#ffffff',
                    boxShadow: '0 4px 12px rgba(16, 24, 40, 0.03)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontFamily: 'inherit',
                    transition: 'all 0.2s ease',
                    outline: 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    <span style={{ background: '#fdf4e3', color: '#c27a00', borderRadius: '10px', width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '20px', height: '20px' }}>
                        <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
                        <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
                      </svg>
                    </span>
                    <div>
                      <strong style={{ display: 'block', fontSize: '16px', color: '#28336e', fontWeight: 700 }}>Asset Transactions</strong>
                      <span style={{ display: 'block', fontSize: '13px', color: '#828fa7', marginTop: '2px' }}>Expenses marked as asset purchases</span>
                    </div>
                  </div>
                  <span style={{ color: '#828fa7', display: 'flex', alignItems: 'center' }}>
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{
                        width: '16px',
                        height: '16px',
                        transform: isAssetExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease',
                      }}
                    >
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </span>
                </button>

                {isAssetExpanded && (
                  <div
                    style={{
                      background: '#ffffff',
                      border: '1px solid #dde4f2',
                      borderRadius: '16px',
                      padding: '24px',
                      boxShadow: '0 4px 12px rgba(16, 24, 40, 0.03)',
                      overflowX: 'auto',
                    }}
                  >
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '450px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid #eef2f6' }}>
                          <th style={{ padding: '12px 8px', fontSize: '11px', fontWeight: 700, color: '#828fa7', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Asset Name</th>
                          <th style={{ padding: '12px 8px', fontSize: '11px', fontWeight: 700, color: '#828fa7', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Date</th>
                          <th style={{ padding: '12px 8px', fontSize: '11px', fontWeight: 700, color: '#828fa7', textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'right' }}>Amount</th>
                          <th style={{ padding: '12px 8px', width: '24px' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {assetTransactionsList.map((item, idx) => (
                          <tr
                            key={idx}
                            onClick={() => router.push(`/dashboard/accountant/clients/${clientId}/entities/${entityId}/properties/${propertyId}/assets/${item.id}`)}
                            style={{ borderBottom: idx === assetTransactionsList.length - 1 ? 'none' : '1px solid #f1f5f9', cursor: 'pointer', transition: 'background 0.2s ease' }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = '#f8fafc')}
                            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                          >
                            <td style={{ padding: '16px 8px', fontSize: '14px', color: '#28336e', fontWeight: 700 }}>{item.description}</td>
                            <td style={{ padding: '16px 8px', fontSize: '13px', color: '#475569', whiteSpace: 'nowrap' }}>{displayDateAU(item.date)}</td>
                            <td style={{ padding: '16px 8px', fontSize: '14px', color: '#28336e', fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap' }}>
                              {formatAmount(item.amount)}
                            </td>
                            <td style={{ padding: '16px 8px', textAlign: 'right', verticalAlign: 'middle' }}>
                              <svg viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: '14px', height: '14px' }}>
                                <polyline points="9 18 15 12 9 6" />
                              </svg>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div id="profit-loss-card">
              <ProfitLossTrendCard
                transactions={transactions}
                isLoading={isLoading}
              />
            </div>

            <section className="property-detail-tabs">
              <div className="property-detail-tab-list" role="tablist" aria-label="Property detail sections">
                {propertyTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={currentTab === tab.id}
                    className={currentTab === tab.id ? "is-active" : ""}
                    onClick={() => setCurrentTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {currentTab === "documents" ? (
                <div className="entity-resource-body">
                  <DocumentsListView
                    context={{ kind: "property", propertyId }}
                    token={sessionToken}
                    disabled={writesBlocked}
                  />
                </div>
              ) : currentTab === "rules" ? (
                <div className="property-rules-tab-wrapper">
                  <TransactionRulesView
                    backHref={backHref}
                    entityId={entityId || property?.entityId}
                    isPropertyPage={true}
                    disabled={writesBlocked}
                    disabledReason={
                      entityDisabled ? "Entity is inactive" : "Property is inactive"
                    }
                  />
                </div>
              ) : (
                <div className="property-detail-tab-body">
                  {currentTab === "transactions" ? (
                    <AllTransactionsView
                      context={{ kind: "property", propertyId }}
                      addTransactionHref={`${backHref}/transactions/new?propertyId=${encodeURIComponent(propertyId)}`}
                      addTransactionDisabled={writesBlocked}
                      addTransactionDisabledReason={
                        entityDisabled ? "Entity is inactive" : "Property is inactive"
                      }
                      compact
                      showRulesButton={false}
                    />
                  ) : (
                    <>
                      <strong>{propertyTabs.find((tab) => tab.id === currentTab)?.label}</strong>
                      <p>Coming soon</p>
                    </>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </section>
      <InactiveReasonModal
        isOpen={isInactiveModalOpen}
        onClose={() => setIsInactiveModalOpen(false)}
        onConfirm={(reason) => {
          setIsInactiveModalOpen(false);
          handleToggleEnabled(false, reason);
        }}
        type="property"
      />
      {isGstSummaryOpen && (() => {
        const currentYear = auFinancialYearOf(new Date());
        const fyOptions = Array.from({ length: 6 }, (_, i) => currentYear - i).map(
          (year) => ({
            value: year,
            label: `FY${year} (Jul ${year - 1} – Jun ${year})`,
          }),
        );

        const periodOptions = [
          { value: 1, label: GST_QUARTER_LABELS[1] },
          { value: 2, label: GST_QUARTER_LABELS[2] },
          { value: 3, label: GST_QUARTER_LABELS[3] },
          { value: 4, label: GST_QUARTER_LABELS[4] },
          { value: GST_FULL_YEAR, label: "Full financial year" },
        ];

        return (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.45)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }} onClick={() => setIsGstSummaryOpen(false)}>
            <div style={{
              backgroundColor: '#ffffff',
              borderRadius: '20px',
              width: '100%',
              maxWidth: '540px',
              maxHeight: 'min(760px, 92vh)',
              boxShadow: '0 20px 40px -10px rgba(15, 23, 42, 0.15), 0 0 0 1px rgba(15, 23, 42, 0.04)',
              display: 'flex',
              flexDirection: 'column',
              fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            }} onClick={(e) => e.stopPropagation()}>

              {/* Header */}
              <div style={{
                backgroundColor: 'var(--primary, #28336e)',
                padding: '18px 24px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                color: '#ffffff',
                borderTopLeftRadius: '20px',
                borderTopRightRadius: '20px',
                flexShrink: 0,
              }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, letterSpacing: '-0.02em' }}>GST Summary</h2>
                  <div style={{ fontSize: '12px', color: '#c7d2fe', marginTop: '2px', fontWeight: 500 }}>
                    {property.name}
                    {gstPeriodLabel ? ` · ${gstPeriodLabel}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsGstSummaryOpen(false)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '10px',
                    width: '32px',
                    height: '32px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#cbd5e1',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.15)';
                    e.currentTarget.style.color = '#ffffff';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)';
                    e.currentTarget.style.color = '#cbd5e1';
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '16px', height: '16px' }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* Scrollable Body */}
              <div style={{
                padding: '20px 24px',
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                overflowY: 'auto',
                flex: '1 1 auto',
              }}>

                {/* Period selectors — custom dropdowns */}
                <div style={{ display: 'flex', gap: '12px', zIndex: 100 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1', position: 'relative' }}>
                    <span style={{ fontSize: '12px', fontWeight: 650, color: '#475569' }}>
                      Financial year
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsFyDropdownOpen(!isFyDropdownOpen);
                        setIsPeriodDropdownOpen(false);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        minHeight: '36px',
                        padding: '0 12px',
                        border: '1.5px solid #e2e8f0',
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        color: '#1e293b',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        textAlign: 'left',
                        transition: 'all 0.2s',
                        outline: 'none',
                        boxShadow: isFyDropdownOpen ? '0 0 0 3px rgba(40, 51, 110, 0.12)' : 'none',
                        borderColor: isFyDropdownOpen ? 'var(--primary, #28336e)' : '#cbd5e1',
                      }}
                      onMouseEnter={(e) => {
                        if (!isFyDropdownOpen) e.currentTarget.style.borderColor = '#94a3b8';
                      }}
                      onMouseLeave={(e) => {
                        if (!isFyDropdownOpen) e.currentTarget.style.borderColor = '#cbd5e1';
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {fyOptions.find(o => o.value === gstFinancialYear)?.label}
                      </span>
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        style={{
                          width: '14px',
                          height: '14px',
                          color: '#64748b',
                          transition: 'transform 0.2s ease',
                          transform: isFyDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        }}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
                      </svg>
                    </button>

                    {isFyDropdownOpen && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 'calc(100% + 4px)',
                          left: 0,
                          right: 0,
                          backgroundColor: '#ffffff',
                          border: '1px solid #e2e8f0',
                          borderRadius: '10px',
                          boxShadow: '0 8px 16px -4px rgba(0, 0, 0, 0.08), 0 2px 4px -2px rgba(0, 0, 0, 0.04)',
                          zIndex: 1000,
                          padding: '4px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '1px',
                        }}
                      >
                        {fyOptions.map((option) => {
                          const isSelected = option.value === gstFinancialYear;
                          return (
                            <div
                              key={option.value}
                              onClick={() => {
                                setGstFinancialYear(option.value);
                                setIsFyDropdownOpen(false);
                              }}
                              style={{
                                padding: '8px 10px',
                                borderRadius: '6px',
                                fontSize: '13px',
                                fontWeight: isSelected ? 600 : 500,
                                color: isSelected ? 'var(--primary, #28336e)' : '#334155',
                                backgroundColor: isSelected ? '#eff6ff' : 'transparent',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                transition: 'all 0.15s ease',
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = isSelected ? '#eff6ff' : '#f1f5f9';
                                if (!isSelected) e.currentTarget.style.color = '#0f172a';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor = isSelected ? '#eff6ff' : 'transparent';
                                if (!isSelected) e.currentTarget.style.color = '#334155';
                              }}
                            >
                              <span>{option.label}</span>
                              {isSelected && (
                                <svg
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2.5"
                                  style={{ width: '14px', height: '14px', color: 'var(--primary, #28336e)' }}
                                >
                                  <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                                </svg>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1', position: 'relative' }}>
                    <span style={{ fontSize: '12px', fontWeight: 650, color: '#475569' }}>
                      Period
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsPeriodDropdownOpen(!isPeriodDropdownOpen);
                        setIsFyDropdownOpen(false);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        minHeight: '36px',
                        padding: '0 12px',
                        border: '1.5px solid #e2e8f0',
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        color: '#1e293b',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        textAlign: 'left',
                        transition: 'all 0.2s',
                        outline: 'none',
                        boxShadow: isPeriodDropdownOpen ? '0 0 0 3px rgba(40, 51, 110, 0.12)' : 'none',
                        borderColor: isPeriodDropdownOpen ? 'var(--primary, #28336e)' : '#cbd5e1',
                      }}
                      onMouseEnter={(e) => {
                        if (!isPeriodDropdownOpen) e.currentTarget.style.borderColor = '#94a3b8';
                      }}
                      onMouseLeave={(e) => {
                        if (!isPeriodDropdownOpen) e.currentTarget.style.borderColor = '#cbd5e1';
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {periodOptions.find(o => o.value === gstQuarter)?.label}
                      </span>
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        style={{
                          width: '14px',
                          height: '14px',
                          color: '#64748b',
                          transition: 'transform 0.2s ease',
                          transform: isPeriodDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        }}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
                      </svg>
                    </button>

                    {isPeriodDropdownOpen && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 'calc(100% + 4px)',
                          left: 0,
                          right: 0,
                          backgroundColor: '#ffffff',
                          border: '1px solid #e2e8f0',
                          borderRadius: '10px',
                          boxShadow: '0 8px 16px -4px rgba(0, 0, 0, 0.08), 0 2px 4px -2px rgba(0, 0, 0, 0.04)',
                          zIndex: 1000,
                          padding: '4px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '1px',
                        }}
                      >
                        {periodOptions.map((option) => {
                          const isSelected = option.value === gstQuarter;
                          return (
                            <div
                              key={option.value}
                              onClick={() => {
                                setGstQuarter(option.value);
                                setIsPeriodDropdownOpen(false);
                              }}
                              style={{
                                padding: '8px 10px',
                                borderRadius: '6px',
                                fontSize: '13px',
                                fontWeight: isSelected ? 600 : 500,
                                color: isSelected ? 'var(--primary, #28336e)' : '#334155',
                                backgroundColor: isSelected ? '#eff6ff' : 'transparent',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                transition: 'all 0.15s ease',
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = isSelected ? '#eff6ff' : '#f1f5f9';
                                if (!isSelected) e.currentTarget.style.color = '#0f172a';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor = isSelected ? '#eff6ff' : 'transparent';
                                if (!isSelected) e.currentTarget.style.color = '#334155';
                              }}
                            >
                              <span>{option.label}</span>
                              {isSelected && (
                                <svg
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2.5"
                                  style={{ width: '14px', height: '14px', color: 'var(--primary, #28336e)' }}
                                >
                                  <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                                </svg>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {isGstLoading && (
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    color: '#64748b',
                    padding: '4px 2px'
                  }}>
                    <svg viewBox="0 0 24 24" style={{ width: '16px', height: '16px', animation: 'spin 1s linear infinite' }}>
                      <circle cx="12" cy="12" r="10" stroke="#cbd5e1" strokeWidth="3" fill="none" style={{ opacity: 0.3 }} />
                      <path d="M12 2a10 10 0 0 1 10 10" stroke="var(--primary, #28336e)" strokeWidth="3" strokeLinecap="round" fill="none" />
                    </svg>
                    <span>Updating figures…</span>
                  </div>
                )}

                {gstError && (
                  <div role="alert" style={{
                    fontSize: '13px',
                    fontWeight: 600,
                    color: '#b42318',
                    backgroundColor: '#fef3f2',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #fda29b',
                  }}>
                    {gstError}
                  </div>
                )}

                {/* Table Column Headers */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '56px 1fr 120px',
                  paddingBottom: '8px',
                  borderBottom: '2px solid #f1f5f9',
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#475569',
                  textTransform: 'uppercase',
                  letterSpacing: '0.075em'
                }}>
                  <div>Code</div>
                  <div>Field</div>
                  <div style={{ textAlign: 'right' }}>Amount</div>
                </div>

                {/* Rows */}
                {/* Row G1 */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '56px 1fr 120px',
                  alignItems: 'start',
                  paddingBottom: '12px',
                  borderBottom: '1px solid #f1f5f9',
                }}>
                  <div style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '8px',
                    backgroundColor: '#eff6ff',
                    color: 'var(--primary, #28336e)',
                    border: '1px solid #dbeafe',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: '12px',
                  }}>G1</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <span style={{ fontWeight: 700, fontSize: '14px', color: '#1e293b' }}>Total Sales</span>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>Total Income/Sales including GST</span>
                    <div>
                      <span style={{
                        fontSize: '10px',
                        fontFamily: 'SFMono-Regular, Consolas, Monaco, monospace',
                        color: '#64748b',
                        marginTop: '4px',
                        display: 'inline-block',
                        padding: '1px 6px',
                        backgroundColor: '#f8fafc',
                        border: '1px solid #f1f5f9',
                        borderRadius: '4px'
                      }}>
                        G1 = Total Income + GST on Sales = {formatGst(totalIncomeVal)} + {formatGst(gstSales)}
                      </span>
                    </div>
                  </div>
                  <div style={{
                    textAlign: 'right',
                    fontWeight: 700,
                    fontSize: '15px',
                    color: '#0f172a',
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums'
                  }}>
                    {formatGst(totalSalesVal)}
                  </div>
                </div>

                {/* Row 1A */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '56px 1fr 120px',
                  alignItems: 'start',
                  paddingBottom: '12px',
                  borderBottom: '1px solid #f1f5f9',
                }}>
                  <div style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '8px',
                    backgroundColor: '#fff7ed',
                    color: '#ea580c',
                    border: '1px solid #ffedd5',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: '12px',
                  }}>1A</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <span style={{ fontWeight: 700, fontSize: '14px', color: '#1e293b' }}>GST on Sales</span>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>GST collected on Income/Sales</span>
                  </div>
                  <div style={{
                    textAlign: 'right',
                    fontWeight: 700,
                    fontSize: '15px',
                    color: '#0f172a',
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums'
                  }}>
                    {formatGst(gstSales)}
                  </div>
                </div>

                {/* Row 1B */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '56px 1fr 120px',
                  alignItems: 'start',
                  paddingBottom: '12px',
                  borderBottom: '1px solid #f1f5f9',
                }}>
                  <div style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '8px',
                    backgroundColor: '#f0fdf4',
                    color: '#16a34a',
                    border: '1px solid #dcfce7',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: '12px',
                  }}>1B</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <span style={{ fontWeight: 700, fontSize: '14px', color: '#1e293b' }}>GST on Purchases</span>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>GST paid on Expenses/Purchases</span>
                  </div>
                  <div style={{
                    textAlign: 'right',
                    fontWeight: 700,
                    fontSize: '15px',
                    color: '#0f172a',
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums'
                  }}>
                    {formatGst(gstPurchases)}
                  </div>
                </div>

                {/* Row 9 */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '56px 1fr 120px',
                  alignItems: 'start',
                  paddingBottom: '12px',
                  borderBottom: '1px solid #f1f5f9',
                }}>
                  <div style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '8px',
                    backgroundColor: '#faf5ff',
                    color: '#9333ea',
                    border: '1px solid #f3e8ff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: '12px',
                  }}>9</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <span style={{ fontWeight: 700, fontSize: '14px', color: '#1e293b' }}>Refund / Payment Due</span>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>Net GST position (1A - 1B)</span>
                  </div>
                  <div style={{
                    textAlign: 'right',
                    fontWeight: 700,
                    fontSize: '15px',
                    color: '#0f172a',
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums'
                  }}>
                    {formatGst(Math.abs(refundOrPayment))}
                  </div>
                </div>

                {/* Net position Outcome Card */}
                <div style={{
                  background: refundOrPayment >= 0
                    ? 'linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%)'
                    : 'linear-gradient(135deg, #fff1f2 0%, #fff5f5 100%)',
                  border: refundOrPayment >= 0
                    ? '1px solid #bbf7d0'
                    : '1px solid #fecdd3',
                  borderRadius: '12px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  boxShadow: '0 2px 4px -1px rgba(0, 0, 0, 0.01)',
                  marginTop: '4px',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {refundOrPayment >= 0 ? (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '16px', height: '16px', color: '#16a34a' }}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '16px', height: '16px', color: '#dc2626' }}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
                      </svg>
                    )}
                    <span style={{ fontWeight: 700, fontSize: '13px', color: refundOrPayment >= 0 ? '#14532d' : '#7f1d1d' }}>
                      {gstOutcomeText}
                    </span>
                  </div>
                  <span style={{ fontSize: '11px', color: refundOrPayment >= 0 ? '#15803d' : '#b91c1c', fontWeight: 550 }}>
                    {refundOrPayment >= 0
                      ? `Formula: GST on Purchases - GST on Sales = ${formatGst(gstPurchases)} - ${formatGst(gstSales)}`
                      : `Formula: GST on Sales - GST on Purchases = ${formatGst(gstSales)} - ${formatGst(gstPurchases)}`
                    }
                  </span>
                  <span style={{
                    fontSize: '28px',
                    fontWeight: 800,
                    color: refundOrPayment >= 0 ? '#16a34a' : '#dc2626',
                    fontVariantNumeric: 'tabular-nums',
                    marginTop: '2px',
                    letterSpacing: '-0.02em'
                  }}>
                    {formatGst(Math.abs(refundOrPayment))}
                  </span>
                </div>

              </div>

              {/* Footer */}
              <div style={{
                padding: '14px 24px',
                borderTop: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                backgroundColor: '#f8fafc',
                borderBottomLeftRadius: '20px',
                borderBottomRightRadius: '20px',
                flexShrink: 0,
              }}>
                <span style={{ fontSize: '11px', color: '#64748b', maxWidth: '62%', lineHeight: 1.4 }}>
                  Accruals basis, dated by invoice date &mdash; cash-basis reporting
                  will differ. Personal and rejected transactions are excluded.
                </span>
                <button
                  type="button"
                  onClick={handleExportGstCsv}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 14px',
                    border: '1.5px solid #1e293b',
                    borderRadius: '8px',
                    backgroundColor: '#ffffff',
                    color: '#1e293b',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = '#f1f5f9';
                    e.currentTarget.style.borderColor = '#0f172a';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = '#ffffff';
                    e.currentTarget.style.borderColor = '#1e293b';
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: "14px", height: "14px" }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
                  </svg>
                  Export CSV
                </button>
              </div>

            </div>
          </div>
        );
      })()}
    </>
  );
}

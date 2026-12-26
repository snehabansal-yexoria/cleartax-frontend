"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useId, useMemo, useState, useRef } from "react";
import { useTheme } from "next-themes";

import { parseCsv } from "@/src/lib/csv";
import { getSession } from "@/src/lib/session";
import { formatAmountAU, formatCurrency, formatTransactionCurrency } from "@/src/lib/currency";
import {
  TRANSACTION_TYPE_OPTIONS,
  TRANSACTION_TYPE_ENTRY_OPTIONS,
  allowsAssetPurchase,
  allowsBusinessExtras,
  allowsPersonalPortion,
  hidesCategoryPicker,
  autoSubcategory,
  hidesSubcategoryPicker,
  transactionSign,
  allowsContraFlag,
  CONTRA_BASE_TYPE,
  CONTRA_DIRECTION_OPTIONS,
  type ContraDirection,
  typeAfterPick,
  typeButtonActive,
  parseTransactionType,
  transactionTypeColor,
  transactionTypeLabel,
  transactionTypeModifier,
} from "@/src/lib/transactionTypes";
import { withoutDedicatedFlowCategories } from "@/src/lib/borrowingCost";
import { findAssetCategory, firstCategoryOfType } from "@/src/lib/assetCategory";
import {
  useFirstYearDepreciation,
  type FirstYearDeduction,
} from "@/app/components/useDepreciation";
import { isAwaitingExtraction } from "@/src/lib/reviewStatus";
import { ReviewStatusBadge } from "@/app/components/ReviewStatusBadge";
import ValidatedDateInput from "@/app/components/ValidatedDateInput";
import type {
  CoreAssetClass,
  CoreDepreciationMethod,
  CoreDepreciationScopeLevel,
  CorePropertyTransactionRow,
  CoreTransactionCategory,
  CoreTransactionChild,
  CoreTransactionDetail,
  CoreTransactionListItem,
  CoreTransactionSubcategory,
  CoreTransactionType,
} from "@/src/lib/coreApi";
import {
  DocumentDropZone,
  type ExtractedDocumentData,
  type ExtractedMeta,
  type MatchedRule,
} from "@/app/components/DocumentDropZone";
import { DocumentPreviewPanel } from "@/app/components/DocumentPreviewPanel";
import { fetchInboxDocument } from "@/app/components/documentInbox/inboxClient";
import type { CoreInboxDocument } from "@/src/lib/coreApi";
import AssetBuilder, {
  AssetSummaryChip,
  assetRequestFields,
  CAPITAL_WORKS_EFFECTIVE_LIFE,
  isCapitalWorksCategory,
  isCapitalAllowanceCategory,
  isAssetEligibleCategory,
  type AssetDraft,
} from "@/app/components/AssetBuilder";
import { balanceSheetAccountOptions, useBalanceSheetAccounts } from "@/app/components/balance-sheet/useBalanceSheetAccounts";
import { TRANSACTION_SOURCE_OPTIONS, TransactionSourceBadge } from "@/app/components/transactionSource";
import {
  announceDropdownOpen,
  dropdownRegistryEvent,
  isDropdownRegistryEvent,
} from "@/src/lib/dropdownRegistry";
import { displayDateAU, financialYearWarning, formatDateAU } from "@/src/lib/dates";
import AccountantUpcomingPayments from "@/app/components/upcoming-payments/AccountantUpcomingPayments";
import { getIdToken as getAuthIdToken } from "@/src/lib/authToken";
import { PaySheet, type Mode as PaySheetMode } from "@/app/components/upcoming-payments/PaySheet";
import {
  daysUntil,
  isOpenReminder,
  reminderFromRow,
  type Row as ReminderRow,
  type UpcomingPayment,
} from "@/app/components/upcoming-payments/upcomingPaymentsApi";
import { useRegularPaymentAuto } from "@/src/lib/useRegularPaymentAuto";
import { pickOptions, useOrgDropdowns } from "@/src/lib/useOrgDropdowns";
import { REGULAR_FREQUENCIES, type RegularFrequency } from "@/src/lib/regularPayments";

interface SessionWithIdToken {
  getIdToken(): {
    getJwtToken(): string;
    payload?: Record<string, unknown>;
  };
}

export type TransactionsContext =
  | { kind: "client"; clientId: string }
  | { kind: "entity"; entityId: string }
  | { kind: "property"; propertyId: string }
  | { kind: "none" };

type TransactionTableScope = "global" | "client" | "entity";

/**
 * What a grid prints in its gross, GST and net cells for one row.
 *
 * An asset purchase shows its YEAR ONE DEPRECIATION in gross and net, not the
 * price paid: on a tax screen the purchase price reads as the amount claimed,
 * and a $30,000 asset is not a $30,000 deduction. This is a rendering choice
 * only. The stored gross_amount is untouched — it is the money that left the
 * bank, it has to reconcile against the statement line, and it IS the
 * depreciable cost base the Go engine reads back (`costBaseFor`), so lowering
 * it would corrupt the engine's own input. Server-side sorting, the CSV export
 * and the detail drawer still work from the stored amounts.
 *
 * Depreciation carries no GST (any credit was claimed on the purchase), so the
 * GST cell is blanked rather than left showing the purchase's GST beside a
 * gross it no longer belongs to. `null` renders as "—".
 *
 * An asset with no schedule yet keeps its purchase price, with a tooltip that
 * says so, rather than going blank: a transaction row with no amount reads as
 * broken, not as "not calculated yet".
 */
type GridAmounts = {
  gross: number;
  gst: number | null;
  net: number;
  /** Set when the amounts are the year-one deduction rather than the purchase. */
  deduction?: FirstYearDeduction;
  /** Tooltip explaining the substitution, or its absence on an asset row. */
  title?: string;
};

/** The three stored amounts of a row, before any depreciation substitution. */
type RowAmounts = { gross: number; gst: number; net: number };

/**
 * The substitution itself, shared by both grids.
 *
 * Two grids print money at two different grains — the transactions grid shows
 * the whole bill, the property grid shows one property's slice of it — but the
 * RULES for swapping in year-one depreciation are identical, and a second copy
 * of them would drift. Only the amounts and the tooltip's noun phrase differ,
 * so those are the parameters.
 */
function applyYearOneSubstitution(
  amounts: RowAmounts,
  isAssetPurchase: boolean,
  deduction: FirstYearDeduction | undefined,
  purchaseLabel: string,
): GridAmounts {
  if (!isAssetPurchase) {
    return { gross: amounts.gross, gst: amounts.gst, net: amounts.net };
  }
  if (!deduction) {
    return {
      gross: amounts.gross,
      gst: amounts.gst,
      net: amounts.net,
      title: "No depreciation schedule yet; showing the purchase price",
    };
  }
  return {
    gross: deduction.amount,
    gst: null,
    net: deduction.amount,
    deduction,
    title:
      `Year 1 depreciation, ${deduction.fyLabel}. ` +
      `${purchaseLabel} ${formatCurrency(amounts.gross)} ` +
      `(GST ${formatCurrency(amounts.gst)}, net ${formatCurrency(amounts.net)})`,
  };
}

function gridAmounts(
  row: DisplayTransactionRow,
  deduction?: FirstYearDeduction,
): GridAmounts {
  return applyYearOneSubstitution(
    { gross: row.grossAmount, gst: row.gstAmount, net: row.netAmount },
    row.isAssetPurchase,
    deduction,
    "Purchased for",
  );
}

/**
 * The same substitution for the property grid, which runs on the SPLIT figures.
 *
 * No re-apportioning is needed and none must be added: `depreciation_schedule`
 * is one row per asset per property (migration 0037), so a property-scoped
 * year-one figure is already this property's share and lines up with the
 * "Property share" column it replaces. The "Bill total" column keeps the
 * purchase price — it is labelled as the bill, not as a deduction.
 */
function propertyGridAmounts(
  row: CorePropertyTransactionRow,
  deduction?: FirstYearDeduction,
): GridAmounts {
  return applyYearOneSubstitution(
    {
      gross: row.splitGrossAmount,
      gst: row.splitGstAmount,
      net: row.splitNetAmount,
    },
    row.isAssetPurchase,
    deduction,
    "This property's share of the purchase:",
  );
}

export type DisplayTransactionRow = CoreTransactionListItem;
export type TransactionModalMode = "view" | "edit";
type TransactionReviewAction = "approve" | "reject" | "reset";
type TransactionFeedbackTone = "success" | "warning";

type TransactionFilters = {
  client: string;
  entity: string;
  property: string;
  type: string;
  /** Category id, not name — the API filters on category_id. */
  category: string;
  /** Substring match on the transaction description. */
  search: string;
  /** Inclusive invoice-date bounds, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Where the transaction came from: bank | general | property_cost_base | borrowing_cost | manual. */
  source: string;
};

type TransactionFilterOptions = {
  clients: SelectOption[];
  entities: SelectOption[];
  properties: SelectOption[];
  types: SelectOption[];
  categories: SelectOption[];
};

const defaultTransactionFilters: TransactionFilters = {
  client: "all",
  entity: "all",
  property: "all",
  type: "all",
  category: "all",
  source: "all",
  search: "",
  from: "",
  to: "",
};

/** Shape of GET /api/transactions/facets. */
type TransactionFacets = {
  reviewStatusCounts: Record<string, number>;
  clients: { id: string; name: string }[];
  entities: { id: string; name: string }[];
  properties: { id: string; name: string }[];
  categories: { id: string; name: string; type?: string }[];
  types: string[];
};

const EXPORT_FORMATS: { format: "csv" | "xlsx" | "pdf"; label: string }[] = [
  { format: "csv", label: "CSV (.csv)" },
  { format: "xlsx", label: "Excel (.xlsx)" },
  { format: "pdf", label: "PDF (.pdf)" },
];

/**
 * Export dropdown. The file is generated from the same filters, search, tab and
 * sort the grid is showing — over the whole result set, not the loaded page.
 */
function ExportMenu({
  onExport,
  disabled,
}: {
  onExport: (format: "csv" | "xlsx" | "pdf") => Promise<void>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busyFormat, setBusyFormat] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDocumentClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocumentClick);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onDocumentClick);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  return (
    <div className="transaction-export-menu" ref={containerRef}>
      <button
        type="button"
        className="transaction-outline-button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled || busyFormat !== null}
        onClick={() => setOpen((current) => !current)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        {busyFormat ? "Exporting…" : "Export"}
      </button>
      {open ? (
        <div className="transaction-export-menu-list" role="menu">
          {EXPORT_FORMATS.map(({ format, label }) => (
            <button
              key={format}
              type="button"
              role="menuitem"
              disabled={busyFormat !== null}
              onClick={async () => {
                setBusyFormat(format);
                setOpen(false);
                try {
                  await onExport(format);
                } finally {
                  setBusyFormat(null);
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function countActiveFilters(filters: TransactionFilters) {
  const dropdowns = [
    filters.client,
    filters.entity,
    filters.property,
    filters.type,
    filters.category,
    filters.source,
  ].filter((value) => value !== "all").length;
  const text = [filters.search, filters.from, filters.to].filter(Boolean).length;
  return dropdowns + text;
}

// Sorting, searching and paging all happen in Postgres. These keys mirror the
// whitelist in internal/handlers/transaction/query.go — sending one a scope
// does not accept is a 400 upstream, not a silent fallback, so the tables only
// offer the keys listed in SORTABLE_KEYS_BY_SCOPE below.
type TransactionSortKey =
  | "date"
  | "created"
  | "client"
  | "entity"
  | "property"
  | "description"
  | "gross"
  | "net"
  | "share";

type SortDirection = "asc" | "desc";

type TransactionSort = { key: TransactionSortKey; dir: SortDirection };

const SORTABLE_KEYS_BY_SCOPE: Record<
  TransactionsContext["kind"],
  TransactionSortKey[]
> = {
  none: ["date", "created", "client", "entity", "property", "description", "gross", "net"],
  client: ["date", "created", "entity", "property", "description", "gross", "net", "share"],
  entity: ["date", "created", "property", "description", "gross", "net"],
  property: ["date", "created", "description", "gross", "net", "share"],
};

// Matches defaultSort in the Go handler, so an untouched grid keeps the
// ordering it had before pagination existed.
const DEFAULT_SORT_BY_SCOPE: Record<
  TransactionsContext["kind"],
  TransactionSort
> = {
  none: { key: "date", dir: "desc" },
  client: { key: "created", dir: "desc" },
  entity: { key: "created", dir: "desc" },
  property: { key: "date", dir: "desc" },
};

// Text sorts read A-Z ascending; dates and amounts read largest-first
// descending. The labels spell that out so the dropdown is unambiguous.
const SORT_LABELS: Record<TransactionSortKey, Record<SortDirection, string>> = {
  date: { desc: "Date (Newest first)", asc: "Date (Oldest first)" },
  created: { desc: "Date submitted (Newest first)", asc: "Date submitted (Oldest first)" },
  client: { asc: "Client Name (A-Z)", desc: "Client Name (Z-A)" },
  entity: { asc: "Entity Name (A-Z)", desc: "Entity Name (Z-A)" },
  property: { asc: "Property Name (A-Z)", desc: "Property Name (Z-A)" },
  description: { asc: "Description (A-Z)", desc: "Description (Z-A)" },
  gross: { desc: "Gross Amount (High to Low)", asc: "Gross Amount (Low to High)" },
  net: { desc: "Net Amount (High to Low)", asc: "Net Amount (Low to High)" },
  share: { desc: "Share Amount (High to Low)", asc: "Share Amount (Low to High)" },
};

// A first click should show the most useful end of the column: Z is rarely
// what you want from a name, but the largest amount usually is.
const INITIAL_SORT_DIR: Record<TransactionSortKey, SortDirection> = {
  date: "desc",
  created: "desc",
  client: "asc",
  entity: "asc",
  property: "asc",
  description: "asc",
  gross: "desc",
  net: "desc",
  share: "desc",
};

/**
 * Amount colouring, keyed on the three signs rather than a revenue boolean.
 * A contra colours by its direction, and stays neutral when it has none.
 */
function amountClass(sign: ReturnType<typeof transactionSign>): string {
  if (sign === "positive") return "amount-positive";
  if (sign === "neutral") return "amount-neutral";
  return "amount-negative";
}

/**
 * What a row may be selected alongside. Contras group apart from real income and
 * expenses even when they share a sign, because they sum to a transfer rather
 * than to earnings or spending.
 */
function selectionGroupOf(row: DisplayTransactionRow): string {
  const sign = transactionSign(row.type, row.contraDirection);
  return row.type === "contra" ? `contra-${sign}` : sign;
}

function encodeSort(sort: TransactionSort) {
  return `${sort.key}-${sort.dir}`;
}

function decodeSort(value: string, fallback: TransactionSort): TransactionSort {
  const index = value.lastIndexOf("-");
  if (index <= 0) return fallback;
  const key = value.slice(0, index) as TransactionSortKey;
  const dir = value.slice(index + 1);
  if (!SORT_LABELS[key] || (dir !== "asc" && dir !== "desc")) return fallback;
  return { key, dir };
}

function appendUrlParam(href: string, key: string, value: string) {
  const separator = href.includes("?") ? "&" : "?";
  return `${href}${separator}${key}=${encodeURIComponent(value)}`;
}

function isSafeInternalHref(value: string | null) {
  return Boolean(value && value.startsWith("/") && !value.startsWith("//"));
}

function getLocalDateString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatInvoiceDate(value: string) {
  if (!value) return "—";
  return formatDateAU(value, value);
}

// "Date submitted" is when the transaction was created in Clear, not the date
// on the invoice. Older rows (or contexts that don't carry created_at) fall
// back to the invoice date so the column is never empty.
function formatSubmittedDate(row: DisplayTransactionRow) {
  return formatInvoiceDate(row.createdAt || row.invoiceDate);
}

type CoreTransactionRule = {
  id: number;
  orgId: string;
  entityId: string;
  propertyId: string | null;
  name: string;
  matchMode: string;
  conditions: { field: string; operator: string; value: unknown }[];
  assignedType: string;
  assignedCategoryId: number;
  assignedSubcategoryId: number;
  /** Standing private-use share applied to everything this rule matches. */
  assignedPersonalPercentage: number | null;
  autoConfirm: boolean;
  isEnabled: boolean;
  metadata: Record<string, unknown>;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  clientName?: string;
};

type SelectOption = {
  label: string;
  value: string;
  type?: CoreTransactionType | string;
};

type StaticSelectProps = {
  label?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  className?: string;
  disabled?: boolean;
  error?: string;
  showSearch?: boolean;
};

function normalizeRule(raw: Record<string, unknown>): CoreTransactionRule {
  const conditions = Array.isArray(raw.conditions) ? raw.conditions : [];
  return {
    id: Number(raw.id ?? 0),
    orgId: String(raw.org_id ?? ""),
    entityId: String(raw.entity_id ?? ""),
    propertyId: raw.property_id != null ? String(raw.property_id) : null,
    name: String(raw.name ?? ""),
    matchMode: String(raw.match_mode ?? "all"),
    conditions: conditions.map((c: unknown) => {
      const cond = c as Record<string, unknown>;
      return { field: String(cond.field ?? ""), operator: String(cond.operator ?? ""), value: cond.value };
    }),
    assignedType: String(raw.assigned_type ?? ""),
    assignedCategoryId: Number(raw.assigned_category_id ?? 0),
    assignedSubcategoryId: Number(raw.assigned_subcategory_id ?? 0),
    assignedPersonalPercentage:
      raw.assigned_personal_percentage != null
        ? Number(raw.assigned_personal_percentage)
        : null,
    autoConfirm: Boolean(raw.auto_confirm),
    isEnabled: Boolean(raw.is_enabled),
    metadata: (raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata))
      ? (raw.metadata as Record<string, unknown>)
      : {},
    createdBy: String(raw.created_by ?? ""),
    updatedBy: String(raw.updated_by ?? ""),
    createdAt: String(raw.created_at ?? ""),
    updatedAt: String(raw.updated_at ?? ""),
    clientName: raw.clientName != null ? String(raw.clientName) : (raw.client_name != null ? String(raw.client_name) : undefined),
  };
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.2-4.2" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 16V5" />
      <path d="m7 10 5-5 5 5" />
      <path d="M5 19h14" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}


type BalanceSheetDirection = "increase" | "decrease";

const BALANCE_SHEET_DIRECTION_OPTIONS = [
  { label: "Increases the account", value: "increase" },
  { label: "Decreases the account", value: "decrease" },
];

// Rows from before the field existed read as increases, as the report does.
function balanceSheetDirectionOf(metadata: Record<string, unknown>): BalanceSheetDirection {
  return metadata.balance_sheet_direction === "decrease" ? "decrease" : "increase";
}

export function StaticSelect({
  label,
  value,
  options,
  onChange,
  placeholder,
  required,
  className = "",
  disabled = false,
  error,
  showSearch = false,
}: StaticSelectProps) {
  const reactId = useId();
  const dropdownId = `transaction-select-${reactId}`;
  const [isOpen, setIsOpen] = useState(false);
  const [localSearch, setLocalSearch] = useState("");
  const selected = options.find((option) => option.value === value);
  const isAllOrEmpty = !value || value === "all";
  const searchPlaceholder = isAllOrEmpty
    ? (label ? `Search ${label.toLowerCase().replace(/\s*name\s*/g, "").trim()}...` : "Search...")
    : (selected?.label || placeholder || "Search...");

  const selectRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function closeIfAnotherOpened(event: Event) {
      if (
        isDropdownRegistryEvent(event) &&
        event.detail?.id &&
        event.detail.id !== dropdownId
      ) {
        setIsOpen(false);
        setLocalSearch("");
      }
    }

    window.addEventListener(dropdownRegistryEvent, closeIfAnotherOpened);
    return () =>
      window.removeEventListener(dropdownRegistryEvent, closeIfAnotherOpened);
  }, [dropdownId]);

  useEffect(() => {
    if (isOpen) {
      announceDropdownOpen(dropdownId);
    }
  }, [dropdownId, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (selectRef.current && !selectRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setLocalSearch("");
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isOpen]);

  const filteredOptions = showSearch
    ? options.filter(
      (option) =>
        option.label.toLowerCase().includes(localSearch.toLowerCase()) ||
        option.value === "all" ||
        option.value === "",
    )
    : options;

  return (
    <div className={`transaction-field ${className}`}>
      {label && (
        <span className="transaction-field-label">
          {label}
          {required && <em>*</em>}
        </span>
      )}
      <div
        ref={selectRef}
        className={`property-status-select transaction-select${isOpen ? " is-open" : ""
          }${disabled ? " is-disabled" : ""}`}
        onBlur={(event) => {
          // Only close when focus genuinely moves to an element outside this
          // select. A null relatedTarget (e.g. Safari/Firefox not focusing the
          // clicked option button) must NOT close the menu here, or the option's
          // click is lost before it registers — outside clicks are handled by the
          // document mousedown listener instead.
          if (
            event.relatedTarget &&
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            setIsOpen(false);
            setLocalSearch("");
          }
        }}
      >
        {isOpen && showSearch && !disabled ? (
          <div
            className="property-status-trigger select-search-wrapper"
            style={{ padding: 0, overflow: "hidden", display: "flex", alignItems: "center" }}
          >
            <input
              type="text"
              className="select-search-input"
              value={localSearch}
              placeholder={searchPlaceholder}
              onChange={(e) => setLocalSearch(e.target.value)}
              autoFocus
              role="combobox"
              aria-expanded={true}
              aria-haspopup="listbox"
              aria-autocomplete="list"
              style={{
                width: "100%",
                height: "100%",
                border: "none",
                outline: "none",
                background: "transparent",
                padding: "12px 16px",
                fontFamily: "inherit",
                fontSize: "14px",
                fontWeight: 600,
                color: "#101828",
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                }
                if (e.key === "Escape") {
                  setIsOpen(false);
                  setLocalSearch("");
                }
              }}
            />
            <span style={{ paddingRight: "16px", display: "flex", alignItems: "center", pointerEvents: "none" }}>
              <ChevronIcon />
            </span>
          </div>
        ) : (
          <button
            type="button"
            className="property-status-trigger"
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            disabled={disabled}
            onClick={() => {
              if (!disabled) {
                if (isOpen) {
                  setIsOpen(false);
                  setLocalSearch("");
                } else {
                  setIsOpen(true);
                }
              }
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center" }}>
              {selected?.type && (
                <span
                  className="category-dot"
                  style={{
                    display: "inline-block",
                    width: "8px",
                    height: "8px",
                    borderRadius: "50%",
                    marginRight: "8px",
                    backgroundColor: transactionTypeColor(
                      selected.type as CoreTransactionType,
                    ),
                    flexShrink: 0,
                  }}
                />
              )}
              {selected?.label || placeholder || "Select"}
            </span>
            <ChevronIcon />
          </button>
        )}
        {isOpen && !disabled && (
          <div className={`property-status-menu${showSearch ? " has-search" : ""}`} role="listbox">
            <div className={showSearch ? "dropdown-options-list" : ""}>
              {filteredOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={value === option.value}
                  className={value === option.value ? "is-selected" : ""}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange(option.value);
                    setIsOpen(false);
                    setLocalSearch("");
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center" }}>
                    {option.type && (
                      <span
                        className="category-dot"
                        style={{
                          display: "inline-block",
                          width: "8px",
                          height: "8px",
                          borderRadius: "50%",
                          marginRight: "8px",
                          backgroundColor: transactionTypeColor(
                            option.type as CoreTransactionType,
                          ),
                          flexShrink: 0,
                        }}
                      />
                    )}
                    {option.label}
                  </span>
                  {value === option.value && (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 12l4 4 10-10" />
                    </svg>
                  )}
                </button>
              ))}
              {filteredOptions.length === 0 && (
                <div className="dropdown-no-results" style={{ padding: "12px 6px", color: "#667085", fontSize: "13px" }}>
                  No results found
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      {error && (
        <p className="transaction-split-row-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4.5px" }}>
          <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
          </svg>
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export function transactionDetailToRow(
  detail: CoreTransactionDetail,
  fallback?: DisplayTransactionRow | null,
): DisplayTransactionRow {
  const propertyIds = detail.splits.map((split) => split.propertyId).filter(Boolean);
  const propertyNames = detail.splits
    .map((split) => split.propertyName)
    .filter(Boolean);

  return {
    id: detail.id,
    source: fallback?.source,
    contraDirection: detail.contraDirection,
    chartOfAccountId: detail.chartOfAccountId,
    accountCode: detail.accountCode,
    accountName: detail.accountName,
    type: detail.type,
    categoryId: detail.categoryId,
    categoryName: detail.categoryName,
    subcategoryId: detail.subcategoryId,
    subcategoryName: detail.subcategoryName,
    invoiceDate: detail.invoiceDate,
    grossAmount: detail.grossAmount,
    gstAmount: detail.gstAmount,
    netAmount: detail.netAmount,
    description: detail.description,
    internalRemarks: detail.internalRemarks,
    isAssetPurchase: detail.isAssetPurchase,
    assetClass: detail.assetClass,
    effectiveLifeYears: detail.effectiveLifeYears,
    ruleId: detail.ruleId,
    reviewStatus: detail.reviewStatus,
    clientId: fallback?.clientId || "",
    clientName: fallback?.clientName || "",
    entityId: detail.entityId,
    entityName: detail.entityName,
    propertyIds: propertyIds.length ? propertyIds : fallback?.propertyIds || [],
    propertyNames: propertyNames.length
      ? propertyNames
      : fallback?.propertyNames || [],
    clientShareGross: fallback?.clientShareGross ?? null,
    clientShareGst: fallback?.clientShareGst ?? null,
    clientShareNet: fallback?.clientShareNet ?? null,
    metadata: detail.metadata,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  };
}

function propertyRowToDisplayRow(row: CorePropertyTransactionRow): DisplayTransactionRow {
  return {
    id: row.transactionId,
    source: row.source,
    contraDirection: row.contraDirection,
    type: row.transactionType,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    subcategoryId: row.subcategoryId,
    subcategoryName: row.subcategoryName,
    invoiceDate: row.invoiceDate,
    grossAmount: row.transactionGrossAmount,
    gstAmount: row.transactionGstAmount,
    netAmount: row.transactionNetAmount,
    description: row.description,
    internalRemarks: null,
    isAssetPurchase: row.isAssetPurchase,
    assetClass: null,
    effectiveLifeYears: null,
    ruleId: row.ruleId,
    reviewStatus: row.reviewStatus,
    clientId: "",
    clientName: "",
    entityId: "",
    entityName: "",
    propertyIds: [],
    propertyNames: [],
    clientShareGross: row.splitGrossAmount,
    clientShareGst: row.splitGstAmount,
    clientShareNet: row.splitNetAmount,
    metadata: {},
    createdAt: row.createdAt,
    updatedAt: "",
    hasChildren: row.hasChildren,
    personalPercentage: row.personalPercentage,
  };
}

function DetailField({
  label,
  value,
  children,
}: {
  label: string;
  value?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="transaction-detail-field">
      <span>{label}</span>
      <strong>{children ?? value ?? "—"}</strong>
    </div>
  );
}

function TransactionDetailPopup({
  row,
  detail,
  mode,
  isLoading,
  error,
  notice = "",
  isSaving,
  isDeleting,
  relatedRules,
  onClose,
  onEdit,
  onCancelEdit,
  onSave,
  onDelete,
  disabled = false,
  disabledReason,
  editBlockedReason,
  canReview = false,
}: {
  row: DisplayTransactionRow;
  detail: CoreTransactionDetail | null;
  mode: TransactionModalMode;
  isLoading: boolean;
  error: string;
  /** Informational, not a failure — e.g. "we just read this from the PDF". */
  notice?: string;
  isSaving: boolean;
  isDeleting: boolean;
  relatedRules: CoreTransactionRule[];
  onClose: () => void;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSave: (
    body: Record<string, unknown>,
    reviewAction?: TransactionReviewAction | null,
  ) => Promise<void>;
  onDelete: () => void;
  disabled?: boolean;
  disabledReason?: string;
  /**
   * Set while Edit must wait — the full detail has not loaded. The form is
   * built from the detail's splits and metadata; built from the list row
   * instead it has no property splits (so Save fails) and only partial
   * metadata (which PATCH would write back wholesale). Delete is unaffected.
   */
  editBlockedReason?: string;
  canReview?: boolean;
}) {
  const [description, setDescription] = useState(row.description || "");
  const [internalRemarks, setInternalRemarks] = useState(row.internalRemarks || "");
  const [reviewStatus, setReviewStatus] = useState(row.reviewStatus);
  const [isAssetPurchase, setIsAssetPurchase] = useState(row.isAssetPurchase);
  const [type, setType] = useState<CoreTransactionType>(row.type);
  const [balanceSheetDirection, setBalanceSheetDirection] = useState(
    balanceSheetDirectionOf(row.metadata),
  );
  const [contraDirection, setContraDirection] = useState<ContraDirection | "">(row.contraDirection ?? "");
  // A matched row takes its direction from the statement line, so there is
  // nothing to ask.
  const contraDirectionRequired = type === "contra" && row.source !== "bank";
  const [chartOfAccountId, setChartOfAccountId] = useState<number | null>(row.chartOfAccountId ?? null);
  const [categories, setCategories] = useState<CoreTransactionCategory[]>([]);
  const [subcategories, setSubcategories] = useState<CoreTransactionSubcategory[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(row.categoryId);
  const [subcategoryId, setSubcategoryId] = useState<number | null>(row.subcategoryId);
  const [invoiceDate, setInvoiceDate] = useState(row.invoiceDate?.slice(0, 10) || "");
  const [invoiceDateTouched, setInvoiceDateTouched] = useState(false);
  const [grossAmount, setGrossAmount] = useState(String(row.grossAmount || ""));
  const [grossAmountTouched, setGrossAmountTouched] = useState(false);
  const [showGstBreakdown, setShowGstBreakdown] = useState(row.gstAmount > 0);
  const [gstAmount, setGstAmount] = useState(String(row.gstAmount || ""));
  // Modes come from the org's Data settings; the constant is the fallback.
  const { modes: orgModes } = useOrgDropdowns();
  const [modeOfTransaction, setModeOfTransaction] = useState(
    typeof row.metadata.mode_of_transaction === "string"
      ? row.metadata.mode_of_transaction
      : "",
  );
  // asset_name and depreciation_method became real columns in migration 0037.
  // The metadata fallback is only for rows written before it ran; the column is
  // authoritative once it is populated.
  const [assetItemName, setAssetItemName] = useState(
    row.assetName ??
    (typeof row.metadata.asset_item_name === "string"
      ? row.metadata.asset_item_name
      : ""),
  );
  const [assetClass, setAssetClass] = useState<CoreAssetClass | "">(
    row.assetClass || "",
  );
  const [effectiveLifeYears, setEffectiveLifeYears] = useState(
    row.effectiveLifeYears == null ? "" : String(row.effectiveLifeYears),
  );
  const [depreciationMethod, setDepreciationMethod] = useState<
    CoreDepreciationMethod | ""
  >(row.depreciationMethod ?? "");
  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [isSplit, setIsSplit] = useState(row.propertyIds.length > 1);
  const [editSplitRows, setEditSplitRows] = useState<SplitRowState[]>(() =>
    row.propertyIds.length
      ? row.propertyIds.map((propertyId) => ({
        id: makeSplitRowId(),
        propertyId,
        amount:
          row.propertyIds.length === 1
            ? String(row.grossAmount || "")
            : "",
      }))
      : [{ id: makeSplitRowId(), propertyId: "", amount: String(row.grossAmount || "") }],
  );
  const invoiceDateError = useMemo(() => {
    if (!invoiceDate) {
      return "Invoice date is required.";
    }
    const yearPart = invoiceDate.split("-")[0];
    if (yearPart && yearPart.length > 4) {
      return "Year cannot exceed 4 digits.";
    }
    const yearVal = parseInt(yearPart, 10);
    if (!isNaN(yearVal) && yearVal < 1900) {
      return "Year must be 1900 or later.";
    }
    const todayStr = getLocalDateString();
    if (invoiceDate > todayStr) {
      return "Invoice date cannot be in the future.";
    }
    return "";
  }, [invoiceDate]);

  const showDateError = !!invoiceDateError && (invoiceDateTouched || invoiceDateError !== "Invoice date is required.");

  const grossAmountError = useMemo(() => {
    if (!grossAmount) {
      return "Amount is required.";
    }
    const val = Number.parseFloat(grossAmount);
    if (Number.isNaN(val) || val <= 0) {
      return "Amount must be greater than 0.";
    }
    return "";
  }, [grossAmount]);

  const showGrossAmountError = !!grossAmountError && (grossAmountTouched || grossAmountError !== "Amount is required.");

  const [editError, setEditError] = useState("");
  const [isOpeningInvoice, setIsOpeningInvoice] = useState(false);
  const [pendingExitAction, setPendingExitAction] = useState<"cancel" | "close" | null>(null);

  const hasChanges = useMemo(() => {
    if (mode !== "edit") return false;
    const initial = detail ? transactionDetailToRow(detail, row) : row;

    if ((description || "") !== (initial.description || "")) return true;
    if ((internalRemarks || "") !== (initial.internalRemarks || "")) return true;
    if (reviewStatus !== initial.reviewStatus) return true;
    if (isAssetPurchase !== initial.isAssetPurchase) return true;
    if (type !== initial.type) return true;
    if (contraDirection !== (initial.contraDirection ?? "")) return true;
    if (categoryId !== initial.categoryId) return true;
    if (subcategoryId !== initial.subcategoryId) return true;
    if (invoiceDate !== (initial.invoiceDate?.slice(0, 10) || "")) return true;
    if (grossAmount !== String(initial.grossAmount || "")) return true;
    if (gstAmount !== String(initial.gstAmount || "")) return true;

    const initialMode = typeof initial.metadata.mode_of_transaction === "string" ? initial.metadata.mode_of_transaction : "";
    if (modeOfTransaction !== initialMode) return true;

    const initialAssetName = typeof initial.metadata.asset_item_name === "string" ? initial.metadata.asset_item_name : "";
    if (assetItemName !== initialAssetName) return true;

    if ((assetClass || "") !== (initial.assetClass || "")) return true;

    const initialLife = initial.effectiveLifeYears == null ? "" : String(initial.effectiveLifeYears);
    if (effectiveLifeYears !== initialLife) return true;

    const initialSplits = detail?.splits || [];
    if (isSplit !== (initialSplits.length > 1)) return true;

    if (editSplitRows.length !== (initialSplits.length || 1)) return true;
    for (let i = 0; i < editSplitRows.length; i++) {
      const editRow = editSplitRows[i];
      if (initialSplits.length > 0) {
        const initSplit = initialSplits[i];
        if (editRow.propertyId !== initSplit.propertyId) return true;
        if (editRow.amount !== String(initSplit.splitGrossAmount || "")) return true;
      } else {
        const initPropId = initial.propertyIds[0] || "";
        if (editRow.propertyId !== initPropId) return true;
        if (editRow.amount !== String(initial.grossAmount || "")) return true;
      }
    }

    return false;
  }, [
    mode, detail, row, description, internalRemarks, reviewStatus, isAssetPurchase,
    type, contraDirection, categoryId, subcategoryId, invoiceDate, grossAmount, gstAmount,
    modeOfTransaction, assetItemName, assetClass, effectiveLifeYears, isSplit, editSplitRows
  ]);

  function handleAttemptExit(action: "cancel" | "close") {
    if (hasChanges) {
      setPendingExitAction(action);
    } else {
      if (action === "cancel") {
        onCancelEdit();
      } else {
        onClose();
      }
    }
  }

  useEffect(() => {
    const source = detail ? transactionDetailToRow(detail, row) : row;
    setDescription(source.description || "");
    setInternalRemarks(source.internalRemarks || "");
    setReviewStatus(source.reviewStatus);
    setIsAssetPurchase(source.isAssetPurchase);
    setType(source.type);
    setBalanceSheetDirection(balanceSheetDirectionOf(source.metadata));
    setContraDirection(source.contraDirection ?? "");
    setChartOfAccountId(source.chartOfAccountId ?? null);
    setCategoryId(source.categoryId);
    setSubcategoryId(source.subcategoryId);
    setInvoiceDate(source.invoiceDate?.slice(0, 10) || "");
    setInvoiceDateTouched(false);
    setGrossAmount(String(source.grossAmount || ""));
    setShowGstBreakdown(source.gstAmount > 0);
    setGstAmount(String(source.gstAmount || ""));
    setModeOfTransaction(
      typeof source.metadata.mode_of_transaction === "string"
        ? source.metadata.mode_of_transaction
        : "",
    );
    setAssetItemName(
      typeof source.metadata.asset_item_name === "string"
        ? source.metadata.asset_item_name
        : "",
    );
    setAssetClass(source.assetClass || "");
    setEffectiveLifeYears(
      source.effectiveLifeYears == null ? "" : String(source.effectiveLifeYears),
    );
    if (detail?.splits.length) {
      setIsSplit(detail.splits.length > 1);
      setEditSplitRows(
        detail.splits.map((split) => ({
          id: String(split.id),
          propertyId: split.propertyId,
          amount: String(split.splitGrossAmount || ""),
        })),
      );
    } else {
      setIsSplit(source.propertyIds.length > 1);
      setEditSplitRows(
        source.propertyIds.length
          ? source.propertyIds.map((propertyId) => ({
            id: makeSplitRowId(),
            propertyId,
            amount:
              source.propertyIds.length === 1
                ? String(source.grossAmount || "")
                : "",
          }))
          : [
            {
              id: makeSplitRowId(),
              propertyId: "",
              amount: String(source.grossAmount || ""),
            },
          ],
      );
    }
    setEditError("");
  }, [detail, row]);

  async function handleOpenInvoice() {
    const docId = detail?.documentId || (display.metadata.document_id as string | undefined);
    if (!docId) {
      alert("No invoice document ID found.");
      return;
    }

    setIsOpeningInvoice(true);
    try {
      const session = (await getSession()) as SessionWithIdToken | null;
      if (!session) {
        alert("You're signed out.");
        return;
      }
      const token = session.getIdToken().getJwtToken();
      const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to get download URL");
      const data = (await res.json()) as { download_url: string };
      window.open(data.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      console.error("Failed to open invoice:", err);
      alert("Failed to open the attached invoice. Please try again.");
    } finally {
      setIsOpeningInvoice(false);
    }
  }

  const display = detail ? transactionDetailToRow(detail, row) : row;
  const amountSign = transactionSign(display.type, display.contraDirection);
  const amountOptions = { showPlus: display.type === "contra" };
  const splitRows =
    detail?.splits.map((split) => ({
      id: String(split.id),
      propertyId: split.propertyId,
      propertyName: split.propertyName,
      category: display.categoryName,
      subcategory: display.subcategoryName,
      amount: split.splitGrossAmount,
      percentage: split.splitPercentage,
    })) || [];
  const hasPropertySplit =
    new Set(splitRows.map((split) => split.propertyId).filter(Boolean)).size > 1;
  // The two sides of a private-use split, business first (the API orders them
  // that way). Empty on every transaction without a private portion.
  const personalChildren = detail?.children ?? [];
  const purchasedAssetName =
    typeof display.metadata.asset_item_name === "string"
      ? display.metadata.asset_item_name
      : "";
  const invoiceName =
    detail?.documentFileName ||
    (typeof display.metadata.invoice_name === "string"
      ? display.metadata.invoice_name
      : "");
  const categorySelectOptions: SelectOption[] = [
    { label: "Select category", value: "" },
    ...categories.map((category) => ({
      label: category.name,
      value: String(category.id),
      type: type,
    })),
  ];
  const subcategorySelectOptions: SelectOption[] = [
    { label: "Select sub-category", value: "" },
    ...subcategories.map((subcategory) => ({
      label: subcategory.name,
      value: String(subcategory.id),
    })),
  ];
  // No picker renders for a category with no subcategories of its own, so
  // handleSave must not demand one either.
  const hasSubcategoryChoice = subcategories.some(
    (s) => s.name.toLowerCase() !== "general",
  );
  const showSubcategorySelect = !!categoryId && hasSubcategoryChoice;
  const balanceSheetAccounts = useBalanceSheetAccounts(type === "balance_sheet");
  const accountSelectOptions = type === "balance_sheet"
    ? balanceSheetAccountOptions(
        balanceSheetAccounts,
        categories.find((c) => c.id === categoryId)?.name,
        subcategories.find((c) => c.id === subcategoryId)?.name,
      )
    : [];
  const accountRequired = type === "balance_sheet" && accountSelectOptions.length > 0;
  const propertySelectOptions: SelectOption[] = [
    { label: "Select property", value: "" },
    ...properties.map((property) => ({ label: pickerLabel(property), value: property.id })),
  ];

  useEffect(() => {
    if (type !== "expense" && isAssetPurchase) {
      setIsAssetPurchase(false);
    }
  }, [isAssetPurchase, type]);

  useEffect(() => {
    if (!isAssetPurchase) {
      setAssetItemName("");
      setAssetClass("");
      setEffectiveLifeYears("");
    } else if (!assetClass) {
      setAssetClass("capital_allowance");
    }
  }, [assetClass, isAssetPurchase]);

  useEffect(() => {
    if (!showGstBreakdown) setGstAmount("");
  }, [showGstBreakdown]);

  useEffect(() => {
    let cancelled = false;
    async function loadCategories() {
      const session = (await getSession()) as SessionWithIdToken | null;
      const token = session?.getIdToken().getJwtToken();
      if (!token || !type) {
        if (!cancelled) setCategories([]);
        return;
      }
      const res = await fetch(
        `/api/transactions/categories?type=${encodeURIComponent(type)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (cancelled) return;
      // Clear rather than keeping the previous type's list — see the add form's
      // equivalent. Re-typing an expense to contra with a stale list left the
      // drawer offering expense categories for a contra transaction.
      if (!res.ok) {
        setCategories([]);
        return;
      }
      const data = (await res.json()) as { items?: CoreTransactionCategory[] };
      if (!cancelled) {
        setCategories(withoutDedicatedFlowCategories(data.items || []));
      }
    }
    loadCategories();
    return () => {
      cancelled = true;
    };
  }, [type]);

  // Personal and contra hide the picker, so select the single seeded category
  // for the type. Filtered by type, never `categories[0]`: the list is
  // refetched asynchronously on a type change, so index 0 can still be the
  // previous type's row — which is what posted an expense category on a contra
  // transaction and produced "category type does not match transaction type".
  useEffect(() => {
    if (!hidesCategoryPicker(type)) return;
    const match = firstCategoryOfType(categories, type);
    if (match && match.id !== categoryId) {
      setCategoryId(match.id);
      setSubcategoryId(null);
    }
  }, [type, categories, categoryId]);

  useEffect(() => {
    setSubcategories([]);
    let cancelled = false;
    async function loadSubcategories() {
      const session = (await getSession()) as SessionWithIdToken | null;
      const token = session?.getIdToken().getJwtToken();
      if (!token || !categoryId) {
        if (!cancelled) setSubcategories([]);
        return;
      }
      const res = await fetch(
        `/api/transactions/categories/${categoryId}/sub-categories`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as { items?: CoreTransactionSubcategory[] };
      if (!cancelled) {
        const loaded = data.items || [];
        setSubcategories(loaded);
        const actual = loaded.filter((s) => s.name.toLowerCase() !== "general");
        if (actual.length === 0 && loaded.length > 0) {
          setSubcategoryId(loaded[0].id);
        }
      }
    }
    loadSubcategories();
    return () => {
      cancelled = true;
    };
  }, [categoryId]);

  useEffect(() => {
    let cancelled = false;
    async function loadProperties() {
      const session = (await getSession()) as SessionWithIdToken | null;
      const token = session?.getIdToken().getJwtToken();
      if (!token || !display.entityId) {
        if (!cancelled) setProperties([]);
        return;
      }
      const res = await fetch(
        `/api/entities/${encodeURIComponent(display.entityId)}/properties`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as { items?: PropertyOption[] };
      if (!cancelled) setProperties(data.items || []);
    }
    loadProperties();
    return () => {
      cancelled = true;
    };
  }, [display.entityId]);

  function updateEditSplitRow(id: string, patch: Partial<SplitRowState>) {
    setEditSplitRows((rows) =>
      rows.map((split) => (split.id === id ? { ...split, ...patch } : split)),
    );
  }

  function addEditSplitRow() {
    setEditSplitRows((rows) => [
      ...rows,
      { id: makeSplitRowId(), propertyId: "", amount: "" },
    ]);
  }

  function removeEditSplitRow(id: string) {
    setEditSplitRows((rows) =>
      rows.length <= 1 ? rows : rows.filter((split) => split.id !== id),
    );
  }

  async function handleSave() {
    const grossNum = Number.parseFloat(grossAmount);
    // The sub-category is only demanded when a picker is offering one. Switch
    // to a category that has none configured and there is nothing to select —
    // the backend resolves that category's default on save.
    if (accountRequired && !chartOfAccountId) {
      setEditError("Please select an account.");
      return;
    }
    if (
      !type ||
      !categoryId ||
      (showSubcategorySelect && !subcategoryId) ||
      !invoiceDate
    ) {
      setInvoiceDateTouched(true);
      // When the picker is hidden the user cannot "complete" a category, so say
      // what actually went wrong: the seeded category for this type is missing.
      if (hidesCategoryPicker(type) && !categoryId) {
        setEditError(
          `The ${transactionTypeLabel(type)} category is unavailable. ` +
          "The server may need updating before this can be saved.",
        );
      } else {
        // Name only what is actually missing, from the same checks as above —
        // the sub-category only where a picker is offering one.
        const missing = [
          !type && "type",
          !categoryId && "category",
          showSubcategorySelect && !subcategoryId && "sub-category",
          !invoiceDate && "date",
        ].filter(Boolean) as string[];
        const missingList =
          missing.length <= 2
            ? missing.join(" and ")
            : `${missing.slice(0, -1).join(", ")}, and ${missing[missing.length - 1]}`;
        setEditError(`Please complete the ${missingList}.`);
      }
      return;
    }
    // Matches the backend's validateContraDescription: on a contra the
    // description is the only record of which accounts the money moved between.
    if (type === "contra" && !description.trim()) {
      setEditError(
        "A description is required on a contra entry: it is the only record " +
        "of which accounts the money moved between.",
      );
      return;
    }
    if (invoiceDateError) {
      setInvoiceDateTouched(true);
      setEditError(invoiceDateError);
      return;
    }
    if (grossAmountError) {
      setGrossAmountTouched(true);
      setEditError(grossAmountError);
      return;
    }
    if (contraDirectionRequired && !contraDirection) {
      setEditError("Please select whether this contra entry is money in or money out.");
      return;
    }
    const allBlank = isSplit && editSplitRows.every((row) => !row.amount || !row.amount.trim());
    if (!allBlank) {
      if (Number.isNaN(grossNum) || grossNum <= 0) {
        setEditError("Amount must be a positive number.");
        return;
      }
    } else {
      if (!Number.isNaN(grossNum) && grossNum <= 0) {
        setEditError("Amount must be a positive number.");
        return;
      }
    }
    let gstNum: number | null = null;
    if (showGstBreakdown && gstAmount) {
      const parsed = Number.parseFloat(gstAmount);
      if (Number.isNaN(parsed) || parsed < 0) {
        setEditError("GST must be a non-negative number.");
        return;
      }
      gstNum = parsed;
    }
    const selectedSplits = isSplit
      ? editSplitRows
      : [editSplitRows[0] || { id: makeSplitRowId(), propertyId: "", amount: grossAmount }];
    const seenProperties = new Set<string>();
    for (const split of selectedSplits) {
      if (!split.propertyId) {
        setEditError("Please select a property for each split row.");
        return;
      }
      if (seenProperties.has(split.propertyId)) {
        setEditError("Each split row must use a different property.");
        return;
      }
      seenProperties.add(split.propertyId);
    }
    if (isSplit && seenProperties.size < 2) {
      setEditError("Split transactions must include more than one property.");
      return;
    }
    const splitTotal = selectedSplits.reduce(
      (sum, split) => sum + (Number.parseFloat(split.amount) || 0),
      0,
    );
    if (isSplit && !allBlank && Math.abs(splitTotal - grossNum) >= 0.01) {
      setEditError(`Split amounts must total ${formatAmountAU(grossNum)}.`);
      return;
    }
    if (
      isAssetPurchase &&
      assetClass === "capital_allowance" &&
      (!effectiveLifeYears || Number.parseFloat(effectiveLifeYears) <= 0)
    ) {
      setEditError("Effective life must be a positive number.");
      return;
    }
    const splits = isSplit
      ? (allBlank
        ? selectedSplits.map((split) => ({ property_id: split.propertyId }))
        : selectedSplits.map((split) => {
          const amount = Number.parseFloat(split.amount);
          return {
            property_id: split.propertyId,
            split_percentage: Number(((amount / grossNum) * 100).toFixed(4)),
            split_gross_amount: Number(amount.toFixed(2)),
          };
        }))
      : [{ property_id: selectedSplits[0].propertyId, split_percentage: 100 }];
    // approved/rejected are not PATCHable — they go through the dedicated
    // review endpoint (which stamps the reviewer + audit event). unreviewed/
    // reviewed stay on the PATCH body, but only for reviewers: the backend
    // 403s clients who try to change review status.
    const initialReview = (detail ? transactionDetailToRow(detail, row) : row)
      .reviewStatus;
    let reviewAction: TransactionReviewAction | null = null;
    if (reviewStatus === "approved" || reviewStatus === "rejected") {
      if (reviewStatus !== initialReview) {
        reviewAction = reviewStatus === "approved" ? "approve" : "reject";
      }
    } else if (
      (initialReview === "approved" || initialReview === "rejected") &&
      reviewStatus === "unreviewed"
    ) {
      reviewAction = "reset";
    }
    const patchReviewStatus =
      canReview &&
        reviewAction === null &&
        (reviewStatus === "active" ||
          reviewStatus === "unreviewed" ||
          reviewStatus === "reviewed") &&
        reviewStatus !== initialReview
        ? reviewStatus
        : undefined;

    const body: Record<string, unknown> = {
      type,
      category_id: categoryId,
      // Omitted when the new category has no subcategory to pick — the PATCH
      // re-resolves it from the category rather than keeping the old one,
      // which would no longer belong to it.
      ...(subcategoryId ? { subcategory_id: subcategoryId } : {}),
      ...(accountRequired && chartOfAccountId ? { chart_of_account_id: chartOfAccountId } : {}),
      invoice_date: invoiceDate,
      gross_amount: Number.isNaN(grossNum) ? null : grossNum,
      description: description.trim() || null,
      internal_remarks: internalRemarks.trim() || null,
      is_asset_purchase: isAssetPurchase,
      metadata: {
        ...display.metadata,
        mode_of_transaction: modeOfTransaction || null,
        balance_sheet_direction: type === "balance_sheet" ? balanceSheetDirection : undefined,
        contra_direction: type === "contra" && contraDirection ? contraDirection : undefined,
        // Saving is the moment the placeholder becomes real values, so the
        // "Awaiting extraction" marker goes. PATCH replaces metadata wholesale
        // and undefined keys drop out of JSON, which removes it.
        extraction_pending: undefined,
      },
      splits,
    };
    if (patchReviewStatus) {
      body.review_status = patchReviewStatus;
    }
    body.gst_amount = gstNum ?? 0;
    if (isAssetPurchase) {
      // First-class fields since migration 0037. The name and the method used
      // to be written into metadata, where nothing validated them and the
      // backend never read them — an asset could be saved with no method and
      // therefore no depreciation schedule at all.
      if (!assetClass) {
        setEditError("Choose a depreciation category for this asset.");
        return;
      }
      if (!assetItemName.trim()) {
        setEditError("Give the asset a name — it names its depreciation schedule.");
        return;
      }
      const isCapitalWorks = assetClass === "capital_works";
      const method = isCapitalWorks ? "prime_cost" : depreciationMethod;
      if (!method) {
        setEditError("Choose a depreciation method for this asset.");
        return;
      }
      const life = isCapitalWorks
        ? CAPITAL_WORKS_EFFECTIVE_LIFE
        : Number.parseFloat(effectiveLifeYears);
      if (!Number.isFinite(life) || life <= 0) {
        setEditError("Effective life must be a positive number of years.");
        return;
      }
      body.asset_class = assetClass;
      body.asset_name = assetItemName.trim();
      body.depreciation_method = method;
      body.effective_life_years = life;
    }
    setEditError("");
    await onSave(body, reviewAction);
  }

  return (
    <div className="transaction-modal-layer">
      <button
        type="button"
        className="transaction-modal-backdrop"
        aria-label="Close transaction details"
        onClick={() => handleAttemptExit("close")}
      />
      <section className="transaction-detail-modal" aria-label="Transaction Details">
        <header className="transaction-detail-header">
          <h2>Transaction Details</h2>
          <button type="button" aria-label="Close transaction details" onClick={() => handleAttemptExit("close")}>
            <CloseIcon />
          </button>
        </header>

        <div className="transaction-detail-body">
          {isLoading ? (
            <div className="transaction-detail-loading">
              <span className="skeleton-line skeleton-line-lg" />
              <span className="skeleton-line skeleton-line-md" />
              <span className="skeleton-line skeleton-line-xl" />
            </div>
          ) : null}
          {error ? (
            <div className="transaction-detail-error" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
              </svg>
              <span>{error}</span>
            </div>
          ) : null}
          {notice ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "10px 12px",
                borderRadius: "10px",
                background: "rgba(53, 56, 205, 0.08)",
                border: "1px solid rgba(53, 56, 205, 0.24)",
                color: "var(--text-primary)",
                fontSize: "13px",
                fontWeight: 500,
              }}
            >
              <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.25v2.25H9a.75.75 0 000 1.5h2a.75.75 0 000-1.5h-.25V9.75A.75.75 0 0010 9H9z" clipRule="evenodd" />
              </svg>
              <span>{notice}</span>
            </div>
          ) : null}

          <DetailField label="Transaction ID">
            <a>{display.id.slice(0, 8).toUpperCase()}</a>
          </DetailField>

          <div className="transaction-detail-grid is-two">
            <DetailField label="Client Name" value={display.clientName || "—"} />
            <DetailField
              label="Property Name"
              value={display.propertyNames.join(", ") || "—"}
            />
          </div>

          <DetailField label="Entity Name" value={display.entityName || "—"} />

          {mode === "edit" ? (
            <div className="transaction-detail-edit">
              {editError ? (
                <div className="transaction-detail-error" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                  </svg>
                  <span>{editError}</span>
                </div>
              ) : null}
              <div className="transaction-type-control">
                <span className="transaction-field-label">Transaction Type<em>*</em></span>
                <div>
                  {/* Entry options, not every type: contra is reached by the
                  toggle below, so it is not offered as a sixth button. */}
                  {TRANSACTION_TYPE_ENTRY_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={
                        typeButtonActive(option.value, type)
                          ? `is-selected ${transactionTypeModifier(option.value)}`
                          : ""
                      }
                      onClick={() => {
                        setType(typeAfterPick(option.value, type));
                        setCategoryId(null);
                        setSubcategoryId(null);
                        if (option.value === "balance_sheet") {
                          setShowGstBreakdown(false);
                          setGstAmount("");
                        }
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lets a mis-marked transfer be turned back into a personal
              transaction, and one that turns out to be a transfer be corrected
              without deleting and re-entering it. Offered on Personal
              Transaction only. */}
              {allowsContraFlag(type) && (
                <label className="transaction-checkbox-row">
                  <input
                    type="checkbox"
                    checked={type === "contra"}
                    onChange={(event) => {
                      if (event.target.checked) {
                        setType("contra");
                        setShowGstBreakdown(false);
                        setGstAmount("");
                      } else {
                        setType(CONTRA_BASE_TYPE);
                        setContraDirection("");
                      }
                      setCategoryId(null);
                      setSubcategoryId(null);
                    }}
                  />
                  <span>
                    <strong>Is this a contra entry?</strong>
                    <br />
                    A transfer between your own accounts. Excluded from the
                    profit and loss statement and your BAS.
                  </span>
                </label>
              )}
              {type === "expense" ? (
                <div className="transaction-asset-card">
                  <label className="transaction-checkbox-row">
                    <input
                      type="checkbox"
                      checked={isAssetPurchase}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        if (checked) {
                          const selectedCategory = categories.find((c) => c.id === categoryId);
                          if (!selectedCategory || !isAssetEligibleCategory(selectedCategory.name)) {
                            const worksCat = categories.find((c) => isCapitalWorksCategory(c.name));
                            const allowanceCat = categories.find((c) => isCapitalAllowanceCategory(c.name));
                            const targetCat = worksCat || allowanceCat;
                            if (targetCat) {
                              setCategoryId(targetCat.id);
                              setSubcategoryId(null);
                              setIsAssetPurchase(true);
                              const isWorks = isCapitalWorksCategory(targetCat.name);
                              setAssetClass(isWorks ? "capital_works" : "capital_allowance");
                              if (isWorks) {
                                setEffectiveLifeYears(String(CAPITAL_WORKS_EFFECTIVE_LIFE));
                                setDepreciationMethod("prime_cost");
                                if (!assetItemName) setAssetItemName("Capital Works");
                              }
                              setEditError("");
                            } else {
                              setEditError("To add an asset, please select Capital Works Deductions or Capital Allowances as the category.");
                            }
                          } else {
                            setIsAssetPurchase(true);
                          }
                        } else {
                          setIsAssetPurchase(false);
                        }
                      }}
                    />
                    <span>Asset Purchase</span>
                  </label>
                  {isAssetPurchase ? (
                    <div className="transaction-asset-options">
                      <label className="transaction-field">
                        <span className="transaction-field-label">Purchased Asset</span>
                        <input
                          type="text"
                          value={assetItemName}
                          onChange={(event) => setAssetItemName(event.target.value)}
                        />
                      </label>
                      <label className="transaction-radio-card">
                        <input
                          type="radio"
                          checked={assetClass === "capital_allowance"}
                          onChange={() => {
                            setAssetClass("capital_allowance");
                            if (assetItemName === "Capital Works") setAssetItemName("");
                            const allowanceCat = categories.find((c) => isCapitalAllowanceCategory(c.name));
                            if (allowanceCat) {
                              setCategoryId(allowanceCat.id);
                              setSubcategoryId(null);
                            }
                          }}
                        />
                        <span>
                          <b>Capital Allowance</b>
                          <small>Depreciate assets over their effective life</small>
                        </span>
                      </label>
                      {assetClass === "capital_allowance" ? (
                        <label className="transaction-field">
                          <span className="transaction-field-label">
                            Effective life (years)<em>*</em>
                          </span>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.1"
                            min="0"
                            value={effectiveLifeYears}
                            onChange={(event) =>
                              setEffectiveLifeYears(event.target.value)
                            }
                          />
                        </label>
                      ) : null}
                      <label className="transaction-radio-card">
                        <input
                          type="radio"
                          checked={assetClass === "capital_works"}
                          onChange={() => {
                            // Division 43 fixes both: 40 years at prime cost.
                            setAssetClass("capital_works");
                            setEffectiveLifeYears(String(CAPITAL_WORKS_EFFECTIVE_LIFE));
                            setDepreciationMethod("prime_cost");
                            if (!assetItemName) setAssetItemName("Capital Works");
                            const worksCat = categories.find((c) => isCapitalWorksCategory(c.name));
                            if (worksCat) {
                              setCategoryId(worksCat.id);
                              setSubcategoryId(null);
                            }
                          }}
                        />
                        <span>
                          <b>Capital Works</b>
                          <small>Fixed 40-year life at 2.5% prime cost (Div 43)</small>
                        </span>
                      </label>

                      {/* The method drives the whole schedule and was never
                          captured here before, so an asset edited in this
                          drawer had no method to depreciate on. */}
                      {assetClass ? (
                        <div className="transaction-asset-method">
                          <span className="transaction-field-label">
                            Method of depreciation<em>*</em>
                          </span>
                          {assetClass === "capital_works" ? (
                            <p className="transaction-field-hint">
                              Capital works is prime cost only — diminishing value is not
                              available for Division 43.
                            </p>
                          ) : (
                            <div className="transaction-asset-method-options">
                              <label className="transaction-radio-card">
                                <input
                                  type="radio"
                                  checked={depreciationMethod === "diminishing_value"}
                                  onChange={() => setDepreciationMethod("diminishing_value")}
                                />
                                <span>
                                  <b>Diminishing Value</b>
                                  <small>Higher deductions in early years</small>
                                </span>
                              </label>
                              <label className="transaction-radio-card">
                                <input
                                  type="radio"
                                  checked={depreciationMethod === "prime_cost"}
                                  onChange={() => setDepreciationMethod("prime_cost")}
                                />
                                <span>
                                  <b>Prime Cost</b>
                                  <small>Equal deductions each year</small>
                                </span>
                              </label>
                            </div>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="transaction-detail-grid is-two">
                {/* Hidden for personal and contra, which post to a single
                seeded category selected by the effect above — matching the add
                form. Without this, re-typing an expense to contra left an
                expense category showing and required a manual re-pick.

                The onChange is the INVERSE direction of the add form's fix:
                here picking a depreciation category infers the asset class,
                whereas the add form derives the category from the class the
                AssetBuilder already captured. Both ends now agree on the same
                two categories, so an asset can no longer be filed under
                "Advertising for Tenants" from either direction. */}
                {!hidesCategoryPicker(type) && (
                  <StaticSelect
                    label="Category"
                    required
                    value={categoryId == null ? "" : String(categoryId)}
                    options={categorySelectOptions}
                    onChange={(value) => {
                      const newCatId = value ? Number(value) : null;
                      setCategoryId(newCatId);
                      setSubcategoryId(null);
                      const selectedCat = categories.find((c) => c.id === newCatId);
                      if (selectedCat && isCapitalWorksCategory(selectedCat.name)) {
                        setIsAssetPurchase(true);
                        setAssetClass("capital_works");
                        setEffectiveLifeYears(String(CAPITAL_WORKS_EFFECTIVE_LIFE));
                        setDepreciationMethod("prime_cost");
                        if (!assetItemName) setAssetItemName("Capital Works");
                        setEditError("");
                      } else if (selectedCat && isCapitalAllowanceCategory(selectedCat.name)) {
                        setIsAssetPurchase(true);
                        setAssetClass("capital_allowance");
                        if (assetItemName === "Capital Works") setAssetItemName("");
                        setEditError("");
                      }
                    }}
                  />
                )}
                {showSubcategorySelect && (
                  <div className="transaction-field-animate">
                    <StaticSelect
                      label="Sub-Category"
                      required
                      value={subcategoryId == null ? "" : String(subcategoryId)}
                      options={subcategorySelectOptions}
                      onChange={(value) => {
                        setSubcategoryId(value ? Number(value) : null);
                        setChartOfAccountId(null);
                      }}
                    />
                  </div>
                )}
                {accountSelectOptions.length > 0 && (
                  <StaticSelect
                    label="Account"
                    required
                    value={chartOfAccountId == null ? "" : String(chartOfAccountId)}
                    options={[{ label: "Select account", value: "" }, ...accountSelectOptions]}
                    onChange={(value) => setChartOfAccountId(value ? Number(value) : null)}
                  />
                )}
                {type === "balance_sheet" && (
                  <StaticSelect
                    label="Effect on the account"
                    required
                    value={balanceSheetDirection}
                    options={BALANCE_SHEET_DIRECTION_OPTIONS}
                    onChange={(value) => setBalanceSheetDirection(value as BalanceSheetDirection)}
                  />
                )}
                {contraDirectionRequired && (
                  <StaticSelect
                    label="Direction"
                    required
                    placeholder="Select direction"
                    value={contraDirection}
                    options={CONTRA_DIRECTION_OPTIONS}
                    onChange={(value) => setContraDirection(value as ContraDirection)}
                  />
                )}
                <label className={`transaction-field${showDateError ? " has-error" : ""}`}>
                  <span className="transaction-field-label">Invoice Date<em>*</em></span>
                  <input
                    type="date"
                    value={invoiceDate}
                    min="1900-01-01"
                    max="9999-12-31"
                    onChange={(event) => {
                      const val = event.target.value;
                      const yearPart = val.split("-")[0];
                      if (yearPart && yearPart.length > 4) {
                        return;
                      }
                      setInvoiceDate(val);
                      setInvoiceDateTouched(true);
                    }}
                    onBlur={() => setInvoiceDateTouched(true)}
                  />
                  {showDateError && (
                    <p className="transaction-field-error">
                      <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                      </svg>
                      {invoiceDateError}
                    </p>
                  )}
                  {!showDateError && financialYearWarning(invoiceDate) && (
                    <p role="status" style={{ marginTop: "4px", color: "#92400e", fontSize: "12px", fontWeight: 600 }}>
                      ⚠ {financialYearWarning(invoiceDate)}
                    </p>
                  )}
                </label>
                <label className={`transaction-field${showGrossAmountError ? " has-error" : ""}`}>
                  <span className="transaction-field-label">Amount<em>*</em></span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    value={grossAmount}
                    onKeyDown={(e) => {
                      if (e.key === "-" || e.key === "Minus") {
                        e.preventDefault();
                      }
                    }}
                    onChange={(event) => {
                      const val = event.target.value.replace(/-/g, "");
                      setGrossAmount(val);
                      setGrossAmountTouched(true);
                    }}
                    onBlur={() => setGrossAmountTouched(true)}
                  />
                  {showGrossAmountError && (
                    <p className="transaction-field-error">
                      <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                      </svg>
                      {grossAmountError}
                    </p>
                  )}
                </label>
              </div>
              {/* Balance Sheet carries no GST (transaction_balance_sheet_no_gst_check). */}
              {type !== "balance_sheet" && (
                <label className="transaction-checkbox-row">
                  <input
                    type="checkbox"
                    checked={showGstBreakdown}
                    onChange={(event) => setShowGstBreakdown(event.target.checked)}
                  />
                  <span>Add GST Breakdown</span>
                </label>
              )}
              {showGstBreakdown ? (
                <label className="transaction-field">
                  <span className="transaction-field-label">GST Amount<em>*</em></span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={gstAmount}
                    onKeyDown={(e) => {
                      if (e.key === "-" || e.key === "Minus") {
                        e.preventDefault();
                      }
                    }}
                    onChange={(event) => {
                      const val = event.target.value.replace(/-/g, "");
                      setGstAmount(val);
                    }}
                  />
                </label>
              ) : null}
              <label className="transaction-checkbox-row">
                <input
                  type="checkbox"
                  checked={isSplit}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setIsSplit(checked);
                    if (checked && properties.length < 2) {
                      const msg = properties.length === 1
                        ? "Split transactions need at least two properties in this entity. This entity only has one property."
                        : "Add at least two properties to this entity before creating a split transaction.";
                      setEditError(msg);
                    } else {
                      if (editError && editError.toLowerCase().includes("split")) {
                        setEditError("");
                      }
                    }
                    if (!checked) {
                      setEditSplitRows((rows) => [
                        {
                          ...(rows[0] || { id: makeSplitRowId(), propertyId: "" }),
                          amount: grossAmount,
                        },
                      ]);
                    } else if (editSplitRows.length < 2) {
                      setEditSplitRows((rows) => [
                        rows[0] || {
                          id: makeSplitRowId(),
                          propertyId: "",
                          amount: "",
                        },
                        { id: makeSplitRowId(), propertyId: "", amount: "" },
                      ]);
                    }
                  }}
                />
                <span>Is this a split transaction?</span>
              </label>
              <div className="transaction-split-section">
                {editSplitRows.map((split, index) => (
                  <div key={split.id} className="transaction-split-row">
                    <StaticSelect
                      label={index === 0 ? "Property Name" : undefined}
                      required
                      value={split.propertyId}
                      options={propertySelectOptions}
                      onChange={(value) =>
                        updateEditSplitRow(split.id, { propertyId: value })
                      }
                    />
                    {isSplit ? (
                      <label className="transaction-field">
                        {index === 0 ? (
                          <span className="transaction-field-label">Amount<em>*</em></span>
                        ) : null}
                        <span className="transaction-money-input">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            value={split.amount}
                            onKeyDown={(e) => {
                              if (e.key === "-" || e.key === "Minus") {
                                e.preventDefault();
                              }
                            }}
                            onChange={(event) => {
                              const val = event.target.value.replace(/-/g, "");
                              updateEditSplitRow(split.id, {
                                amount: val,
                              });
                            }}
                          />
                          <b>$</b>
                        </span>
                      </label>
                    ) : null}
                    {isSplit ? (
                      <button
                        type="button"
                        className="transaction-split-remove"
                        aria-label="Remove split row"
                        disabled={editSplitRows.length <= 1}
                        onClick={() => removeEditSplitRow(split.id)}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                ))}
                {isSplit ? (
                  <div className="transaction-split-footer">
                    <button
                      type="button"
                      className="transaction-split-add"
                      onClick={addEditSplitRow}
                      disabled={properties.length < 2}
                    >
                      + Add Property
                    </button>
                  </div>
                ) : null}
              </div>
              <StaticSelect
                label="Mode of Transaction"
                required
                value={modeOfTransaction}
                options={
                  orgModes
                    ? [MODE_OF_TRANSACTION_OPTIONS[0], ...pickOptions(orgModes, MODE_OF_TRANSACTION_OPTIONS.slice(1), modeOfTransaction)]
                    : MODE_OF_TRANSACTION_OPTIONS
                }
                onChange={setModeOfTransaction}
              />
            </div>
          ) : (
            <>
              <div className={`transaction-detail-grid ${display.subcategoryName && display.subcategoryName.toLowerCase() !== "general" ? "is-three" : "is-two"}`}>
                <DetailField label="Type">
                  <span
                    className={`transaction-type-pill ${transactionTypeModifier(display.type)}`}
                  >
                    {transactionTypeLabel(display.type)}
                  </span>
                </DetailField>
                <DetailField label="Category" value={display.categoryName} />
                {display.subcategoryName && display.subcategoryName.toLowerCase() !== "general" && (
                  <div className="transaction-field-animate">
                    <DetailField label="Subcategory" value={display.subcategoryName} />
                  </div>
                )}
                {display.accountCode && (
                  <DetailField label="Account" value={`${display.accountCode} ${display.accountName ?? ""}`} />
                )}
              </div>

              <DetailField label="Date" value={formatInvoiceDate(display.invoiceDate)} />

              <div className="transaction-detail-grid is-three">
                <DetailField label="Gross Amount">
                  <span className={amountClass(amountSign)}>
                    {formatTransactionCurrency(display.grossAmount, amountSign, amountOptions)}
                  </span>
                </DetailField>
                <DetailField label="GST" value={formatCurrency(display.gstAmount)} />
                <DetailField label="Net Amount">
                  <span className={amountClass(amountSign)}>
                    {formatTransactionCurrency(display.netAmount, amountSign, amountOptions)}
                  </span>
                </DetailField>
              </div>

              <DetailField label="Rule Applied">
                <span className={`transaction-rule-pill ${display.ruleId != null ? "is-yes" : "is-no"}`}>
                  {display.ruleId != null ? "Yes" : "No"}
                </span>
              </DetailField>
            </>
          )}

          {mode === "edit" ? (
            <div className="transaction-detail-edit">
              <label className="transaction-field">
                <span className="transaction-field-label">Description</span>
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
              <label className="transaction-field">
                <span className="transaction-field-label">Internal Remarks</span>
                <textarea
                  value={internalRemarks}
                  onChange={(event) => setInternalRemarks(event.target.value)}
                />
              </label>
              {canReview ? (
                <StaticSelect
                  label="Review Status"
                  value={reviewStatus}
                  options={[
                    { label: "Active", value: "active" },
                    { label: "To Be Reviewed", value: "unreviewed" },
                    { label: "Reviewed", value: "reviewed" },
                    { label: "Approved", value: "approved" },
                    { label: "Rejected", value: "rejected" },
                  ]}
                  onChange={(value) =>
                    setReviewStatus(
                      value === "unreviewed" ||
                        value === "reviewed" ||
                        value === "approved" ||
                        value === "rejected"
                        ? value
                        : "active",
                    )
                  }
                />
              ) : (
                <DetailField label="Review Status">
                  <span style={{ textTransform: "capitalize" }}>{reviewStatus}</span>
                </DetailField>
              )}
            </div>
          ) : (
            <>
              <DetailField label="Description" value={display.description || "—"} />
              <DetailField
                label="Internal Remarks"
                value={display.internalRemarks || "—"}
              />
              <DetailField label="Asset Purchase">
                <span className={`transaction-rule-pill ${display.isAssetPurchase ? "is-yes" : "is-no"}`}>
                  {display.isAssetPurchase ? "Yes" : "No"}
                </span>
              </DetailField>
              {display.isAssetPurchase && purchasedAssetName ? (
                <DetailField label="Purchased Asset" value={purchasedAssetName} />
              ) : null}
            </>
          )}

          {/* Private-use breakdown. The grid shows one row per bill, so this
              is where the two halves of a part-personal expense become
              visible: what was claimed and what was not. Amounts come from the
              child rows themselves rather than being recomputed here, so the
              screen shows what is actually stored. */}
          {mode !== "edit" && personalChildren.length > 0 ? (
            <section className="transaction-detail-splits">
              <h3>
                Business / Personal Split
                {typeof detail?.personalPercentage === "number"
                  ? ` — ${detail.personalPercentage}% personal`
                  : ""}
              </h3>
              {personalChildren.map((child) => {
                const isPersonalSide = child.type === "personal";
                return (
                  <div
                    key={child.id}
                    className="transaction-detail-split-card"
                    style={{
                      borderLeft: `3px solid ${transactionTypeColor(child.type)}`,
                      paddingLeft: 12,
                    }}
                  >
                    <DetailField
                      label={isPersonalSide ? "Personal portion" : "Business portion"}
                      value={formatCurrency(child.grossAmount)}
                    />
                    <DetailField label="Category" value={child.categoryName || "—"} />
                    {child.gstAmount > 0 && (
                      <DetailField
                        label={isPersonalSide ? "GST (not claimable)" : "GST (claimable)"}
                        value={formatCurrency(child.gstAmount)}
                      />
                    )}
                    <DetailField
                      label={isPersonalSide ? "Deductible" : "Deductible (net)"}
                      value={isPersonalSide ? "No — private use" : formatCurrency(child.netAmount)}
                    />
                  </div>
                );
              })}
            </section>
          ) : null}

          {mode !== "edit" && hasPropertySplit ? (
            <section className="transaction-detail-splits">
              <h3>Split Transaction</h3>
              {splitRows.map((split) => (
                <div key={split.id} className="transaction-detail-split-card">
                  <DetailField label="Property" value={split.propertyName || "—"} />
                  <DetailField label="Category" value={split.category} />
                  {split.subcategory && split.subcategory.toLowerCase() !== "general" && (
                    <div className="transaction-field-animate">
                      <DetailField label="Subcategory" value={split.subcategory} />
                    </div>
                  )}
                  <DetailField
                    label={`Amount (${split.percentage.toFixed(0)}%)`}
                    value={formatCurrency(split.amount)}
                  />
                </div>
              ))}
            </section>
          ) : null}

          <DetailField label="Invoice Attached">
            <button
              type="button"
              className="transaction-invoice-chip"
              disabled={!invoiceName || isOpeningInvoice}
              onClick={handleOpenInvoice}
            >
              {isOpeningInvoice ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                  style={{ animation: "spin 0.9s linear infinite" }}
                >
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 3h7l4 4v14H7z" />
                  <path d="M14 3v5h5" />
                </svg>
              )}
              {isOpeningInvoice ? "Opening Invoice…" : (invoiceName || "No invoice attached")}
            </button>
          </DetailField>

          {mode !== "edit" ? (
            <section className="transaction-detail-related-rules">
              <h3>Related Rules</h3>
              {relatedRules.length === 0 ? (
                <p>No rules configured for this entity.</p>
              ) : (
                relatedRules.map((rule) => {
                  const matched =
                    detail?.ruleId != null && rule.id === detail.ruleId;
                  const cat = categories.find(
                    (c) => c.id === rule.assignedCategoryId,
                  );
                  const sub = subcategories.find(
                    (s) => s.id === rule.assignedSubcategoryId,
                  );
                  return (
                    <div
                      key={rule.id}
                      className={`transaction-detail-rule-card${matched ? " is-matched" : ""
                        }`}
                    >
                      <div className="rule-card-head">
                        <strong>{rule.name}</strong>
                        {matched ? (
                          <span className="rule-matched-badge">Matched</span>
                        ) : null}
                      </div>
                      <DetailField label="Match Mode" value={rule.matchMode} />
                      <DetailField
                        label="Conditions"
                        value={String(rule.conditions.length)}
                      />
                      <DetailField
                        label="Assigned"
                        value={`${cat?.name ?? rule.assignedCategoryId} / ${sub?.name ?? rule.assignedSubcategoryId}`}
                      />
                      <DetailField
                        label="Enabled"
                        value={rule.isEnabled ? "Yes" : "No"}
                      />
                    </div>
                  );
                })
              )}
            </section>
          ) : null}
        </div>

        <footer className="transaction-detail-actions">
          {mode === "edit" ? (
            <>
              <button
                type="button"
                className="transaction-cancel-button"
                onClick={() => handleAttemptExit("cancel")}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="transaction-save-button"
                onClick={handleSave}
                disabled={isSaving}
              >
                {isSaving ? "Saving…" : "Save Changes"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="transaction-detail-edit-button"
                onClick={onEdit}
                disabled={disabled || Boolean(editBlockedReason)}
                title={disabled ? disabledReason : editBlockedReason}
                style={disabled || editBlockedReason ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                </svg>
                Edit Transaction
              </button>
              <button
                type="button"
                className="transaction-detail-delete-button"
                onClick={onDelete}
                disabled={disabled || isDeleting}
                title={disabled ? disabledReason : undefined}
                style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6l-1 14H6L5 6" />
                </svg>
                {isDeleting ? "Deleting…" : "Delete Transaction"}
              </button>
            </>
          )}
        </footer>
      </section>
      {pendingExitAction && (
        <ConfirmationDialog
          title="Discard Changes"
          message="You have unsaved changes. Are you sure you want to discard them and exit?"
          confirmLabel="Yes, Discard"
          cancelLabel="No, Keep Editing"
          onConfirm={() => {
            const action = pendingExitAction;
            setPendingExitAction(null);
            if (action === "cancel") {
              onCancelEdit();
            } else {
              onClose();
            }
          }}
          onCancel={() => setPendingExitAction(null)}
          isDanger={false}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Transaction detail controller
//
// Everything behind the detail drawer — loading the detail, the deferred
// extraction, related rules, save (+ review action) and delete — used to live
// inline in AllTransactionsView. It is a standalone component so the client
// portal's own list can open the same drawer from just a transaction id.
// ---------------------------------------------------------------------------

async function getSessionToken(): Promise<string> {
  const session = (await getSession()) as SessionWithIdToken | null;
  return session?.getIdToken().getJwtToken() || "";
}

/**
 * Resolves the first category + sub-category for a transaction type, matching
 * the convention the client's quick-submit and the bulk importer use. Needed
 * when a deferred extraction flips the type: the placeholder was created with
 * an expense category, which the API would reject against `revenue`.
 */
async function resolveDefaultCategory(
  type: CoreTransactionType,
  headers: Record<string, string>,
): Promise<{ categoryId: number; subcategoryId: number } | null> {
  const catRes = await fetch(
    `/api/transactions/categories?type=${encodeURIComponent(type)}`,
    { headers },
  );
  if (!catRes.ok) return null;
  const category = withoutDedicatedFlowCategories(
    ((await catRes.json()) as { items?: CoreTransactionCategory[] }).items || [],
  )[0];
  if (!category) return null;

  const subRes = await fetch(
    `/api/transactions/categories/${category.id}/sub-categories`,
    { headers },
  );
  if (!subRes.ok) return null;
  const subcategory = ((await subRes.json()) as {
    items?: CoreTransactionSubcategory[];
  }).items?.[0];
  if (!subcategory) return null;

  return { categoryId: category.id, subcategoryId: subcategory.id };
}

/**
 * Runs the extraction the client deferred, and folds the result into the
 * detail so the edit form opens pre-filled.
 *
 * A client who picks "Submit to accountant" uploads without extracting, so
 * the transaction is a placeholder — zero amount, filename as description,
 * default category. Opening it here is what finally invokes Bedrock. The
 * accountant then confirms the values through the ordinary save.
 */
async function extractIntoDetail(
  detail: CoreTransactionDetail,
  headers: Record<string, string>,
): Promise<CoreTransactionDetail | null> {
  const res = await fetch("/api/documents/extract", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      s3_key: detail.documentS3Key,
      ...(detail.entityId ? { entity_id: detail.entityId } : {}),
    }),
  });
  if (!res.ok) return null;

  const result = (await res.json()) as {
    data?: Record<string, unknown>;
    matched_rule?: {
      assigned_type?: string;
      assigned_category_id?: number;
      assigned_subcategory_id?: number;
    } | null;
  };
  const data = result.data ?? {};
  const rule = result.matched_rule ?? null;

  const next: CoreTransactionDetail = { ...detail };

  const extractedType = rule?.assigned_type ?? data.type;
  if (extractedType) next.type = parseTransactionType(extractedType);

  if (typeof data.amount === "number" && Number.isFinite(data.amount)) {
    next.grossAmount = data.amount;
  }
  if (
    data.gst_included &&
    typeof data.gst_amount === "number" &&
    Number.isFinite(data.gst_amount) &&
    data.gst_amount > 0
  ) {
    next.gstAmount = data.gst_amount;
  }
  next.netAmount = Number((next.grossAmount - next.gstAmount).toFixed(2));

  if (typeof data.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
    next.invoiceDate = data.date;
  }
  const description = String(data.description ?? data.title ?? "").trim();
  if (description) next.description = description;

  const remarks = [
    data.vendor && `Vendor: ${data.vendor}`,
    data.payer && `Payer: ${data.payer}`,
    data.reference && `Ref: ${data.reference}`,
  ].filter(Boolean);
  if (remarks.length) next.internalRemarks = remarks.join(" · ");

  // Categories: the rule's assignment wins; otherwise only re-resolve when
  // the type changed, so an accountant's earlier choice is left alone.
  if (rule?.assigned_category_id && rule?.assigned_subcategory_id) {
    next.categoryId = rule.assigned_category_id;
    next.subcategoryId = rule.assigned_subcategory_id;
  } else if (next.type !== detail.type) {
    const defaults = await resolveDefaultCategory(next.type, headers);
    if (defaults) {
      next.categoryId = defaults.categoryId;
      next.subcategoryId = defaults.subcategoryId;
    }
  }

  // Extraction flipped the document to 'completed', so re-opening this
  // transaction won't run Bedrock a second time.
  next.documentProcessingStatus = "completed";
  return next;
}

/**
 * DELETE /api/transactions/{id}. Resolves to "" on success, or the message to
 * show on failure — shared by the drawer and the grid's own trash action.
 */
async function deleteTransactionRequest(id: string): Promise<string> {
  try {
    const token = await getSessionToken();
    if (!token) return "You're signed out.";
    const res = await fetch(`/api/transactions/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      return (
        data?.message ||
        data?.error ||
        "Delete failed. The backend may not support transaction deletion yet."
      );
    }
    return "";
  } catch (error) {
    console.error("Failed to delete transaction:", error);
    return "Unexpected error deleting transaction.";
  }
}

/**
 * Shown in place of the drawer while there is no row to render yet — a deep
 * link opens by id alone, so there is nothing to show until the detail lands —
 * and when that load fails.
 */
function TransactionDetailShell({
  isLoading,
  error,
  onClose,
}: {
  isLoading: boolean;
  error: string;
  onClose: () => void;
}) {
  return (
    <div className="transaction-modal-layer">
      <button
        type="button"
        className="transaction-modal-backdrop"
        aria-label="Close transaction details"
        onClick={onClose}
      />
      <section
        className="transaction-detail-modal"
        aria-label="Transaction Details"
        aria-busy={isLoading}
      >
        <header className="transaction-detail-header">
          <h2>Transaction Details</h2>
          <button type="button" aria-label="Close transaction details" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="transaction-detail-body">
          {isLoading ? (
            <div className="transaction-detail-loading">
              <span className="skeleton-line skeleton-line-lg" />
              <span className="skeleton-line skeleton-line-md" />
              <span className="skeleton-line skeleton-line-xl" />
            </div>
          ) : (
            <div className="transaction-detail-error" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
              </svg>
              <span>{error || "This transaction could not be loaded."}</span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export type TransactionDetailChange = "updated" | "deleted";

/**
 * The transaction detail drawer with its data and actions.
 *
 * Mount one per open transaction and key it by `transactionId`: state is set
 * up on mount, and unmounting (via `onClose`) is how it resets.
 *
 * With `initialRow` the drawer renders the list row at once while the full
 * detail loads (what the grids do). With only an id — a deep link — a loading
 * shell shows until the detail arrives, and the row is built from it.
 */
export function TransactionDetailController({
  transactionId,
  initialRow = null,
  initialMode = "view",
  canReview = false,
  disabled = false,
  disabledReason,
  runDeferredExtraction = false,
  onClose,
  onChanged,
}: {
  transactionId: string;
  initialRow?: DisplayTransactionRow | null;
  initialMode?: TransactionModalMode;
  /** Approve/reject controls. The backend 403s clients, so they pass false. */
  canReview?: boolean;
  /** Disables Edit and Delete, with `disabledReason` as the tooltip. */
  disabled?: boolean;
  disabledReason?: string;
  /**
   * Run the extraction a client deferred with "Submit to accountant" when the
   * transaction is opened, and open the form pre-filled from the document.
   *
   * Reviewer surfaces only. The extraction marks the document 'completed', so
   * if a client's own view triggered it the accountant would later open an
   * unextracted placeholder with nothing left to pre-fill it.
   */
  runDeferredExtraction?: boolean;
  onClose: () => void;
  /**
   * Called after a successful save or delete. `detail` is the saved
   * transaction for "updated" and null for "deleted"; on delete the drawer
   * also calls `onClose`.
   */
  onChanged?: (
    change: TransactionDetailChange,
    detail: CoreTransactionDetail | null,
  ) => void;
}) {
  const [row, setRow] = useState<DisplayTransactionRow | null>(initialRow);
  const [hadInitialRow] = useState(initialRow !== null);
  const [detail, setDetail] = useState<CoreTransactionDetail | null>(null);
  const [mode, setMode] = useState<TransactionModalMode>(initialMode);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  // Set when opening the transaction is what triggered the extraction — the
  // client deferred it by choosing "Submit to accountant".
  const [notice, setNotice] = useState("");
  const [relatedRules, setRelatedRules] = useState<CoreTransactionRule[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  useEffect(() => {
    // Aborted on unmount. In development StrictMode runs this effect twice;
    // the abort is what stops the first pass before it reaches the
    // extraction, which is a real Bedrock call rather than a read.
    const controller = new AbortController();
    const { signal } = controller;
    const loadFailedMessage = hadInitialRow
      ? "Showing table data. Full details could not be loaded."
      : "This transaction could not be loaded.";

    (async () => {
      try {
        const token = await getSessionToken();
        if (signal.aborted) return;
        if (!token) {
          setError("You're signed out.");
          return;
        }
        const headers = { Authorization: `Bearer ${token}` };
        const detailRes = await fetch(
          `/api/transactions/${encodeURIComponent(transactionId)}`,
          { headers, signal },
        );
        if (!detailRes.ok) {
          const data = (await detailRes.json().catch(() => null)) as {
            error?: string;
            message?: string;
          } | null;
          if (signal.aborted) return;
          setError(data?.message || data?.error || loadFailedMessage);
          return;
        }
        const loaded = (await detailRes.json()) as CoreTransactionDetail;
        if (signal.aborted) return;
        setDetail(loaded);
        setRow((current) => current ?? transactionDetailToRow(loaded));

        // The client deferred extraction on this one — opening it to review is
        // the trigger. Pre-fill the form from the document and switch to edit
        // so the accountant confirms the values rather than reading a
        // placeholder.
        if (
          runDeferredExtraction &&
          loaded.documentS3Key &&
          loaded.documentProcessingStatus !== "completed"
        ) {
          try {
            const enriched = await extractIntoDetail(loaded, headers);
            if (signal.aborted) return;
            if (enriched) {
              setDetail(enriched);
              setMode("edit");
              setNotice(
                `Read from ${loaded.documentFileName || "the uploaded document"} — check the values and save.`,
              );
            } else {
              setNotice(
                "We couldn't read the uploaded document. Enter the details manually.",
              );
            }
          } catch (extractError) {
            if (signal.aborted) return;
            console.error("Deferred extraction failed:", extractError);
            setNotice(
              "We couldn't read the uploaded document. Enter the details manually.",
            );
          }
        }

        if (loaded.entityId) {
          const rulesRes = await fetch(
            `/api/entities/${encodeURIComponent(loaded.entityId)}/transaction-rules`,
            { headers, signal },
          );
          if (rulesRes.ok) {
            const data = (await rulesRes.json()) as {
              items?: Record<string, unknown>[];
            };
            if (signal.aborted) return;
            setRelatedRules((data.items ?? []).map(normalizeRule));
          }
        }
      } catch (loadError) {
        if (signal.aborted) return;
        console.error("Failed to load transaction detail:", loadError);
        setError(loadFailedMessage);
      } finally {
        if (!signal.aborted) setIsLoading(false);
      }
    })();

    return () => controller.abort();
  }, [transactionId, runDeferredExtraction, hadInitialRow]);

  async function saveTransactionDetail(
    body: Record<string, unknown>,
    reviewAction?: TransactionReviewAction | null,
  ) {
    setError("");
    setIsSaving(true);
    try {
      const token = await getSessionToken();
      if (!token) {
        setError("You're signed out.");
        return;
      }
      const res = await fetch(
        `/api/transactions/${encodeURIComponent(transactionId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        setError(data?.message || data?.error || "Update failed.");
        return;
      }
      let saved = (await res.json()) as CoreTransactionDetail;

      // Approve/reject/reset ride the dedicated review endpoint so the
      // backend stamps the reviewer and writes the audit event.
      if (reviewAction) {
        const reviewRes = await fetch(
          `/api/transactions/${encodeURIComponent(transactionId)}/review`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ action: reviewAction }),
          },
        );
        if (!reviewRes.ok) {
          const data = (await reviewRes.json().catch(() => null)) as {
            error?: string;
            message?: string;
          } | null;
          setError(
            data?.message ||
            data?.error ||
            "Saved, but updating the review status failed.",
          );
          return;
        }
        saved = (await reviewRes.json()) as CoreTransactionDetail;
      }

      setDetail(saved);
      setRow((current) =>
        current ? transactionDetailToRow(saved, current) : current,
      );
      onChanged?.("updated", saved);
      setMode("view");
    } catch (saveError) {
      console.error("Failed to update transaction:", saveError);
      setError("Unexpected error updating transaction.");
    } finally {
      setIsSaving(false);
    }
  }

  async function performDelete() {
    setError("");
    setIsDeleting(true);
    try {
      const failure = await deleteTransactionRequest(transactionId);
      if (failure) {
        setError(failure);
        return;
      }
      onChanged?.("deleted", null);
      onClose();
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      {row ? (
        <TransactionDetailPopup
          row={row}
          detail={detail}
          mode={mode}
          isLoading={isLoading}
          error={error}
          notice={notice}
          isSaving={isSaving}
          isDeleting={isDeleting}
          relatedRules={relatedRules}
          onClose={onClose}
          onEdit={() => setMode("edit")}
          onCancelEdit={() => setMode("view")}
          onSave={saveTransactionDetail}
          onDelete={() => setIsConfirmingDelete(true)}
          disabled={disabled}
          disabledReason={disabledReason}
          editBlockedReason={
            detail
              ? undefined
              : isLoading
                ? "Loading full details…"
                : "Full details couldn't be loaded, so this transaction can't be edited here. Close it and try again."
          }
          canReview={canReview}
        />
      ) : (
        <TransactionDetailShell isLoading={isLoading} error={error} onClose={onClose} />
      )}
      {isConfirmingDelete && (
        <ConfirmationDialog
          title="Delete Transaction"
          message="Are you sure you want to delete this transaction? This action is permanent and cannot be undone."
          confirmLabel="Yes, Delete"
          cancelLabel="No, Keep Transaction"
          onConfirm={() => {
            setIsConfirmingDelete(false);
            void performDelete();
          }}
          onCancel={() => setIsConfirmingDelete(false)}
          isDanger={true}
        />
      )}
    </>
  );
}

type SortHandlers = {
  sort: TransactionSort;
  onSort: (key: TransactionSortKey) => void;
  sortableKeys: TransactionSortKey[];
};

/**
 * A column header that doubles as a sort control.
 *
 * Sorting is resolved by the database, so a header is only interactive when
 * the current scope's endpoint accepts that key; otherwise it renders as plain
 * text rather than as a button that would 400.
 */
function SortableTh({
  label,
  sortKey,
  handlers,
  align = "left",
}: {
  label: string;
  sortKey: TransactionSortKey;
  handlers?: SortHandlers;
  align?: "left" | "right";
}) {
  const sortable = handlers?.sortableKeys.includes(sortKey) ?? false;
  if (!sortable || !handlers) {
    return <th>{label}</th>;
  }

  const isActive = handlers.sort.key === sortKey;
  const direction = isActive ? handlers.sort.dir : null;
  return (
    <th
      className={`is-sortable${isActive ? " is-sorted" : ""}${align === "right" ? " is-numeric" : ""}`}
      aria-sort={
        direction === "asc"
          ? "ascending"
          : direction === "desc"
            ? "descending"
            : "none"
      }
    >
      <button type="button" onClick={() => handlers.onSort(sortKey)}>
        <span>{label}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true" className="sort-indicator">
          {direction === "asc" ? (
            <polyline points="6 14 12 8 18 14" />
          ) : direction === "desc" ? (
            <polyline points="6 10 12 16 18 10" />
          ) : (
            <>
              <polyline points="7 10 12 5 17 10" />
              <polyline points="7 14 12 19 17 14" />
            </>
          )}
        </svg>
        <span className="sr-only">
          {direction === "asc"
            ? " (sorted ascending)"
            : direction === "desc"
              ? " (sorted descending)"
              : " (activate to sort)"}
        </span>
      </button>
    </th>
  );
}

/**
 * Row selection for the grids that opt into it.
 *
 * Passed as one object rather than five props so a table that is not selectable
 * simply receives nothing and renders no checkbox column at all — selection is
 * opt-in per surface, and `AllTransactionsView` is shared by four of them.
 */
type TableSelection = {
  selectedIds: Set<string>;
  /** True for a row of the opposite sign to the current selection. */
  isDisabled: (row: DisplayTransactionRow) => boolean;
  onToggle: (row: DisplayTransactionRow) => void;
  allOnPageSelected: boolean;
  onToggleAll: (checked: boolean) => void;
};

function SelectionHeaderCell({ selection }: { selection: TableSelection }) {
  return (
    <th className="transactions-select-col">
      <input
        type="checkbox"
        aria-label="Select every transaction on this page"
        checked={selection.allOnPageSelected}
        onChange={(e) => selection.onToggleAll(e.target.checked)}
      />
    </th>
  );
}

function SelectionCell({
  selection,
  row,
}: {
  selection: TableSelection;
  row: DisplayTransactionRow;
}) {
  const disabled = selection.isDisabled(row);
  return (
    <td className="transactions-select-col">
      <input
        type="checkbox"
        aria-label={`Select transaction ${row.id}`}
        checked={selection.selectedIds.has(row.id)}
        disabled={disabled}
        title={disabled ? "Income and expense cannot be selected together" : undefined}
        onChange={() => selection.onToggle(row)}
        onClick={(e) => e.stopPropagation()}
      />
    </td>
  );
}

function TransactionTable({
  rows,
  scope,
  showClientShare = false,
  onView,
  onEdit,
  onDelete,
  onMarkPaid,
  disabled = false,
  disabledReason,
  sortHandlers,
  expandedRowIds,
  rowChildren,
  onToggleExpand,
  selection,
  firstYearDepreciation,
}: {
  rows: DisplayTransactionRow[];
  scope: TransactionTableScope;
  showClientShare?: boolean;
  onView: (row: DisplayTransactionRow) => void;
  onEdit: (row: DisplayTransactionRow) => void;
  onDelete: (row: DisplayTransactionRow) => void;
  /** Accountant pages only: shown on rows that are an open payment reminder. */
  onMarkPaid?: (row: DisplayTransactionRow) => void;
  disabled?: boolean;
  disabledReason?: string;
  sortHandlers?: SortHandlers;
  /**
   * Expansion of part-private bills. Omitted on the grids that do not offer it
   * (nothing expands, and no disclosure column is rendered), so this stays an
   * opt-in rather than something every caller has to thread through.
   */
  expandedRowIds?: Set<string>;
  rowChildren?: Record<string, CoreTransactionChild[] | "loading" | "error">;
  onToggleExpand?: (row: DisplayTransactionRow) => void;
  /** Omitted on every surface except the global All Transactions page. */
  selection?: TableSelection;
  /**
   * Deductions per DISPLAY-grain transaction id, from
   * `useFirstYearDepreciation`. Drives the year-one figure printed in Gross
   * and Net on asset rows (gridAmounts); there is no depreciation column of
   * its own. Omitted where no endpoint can serve it, in which case every row
   * shows its stored amounts.
   */
  firstYearDepreciation?: Map<string, FirstYearDeduction>;
}) {
  const showClientName = scope === "global";
  const showEntityName = scope !== "entity";
  const canExpand = Boolean(onToggleExpand);
  // Child rows span the full table, so the count has to track the optional
  // columns or the indented row stops short of the right edge.
  const columnCount =
    9 + (showClientName ? 1 : 0) + (showEntityName ? 1 : 0) +
    (showClientShare ? 1 : 0) + (canExpand ? 1 : 0) + (selection ? 1 : 0);
  const [hoveredDescription, setHoveredDescription] = useState<{
    text: string;
    x: number;
    y: number;
  } | null>(null);

  return (
    <div className="transactions-table-container">
      <div className="transactions-table-wrap">
        <table className="transactions-table">
          <thead>
            <tr>
              {selection ? <SelectionHeaderCell selection={selection} /> : null}
              {canExpand ? <th className="transactions-expand-col" aria-label="Expand" /> : null}
              <th>Transaction ID</th>
              {showClientName ? (
                <SortableTh label="Client Name" sortKey="client" handlers={sortHandlers} />
              ) : null}
              {showEntityName ? (
                <SortableTh label="Entity" sortKey="entity" handlers={sortHandlers} />
              ) : null}
              <SortableTh label="Property" sortKey="property" handlers={sortHandlers} />
              <SortableTh label="Description" sortKey="description" handlers={sortHandlers} />
              <th>Type</th>
              <th>Category</th>
              <th>Source</th>
              <th>Subcategory</th>
              <SortableTh label="Date" sortKey="date" handlers={sortHandlers} />
              <SortableTh label="Gross" sortKey="gross" handlers={sortHandlers} align="right" />
              <th style={{ textAlign: "right" }}>GST</th>
              <SortableTh label="Net" sortKey="net" handlers={sortHandlers} align="right" />
              {showClientShare ? (
                <SortableTh label="Client Share" sortKey="share" handlers={sortHandlers} align="right" />
              ) : null}
              <th>Rule</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const amountSign = transactionSign(row.type, row.contraDirection);
              const amountOptions = { showPlus: row.type === "contra" };
              const amounts = gridAmounts(row, firstYearDepreciation?.get(row.id));
              const propertyLabel =
                row.propertyNames.length === 0
                  ? "—"
                  : row.propertyNames.length === 1
                    ? row.propertyNames[0]
                    : `${row.propertyNames[0]} +${row.propertyNames.length - 1}`;
              const isExpanded = expandedRowIds?.has(row.id) ?? false;
              const children = rowChildren?.[row.id];
              const isDimmed = selection?.isDisabled(row) ?? false;
              const isSelected = selection?.selectedIds.has(row.id) ?? false;
              return (
                <Fragment key={row.id}>
                  <tr
                    className={isSelected ? "is-selected-row" : undefined}
                    style={
                      isDimmed
                        ? { opacity: 0.45, transition: "opacity 0.2s ease" }
                        : undefined
                    }
                  >
                    {selection ? <SelectionCell selection={selection} row={row} /> : null}
                    {canExpand ? (
                      <td className="transactions-expand-col">
                        {/* Only a container has anything to reveal. Ordinary rows
                          keep an empty cell so the columns stay aligned. */}
                        {row.hasChildren ? (
                          <button
                            type="button"
                            className={`transaction-expand-btn${isExpanded ? " is-open" : ""}`}
                            aria-expanded={isExpanded}
                            aria-label={
                              isExpanded
                                ? "Hide the business and personal split"
                                : "Show the business and personal split"
                            }
                            onClick={() => onToggleExpand?.(row)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                    <td>
                      <button
                        type="button"
                        className="transaction-id-button"
                        onClick={() => onView(row)}
                      >
                        {row.id.slice(0, 8)}…
                      </button>
                    </td>
                    {showClientName ? <td>{row.clientName || "—"}</td> : null}
                    {showEntityName ? <td>{row.entityName || "—"}</td> : null}
                    <td title={row.propertyNames.join(", ")}>{propertyLabel}</td>
                    <td
                      style={{
                        maxWidth: '180px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        cursor: 'pointer',
                      }}
                      onMouseEnter={(e) => {
                        if (row.description) {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setHoveredDescription({
                            text: row.description,
                            x: rect.left + rect.width / 2,
                            y: rect.top,
                          });
                        }
                      }}
                      onMouseLeave={() => setHoveredDescription(null)}
                    >
                      {row.description || "—"}
                      {/* The amount on this row is a $0 placeholder until the
                        document is read, so say so rather than let it pass for
                        a real zero. */}
                      <ReviewStatusBadge
                        awaitingReview={false}
                        awaitingExtraction={isAwaitingExtraction(row.metadata)}
                        style={{ marginTop: 0, marginLeft: "8px" }}
                      />
                    </td>
                    <td>
                      <span
                        className={`transaction-type-pill ${transactionTypeModifier(row.type)}`}
                      >
                        {transactionTypeLabel(row.type)}
                      </span>
                      {/* A container is an expense whose private slice sits on a
                        child this grain hides, so the amounts on this row are
                        the whole bill. Say so, or it reads as fully
                        deductible. */}
                      {row.hasChildren ? (
                        <span
                          className="transaction-personal-portion-pill"
                          title={
                            row.personalPercentage != null
                              ? `${row.personalPercentage}% of this bill is private use`
                              : "Part of this bill is private use"
                          }
                        >
                          {row.personalPercentage != null
                            ? `${row.personalPercentage}% personal`
                            : "Part personal"}
                        </span>
                      ) : null}
                    </td>
                    <td>{row.categoryName}</td>
                    <td><TransactionSourceBadge row={row} /></td>
                    <td>
                      {row.subcategoryName}
                      {row.accountCode ? <div style={{ fontSize: 12, color: "#64748b" }}>{row.accountCode} {row.accountName}</div> : null}
                    </td>
                    <td>{formatInvoiceDate(row.invoiceDate)}</td>
                    <td className={amountClass(amountSign)} style={{ textAlign: "right" }} title={amounts.title}>
                      {formatTransactionCurrency(amounts.gross, amountSign, amountOptions)}
                      {amounts.deduction ? (
                        <small className="transaction-depreciation-fy transaction-amount-note">Year 1</small>
                      ) : null}
                    </td>
                    <td style={{ textAlign: "right" }} title={amounts.title}>
                      {amounts.gst == null ? "—" : formatCurrency(amounts.gst)}
                    </td>
                    <td className={amountClass(amountSign)} style={{ textAlign: "right" }} title={amounts.title}>
                      {formatTransactionCurrency(amounts.net, amountSign, amountOptions)}
                      {amounts.deduction ? (
                        <small className="transaction-depreciation-fy transaction-amount-note">Year 1</small>
                      ) : null}
                    </td>
                    {showClientShare ? (
                      <td style={{ textAlign: "right" }}>
                        {row.clientShareNet != null
                          ? formatCurrency(row.clientShareNet)
                          : "—"}
                      </td>
                    ) : null}
                    <td>
                      <span
                        className={`transaction-rule-pill ${row.ruleId != null ? "is-yes" : "is-no"
                          }`}
                      >
                        {row.ruleId != null ? "Yes" : "No"}
                      </span>
                    </td>
                    <td>
                      <div className="transaction-action-set">
                        {onMarkPaid && isOpenReminder(row) ? (
                          <button
                            type="button"
                            aria-label="Mark as paid"
                            title="Mark as paid"
                            disabled={disabled}
                            style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                            onClick={() => onMarkPaid(row)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          aria-label={`Edit ${row.id}`}
                          disabled={disabled}
                          title={disabled ? disabledReason : undefined}
                          style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                          onClick={() => onEdit(row)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="is-danger"
                          aria-label={`Delete ${row.id}`}
                          disabled={disabled}
                          title={disabled ? disabledReason : undefined}
                          style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                          onClick={() => onDelete(row)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M3 6h18" />
                            <path d="M8 6V4h8v2" />
                            <path d="M19 6l-1 14H6L5 6" />
                            <path d="M10 11v5" />
                            <path d="M14 11v5" />
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* The two slices of a part-private bill, shown under their
                    parent. These are a detail of the row above, not rows of
                    the page: they are outside the result count, the paging and
                    every column total, which all stay per-bill. */}
                  {isExpanded ? (
                    children === "loading" ? (
                      <tr className="transaction-child-row">
                        <td colSpan={columnCount}>
                          <span className="transaction-child-note">Loading the split…</span>
                        </td>
                      </tr>
                    ) : children === "error" ? (
                      <tr className="transaction-child-row">
                        <td colSpan={columnCount}>
                          <span className="transaction-child-note is-error">
                            Couldn&apos;t load the split. Close and reopen the row to retry.
                          </span>
                        </td>
                      </tr>
                    ) : !children || children.length === 0 ? (
                      <tr className="transaction-child-row">
                        <td colSpan={columnCount}>
                          <span className="transaction-child-note">No split recorded.</span>
                        </td>
                      </tr>
                    ) : (
                      children.map((child) => {
                        const isPersonalSide = child.type === "personal";
                        return (
                          <tr key={child.id} className="transaction-child-row">
                            {canExpand ? <td className="transactions-expand-col" /> : null}
                            <td></td>
                            {showClientName ? <td></td> : null}
                            {showEntityName ? <td></td> : null}
                            <td></td>
                            <td></td>
                            <td>
                              <span
                                className={`transaction-type-pill ${transactionTypeModifier(child.type)}`}
                              >
                                {isPersonalSide ? "Personal" : "Business"}
                              </span>
                            </td>
                            <td>{child.categoryName || "—"}</td>
                            <td></td>
                            <td></td>
                            <td></td>
                            <td className="amount-negative" style={{ textAlign: "right", color: "#e11d48", fontWeight: 800 }}>
                              {formatTransactionCurrency(child.grossAmount, false)}
                            </td>
                            <td className="transaction-child-gst" style={{ textAlign: "right" }}>
                              GST {formatCurrency(child.gstAmount)}
                            </td>
                            <td className="transaction-child-deductible" style={{ textAlign: "right" }}>

                            </td>
                            {showClientShare ? <td></td> : null}
                            <td></td>
                            <td></td>
                          </tr>
                        );
                      })
                    )
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {hoveredDescription && (
        <div
          style={{
            position: 'fixed',
            left: `${hoveredDescription.x}px`,
            top: `${hoveredDescription.y - 8}px`,
            transform: 'translate(-50%, -100%)',
            backgroundColor: '#ffffff',
            color: '#344054',
            padding: '10px 14px',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 500,
            maxWidth: '280px',
            zIndex: 99999,
            boxShadow: '0 10px 15px -3px rgba(16, 24, 40, 0.1), 0 4px 6px -2px rgba(16, 24, 40, 0.05)',
            pointerEvents: 'none',
            whiteSpace: 'normal',
            wordBreak: 'break-word',
            border: '1px solid #cbd5e1',
            lineHeight: '1.45',
            fontFamily: 'inherit',
          }}
        >
          <div style={{ color: '#475467' }}>
            {hoveredDescription.text}
          </div>
          {/* Arrow border */}
          <div
            style={{
              position: 'absolute',
              top: '100%',
              left: '50%',
              transform: 'translateX(-50%) translateY(-1px)',
              width: 0,
              height: 0,
              borderLeft: '6px solid transparent',
              borderRight: '6px solid transparent',
              borderTop: '6px solid #cbd5e1',
            }}
          />
          {/* Arrow fill */}
          <div
            style={{
              position: 'absolute',
              top: '100%',
              left: '50%',
              transform: 'translateX(-50%) translateY(-2px)',
              width: 0,
              height: 0,
              borderLeft: '5px solid transparent',
              borderRight: '5px solid transparent',
              borderTop: '5px solid #ffffff',
            }}
          />
        </div>
      )}
    </div>
  );
}

function PropertyTransactionTable({
  rows,
  onView,
  onEdit,
  onDelete,
  onMarkPaid,
  disabled = false,
  disabledReason,
  sortHandlers,
  expandedRowIds,
  rowChildren,
  onToggleExpand,
  firstYearDepreciation,
}: {
  rows: CorePropertyTransactionRow[];
  onView: (row: DisplayTransactionRow) => void;
  onEdit: (row: DisplayTransactionRow) => void;
  onDelete: (row: DisplayTransactionRow) => void;
  /** Accountant pages only: shown on rows that are an open payment reminder. */
  onMarkPaid?: (row: DisplayTransactionRow) => void;
  disabled?: boolean;
  disabledReason?: string;
  sortHandlers?: SortHandlers;
  expandedRowIds?: Set<string>;
  rowChildren?: Record<string, CoreTransactionChild[] | "loading" | "error">;
  onToggleExpand?: (row: DisplayTransactionRow) => void;
  /**
   * Year-one depreciation per asset, keyed at DISPLAY grain. The property grid
   * runs at display grain too, so `row.transactionId` is the right key — see
   * the note on `useFirstYearDepreciation` about part-private assets, whose
   * schedule hangs off the business child but is keyed to the container here.
   */
  firstYearDepreciation?: Map<string, FirstYearDeduction>;
}) {
  const canExpand = Boolean(onToggleExpand);
  const columnCount = 12 + (canExpand ? 1 : 0);

  return (
    <div className="transactions-table-container">
      <div className="transactions-table-wrap">
        <table className="transactions-table">
          <thead>
            <tr>
              {canExpand ? <th className="transactions-expand-col" aria-label="Expand" /> : null}
              <th>Transaction ID</th>
              <th>Type</th>
              <th>Category</th>
              <th>Subcategory</th>
              <SortableTh label="Date" sortKey="date" handlers={sortHandlers} />
              <SortableTh label="Bill total" sortKey="gross" handlers={sortHandlers} align="right" />
              <th>Split %</th>
              <SortableTh label="Property share" sortKey="share" handlers={sortHandlers} align="right" />
              <th>GST</th>
              <SortableTh label="Net" sortKey="net" handlers={sortHandlers} align="right" />
              <th>Rule</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const amountSign = transactionSign(row.transactionType, row.contraDirection);
              const amountOptions = { showPlus: row.transactionType === "contra" };
              const displayRow = propertyRowToDisplayRow(row);
              const isExpanded = expandedRowIds?.has(row.transactionId) ?? false;
              const children = rowChildren?.[row.transactionId];
              const amounts = propertyGridAmounts(
                row,
                firstYearDepreciation?.get(row.transactionId),
              );
              return (
                <Fragment key={`${row.transactionId}-${row.splitId}`}>
                  <tr>
                    {canExpand ? (
                      <td className="transactions-expand-col">
                        {row.hasChildren ? (
                          <button
                            type="button"
                            className={`transaction-expand-btn${isExpanded ? " is-open" : ""}`}
                            aria-expanded={isExpanded}
                            aria-label={
                              isExpanded
                                ? "Hide the business and personal split"
                                : "Show the business and personal split"
                            }
                            onClick={() => onToggleExpand?.(displayRow)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                    <td>
                      <button
                        type="button"
                        className="transaction-id-button"
                        onClick={() => onView(displayRow)}
                      >
                        {row.transactionId.slice(0, 8)}…
                      </button>
                    </td>
                    <td>
                      <span
                        className={`transaction-type-pill ${transactionTypeModifier(row.transactionType)}`}
                      >
                        {transactionTypeLabel(row.transactionType)}
                      </span>
                      {/* The property grid runs at display grain too, so a
                          part-private bill shows here as its container and the
                          amounts are the whole bill. */}
                      {row.hasChildren ? (
                        <span
                          className="transaction-personal-portion-pill"
                          title={
                            row.personalPercentage != null
                              ? `${row.personalPercentage}% of this bill is private use`
                              : "Part of this bill is private use"
                          }
                        >
                          {row.personalPercentage != null
                            ? `${row.personalPercentage}% personal`
                            : "Part personal"}
                        </span>
                      ) : null}
                    </td>
                    <td>{row.categoryName}</td>
                    <td>{row.subcategoryName}</td>
                    <td>{formatInvoiceDate(row.invoiceDate)}</td>
                    <td>{formatCurrency(row.transactionGrossAmount)}</td>
                    <td>{row.splitPercentage.toFixed(2)}%</td>
                    <td className={amountClass(amountSign)} title={amounts.title}>
                      {formatTransactionCurrency(amounts.gross, amountSign, amountOptions)}
                      {amounts.deduction ? (
                        <small className="transaction-depreciation-fy transaction-amount-note">Year 1</small>
                      ) : null}
                    </td>
                    <td title={amounts.title}>
                      {amounts.gst == null ? "—" : formatCurrency(amounts.gst)}
                    </td>
                    <td className={amountClass(amountSign)} title={amounts.title}>
                      {formatTransactionCurrency(amounts.net, amountSign, amountOptions)}
                      {amounts.deduction ? (
                        <small className="transaction-depreciation-fy transaction-amount-note">Year 1</small>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`transaction-rule-pill ${row.ruleId != null ? "is-yes" : "is-no"
                          }`}
                      >
                        {row.ruleId != null ? "Yes" : "No"}
                      </span>
                    </td>
                    <td>
                      <div className="transaction-action-set">
                        {onMarkPaid && isOpenReminder(displayRow) ? (
                          <button
                            type="button"
                            aria-label="Mark as paid"
                            title="Mark as paid"
                            disabled={disabled}
                            style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                            onClick={() => onMarkPaid(displayRow)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          aria-label={`Edit ${row.transactionId}`}
                          disabled={disabled}
                          title={disabled ? disabledReason : undefined}
                          style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                          onClick={() => onEdit(displayRow)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="is-danger"
                          aria-label={`Delete ${row.transactionId}`}
                          disabled={disabled}
                          title={disabled ? disabledReason : undefined}
                          style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                          onClick={() => onDelete(displayRow)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M3 6h18" />
                            <path d="M8 6V4h8v2" />
                            <path d="M19 6l-1 14H6L5 6" />
                            <path d="M10 11v5" />
                            <path d="M14 11v5" />
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* The two slices of a part-private bill, shown under their
                    parent. These are a detail of the row above, not rows of
                    the page: they are outside the result count, the paging and
                    every column total, which all stay per-bill. */}
                  {isExpanded ? (
                    children === "loading" ? (
                      <tr className="transaction-child-row">
                        <td colSpan={columnCount}>
                          <span className="transaction-child-note">Loading the split…</span>
                        </td>
                      </tr>
                    ) : children === "error" ? (
                      <tr className="transaction-child-row">
                        <td colSpan={columnCount}>
                          <span className="transaction-child-note is-error">
                            Couldn&apos;t load the split. Close and reopen the row to retry.
                          </span>
                        </td>
                      </tr>
                    ) : !children || children.length === 0 ? (
                      <tr className="transaction-child-row">
                        <td colSpan={columnCount}>
                          <span className="transaction-child-note">No split recorded.</span>
                        </td>
                      </tr>
                    ) : (
                      children.map((child) => {
                        const isPersonalSide = child.type === "personal";
                        return (
                          <tr key={child.id} className="transaction-child-row">
                            {canExpand ? <td className="transactions-expand-col" /> : null}
                            <td></td>
                            <td>
                              <span
                                className={`transaction-type-pill ${transactionTypeModifier(child.type)}`}
                              >
                                {isPersonalSide ? "Personal" : "Business"}
                              </span>
                            </td>
                            <td>{child.categoryName || "—"}</td>
                            <td></td>
                            <td></td>
                            <td className="amount-negative" style={{ textAlign: "right", color: "#e11d48", fontWeight: 800 }}>
                              {formatTransactionCurrency(child.grossAmount, false)}
                            </td>
                            <td></td>
                            <td></td>
                            <td className="transaction-child-gst" style={{ textAlign: "right" }}>
                              GST {formatCurrency(child.gstAmount)}
                            </td>
                            <td className="transaction-child-deductible" style={{ textAlign: "right" }}>

                            </td>
                            <td></td>
                            <td></td>
                          </tr>
                        );
                      })
                    )
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Pagination({ copy }: { copy: string }) {
  return (
    <div className="transactions-pagination-row">
      <span>{copy}</span>
      <div className="transactions-pagination">
        <button type="button" disabled>
          Previous
        </button>
        <button type="button" className="is-current">
          1
        </button>
        <button type="button" disabled>
          Next
        </button>
      </div>
    </div>
  );
}

function AwaitingReviewTable({
  rows,
  scope,
  contextKind,
  onView,
  disabled = false,
  disabledReason,
  selection,
}: {
  rows: DisplayTransactionRow[];
  scope: TransactionTableScope;
  contextKind: string;
  onView: (row: DisplayTransactionRow) => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Omitted on every surface except the global All Transactions page. */
  selection?: TableSelection;
}) {
  const showClientName = scope === "global";
  const showEntityName = scope !== "entity";
  const showPropertyName = contextKind !== "property";

  // The checkbox column is fixed-width, so it is excluded from the equal-share
  // arithmetic that sizes the rest.
  const totalColumns = 4 + (showClientName ? 1 : 0) + (showEntityName ? 1 : 0) + (showPropertyName ? 1 : 0);
  const colWidth = `${(100 / totalColumns).toFixed(2)}%`;
  const tableMinWidth = `${totalColumns * 160}px`;

  return (
    <div className="transactions-table-container">
      <div className="transactions-table-wrap">
        <table
          className="transactions-table awaiting-review-table"
          style={{ minWidth: tableMinWidth }}
        >
          <thead>
            <tr>
              {selection ? <SelectionHeaderCell selection={selection} /> : null}
              <th style={{ width: colWidth, textAlign: "left" }}>TRANSACTION ID</th>
              {showClientName && <th style={{ width: colWidth, textAlign: "left" }}>CLIENT NAME</th>}
              {showEntityName && <th style={{ width: colWidth, textAlign: "left" }}>ENTITY NAME</th>}
              {showPropertyName && <th style={{ width: colWidth, textAlign: "left" }}>PROPERTY NAME</th>}
              <th style={{ width: colWidth, textAlign: "left" }}>TYPE</th>
              <th style={{ width: colWidth, textAlign: "left" }}>DATE SUBMITTED</th>
              <th style={{ width: colWidth, textAlign: "center" }}>ACTION</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const propertyLabel =
                row.propertyNames.length === 0
                  ? "—"
                  : row.propertyNames.length === 1
                    ? row.propertyNames[0]
                    : `${row.propertyNames[0]} +${row.propertyNames.length - 1}`;
              const isDimmed = selection?.isDisabled(row) ?? false;
              const isSelected = selection?.selectedIds.has(row.id) ?? false;
              return (
                <tr
                  key={row.id}
                  className={isSelected ? "is-selected-row" : undefined}
                  style={
                    isDimmed
                      ? { opacity: 0.45, transition: "opacity 0.2s ease" }
                      : undefined
                  }
                >
                  {selection ? <SelectionCell selection={selection} row={row} /> : null}
                  <td style={{ width: colWidth, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <button
                      type="button"
                      className="transaction-id-button"
                      style={{ color: "#2563eb", whiteSpace: "nowrap" }}
                      onClick={() => onView(row)}
                    >
                      {row.id.slice(0, 8)}…
                    </button>
                  </td>
                  {showClientName && (
                    <td style={{ width: colWidth, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={row.clientName || "—"}>
                      {row.clientName || "—"}
                    </td>
                  )}
                  {showEntityName && (
                    <td style={{ width: colWidth, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={row.entityName || "—"}>
                      {row.entityName || "—"}
                    </td>
                  )}
                  {showPropertyName && (
                    <td style={{ width: colWidth, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={row.propertyNames.join(", ")}>
                      {propertyLabel}
                    </td>
                  )}
                  <td style={{ width: colWidth, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <span
                      className={`transaction-type-badge ${transactionTypeModifier(row.type)}`}
                    >
                      {transactionTypeLabel(row.type)}
                    </span>
                    {/* Also flagged in the review queue: an accountant
                        approving a bill should see that part of it was private
                        before they sign it off, not after. */}
                    {row.hasChildren ? (
                      <span
                        className="transaction-personal-portion-pill"
                        title={
                          row.personalPercentage != null
                            ? `${row.personalPercentage}% of this bill is private use`
                            : "Part of this bill is private use"
                        }
                      >
                        {row.personalPercentage != null
                          ? `${row.personalPercentage}% personal`
                          : "Part personal"}
                      </span>
                    ) : null}
                  </td>
                  <td style={{ width: colWidth, textAlign: "left", whiteSpace: "nowrap" }}>{formatSubmittedDate(row)}</td>
                  <td style={{ width: colWidth, textAlign: "center", whiteSpace: "nowrap" }}>
                    <button
                      type="button"
                      className="transaction-review-action-btn"
                      disabled={disabled}
                      title={disabled ? disabledReason : undefined}
                      onClick={() => onView(row)}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                      Review
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Builds the "Sort By" dropdown for a scope, offering both directions of every
// key that scope's grid can actually sort on.
function sortOptionsForScope(kind: TransactionsContext["kind"]): SelectOption[] {
  const options: SelectOption[] = [];
  for (const key of SORTABLE_KEYS_BY_SCOPE[kind]) {
    const preferred = INITIAL_SORT_DIR[key];
    const other: SortDirection = preferred === "asc" ? "desc" : "asc";
    for (const dir of [preferred, other]) {
      options.push({
        label: SORT_LABELS[key][dir],
        value: encodeSort({ key, dir }),
      });
    }
  }
  return options;
}

function Filters({
  context,
  filters,
  options,
  onChange,
  onReset,
  activeCount,
  sortBy,
  onChangeSort,
  searchDraft,
  onChangeSearchDraft,
}: {
  context: TransactionsContext;
  filters: TransactionFilters;
  options: TransactionFilterOptions;
  onChange: <K extends keyof TransactionFilters>(
    key: K,
    value: TransactionFilters[K],
  ) => void;
  onReset: () => void;
  activeCount: number;
  sortBy: string;
  onChangeSort: (value: string) => void;
  /**
   * Held separately from filters.search so the input stays responsive while
   * the committed value is debounced — every commit is a database query.
   */
  searchDraft: string;
  onChangeSearchDraft: (value: string) => void;
}) {
  const showClientFilter = context.kind === "none";
  const showEntityFilter = context.kind === "none" || context.kind === "client";
  const showPropertyFilter = context.kind !== "property";
  const sortOptions = useMemo(
    () => sortOptionsForScope(context.kind),
    [context.kind],
  );
  // Bounding each input by the other stops an inverted range reaching the API,
  // which would come back as a 400 rather than an empty result.
  const dateRangeInvalid = Boolean(
    filters.from && filters.to && filters.to < filters.from,
  );

  return (
    <section className="transaction-filter-card" aria-label="Transaction filters">
      <div className="transaction-filter-title">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 0 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V22h-4v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 0 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 4.8 15a1.7 1.7 0 0 0-1.5-1H3v-4h.3a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 0 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3 1.7 1.7 0 0 0 1-1.5V2h4v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 0 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1h.3v4h-.3a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
        <strong>Filters</strong>
        {activeCount > 0 ? (
          <button type="button" className="transaction-filter-reset" onClick={onReset}>
            Clear filters
          </button>
        ) : null}
      </div>
      <div className="transaction-search-row">
        <div className="transaction-search-field">
          <SearchIcon />
          <input
            type="search"
            value={searchDraft}
            onChange={(event) => onChangeSearchDraft(event.target.value)}
            placeholder="Search descriptions…"
            aria-label="Search transaction descriptions"
          />
          {searchDraft ? (
            <button
              type="button"
              className="transaction-search-clear"
              aria-label="Clear search"
              onClick={() => onChangeSearchDraft("")}
            >
              <CloseIcon />
            </button>
          ) : null}
        </div>
        <div className="transaction-date-range">
          <label>
            <span>From</span>
            <ValidatedDateInput
              value={filters.from}
              max={filters.to || undefined}
              onChange={(event) => onChange("from", event.target.value)}
            />
          </label>
          <label>
            <span>To</span>
            <ValidatedDateInput
              value={filters.to}
              min={filters.from || undefined}
              onChange={(event) => onChange("to", event.target.value)}
            />
          </label>
          {filters.from || filters.to ? (
            <button
              type="button"
              className="transaction-filter-reset"
              onClick={() => {
                onChange("from", "");
                onChange("to", "");
              }}
            >
              Clear dates
            </button>
          ) : null}
        </div>
      </div>
      {dateRangeInvalid ? (
        <p className="transaction-filter-error" role="alert">
          The &ldquo;To&rdquo; date is earlier than the &ldquo;From&rdquo; date.
        </p>
      ) : null}
      <div className="transaction-filter-grid">
        {showClientFilter ? (
          <StaticSelect
            label="Client Name"
            value={filters.client}
            options={options.clients}
            onChange={(value) => onChange("client", value)}
            showSearch
          />
        ) : null}
        {showEntityFilter ? (
          <StaticSelect
            label="Entity Name"
            value={filters.entity}
            options={options.entities}
            onChange={(value) => onChange("entity", value)}
          />
        ) : null}
        {showPropertyFilter ? (
          <StaticSelect
            label="Property Name"
            value={filters.property}
            options={options.properties}
            onChange={(value) => onChange("property", value)}
          />
        ) : null}
        <StaticSelect
          label="Transaction Type"
          value={filters.type}
          options={options.types}
          onChange={(value) => onChange("type", value)}
        />
        <StaticSelect
          label="Category"
          value={filters.category}
          options={options.categories}
          onChange={(value) => onChange("category", value)}
        />
        <StaticSelect
          label="Source"
          value={filters.source}
          options={TRANSACTION_SOURCE_OPTIONS}
          onChange={(value) => onChange("source", value)}
        />
        <StaticSelect
          label="Sort By"
          value={sortBy}
          options={sortOptions}
          onChange={onChangeSort}
        />
      </div>
    </section>
  );
}

function TransactionLoadingSkeleton({
  scope,
}: {
  scope: "transaction" | "property";
}) {
  const columns = scope === "property" ? 11 : 13;
  return (
    <div className="transaction-loading-stack" aria-label="Loading transactions">
      <div className="transactions-showing-copy">
        <span className="skeleton-line skeleton-line-md" />
      </div>
      <div className="transactions-table-wrap transaction-skeleton-table">
        {Array.from({ length: 5 }).map((_, rowIndex) => (
          <div key={rowIndex} className="transaction-skeleton-row">
            {Array.from({ length: columns }).map((__, columnIndex) => (
              <span
                key={columnIndex}
                className={
                  columnIndex === 0
                    ? "skeleton-line skeleton-line-md"
                    : columnIndex % 3 === 0
                      ? "skeleton-pill"
                      : "skeleton-line skeleton-line-sm"
                }
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

const DUMMY_TRANSACTIONS: DisplayTransactionRow[] = [
  {
    id: "d4f8a2c1-84ba-4df3-8d69-37be00c25a1e",
    type: "expense",
    categoryId: 1,
    categoryName: "Operating Expenses",
    subcategoryId: 10,
    subcategoryName: "Repairs & Maintenance",
    invoiceDate: "2026-08-04T00:00:00Z",
    grossAmount: 1200.00,
    gstAmount: 120.00,
    netAmount: 1080.00,
    description: "Plumbing repair at Sunset Villa",
    internalRemarks: null,
    isAssetPurchase: false,
    assetClass: null,
    effectiveLifeYears: null,
    ruleId: null,
    reviewStatus: "unreviewed",
    clientId: "client-1",
    clientName: "Skipper90217220",
    entityId: "entity-1",
    entityName: "Sneha Bansal",
    propertyIds: ["prop-1"],
    propertyNames: ["Sunset Villa"],
    clientShareGross: null,
    clientShareGst: null,
    clientShareNet: null,
    metadata: {},
    createdAt: "2026-08-04T00:00:00Z",
    updatedAt: "2026-08-04T00:00:00Z"
  },
  {
    id: "e7b91f04-ea32-4752-9b2f-76ad00f135ad",
    type: "revenue",
    categoryId: 2,
    categoryName: "Rental Income",
    subcategoryId: 20,
    subcategoryName: "Commercial Rent",
    invoiceDate: "2026-08-03T00:00:00Z",
    grossAmount: 4500.00,
    gstAmount: 450.00,
    netAmount: 4050.00,
    description: "Monthly lease payment",
    internalRemarks: null,
    isAssetPurchase: false,
    assetClass: null,
    effectiveLifeYears: null,
    ruleId: 101,
    reviewStatus: "unreviewed",
    clientId: "client-1",
    clientName: "Skipper90217220",
    entityId: "entity-2",
    entityName: "Unit Trust",
    propertyIds: ["prop-2"],
    propertyNames: ["Hotel"],
    clientShareGross: null,
    clientShareGst: null,
    clientShareNet: null,
    metadata: {},
    createdAt: "2026-08-03T00:00:00Z",
    updatedAt: "2026-08-03T00:00:00Z"
  },
  {
    id: "3ac5d7e9-f2b1-4f32-843c-662ad8e2a14b",
    type: "expense",
    categoryId: 1,
    categoryName: "Operating Expenses",
    subcategoryId: 11,
    subcategoryName: "Gardening & Cleaning",
    invoiceDate: "2026-08-02T00:00:00Z",
    grossAmount: 350.00,
    gstAmount: 35.00,
    netAmount: 315.00,
    description: "Lawn mowing services",
    internalRemarks: null,
    isAssetPurchase: false,
    assetClass: null,
    effectiveLifeYears: null,
    ruleId: null,
    reviewStatus: "unreviewed",
    clientId: "client-1",
    clientName: "Skipper90217220",
    entityId: "entity-1",
    entityName: "Sneha Bansal",
    propertyIds: ["prop-3"],
    propertyNames: ["Yello"],
    clientShareGross: null,
    clientShareGst: null,
    clientShareNet: null,
    metadata: {},
    createdAt: "2026-08-02T00:00:00Z",
    updatedAt: "2026-08-02T00:00:00Z"
  },
  {
    id: "9f2e6b18-b2ca-451e-ad11-ee892d1fa34c",
    type: "expense",
    categoryId: 1,
    categoryName: "Operating Expenses",
    subcategoryId: 12,
    subcategoryName: "Legal & Professional",
    invoiceDate: "2026-08-01T00:00:00Z",
    grossAmount: 850.00,
    gstAmount: 85.00,
    netAmount: 765.00,
    description: "Contract consultation",
    internalRemarks: null,
    isAssetPurchase: false,
    assetClass: null,
    effectiveLifeYears: null,
    ruleId: null,
    reviewStatus: "unreviewed",
    clientId: "client-1",
    clientName: "Skipper90217220",
    entityId: "entity-1",
    entityName: "Sneha Bansal",
    propertyIds: ["prop-4"],
    propertyNames: ["yellow +1"],
    clientShareGross: null,
    clientShareGst: null,
    clientShareNet: null,
    metadata: {},
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-08-01T00:00:00Z"
  },
  {
    id: "b6d03a75-ca23-45f8-9a2e-4b2a9d8ec3d4",
    type: "revenue",
    categoryId: 2,
    categoryName: "Rental Income",
    subcategoryId: 21,
    subcategoryName: "Residential Rent",
    invoiceDate: "2026-07-29T00:00:00Z",
    grossAmount: 2800.00,
    gstAmount: 280.00,
    netAmount: 2520.00,
    description: "Weekly guest revenue",
    internalRemarks: null,
    isAssetPurchase: false,
    assetClass: null,
    effectiveLifeYears: null,
    ruleId: 102,
    reviewStatus: "unreviewed",
    clientId: "client-1",
    clientName: "Skipper90217220",
    entityId: "entity-2",
    entityName: "Unit Trust",
    propertyIds: ["prop-2"],
    propertyNames: ["Hotel"],
    clientShareGross: null,
    clientShareGst: null,
    clientShareNet: null,
    metadata: {},
    createdAt: "2026-07-29T00:00:00Z",
    updatedAt: "2026-07-29T00:00:00Z"
  },
  {
    id: "6c9d2ef1-bd12-42fe-aa89-53cd98fb2a3c",
    type: "expense",
    categoryId: 1,
    categoryName: "Operating Expenses",
    subcategoryId: 10,
    subcategoryName: "Repairs & Maintenance",
    invoiceDate: "2026-07-28T00:00:00Z",
    grossAmount: 180.00,
    gstAmount: 18.00,
    netAmount: 162.00,
    description: "AC servicing",
    internalRemarks: null,
    isAssetPurchase: false,
    assetClass: null,
    effectiveLifeYears: null,
    ruleId: null,
    reviewStatus: "reviewed",
    clientId: "client-1",
    clientName: "Skipper90217220",
    entityId: "entity-1",
    entityName: "Sneha Bansal",
    propertyIds: ["prop-1"],
    propertyNames: ["Sunset Villa"],
    clientShareGross: null,
    clientShareGst: null,
    clientShareNet: null,
    metadata: {},
    createdAt: "2026-07-28T00:00:00Z",
    updatedAt: "2026-07-28T00:00:00Z"
  }
];

const DUMMY_PROPERTY_TRANSACTIONS: CorePropertyTransactionRow[] = [
  {
    transactionId: "d4f8a2c1-84ba-4df3-8d69-37be00c25a1e",
    transactionType: "expense",
    categoryId: 1,
    categoryName: "Operating Expenses",
    subcategoryId: 10,
    subcategoryName: "Repairs & Maintenance",
    invoiceDate: "2026-08-04T00:00:00Z",
    description: "Plumbing repair at Sunset Villa",
    transactionGrossAmount: 1200.00,
    transactionGstAmount: 120.00,
    transactionNetAmount: 1080.00,
    isAssetPurchase: false,
    ruleId: null,
    reviewStatus: "unreviewed",
    splitId: 1,
    splitPercentage: 100,
    splitGrossAmount: 1200.00,
    splitGstAmount: 120.00,
    splitNetAmount: 1080.00,
    createdAt: "2026-08-05T09:15:00Z"
  },
  {
    transactionId: "e7b91f04-ea32-4752-9b2f-76ad00f135ad",
    transactionType: "revenue",
    categoryId: 2,
    categoryName: "Rental Income",
    subcategoryId: 20,
    subcategoryName: "Commercial Rent",
    invoiceDate: "2026-08-03T00:00:00Z",
    description: "Monthly lease payment",
    transactionGrossAmount: 4500.00,
    transactionGstAmount: 450.00,
    transactionNetAmount: 4050.00,
    isAssetPurchase: false,
    ruleId: 101,
    reviewStatus: "unreviewed",
    splitId: 2,
    splitPercentage: 100,
    splitGrossAmount: 4500.00,
    splitGstAmount: 450.00,
    splitNetAmount: 4050.00,
    createdAt: "2026-08-03T14:20:00Z"
  },
  {
    transactionId: "6c9d2ef1-bd12-42fe-aa89-53cd98fb2a3c",
    transactionType: "expense",
    categoryId: 1,
    categoryName: "Operating Expenses",
    subcategoryId: 10,
    subcategoryName: "Repairs & Maintenance",
    invoiceDate: "2026-07-28T00:00:00Z",
    description: "AC servicing",
    transactionGrossAmount: 180.00,
    transactionGstAmount: 18.00,
    transactionNetAmount: 162.00,
    isAssetPurchase: false,
    ruleId: null,
    reviewStatus: "reviewed",
    splitId: 3,
    splitPercentage: 100,
    splitGrossAmount: 180.00,
    splitGstAmount: 18.00,
    splitNetAmount: 162.00,
    createdAt: "2026-07-29T11:05:00Z"
  }
];

const PROCESSED_DUMMY_IDS = new Set<string>();

export function AllTransactionsView({
  context = { kind: "none" },
  addTransactionHref = "/dashboard/accountant/transactions/new",
  addTransactionDisabled = false,
  addTransactionDisabledReason,
  rulesHref = "/dashboard/accountant/transactions/rules",
  rulesButtonLabel = "Transaction Rules",
  rulesButtonClassName = "transaction-outline-button",
  rulesButtonIcon = "rules",
  compact = false,
  showRulesButton = true,
  enableSelection = false,
}: {
  context?: TransactionsContext;
  addTransactionHref?: string;
  addTransactionDisabled?: boolean;
  addTransactionDisabledReason?: string;
  rulesHref?: string;
  rulesButtonLabel?: string;
  rulesButtonClassName?: string;
  rulesButtonIcon?: "rules" | "reconcile";
  compact?: boolean;
  showRulesButton?: boolean;
  /**
   * Row selection with a running total and "Export Selected".
   *
   * Opt-in because this component backs four surfaces — the global All
   * Transactions page, the accountant's per-client Transactions tab, the entity
   * page and the property page — and selection was asked for on the first only.
   * It is additionally gated on `context.kind === "none"` below, so passing it
   * from a scoped surface cannot switch it on by accident.
   */
  enableSelection?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // `rows` / `propertyRows` hold exactly one page. Search, filtering, sorting
  // and paging are all resolved in Postgres — the grid used to download every
  // row and do this work in JS, which was both slow and wrong (each upstream
  // list silently capped at 100 rows).
  const [rows, setRows] = useState<DisplayTransactionRow[]>([]);
  const [propertyRows, setPropertyRows] = useState<CorePropertyTransactionRow[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [facets, setFacets] = useState<TransactionFacets | null>(null);
  const [filters, setFilters] = useState<TransactionFilters>(
    defaultTransactionFilters,
  );
  // Typing must not fire a query per keystroke; the draft feeds the input and
  // is debounced into filters.search, which is what the effect depends on.
  const [searchDraft, setSearchDraft] = useState("");
  const [sort, setSort] = useState<TransactionSort>(
    DEFAULT_SORT_BY_SCOPE[context.kind],
  );
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [pageSize, setPageSize] = useState<string>("10");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageInputValue, setPageInputValue] = useState<string>("1");
  const [activeTab, setActiveTab] = useState<"reviewed" | "unreviewed">("reviewed");
  const [exportError, setExportError] = useState("");
  // Selection is two structures on purpose. `rows` holds exactly one page and
  // is wholly replaced on every fetch, so an id set alone would lose the data
  // behind a selection the moment you page — and the running total and the
  // client-side export both need that data. The Map is the side-cache that
  // survives paging; the Set is what the checkboxes read.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedRows, setSelectedRows] = useState<Map<string, DisplayTransactionRow>>(
    new Map(),
  );
  // Approve/reject is reviewer-only (accountant/admin/super_admin) — the
  // backend 403s clients, so the modal hides those controls for them.
  const [viewerRole, setViewerRole] = useState<string | null>(null);
  const canReview = viewerRole !== null && viewerRole !== "client";

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        const payload = session?.getIdToken().payload;
        const role = payload?.["custom:role"];
        if (!cancelled) setViewerRole(typeof role === "string" ? role : null);
      } catch {
        if (!cancelled) setViewerRole(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setPageInputValue(String(currentPage));
  }, [currentPage]);

  // Which level of the parent/child tree the grid reads.
  //
  //   "top"  — Bills. One row per bill: a part-private expense is its parent
  //            container, expandable to reveal the two slices.
  //   "leaf" — Tax lines. The rows money is actually summed from, so that same
  //            bill is two separate rows. This is the view that reconciles
  //            against a BAS, because it is exactly what GST and the P&L see.
  //
  // Never both at once: a container and its children hold the same money, so a
  // mixed list would count every split bill twice.
  const [grain, setGrain] = useState<"top" | "leaf">("top");

  // Which container rows are expanded, and the children fetched for them.
  // Children are a detail of their parent, never rows of the page — they are
  // outside the count, the paging and every column total.
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(new Set());
  const [rowChildren, setRowChildren] = useState<
    Record<string, CoreTransactionChild[] | "loading" | "error">
  >({});

  // Any change to the result set invalidates the page number.
  useEffect(() => {
    setCurrentPage(1);
  }, [filters, sort, pageSize, activeTab, grain]);

  // Expansion is a property of the rows on screen. Once those change — a new
  // page, a new filter, the other grain — the open state refers to rows that
  // may no longer be there, so it is dropped rather than left dangling.
  useEffect(() => {
    setExpandedRowIds(new Set());
  }, [filters, sort, pageSize, activeTab, grain, currentPage]);
  // The open drawer's row and the mode it opened in. Everything else about the
  // drawer is TransactionDetailController's own state.
  const [selectedTransaction, setSelectedTransaction] =
    useState<DisplayTransactionRow | null>(null);
  const [detailMode, setDetailMode] = useState<TransactionModalMode>("view");
  const [transactionToDelete, setTransactionToDelete] = useState<DisplayTransactionRow | null>(null);
  const contextKind = context.kind;
  const [listVersion, setListVersion] = useState(0);
  // The Upcoming payments alert (Mark as paid) belongs to the accountant's
  // pages only; the client dashboard shows the same reminders read-only.
  const showUpcomingPayments = pathname?.startsWith("/dashboard/accountant") ?? false;
  // Mark as paid straight from a grid row (the same overlay as the alert).
  const [paying, setPaying] = useState<{ item: UpcomingPayment; mode: PaySheetMode; token: string } | null>(null);
  const [payToast, setPayToast] = useState("");
  const openMarkPaid = useCallback(async (row: DisplayTransactionRow) => {
    try {
      const token = await getAuthIdToken();
      setPaying({ item: reminderFromRow(row as unknown as ReminderRow), mode: "choose", token });
    } catch {
      setPayToast("Your session has expired. Sign in again.");
    }
  }, []);
  useEffect(() => {
    if (!payToast) return;
    const t = window.setTimeout(() => setPayToast(""), 6000);
    return () => window.clearTimeout(t);
  }, [payToast]);
  const contextId =
    context.kind === "client"
      ? context.clientId
      : context.kind === "entity"
        ? context.entityId
        : context.kind === "property"
          ? context.propertyId
          : "";

  const numericPageSize = Number(pageSize) || 10;

  // The query string every fetch is keyed on. Kept as a single memo so the
  // list effect, the facets effect and the export links cannot drift apart.
  const listQuery = useMemo(() => {
    const sp = new URLSearchParams();
    const put = (key: string, value: string) => {
      if (value && value !== "all") sp.set(key, value);
    };
    put("search", filters.search);
    put("from", filters.from);
    put("to", filters.to);
    put("type", filters.type);
    put("category_id", filters.category);
    put("source", filters.source);
    // On a scoped page the path already pins the scope, so only send the
    // narrowing filters the grid actually offers there.
    if (contextKind === "none") put("client_id", filters.client);
    if (contextKind === "none" || contextKind === "client") {
      put("entity_id", filters.entity);
    }
    if (contextKind !== "property") put("property_id", filters.property);
    // Sent from the shared memo so the list, the facet dropdowns and the export
    // all describe the same set of rows. Omitted for "top" because that is the
    // API default — one row per bill.
    if (grain === "leaf") sp.set("grain", "leaf");
    // Balance Sheet rows are listed here and nowhere else; every other list
    // gets them excluded by the API's default.
    sp.set("include_balance_sheet", "true");
    return sp;
  }, [contextKind, filters, grain]);

  // The tabs split the ledger from the accountant's review queue. That is
  // "review_status <> 'unreviewed'" vs "= 'unreviewed'", which a single-value
  // filter cannot express, hence review_bucket.
  const reviewBucket = activeTab === "unreviewed" ? "queue" : "ledger";

  const pageQuery = useMemo(() => {
    const sp = new URLSearchParams(listQuery);
    sp.set("review_bucket", reviewBucket);
    sp.set("sort", sort.key);
    sp.set("dir", sort.dir);
    sp.set("limit", String(numericPageSize));
    sp.set("offset", String((currentPage - 1) * numericPageSize));
    return sp.toString();
  }, [listQuery, reviewBucket, sort, numericPageSize, currentPage]);

  const scopedListPath = useMemo(() => {
    switch (contextKind) {
      case "client":
        return `/api/clients/${encodeURIComponent(contextId)}/transactions`;
      case "entity":
        return `/api/entities/${encodeURIComponent(contextId)}/transactions`;
      case "property":
        return `/api/properties/${encodeURIComponent(contextId)}/transactions`;
      default:
        return "/api/transactions";
    }
  }, [contextId, contextKind]);

  useEffect(() => {
    // Abort the in-flight request whenever the query changes: a fast typist
    // would otherwise race stale responses into the table and keep database
    // work running for results nobody will see.
    const controller = new AbortController();
    setIsLoading(true);
    setErrorMessage("");

    async function load() {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        if (!session) {
          setErrorMessage("You're signed out.");
          return;
        }
        const token = session.getIdToken().getJwtToken();

        const res = await fetch(`${scopedListPath}?${pageQuery}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          setErrorMessage(
            (body as { message?: string } | null)?.message ||
            "Failed to load transactions.",
          );
          return;
        }

        const data = (await res.json()) as {
          items?: unknown[];
          total?: number;
        };
        const items = data.items ?? [];
        if (contextKind === "property") {
          setPropertyRows(items as CorePropertyTransactionRow[]);
          setRows([]);
        } else {
          setRows(items as DisplayTransactionRow[]);
          setPropertyRows([]);
        }
        setTotalItems(data.total ?? items.length);
      } catch (error) {
        if ((error as Error)?.name === "AbortError") return;
        console.error("Failed to load transactions:", error);
        setErrorMessage("Unexpected error loading transactions.");
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    load();
    return () => controller.abort();
    // listVersion: bumped when a payment is added from the Upcoming payments
    // alert, so the new row shows without a page reload.
  }, [contextKind, pageQuery, scopedListPath, listVersion]);

  // Facets drive the filter dropdowns and the tab badges. They deliberately
  // exclude the tab and the page, so both badges stay correct while a tab is
  // selected and the dropdowns offer every value in the filtered set rather
  // than only those on the visible page.
  const facetsQuery = useMemo(() => {
    const sp = new URLSearchParams(listQuery);
    if (contextKind === "client") sp.set("client_id", contextId);
    if (contextKind === "entity") sp.set("entity_id", contextId);
    if (contextKind === "property") sp.set("property_id", contextId);
    return sp.toString();
  }, [contextId, contextKind, listQuery]);

  useEffect(() => {
    const controller = new AbortController();

    (async () => {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        if (!session) return;
        const token = session.getIdToken().getJwtToken();
        const res = await fetch(`/api/transactions/facets?${facetsQuery}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok) return;
        setFacets((await res.json()) as TransactionFacets);
      } catch (error) {
        if ((error as Error)?.name === "AbortError") return;
        console.error("Failed to load transaction facets:", error);
      }
    })();

    return () => controller.abort();
  }, [facetsQuery]);

  // Debounce the search box into the committed filter. 300ms is long enough
  // that a normal typing burst is one query, short enough to feel live.
  useEffect(() => {
    if (searchDraft === filters.search) return;
    const timer = setTimeout(() => {
      setFilters((current) => ({ ...current, search: searchDraft }));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchDraft, filters.search]);

  useEffect(() => {
    setFilters(defaultTransactionFilters);
    setSearchDraft("");
    setSort(DEFAULT_SORT_BY_SCOPE[contextKind]);
    setCurrentPage(1);
    setPageSize("10");
  }, [contextId, contextKind]);

  // Options come from the facets endpoint. Deriving them from `rows` would now
  // only offer values present on the current page.
  const filterOptions = useMemo<TransactionFilterOptions>(() => {
    const toOptions = (
      label: string,
      values: { id: string; name: string; type?: string }[] | undefined,
      fallback: string,
    ): SelectOption[] => [
        { label, value: "all" },
        ...(values ?? [])
          .filter((option) => option.id)
          .map((option) => ({
            label: option.name || fallback,
            value: option.id,
            ...(option.type ? { type: option.type } : {}),
          }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      ];

    return {
      clients: toOptions("All Clients", facets?.clients, "Unknown Client"),
      entities: toOptions("All Entities", facets?.entities, "Unknown Entity"),
      properties: toOptions("All Properties", facets?.properties, "Unknown Property"),
      // Type is the one closed vocabulary here — four fixed values, not an
      // open-ended list of the org's own records. It used to be intersected
      // with `facets.types`, which meant Personal and Property Cost Base were
      // absent from the dropdown until the org already had one, hiding the
      // filter exactly when you wanted to ask "do I have any of these?".
      types: [{ label: "All Types", value: "all" }, ...TRANSACTION_TYPE_OPTIONS],
      categories: toOptions("All Categories", facets?.categories, "Uncategorized"),
    };
  }, [facets]);

  function updateFilter<K extends keyof TransactionFilters>(
    key: K,
    value: TransactionFilters[K],
  ) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  async function getAuthToken() {
    const session = (await getSession()) as SessionWithIdToken | null;
    return session?.getIdToken().getJwtToken() || "";
  }

  /**
   * Expand or collapse a part-private bill to show its business and personal
   * slices.
   *
   * The children come from the detail endpoint rather than being derived from
   * the parent's amount and percentage: deriving would re-do the rounding the
   * backend already did, and could show a cent that differs from what is
   * actually stored. Fetched once per row and cached, so collapsing and
   * re-expanding costs nothing.
   */
  async function toggleRowExpanded(row: DisplayTransactionRow) {
    const isOpen = expandedRowIds.has(row.id);
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      if (isOpen) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
    if (isOpen) return;

    const cached = rowChildren[row.id];
    if (Array.isArray(cached)) return;

    setRowChildren((prev) => ({ ...prev, [row.id]: "loading" }));
    try {
      const freshToken = await getAuthToken();
      const res = await fetch(`/api/transactions/${encodeURIComponent(row.id)}`, {
        headers: { Authorization: `Bearer ${freshToken}` },
      });
      if (!res.ok) throw new Error(`detail ${res.status}`);
      const detail = (await res.json()) as CoreTransactionDetail;
      setRowChildren((prev) => ({ ...prev, [row.id]: detail.children ?? [] }));
    } catch {
      setRowChildren((prev) => ({ ...prev, [row.id]: "error" }));
    }
  }

  // The drawer itself — detail fetch, deferred extraction, related rules, save,
  // review actions and delete — lives in TransactionDetailController. This
  // view only decides which row is open and folds the results back into the
  // page it is showing.
  function openTransactionDetail(
    row: DisplayTransactionRow,
    mode: TransactionModalMode = "view",
  ) {
    setSelectedTransaction(row);
    setDetailMode(mode);
  }

  function applyUpdatedTransaction(detail: CoreTransactionDetail) {
    setRows((current) =>
      current.map((item) =>
        item.id === detail.id ? transactionDetailToRow(detail, item) : item,
      ),
    );
    setPropertyRows((current) =>
      current.map((item) =>
        item.transactionId === detail.id
          ? {
            ...item,
            transactionType: detail.type,
            categoryId: detail.categoryId,
            categoryName: detail.categoryName,
            subcategoryId: detail.subcategoryId,
            subcategoryName: detail.subcategoryName,
            invoiceDate: detail.invoiceDate,
            description: detail.description,
            transactionGrossAmount: detail.grossAmount,
            transactionGstAmount: detail.gstAmount,
            transactionNetAmount: detail.netAmount,
            isAssetPurchase: detail.isAssetPurchase,
            ruleId: detail.ruleId,
            reviewStatus: detail.reviewStatus,
          }
          : item,
      ),
    );
  }

  function removeDeletedTransaction(id: string) {
    setRows((current) => current.filter((item) => item.id !== id));
    setPropertyRows((current) =>
      current.filter((item) => item.transactionId !== id),
    );
  }

  // The table's own trash action. The drawer's Delete button goes through the
  // controller instead, which has somewhere to show a failure.
  function deleteTransaction(row: DisplayTransactionRow) {
    setTransactionToDelete(row);
  }

  async function performDeleteTransaction(row: DisplayTransactionRow) {
    const failure = await deleteTransactionRequest(row.id);
    if (failure) {
      // No drawer is open on this path, so there is nowhere to render it (the
      // shared detail error this used to set was never visible either).
      console.error("Failed to delete transaction:", failure);
      return;
    }
    removeDeletedTransaction(row.id);
  }

  // Tabs split the rows by review status: "To Be Reviewed" is the queue a
  // client submits into ("unreviewed"); "Transactions" is the working ledger —
  // everything else. Both counts come from the facets aggregate, so they cover
  // the whole filtered set rather than the visible page.
  const reviewStatusCounts = facets?.reviewStatusCounts ?? {};
  const unreviewedCount = reviewStatusCounts.unreviewed ?? 0;
  const reviewedCount = Object.entries(reviewStatusCounts).reduce(
    (sum, [status, count]) => (status === "unreviewed" ? sum : sum + count),
    0,
  );

  const activeFilterCount = countActiveFilters(filters);

  const displayedRows = rows;
  const displayedPropertyRows = propertyRows;
  const totalCount = totalItems;

  // ── Row selection (global All Transactions only) ────────────────────────
  //
  // Gated on contextKind as well as the prop: the property surface renders
  // PropertyTransactionTable, whose rows are a different shape entirely, and
  // the scoped grids were never asked for selection.
  const selectionEnabled = enableSelection && contextKind === "none";

  /**
   * The sign lock. Only `revenue` is money in; `expense`, `personal` and
   * `cost_base` render negative; and a `contra` signs by its direction but is
   * its own group (selectionGroupOf). Once the first row is picked every row of
   * a different group is disabled and dimmed. Summing a mixed selection would
   * produce a number that means nothing — and a contra mixed into a run of
   * expenses would make the total read as spending that never happened.
   */
  const firstSelected = useMemo(() => {
    const first = selectedRows.values().next();
    return first.done ? null : first.value;
  }, [selectedRows]);
  const selectedSign = firstSelected
    ? transactionSign(firstSelected.type, firstSelected.contraDirection)
    : null;
  const selectedGroup = firstSelected ? selectionGroupOf(firstSelected) : null;

  const isSelectionDisabled = useCallback(
    (row: DisplayTransactionRow) =>
      selectedGroup !== null && selectionGroupOf(row) !== selectedGroup,
    [selectedGroup],
  );

  const toggleSelectedRow = useCallback((row: DisplayTransactionRow) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
    setSelectedRows((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setSelectedRows(new Map());
  }, []);

  // Rows on this page that the sign lock allows. Select-all only ever acts on
  // these, so it can never create a mixed selection.
  const selectableRowsOnPage = useMemo(
    () => (selectionEnabled ? displayedRows.filter((row) => !isSelectionDisabled(row)) : []),
    [selectionEnabled, displayedRows, isSelectionDisabled],
  );

  const allOnPageSelected =
    selectableRowsOnPage.length > 0 &&
    selectableRowsOnPage.every((row) => selectedIds.has(row.id));

  const toggleSelectAllOnPage = useCallback(
    (checked: boolean) => {
      // With nothing selected yet the page can hold every group, so the first
      // eligible row sets the lock and the rest of the page follows it.
      const group =
        selectedGroup ??
        (displayedRows.length > 0 ? selectionGroupOf(displayedRows[0]) : null);
      const eligible =
        group === null
          ? displayedRows
          : displayedRows.filter((row) => selectionGroupOf(row) === group);

      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const row of eligible) {
          if (checked) next.add(row.id);
          else next.delete(row.id);
        }
        return next;
      });
      setSelectedRows((prev) => {
        const next = new Map(prev);
        for (const row of eligible) {
          if (checked) next.set(row.id, row);
          else next.delete(row.id);
        }
        return next;
      });
    },
    [displayedRows, selectedGroup],
  );

  // Paging keeps the selection — that is what the side-cache is for. Changing
  // the filters or the tab does not: the rows would no longer be on screen, and
  // a running total over rows the reader cannot see is worse than no total.
  // Keyed on listQuery, which carries the filters but not limit/offset.
  const listQueryKey = listQuery.toString();
  useEffect(() => {
    clearSelection();
  }, [listQueryKey, activeTab, clearSelection]);

  const selection = useMemo<TableSelection | undefined>(() => {
    if (!selectionEnabled) return undefined;
    return {
      selectedIds,
      isDisabled: isSelectionDisabled,
      onToggle: toggleSelectedRow,
      allOnPageSelected,
      onToggleAll: toggleSelectAllOnPage,
    };
  }, [
    selectionEnabled,
    selectedIds,
    isSelectionDisabled,
    toggleSelectedRow,
    allOnPageSelected,
    toggleSelectAllOnPage,
  ]);

  // Depreciation for the grid: the year-one figure printed in Gross and Net on
  // asset rows, and the This FY column. Every scope is covered: "none" is the
  // org-wide grid, which GET /depreciation serves (it takes no id — the backend
  // reads the org from the caller's claims and scopes by role there).
  const depreciationScope: CoreDepreciationScopeLevel =
    contextKind === "property"
      ? "property"
      : contextKind === "entity"
        ? "entity"
        : contextKind === "client"
          ? "client"
          : "org";
  const { byTransactionId: firstYearDepreciation } = useFirstYearDepreciation(
    depreciationScope,
    contextId,
    // Org scope legitimately has no id; every other level needs one.
    { enabled: depreciationScope === "org" || !!contextId },
  );

  /**
   * Running total over the side-cache, not the page — that is the whole point
   * of keeping one. It sums what the Gross column SHOWS (gridAmounts), so an
   * asset row contributes its year-one deduction rather than its purchase
   * price and the footer agrees with the column; the sign lock guarantees
   * every row pulls the same way.
   */
  const selectedTotal = useMemo(() => {
    let sum = 0;
    for (const row of selectedRows.values()) {
      sum += gridAmounts(row, firstYearDepreciation.get(row.id)).gross;
    }
    return sum;
  }, [selectedRows, firstYearDepreciation]);

  const totalPages = Math.max(Math.ceil(totalItems / numericPageSize), 1);
  const activePage = Math.min(currentPage, totalPages);

  // The offset sent to the API comes from currentPage, so if the result set
  // shrinks under the current page (a delete elsewhere, a narrowed filter that
  // raced the reset) the request would page past the end and return nothing.
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const sortHandlers: SortHandlers = useMemo(
    () => ({
      sort,
      sortableKeys: SORTABLE_KEYS_BY_SCOPE[contextKind],
      // Clicking the active column flips direction; a new column starts at
      // whichever end of it is most useful (newest date, largest amount, A-Z).
      onSort: (key) =>
        setSort((current) =>
          current.key === key
            ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
            : { key, dir: INITIAL_SORT_DIR[key] },
        ),
    }),
    [contextKind, sort],
  );

  /**
   * CSV for the selected rows, built in the browser.
   *
   * The server export cannot do this: `parseListParams` has no id-list
   * parameter, and `export_list.go` deliberately re-runs the whole filter set
   * with Offset = 0 — asking it for "these 3 rows" would return every row the
   * filters match. The side-cache already holds each selected row's data, so
   * the file is written here using the same column set and order as
   * `listExportRecord`, and a selected export lines up with a full one.
   */
  function exportSelectedTransactions() {
    setExportError("");
    if (selectedRows.size === 0) return;

    const esc = (value: string | number | null | undefined) => {
      const text = value == null ? "" : String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const money = (value: number | null | undefined) =>
      value == null ? "" : value.toFixed(2);

    const header = [
      "Transaction ID", "Client", "Entity", "Properties", "Description",
      "Type", "Category", "Subcategory", "Invoice Date",
      "Gross", "GST", "Net",
      "Client Share Gross", "Client Share GST", "Client Share Net",
      "Review Status", "Rule Applied", "Created At",
    ];

    const lines = [header.map(esc).join(",")];
    for (const row of selectedRows.values()) {
      lines.push([
        row.id,
        row.clientName,
        row.entityName,
        row.propertyNames.join("; "),
        row.description || "",
        row.type,
        row.categoryName,
        row.subcategoryName,
        row.invoiceDate,
        money(row.grossAmount),
        money(row.gstAmount),
        money(row.netAmount),
        money(row.clientShareGross),
        money(row.clientShareGst),
        money(row.clientShareNet),
        row.reviewStatus,
        row.ruleId != null ? "Yes" : "No",
        row.createdAt,
      ].map(esc).join(","));
    }

    const url = URL.createObjectURL(
      new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `transactions_selected_${selectedRows.size}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  async function exportTransactions(format: "csv" | "xlsx" | "pdf") {
    setExportError("");
    try {
      const session = (await getSession()) as SessionWithIdToken | null;
      if (!session) {
        setExportError("You're signed out.");
        return;
      }
      const token = session.getIdToken().getJwtToken();

      // The export covers the whole filter set, not the loaded page, so it
      // carries the filters, search, tab and sort but no limit/offset.
      const sp = new URLSearchParams(listQuery);
      if (contextKind === "client") sp.set("client_id", contextId);
      if (contextKind === "entity") sp.set("entity_id", contextId);
      if (contextKind === "property") sp.set("property_id", contextId);
      sp.set("review_bucket", reviewBucket);
      sp.set("sort", sort.key);
      sp.set("dir", sort.dir);
      sp.set("format", format);

      const res = await fetch(`/api/transactions/export?${sp.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        // An over-cap export returns a specific "narrow your filters" message.
        const body = await res.json().catch(() => null);
        setExportError(
          (body as { message?: string; error?: string } | null)?.message ||
          (body as { error?: string } | null)?.error ||
          "Failed to export transactions.",
        );
        return;
      }

      // The endpoint needs the Cognito bearer token, so a plain <a download>
      // cannot fetch it — the blob is built here and handed to a click.
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^"]+)"?/);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = match?.[1] || `transactions.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Export transactions failed:", error);
      setExportError("Something went wrong while exporting.");
    }
  }

  const showClientShare = contextKind === "client";
  const tableScope: TransactionTableScope =
    contextKind === "none"
      ? "global"
      : contextKind === "client"
        ? "client"
        : "entity";

  const returnToHref = appendUrlParam(pathname || "/dashboard/accountant/transactions", "tab", "transactions");
  const rulesTargetHref = appendUrlParam(
    contextKind === "entity" && contextId
      ? appendUrlParam(rulesHref, "entityId", contextId)
      : rulesHref,
    "returnTo",
    returnToHref,
  );
  const addTransactionTargetHref = appendUrlParam(
    addTransactionHref,
    "returnTo",
    returnToHref,
  );

  return (
    <section className={`transactions-page overflow-hidden ${compact ? " is-compact" : ""}`}>
      <div className="transactions-page-head">
        <div>
          <h1>All Transactions</h1>
          <p>View and manage all transactions across clients and properties</p>
        </div>
        <div className="transactions-head-actions">
          <ExportMenu onExport={exportTransactions} />
          {showRulesButton && (
            <Link
              href={rulesTargetHref}
              className={rulesButtonClassName}
            >
              {rulesButtonIcon === "reconcile" ? (
                <svg width="20" height="19" viewBox="0 0 20 19" aria-hidden="true">
                  <path d="M12.8353 16.6232H17.7478C18.6193 16.6232 19.3324 15.9101 19.3324 15.0385V4.81741C19.3324 4.6114 19.2532 4.40539 19.1264 4.24692C19.1106 4.23108 19.0947 4.21523 19.0789 4.19938L15.1172 0.237701C15.1014 0.221854 15.0855 0.206007 15.0697 0.206007C14.9112 0.0792335 14.7052 0 14.4992 0H8.87371C8.00216 0 7.28906 0.713103 7.28906 1.58467C7.28906 1.75899 7.43168 1.90161 7.60599 1.90161C7.7803 1.90161 7.92292 1.75899 7.92292 1.58467C7.92292 1.06173 8.35078 0.633869 8.87371 0.633869H14.4992C14.5626 0.633869 14.626 0.665563 14.6735 0.697256C14.7211 0.744796 14.7369 0.808183 14.7369 0.87157V2.99503C14.7369 3.8666 15.45 4.57971 16.3216 4.57971H18.4609C18.5242 4.57971 18.5876 4.6114 18.6352 4.64309C18.6827 4.69063 18.6986 4.75402 18.6986 4.81741V15.0385C18.6986 15.5615 18.2707 15.9894 17.7478 15.9894H12.8353C12.661 15.9894 12.5184 16.132 12.5184 16.3063C12.5184 16.4806 12.8353 16.6232ZM15.3708 2.99503V1.37867L17.9379 3.94584H16.3216C15.7986 3.94584 15.3708 3.51797 15.3708 2.99503Z" />
                  <path d="M12.0434 17.0983V15.3552C12.0434 15.1808 11.9007 15.0382 11.7264 15.0382C11.5521 15.0382 11.4095 15.1808 11.4095 15.3552V17.0983C11.4095 17.7956 10.839 18.366 10.1418 18.366H1.58465C1.06172 18.366 0.633861 17.9382 0.633861 17.4152V7.19409C0.633861 7.13071 0.665554 7.06732 0.697246 7.01978C0.72894 6.97224 0.808172 6.95639 0.871558 6.95639H3.01084C3.8824 6.95639 4.59549 6.24329 4.59549 5.37172V3.23241C4.59549 3.16902 4.62718 3.10564 4.65887 3.0581C4.70641 3.01056 4.7698 2.99471 4.83319 2.99471H10.4587C10.9816 2.99471 11.4095 3.42257 11.4095 3.94551V6.79792C11.4095 6.97224 11.5521 7.11486 11.7264 7.11486C11.9007 7.11486 12.0434 6.97224 12.0434 6.79792V3.94551C12.0434 3.07394 11.3303 2.36084 10.4587 2.36084H4.83319C4.62718 2.36084 4.42118 2.44007 4.26271 2.56685C4.24687 2.58269 0.221851 6.60776 0.206005 6.62361C0.0792324 6.78208 0 6.98809 0 7.19409V17.4152C0 18.2868 0.713093 18.9999 1.58465 18.9999H10.1259C11.1876 18.9999 12.0434 18.1442 12.0434 17.0983ZM3.01084 6.32252H1.39449L3.96163 3.75535V5.37172C3.96163 5.89466 3.53377 6.32252 3.01084 6.32252Z" />
                  <path d="M12.9164 15.4979C12.9956 15.5296 13.0748 15.5455 13.154 15.5455C13.3125 15.5455 13.4868 15.4821 13.5978 15.3553L15.848 13.1051C16.1015 12.8515 16.1015 12.4554 15.848 12.2018L13.6136 9.96742C13.4393 9.7931 13.154 9.72972 12.9164 9.8248C12.6787 9.93572 12.5202 10.1576 12.5202 10.4111V10.7598H7.29084C7.11653 10.7598 6.97391 10.9024 6.97391 11.0767V11.7423L4.7237 9.49202L6.97391 7.24178V7.90734C6.97391 8.08166 7.11653 8.22428 7.29084 8.22428H12.8371C13.0114 8.22428 13.154 8.08166 13.154 7.90734C13.154 7.73303 13.0114 7.59041 12.8371 7.59041H7.60777V7.24178C7.60777 6.98823 7.4493 6.75053 7.21161 6.65545C6.97391 6.56037 6.70452 6.60791 6.51436 6.79807L4.28 9.04831C4.15323 9.17508 4.08984 9.33355 4.08984 9.49202C4.08984 9.65048 4.15323 9.8248 4.28 9.93572L6.53021 12.186C6.70452 12.3603 6.98976 12.4237 7.22745 12.3286C7.46515 12.2335 7.62362 11.9958 7.62362 11.7423V11.3936H12.853C13.0273 11.3936 13.1699 11.251 13.1699 11.0767V10.4111L15.4201 12.6614L13.154 14.9116V14.246C13.154 14.0717 13.0114 13.9291 12.8371 13.9291H7.29084C7.11653 13.9291 6.97391 14.0717 6.97391 14.246C6.97391 14.4203 7.11653 14.563 7.29084 14.563H12.5202V14.9116C12.5202 15.1651 12.6787 15.387 12.9164 15.4979Z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 4v16" />
                  <path d="M18 4v16" />
                  <path d="M4 8h4" />
                  <path d="M16 16h4" />
                  <path d="M10 12h4" />
                </svg>
              )}
              {rulesButtonLabel}
            </Link>
          )}
          {addTransactionDisabled ? (
            <button
              type="button"
              className="transaction-primary-button"
              disabled
              title={addTransactionDisabledReason || "Adding transactions is unavailable"}
              style={{ opacity: 0.5, cursor: "not-allowed" }}
            >
              <span>+</span>
              Add Transaction
            </button>
          ) : (
            <Link href={addTransactionTargetHref} className="transaction-primary-button">
              <span>+</span>
              Add Transaction
            </Link>
          )}
        </div>
      </div>

      {showUpcomingPayments && (
        <AccountantUpcomingPayments
          scope={
            context.kind === "client"
              ? { clientId: context.clientId }
              : context.kind === "entity"
                ? { entityId: context.entityId }
                : context.kind === "property"
                  ? { propertyId: context.propertyId }
                  : filters.client && filters.client !== "all"
                    ? { clientId: filters.client }
                    : {}
          }
          scopeLabel={
            context.kind === "client"
              ? "this client"
              : context.kind === "entity"
                ? "this entity"
                : context.kind === "property"
                  ? "this property"
                  : filters.client && filters.client !== "all"
                    ? "this client"
                    : undefined
          }
          showClient={context.kind === "none" && !(filters.client && filters.client !== "all")}
          addTransactionHref={addTransactionTargetHref}
          onChanged={() => setListVersion((v) => v + 1)}
          refreshKey={listVersion}
        />
      )}
      {paying && (
        <PaySheet
          token={paying.token}
          item={{ ...paying.item, days: daysUntil(paying.item.dueDate) }}
          mode={paying.mode}
          phone={false}
          addTransactionHref={addTransactionTargetHref}
          clientName={paying.item.clientName || undefined}
          onMode={(mode) => setPaying((p) => (p ? { ...p, mode } : p))}
          onClose={() => setPaying(null)}
          onDone={(text) => {
            setPaying(null);
            setPayToast(text);
            setListVersion((v) => v + 1);
          }}
        />
      )}
      {payToast && (
        <div className="upd-toast" role="status">
          {payToast}
        </div>
      )}
      <div className="transaction-tabs">
        <button
          type="button"
          className={`transaction-tab-btn ${activeTab === "reviewed" ? "is-active" : ""}`}
          onClick={() => {
            setActiveTab("reviewed");
            setCurrentPage(1);
          }}
        >
          Transactions <span className="transaction-tab-badge">{reviewedCount}</span>
        </button>
        <button
          type="button"
          className={`transaction-tab-btn ${activeTab === "unreviewed" ? "is-active" : ""}`}
          onClick={() => {
            setActiveTab("unreviewed");
            setCurrentPage(1);
          }}
        >
          To Be Reviewed <span className="transaction-tab-badge">{unreviewedCount}</span>
        </button>

        {/* Which level of a part-private bill the grid lists.
            Bills is what a person reads — one row per bill, expandable.
            Tax lines is what the tax figures are made of, so it reconciles
            against a BAS. Every filter works in both; the difference is only
            which rows the same filters are applied to. */}
        {/* <div className="transaction-grain-switch" role="group" aria-label="Row detail">
          <button
            type="button"
            className={`transaction-grain-btn ${grain === "top" ? "is-active" : ""}`}
            aria-pressed={grain === "top"}
            onClick={() => setGrain("top")}
            title="One row per bill. Part-private bills can be expanded to show both slices."
          >
            Bills
          </button>
          <button
            type="button"
            className={`transaction-grain-btn ${grain === "leaf" ? "is-active" : ""}`}
            aria-pressed={grain === "leaf"}
            onClick={() => setGrain("leaf")}
            title="The rows GST and the P&L are summed from — a part-private bill appears as its business and personal slices."
          >
            Tax lines
          </button>
        </div> */}
      </div>

      {grain === "leaf" && (
        <p className="transaction-grain-note">
          Showing tax lines: a part-private bill appears as its business and personal slices
          rather than as one row, so the amounts here are what GST and the P&amp;L are
          calculated from.
        </p>
      )}

      <Filters
        context={context}
        filters={filters}
        options={filterOptions}
        onChange={updateFilter}
        onReset={() => {
          setFilters(defaultTransactionFilters);
          setSearchDraft("");
        }}
        activeCount={activeFilterCount}
        sortBy={encodeSort(sort)}
        onChangeSort={(value) => setSort(decodeSort(value, sort))}
        searchDraft={searchDraft}
        onChangeSearchDraft={setSearchDraft}
      />

      {isLoading ? (
        <TransactionLoadingSkeleton
          scope={contextKind === "property" ? "property" : "transaction"}
        />
      ) : errorMessage ? (
        <div className="transactions-showing-copy">{errorMessage}</div>
      ) : totalCount === 0 ? (
        activeTab === "unreviewed" ? (
          <div className="awaiting-review-empty-state">
            <div className="awaiting-review-empty-state-icon">
              <svg
                viewBox="0 0 24 24"
                width="28"
                height="28"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                <polyline points="22 4 12 14.01 9 11.01" />
              </svg>
            </div>
            <h3>All Caught Up!</h3>
            <p>
              {activeFilterCount === 0
                ? "There are no transactions currently awaiting review."
                : "No transactions awaiting review match the active filters."}
            </p>
            {activeFilterCount > 0 ? (
              <button
                type="button"
                className="transaction-filter-reset"
                style={{ marginTop: '16px' }}
                onClick={() => {
                  setFilters(defaultTransactionFilters);
                  setSearchDraft("");
                }}
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : (
          <div className="transactions-empty-state">
            <strong>
              {activeFilterCount === 0
                ? "No transactions yet."
                : "No transactions match these filters."}
            </strong>
            {activeFilterCount > 0 ? (
              <button
                type="button"
                className="transaction-filter-reset"
                onClick={() => {
                  setFilters(defaultTransactionFilters);
                  setSearchDraft("");
                }}
              >
                Clear filters
              </button>
            ) : null}
          </div>
        )
      ) : (
        <>
          <div className="transactions-showing-copy">
            Showing{" "}
            <strong>
              {(activePage - 1) * numericPageSize + 1}&ndash;
              {Math.min(activePage * numericPageSize, totalItems)}
            </strong>{" "}
            of <strong>{totalItems}</strong> transactions{" "}
            {activeTab === "unreviewed" ? "awaiting review" : ""}
          </div>
          {exportError ? (
            <div className="transaction-filter-error" role="alert">
              {exportError}
            </div>
          ) : null}
          {selectionEnabled && selectedRows.size > 0 ? (
            <div
              className="transactions-selection-bar"
              role="toolbar"
              aria-label="Selected transactions"
            >
              <div className="transactions-selection-info">
                <svg
                  className="transactions-selection-check-icon"
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span className="transactions-selection-count">
                  {selectedRows.size} transaction{selectedRows.size === 1 ? "" : "s"} selected
                  <span className="transactions-selection-sep">·</span>
                  Total:{" "}
                  <strong className="transactions-selection-total">
                    {formatTransactionCurrency(selectedTotal, selectedSign ?? true)}
                  </strong>
                </span>
              </div>
              <div className="transactions-selection-actions">
                <button
                  type="button"
                  className="transactions-selection-clear-btn"
                  onClick={clearSelection}
                >
                  Clear selection
                </button>
                <button
                  type="button"
                  className="transactions-selection-export-btn"
                  onClick={exportSelectedTransactions}
                >
                  Export selected
                </button>
              </div>
            </div>
          ) : null}
          {activeTab === "unreviewed" ? (
            <AwaitingReviewTable
              rows={
                contextKind === "property"
                  ? (displayedPropertyRows as unknown as CorePropertyTransactionRow[]).map(propertyRowToDisplayRow)
                  : displayedRows
              }
              scope={tableScope}
              contextKind={contextKind}
              onView={(row) => {
                const reviewHref = appendUrlParam(
                  addTransactionTargetHref,
                  "prefillTransactionId",
                  row.id,
                );
                router.push(reviewHref);
              }}
              disabled={addTransactionDisabled}
              disabledReason={addTransactionDisabledReason}
              selection={selection}
            />
          ) : contextKind === "property" ? (
            <PropertyTransactionTable
              rows={displayedPropertyRows}
              sortHandlers={sortHandlers}
              onView={(row) => openTransactionDetail(row, "view")}
              onEdit={(row) => openTransactionDetail(row, "edit")}
              onDelete={(row) => deleteTransaction(row)}
              onMarkPaid={showUpcomingPayments ? openMarkPaid : undefined}
              disabled={addTransactionDisabled}
              disabledReason={addTransactionDisabledReason}
              expandedRowIds={grain === "top" ? expandedRowIds : undefined}
              rowChildren={grain === "top" ? rowChildren : undefined}
              onToggleExpand={grain === "top" ? toggleRowExpanded : undefined}
              firstYearDepreciation={firstYearDepreciation}
            />
          ) : (
            <TransactionTable
              rows={displayedRows}
              sortHandlers={sortHandlers}
              scope={tableScope}
              showClientShare={showClientShare}
              onView={(row) => openTransactionDetail(row, "view")}
              onEdit={(row) => openTransactionDetail(row, "edit")}
              onDelete={(row) => deleteTransaction(row)}
              onMarkPaid={showUpcomingPayments ? openMarkPaid : undefined}
              disabled={addTransactionDisabled}
              disabledReason={addTransactionDisabledReason}
              // Expansion belongs to the Bills view only. In Tax lines the
              // slices are already the rows, so there is nothing to reveal —
              // passing no handler also drops the disclosure column entirely.
              expandedRowIds={grain === "top" ? expandedRowIds : undefined}
              rowChildren={grain === "top" ? rowChildren : undefined}
              onToggleExpand={grain === "top" ? toggleRowExpanded : undefined}
              selection={selection}
              firstYearDepreciation={firstYearDepreciation}
            />
          )}
          {totalItems > 0 && (
            <footer className="premium-pagination-container">
              {/* Left Section: Items per page and page range details */}
              <div className="premium-pagination-left">
                <span className="premium-pagination-label">Items per page</span>
                <div className="premium-pagination-select-wrapper">
                  <select
                    className="premium-pagination-select"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(e.target.value);
                      setCurrentPage(1);
                    }}
                  >
                    {/* No "All": the page size is a SQL LIMIT now, and the
                        API caps it at 200. */}
                    <option value="10">10</option>
                    <option value="20">20</option>
                    <option value="50">50</option>
                    <option value="100">100</option>
                    <option value="200">200</option>
                  </select>
                </div>
                <span className="premium-pagination-info">
                  {`${(activePage - 1) * numericPageSize + 1}–${Math.min(activePage * numericPageSize, totalItems)} of ${totalItems} items`}
                </span>
              </div>

              {/* Right Section: First, Previous, Page Input, Next, Last */}
              <div className="premium-pagination-right">
                {/* First Page */}
                <button
                  type="button"
                  className="premium-pagination-btn premium-pagination-icon-btn"
                  title="First Page"
                  onClick={() => setCurrentPage(1)}
                  disabled={activePage === 1}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: '14px', height: '14px' }}>
                    <line x1="5" y1="5" x2="5" y2="19" />
                    <polyline points="19 5 12 12 19 19" />
                  </svg>
                </button>

                {/* Previous Page */}
                <button
                  type="button"
                  className="premium-pagination-btn"
                  onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                  disabled={activePage === 1}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: '14px', height: '14px' }}>
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                  <span className="premium-pagination-btn-text">Previous</span>
                </button>

                {/* Page Selector Input Box */}
                <div className="premium-pagination-page-input-wrapper">
                  <input
                    type="number"
                    className="premium-pagination-page-input"
                    value={pageInputValue}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value === "") {
                        setPageInputValue("");
                        return;
                      }
                      if (/^[1-9]\d*$/.test(value)) {
                        const pageNum = Number(value);
                        if (pageNum <= totalPages) {
                          setPageInputValue(value);
                        }
                      }
                    }}
                    onBlur={() => {
                      const pageNum = Number(pageInputValue);
                      if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= totalPages) {
                        setCurrentPage(pageNum);
                      } else {
                        setPageInputValue(String(activePage));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (["e", "E", "-", "+", "."].includes(e.key)) {
                        e.preventDefault();
                        return;
                      }
                      if (e.key === "Enter") {
                        const pageNum = Number(pageInputValue);
                        if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= totalPages) {
                          setCurrentPage(pageNum);
                          e.currentTarget.blur();
                        } else {
                          setPageInputValue(String(activePage));
                          e.currentTarget.blur();
                        }
                      }
                    }}
                    onPaste={(e) => {
                      const pastedData = e.clipboardData.getData("text");
                      if (!/^[1-9]\d*$/.test(pastedData) || Number(pastedData) > totalPages) {
                        e.preventDefault();
                      }
                    }}
                    min={1}
                    max={totalPages}
                  />
                  <span className="premium-pagination-label">of {totalPages}</span>
                </div>

                {/* Next Page */}
                <button
                  type="button"
                  className="premium-pagination-btn"
                  onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                  disabled={activePage === totalPages}
                >
                  <span className="premium-pagination-btn-text">Next</span>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: '14px', height: '14px' }}>
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>

                {/* Last Page */}
                <button
                  type="button"
                  className="premium-pagination-btn premium-pagination-icon-btn"
                  title="Last Page"
                  onClick={() => setCurrentPage(totalPages)}
                  disabled={activePage === totalPages}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: '14px', height: '14px' }}>
                    <line x1="19" y1="5" x2="19" y2="19" />
                    <polyline points="5 5 12 12 5 19" />
                  </svg>
                </button>
              </div>
            </footer>
          )}
        </>
      )}
      {selectedTransaction ? (
        <TransactionDetailController
          // Keyed so every open starts from fresh state, as the old inline
          // handlers did by resetting on open and on close.
          key={selectedTransaction.id}
          transactionId={selectedTransaction.id}
          initialRow={selectedTransaction}
          initialMode={detailMode}
          // The reviewer surfaces are where a deferred extraction is meant to
          // run — opening the transaction to review it is the trigger.
          runDeferredExtraction
          onClose={() => setSelectedTransaction(null)}
          onChanged={(change, detail) => {
            if (change === "deleted") {
              removeDeletedTransaction(selectedTransaction.id);
            } else if (detail) {
              applyUpdatedTransaction(detail);
            }
          }}
          disabled={addTransactionDisabled}
          disabledReason={addTransactionDisabledReason}
          canReview={canReview}
        />
      ) : null}
      {transactionToDelete && (
        <ConfirmationDialog
          title="Delete Transaction"
          message="Are you sure you want to delete this transaction? This action is permanent and cannot be undone."
          confirmLabel="Yes, Delete"
          cancelLabel="No, Keep Transaction"
          onConfirm={() => {
            const row = transactionToDelete;
            setTransactionToDelete(null);
            performDeleteTransaction(row);
          }}
          onCancel={() => setTransactionToDelete(null)}
          isDanger={true}
        />
      )}
    </section>
  );
}

function BulkImportModal({
  entities,
  properties,
  defaultEntityId,
  defaultPropertyId,
  onEntityChange,
  onClose,
  onImport,
}: {
  entities: EntityOption[];
  properties: PropertyOption[];
  defaultEntityId: string;
  defaultPropertyId: string;
  onEntityChange: (id: string) => void;
  onClose: () => void;
  onImport: (params: {
    entityId: string;
    propertyId: string;
    rows: BulkImportRow[];
  }) => Promise<void>;
}) {
  const [entity, setEntity] = useState(defaultEntityId);
  const [property, setProperty] = useState(defaultPropertyId);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<BulkImportRow[]>([]);
  const [error, setError] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const canImport = Boolean(entity && property && rows.length > 0 && !isImporting);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseCsv(text);
    if (parsed.length === 0) {
      setError("We could not find any rows in that CSV.");
      setRows([]);
      setFileName("");
      return;
    }
    setRows(parsed);
    setFileName(file.name);
    setError("");
  }

  function downloadSampleCsv() {
    const template = [
      "type,category,subcategory,invoice_date,gross_amount,gst_amount,mode_of_transaction,description,internal_remarks,is_asset_purchase,asset_class,effective_life_years,split_properties,split_amounts,split_percentages",
      "expense,Repairs & Maintenance,Plumbing,2026-03-02,850,85,bank_transfer,Emergency plumbing repair,Approved by client,false,,,,,",
      "revenue,Rental Income,Monthly Rent,2026-03-05,3200,0,bank_transfer,March rental payment,,false,,,,,",
      "expense,Utilities,Electricity,2026-03-10,500,50,bank_transfer,Shared electricity bill,,false,,,Sunset Villa|Ocean View,300|200,",
      "personal,Personal,General,2026-03-12,120,0,bank_transfer,Private groceries,,false,,,,,",
      "cost_base,Stamp duty,General,2026-03-15,18500,0,bank_transfer,Transfer duty on purchase,,false,,,,,",
    ].join("\n");
    const blob = new Blob([template], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "transactions-sample.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport() {
    if (!canImport) return;
    setIsImporting(true);
    try {
      await onImport({ entityId: entity, propertyId: property, rows });
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <div className="transaction-modal-layer">
      <button
        type="button"
        className="transaction-modal-backdrop"
        aria-label="Close bulk import"
        onClick={onClose}
      />
      <section className="transaction-modal transaction-bulk-modal">
        <header className="transaction-modal-header">
          <div>
            <h2>Bulk Import from CSV</h2>
            <p>Upload multiple transactions at once</p>
          </div>
          <button type="button" aria-label="Close bulk import" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="transaction-modal-body">
          <h3>Entity & Property</h3>
          <div className="transaction-two-grid">
            <StaticSelect
              label="Entity Name"
              required
              value={entity}
              options={[
                { label: "Select Entity", value: "" },
                ...entities.map((item) => ({ label: pickerLabel(item), value: item.id })),
              ]}
              onChange={(value) => {
                setEntity(value);
                setProperty("");
                onEntityChange(value);
              }}
            />
            <StaticSelect
              label="Property Name"
              required
              value={property}
              options={[
                { label: "Select Property", value: "" },
                ...properties.map((item) => ({ label: pickerLabel(item), value: item.id })),
              ]}
              onChange={setProperty}
            />
          </div>

          <div className="csv-template-card">
            <div>
              <strong>Download Sample CSV Template</strong>
              <span>Use this template to format your transaction data</span>
            </div>
            <button type="button" onClick={downloadSampleCsv}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3v12" />
                <path d="m7 10 5 5 5-5" />
                <path d="M5 21h14" />
              </svg>
              Download
            </button>
          </div>

          <div>
            <span className="transaction-field-label">
              Upload CSV File<em>*</em>
            </span>
            <label className={`csv-dropzone${fileName ? " has-file" : ""}`}>
              <span className="csv-dropzone-icon">
                <UploadIcon />
              </span>
              <strong>{fileName || "Drop CSV file here or click to browse"}</strong>
              <small>Only .csv files are supported</small>
              <input type="file" accept=".csv,text/csv" onChange={handleFileChange} />
            </label>
            {rows.length > 0 ? (
              <span className="csv-import-count">
                {rows.length} row{rows.length === 1 ? "" : "s"} ready to import
              </span>
            ) : null}
            {error ? (
              <div className="transaction-detail-error" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                </svg>
                <span>{error}</span>
              </div>
            ) : null}
          </div>
        </div>

        <footer className="transaction-modal-footer">
          <button type="button" className="transaction-cancel-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="transaction-save-button"
            disabled={!canImport}
            onClick={handleImport}
          >
            {isImporting ? "Importing…" : "Import Transactions"}
          </button>
        </footer>
      </section>
    </div>
  );
}

function EditPencilIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </svg>
  );
}

type ClientOption = { id: string; name: string };
type EntityOption = { id: string; name: string; createdFor?: string; enabled?: boolean };
type PropertyOption = { id: string; name: string; enabled?: boolean };

// Disabled entities/properties stay visible in pickers (so editors understand
// why a record can't be used) but are labelled; the backend rejects writes on
// them with a 409 either way.
function pickerLabel(item: { name: string; enabled?: boolean }) {
  return item.enabled === false ? `${item.name} (inactive)` : item.name;
}

const MODE_OF_TRANSACTION_OPTIONS: SelectOption[] = [
  { label: "Select mode of transaction", value: "" },
  { label: "Cash", value: "cash" },
  { label: "Bank Transfer", value: "bank_transfer" },
  { label: "Credit Card", value: "credit_card" },
  { label: "Cheque", value: "cheque" },
  { label: "Direct Debit", value: "direct_debit" },
  { label: "Other", value: "other" },
];

let splitRowCounter = 0;
function makeSplitRowId() {
  splitRowCounter += 1;
  return `split-${splitRowCounter}`;
}

type SplitRowState = { id: string; propertyId: string; amount: string };
type BulkImportRow = Record<string, string>;

function parseMoneyValue(value: string) {
  const cleaned = String(value || "").replace(/[$,\s]/g, "");
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBooleanValue(value: string) {
  return ["true", "yes", "y", "1"].includes(String(value || "").trim().toLowerCase());
}

function normalizeCsvLookup(value: string) {
  return String(value || "").trim().toLowerCase();
}

function normalizeCsvLooseLookup(value: string) {
  return normalizeCsvLookup(value)
    .replace(/&/g, "and")
    .replace(/\band\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function getCsvLookupTokens(value: string) {
  return normalizeCsvLookup(value)
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token && token !== "and")
    .map((token) => token.replace(/s$/, ""));
}

function namesMatchCsvLookup(candidate: string, expected: string) {
  const candidateExact = normalizeCsvLookup(candidate);
  const expectedExact = normalizeCsvLookup(expected);
  const candidateLoose = normalizeCsvLooseLookup(candidate);
  const expectedLoose = normalizeCsvLooseLookup(expected);
  const candidateSingularLoose = candidateLoose.replace(/s/g, "");
  const expectedSingularLoose = expectedLoose.replace(/s/g, "");
  const candidateTokens = getCsvLookupTokens(candidate);
  const expectedTokens = getCsvLookupTokens(expected);
  const expectedTokensMatch =
    expectedTokens.length > 0 &&
    expectedTokens.every((token) => candidateTokens.includes(token));
  const candidateTokensMatch =
    candidateTokens.length > 0 &&
    candidateTokens.every((token) => expectedTokens.includes(token));

  return (
    candidateExact === expectedExact ||
    candidateLoose === expectedLoose ||
    candidateSingularLoose === expectedSingularLoose ||
    expectedTokensMatch ||
    candidateTokensMatch ||
    (!!expectedLoose &&
      (candidateLoose.includes(expectedLoose) ||
        expectedLoose.includes(candidateLoose)))
  );
}

function parseDelimitedCsvValue(value: string) {
  return String(value || "")
    .split(/[|;]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function resolvePropertyLookup(value: string, options: PropertyOption[]) {
  const normalized = normalizeCsvLookup(value);
  if (!normalized) return "";
  return (
    options.find(
      (property) =>
        normalizeCsvLookup(property.id) === normalized ||
        normalizeCsvLookup(property.name) === normalized,
    )?.id || ""
  );
}

function TransactionFeedbackModal({
  tone,
  title,
  message,
  onClose,
}: {
  tone: TransactionFeedbackTone;
  title: string;
  message: string;
  onClose: () => void;
}) {
  return (
    <div className="transaction-feedback-layer" role="dialog" aria-modal="true">
      <button
        type="button"
        className="transaction-feedback-backdrop"
        aria-label="Close message"
        onClick={onClose}
      />
      <section className={`transaction-feedback-card is-${tone}`}>
        <div className="transaction-feedback-icon" aria-hidden="true">
          {tone === "success" ? (
            <svg viewBox="0 0 24 24">
              <path d="M5 12l4 4 10-10" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24">
              <path d="M12 8v5" />
              <path d="M12 17h.01" />
              <path d="M10.3 4.3 2.8 17.2A2 2 0 0 0 4.5 20h15a2 2 0 0 0 1.7-2.8L13.7 4.3a2 2 0 0 0-3.4 0z" />
            </svg>
          )}
        </div>
        <h1>{title}</h1>
        <p>{message}</p>
        <button type="button" className="transaction-primary-button" onClick={onClose}>
          Continue
        </button>
      </section>
    </div>
  );
}

function EntityPropertyHeaderCard({
  entities,
  properties,
  activeEntityId,
  activePropertyId,
  isEditingEntity,
  isEditingProperty,
  isPropertyRequired,
  isEntityLockable,
  isPropertyLockable,
  onSelectEntity,
  onSelectProperty,
  onEditEntity,
  onEditProperty,
  disabled = false,
}: {
  entities: EntityOption[];
  properties: PropertyOption[];
  activeEntityId: string;
  activePropertyId: string;
  isEditingEntity: boolean;
  isEditingProperty: boolean;
  isPropertyRequired: boolean;
  isEntityLockable: boolean;
  isPropertyLockable: boolean;
  onSelectEntity: (id: string) => void;
  onSelectProperty: (id: string) => void;
  onEditEntity: () => void;
  onEditProperty: () => void;
  disabled?: boolean;
}) {
  const entityName =
    entities.find((e) => e.id === activeEntityId)?.name || "Not selected";
  const propertyName =
    properties.find((p) => p.id === activePropertyId)?.name || "Not selected";

  return (
    <section className="transaction-entity-header">
      <div className="transaction-entity-row">
        <div className="transaction-entity-col">
          {isEditingEntity ? (
            <StaticSelect
              label="Entity Name"
              required
              value={activeEntityId}
              options={[
                { label: "Select Entity", value: "" },
                ...entities.map((e) => ({ label: pickerLabel(e), value: e.id })),
              ]}
              onChange={onSelectEntity}
              disabled={disabled}
            />
          ) : (
            <span>
              <small>Entity Name</small>
              <b>{entityName}</b>
            </span>
          )}
        </div>
        {!isEditingEntity && isEntityLockable && (
          <button type="button" className="transaction-entity-edit-btn" aria-label="Edit entity" onClick={onEditEntity} disabled={disabled}>
            <EditPencilIcon />
          </button>
        )}
      </div>

      <div className="transaction-entity-row">
        <div className="transaction-entity-col">
          {isEditingProperty ? (
            <StaticSelect
              label="Property Name"
              required={isPropertyRequired}
              value={activePropertyId}
              options={[
                { label: "Select Property", value: "" },
                ...properties.map((p) => ({ label: pickerLabel(p), value: p.id })),
              ]}
              onChange={onSelectProperty}
              disabled={disabled}
            />
          ) : (
            <span>
              <small>Property Name</small>
              <b>{propertyName}</b>
            </span>
          )}
        </div>
        {!isEditingProperty && isPropertyLockable && (
          <button
            type="button"
            className="transaction-entity-edit-btn"
            aria-label="Edit property"
            onClick={onEditProperty}
            disabled={disabled}
          >
            <EditPencilIcon />
          </button>
        )}
      </div>
    </section>
  );
}

function findPrefillTransaction(id: string) {
  let matchedTx = DUMMY_TRANSACTIONS.find((r) => r.id === id);
  if (!matchedTx) {
    const matchedProp = DUMMY_PROPERTY_TRANSACTIONS.find(
      (r) => r.transactionId === id || String(r.splitId) === id
    );
    if (matchedProp) {
      matchedTx = {
        id: matchedProp.transactionId,
        type: matchedProp.transactionType,
        categoryId: matchedProp.categoryId,
        categoryName: matchedProp.categoryName,
        subcategoryId: matchedProp.subcategoryId,
        subcategoryName: matchedProp.subcategoryName,
        invoiceDate: matchedProp.invoiceDate,
        grossAmount: matchedProp.transactionGrossAmount,
        gstAmount: matchedProp.transactionGstAmount,
        description: matchedProp.description,
        isAssetPurchase: matchedProp.isAssetPurchase,
        ruleId: matchedProp.ruleId,
        clientId: "client-1",
        clientName: "Skipper90217220",
        entityId: matchedProp.reviewStatus === "unreviewed" ? "entity-1" : "",
        entityName: "Sneha Bansal",
        propertyIds: ["prop-1"],
        propertyNames: ["Sunset Villa"],
      } as any;
    }
  }
  return matchedTx;
}

export function AddTransactionView({
  clientId,
  entityId,
  requireClientSelection = false,
  backHref = "/dashboard/accountant/transactions",
  backLabel = "Back",
}: {
  clientId?: string;
  entityId?: string;
  requireClientSelection?: boolean;
  backHref?: string;
  backLabel?: string;
}) {
  const router = useRouter();
  // resolvedTheme, not theme: with the "system" setting `theme` is the literal
  // string "system", so a dark OS read as light here.
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const isDark = mounted && resolvedTheme === "dark";

  const [effectiveBackHref, setEffectiveBackHref] = useState(backHref);

  const [token, setToken] = useState<string | null>(null);
  const [tokenLoaded, setTokenLoaded] = useState(false);

  const [type, setType] = useState<CoreTransactionType | "">("");
  const [categories, setCategories] = useState<CoreTransactionCategory[]>([]);
  const [subcategories, setSubcategories] = useState<CoreTransactionSubcategory[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [balanceSheetDirection, setBalanceSheetDirection] = useState<BalanceSheetDirection>("increase");
  const [contraDirection, setContraDirection] = useState<ContraDirection | "">("");
  const [chartOfAccountId, setChartOfAccountId] = useState<number | null>(null);
  const [subcategoryId, setSubcategoryId] = useState<number | null>(null);

  // When a document extraction matches a rule, the rule's category/subcategory
  // are stashed here so the async category→subcategory load effects can apply
  // them once their option lists arrive (instead of resetting to the default).
  const pendingRuleRef = useRef<{ categoryId: number; subcategoryId: number } | null>(null);

  // The id of the rule that matched the current extraction, stamped onto the
  // transaction at create time so the listing shows which rule was applied.
  // Lives from extraction → submit; cleared when the extraction is discarded.
  const appliedRuleIdRef = useRef<number | null>(null);

  const [clients, setClients] = useState<ClientOption[]>([]);
  const [activeClientId, setActiveClientId] = useState<string>(clientId ?? "");
  const [entities, setEntities] = useState<EntityOption[]>([]);
  const [entitiesLoaded, setEntitiesLoaded] = useState(false);
  const [activeEntityId, setActiveEntityId] = useState<string>(entityId ?? "");
  const [isEditingEntity, setIsEditingEntity] = useState<boolean>(!entityId);

  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [propertiesLoaded, setPropertiesLoaded] = useState(false);
  const [defaultPropertyId, setDefaultPropertyId] = useState("");
  const [propertyId, setPropertyId] = useState<string>("");
  const propertyIdRef = useRef(propertyId);
  useEffect(() => {
    propertyIdRef.current = propertyId;
  }, [propertyId]);
  const [isEditingProperty, setIsEditingProperty] = useState<boolean>(true);

  const [isReviewing, setIsReviewing] = useState(false);
  const isPrefillingRef = useRef(false);

  const [invoiceDate, setInvoiceDate] = useState("");
  const [invoiceDateTouched, setInvoiceDateTouched] = useState(false);
  const [grossAmount, setGrossAmount] = useState("");
  const [grossAmountTouched, setGrossAmountTouched] = useState(false);

  const [showGstBreakdown, setShowGstBreakdown] = useState(false);
  const [gstAmount, setGstAmount] = useState("");

  const [isRegularPayment, setIsRegularPayment] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [dueDateTouched, setDueDateTouched] = useState(false);
  const [alertName, setAlertName] = useState("");
  const [userEditedAlertName, setUserEditedAlertName] = useState(false);

  const [isSplit, setIsSplit] = useState(false);
  const [splitRows, setSplitRows] = useState<SplitRowState[]>(() => [
    { id: makeSplitRowId(), propertyId: "", amount: "" },
  ]);

  const [modeOfTransaction, setModeOfTransaction] = useState<string>("bank_transfer");

  const [description, setDescription] = useState("");
  const [internalRemarks, setInternalRemarks] = useState("");

  // One draft rather than five loose fields. The old shape kept the asset's
  // class, name, life and method in separate `temp*` variables that were copied
  // into four more on submit, and the copy dropped the method whenever the name
  // was empty — so an asset could be saved with no method to depreciate on.
  const [assetDraft, setAssetDraft] = useState<AssetDraft | null>(null);
  const isAssetPurchase = assetDraft !== null;

  // `isPersonal` is a partial private-use split on a business expense. A wholly
  // personal transaction is its own type, so it no longer rides on this flag.
  const [isPersonal, setIsPersonal] = useState(false);
  const [personalAllocationType, setPersonalAllocationType] = useState<"percentage" | "amount">("percentage");
  const [personalValue, setPersonalValue] = useState("20");

  const [assetBuilderOpen, setAssetBuilderOpen] = useState(false);
  const [assetInitialClass, setAssetInitialClass] = useState<CoreAssetClass | null>(null);
  const [assetCategoryError, setAssetCategoryError] = useState("");

  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [isMarked, setIsMarked] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: TransactionFeedbackTone;
    title: string;
    message: string;
  } | null>(null);
  const [prefilled, setPrefilled] = useState<Set<string>>(new Set());
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [uploadedFilename, setUploadedFilename] = useState<string | null>(null);

  // Filing an emailed document (?inboxDocumentId=): the document and its client
  // are fixed, extraction waits for the entity (the prompt is anchored to the
  // entity's name), and saving creates the transaction then approves it. The
  // create is what moves the document out of the inbox, server-side.
  const [inboxDoc, setInboxDoc] = useState<CoreInboxDocument | null>(null);
  const [inboxError, setInboxError] = useState("");
  const inboxExtractedRef = useRef("");

  // Resolve the bearer token once on mount.
  useEffect(() => {
    let cancelled = false;
    async function resolve() {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        if (cancelled) return;
        setToken(session ? session.getIdToken().getJwtToken() : null);
      } finally {
        if (!cancelled) setTokenLoaded(true);
      }
    }
    resolve();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const returnToParam = new URLSearchParams(window.location.search).get("returnTo");
    setEffectiveBackHref(
      isSafeInternalHref(returnToParam) ? returnToParam || backHref : backHref,
    );

    const propertyIdParam = new URLSearchParams(window.location.search).get(
      "propertyId",
    );
    if (propertyIdParam) {
      setDefaultPropertyId(propertyIdParam);
      setPropertyId(propertyIdParam);
      setIsEditingProperty(false);
    }
  }, [backHref]);

  useEffect(() => {
    if (!tokenLoaded || !token) return;

    const prefillId = new URLSearchParams(window.location.search).get("prefillTransactionId");
    if (!prefillId) return;

    let cancelled = false;
    isPrefillingRef.current = true;
    setIsReviewing(true);

    async function loadPrefill() {
      // 1. Try to find the transaction in dummy rows first
      let matchedTx: any = DUMMY_TRANSACTIONS.find((r) => r.id === prefillId);
      if (!matchedTx) {
        const matchedProp = DUMMY_PROPERTY_TRANSACTIONS.find(
          (r) => r.transactionId === prefillId || String(r.splitId) === prefillId
        );
        if (matchedProp) {
          matchedTx = {
            id: matchedProp.transactionId,
            type: matchedProp.transactionType,
            categoryId: matchedProp.categoryId,
            subcategoryId: matchedProp.subcategoryId,
            invoiceDate: matchedProp.invoiceDate,
            grossAmount: matchedProp.transactionGrossAmount,
            gstAmount: matchedProp.transactionGstAmount,
            description: matchedProp.description,
            isAssetPurchase: matchedProp.isAssetPurchase,
            ruleId: matchedProp.ruleId,
            clientId: "client-1",
            entityId: matchedProp.reviewStatus === "unreviewed" ? "entity-1" : "",
            propertyIds: [],
          };
        }
      }

      // 2. If not found in dummy, try fetching from the database
      if (!matchedTx) {
        try {
          const res = await fetch(`/api/transactions/${encodeURIComponent(prefillId as string)}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            matchedTx = await res.json();
          }
        } catch (e) {
          console.error("Error fetching prefill transaction:", e);
        }
      }

      if (cancelled || !matchedTx) {
        isPrefillingRef.current = false;
        setIsReviewing(false);
        return;
      }

      // Mock document for dummy transactions so that the document preview shows up!
      const docId = matchedTx.documentId || matchedTx.metadata?.document_id || "mock-doc-id-123";
      setDocumentId(docId);
      const fname = matchedTx.metadata?.filename || matchedTx.metadata?.uploaded_filename || "Sunset_Villa_Invoice.pdf";
      setUploadedFilename(fname);

      // 3. Prefill client, entity, property
      if (matchedTx.clientId) {
        setActiveClientId(matchedTx.clientId);
      }
      if (matchedTx.entityId) {
        setActiveEntityId(matchedTx.entityId);
        setIsEditingEntity(false);
      }

      // Property linkage. `transaction` has no property_id column — the schema
      // keeps it in transaction_property_split — so a real transaction fetched
      // from the API carries it under `splits`, never as propertyIds/propertyId.
      // Reading only those two left the property silently unselected on review.
      const prefillSplits: { propertyId: string; splitGrossAmount?: number }[] =
        Array.isArray(matchedTx.splits) && matchedTx.splits.length > 0
          ? matchedTx.splits
          : (matchedTx.propertyIds ?? []).map((pId: string) => ({ propertyId: pId }));

      if (prefillSplits.length > 0) {
        const mainPropertyId = prefillSplits[0].propertyId;
        setPropertyId(mainPropertyId);
        setDefaultPropertyId(mainPropertyId);
        setIsEditingProperty(false);

        if (prefillSplits.length > 1) {
          setIsSplit(true);
          // Use each split's own amount. Re-dividing the gross evenly, as this
          // did before, silently rewrites uneven splits.
          const evenShare = (
            Number(matchedTx.grossAmount || 0) / prefillSplits.length
          ).toFixed(2);
          setSplitRows(
            prefillSplits.map((split) => ({
              id: makeSplitRowId(),
              propertyId: split.propertyId,
              amount:
                split.splitGrossAmount != null
                  ? String(split.splitGrossAmount)
                  : evenShare,
            })),
          );
        }
      } else if (matchedTx.propertyId) {
        setPropertyId(matchedTx.propertyId);
        setDefaultPropertyId(matchedTx.propertyId);
        setIsEditingProperty(false);
      }

      // 4. Prefill text & select states
      if (matchedTx.invoiceDate) {
        setInvoiceDate(matchedTx.invoiceDate.slice(0, 10));
      }
      if (matchedTx.grossAmount != null) {
        setGrossAmount(String(matchedTx.grossAmount));
      }
      if (matchedTx.gstAmount != null && Number(matchedTx.gstAmount) > 0) {
        setShowGstBreakdown(true);
        setGstAmount(String(matchedTx.gstAmount));
      }
      if (matchedTx.description) {
        setDescription(matchedTx.description);
      }
      if (matchedTx.internalRemarks) {
        setInternalRemarks(matchedTx.internalRemarks);
      }
      // A matched transaction only restores an asset when it carries a
      // complete bundle. A partial restore would put the form into a state the
      // builder cannot produce and the API would reject.
      if (
        matchedTx.isAssetPurchase &&
        matchedTx.assetClass &&
        matchedTx.assetItemName &&
        matchedTx.effectiveLifeYears
      ) {
        setAssetDraft({
          assetClass: matchedTx.assetClass,
          assetName: matchedTx.assetItemName,
          effectiveLifeYears: matchedTx.effectiveLifeYears,
          depreciationMethod:
            matchedTx.assetClass === "capital_works" ? "prime_cost" : "diminishing_value",
        });
      }

      // Restore the private-use split. This is the gap that made the old
      // metadata version quietly lossy: the toggle never came back, so
      // reopening a 30%-private expense showed it as fully deductible and
      // re-saving dropped the split without saying so. matchedTx is raw API
      // JSON on the fetch path, so both casings are read.
      const prefillPersonalPct = Number(
        matchedTx.personal_percentage ?? matchedTx.personalPercentage ?? 0,
      );
      if (Number.isFinite(prefillPersonalPct) && prefillPersonalPct > 0) {
        setIsPersonal(true);
        setPersonalAllocationType("percentage");
        setPersonalValue(String(prefillPersonalPct));
      }

      // 5. Prefill category / subcategory cascade
      if (matchedTx.categoryId) {
        pendingRuleRef.current = {
          categoryId: matchedTx.categoryId,
          subcategoryId: matchedTx.subcategoryId || 0,
        };
      }
      if (matchedTx.type) {
        setType(matchedTx.type);
      }

      // 6. Deferred extraction. A "Submit to accountant" placeholder was never
      // read, and opening it to review is the trigger — this screen, not the
      // detail modal, is where reviewing actually happens. Runs last so the
      // extracted values win over the placeholder's zeros. The endpoint is
      // idempotent: an already-extracted document returns its stored data
      // without re-invoking the model.
      if (
        !cancelled &&
        matchedTx.documentS3Key &&
        matchedTx.documentProcessingStatus !== "completed"
      ) {
        try {
          const res = await fetch("/api/documents/extract", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              s3_key: matchedTx.documentS3Key,
              ...(matchedTx.entityId ? { entity_id: matchedTx.entityId } : {}),
            }),
          });
          if (res.ok && !cancelled) {
            const result = (await res.json()) as {
              data?: ExtractedDocumentData;
              matched_rule?: MatchedRule | null;
            };
            handleExtracted(result.data ?? {}, docId, {
              filename: fname,
              jobId: "",
              matchedRule: result.matched_rule ?? null,
            });
          }
        } catch (extractError) {
          // Non-blocking: the form still opens on the placeholder values and
          // the accountant can read the document in the preview pane.
          console.error("Deferred extraction failed on review:", extractError);
        }
      }
    }

    loadPrefill();

    return () => {
      cancelled = true;
    };
  }, [tokenLoaded, token]);

  useEffect(() => {
    if (!tokenLoaded || !token) return;
    const inboxId = new URLSearchParams(window.location.search).get("inboxDocumentId");
    if (!inboxId) return;
    let cancelled = false;
    fetchInboxDocument(inboxId)
      .then((doc) => {
        if (cancelled) return;
        if (doc.status !== "pending") {
          setInboxError(`This emailed document was already ${doc.status}.`);
          return;
        }
        setInboxDoc(doc);
        setDocumentId(doc.id);
        setUploadedFilename(doc.fileName);
        setActiveClientId(doc.clientId);
        setActiveEntityId("");
        setIsEditingEntity(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setInboxError(err instanceof Error ? err.message : "Could not load the emailed document.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tokenLoaded, token]);

  useEffect(() => {
    if (!inboxDoc || !token || !activeEntityId) return;
    if (inboxExtractedRef.current === inboxDoc.id) return;
    inboxExtractedRef.current = inboxDoc.id;
    const doc = inboxDoc;
    (async () => {
      try {
        const res = await fetch("/api/documents/extract", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ s3_key: doc.s3Key, entity_id: activeEntityId }),
        });
        if (!res.ok) return;
        const result = (await res.json()) as {
          data?: ExtractedDocumentData;
          matched_rule?: MatchedRule | null;
        };
        handleExtracted(result.data ?? {}, doc.id, {
          filename: doc.fileName,
          jobId: "",
          matchedRule: result.matched_rule ?? null,
        });
      } catch (extractError) {
        // Non-blocking, as on review: the accountant can read the preview.
        console.error("Extraction of emailed document failed:", extractError);
      }
    })();
    // handleExtracted is re-created every render; the ref makes this run once.
  }, [inboxDoc, token, activeEntityId]);

  useEffect(() => {
    setActiveClientId(clientId ?? "");
  }, [clientId]);

  useEffect(() => {
    setActiveEntityId(entityId ?? "");
    setIsEditingEntity(!entityId);
  }, [entityId]);

  // `type` is now the API type verbatim — there is no separate display union to
  // sync, and no projection of personal/cost_base back onto expense + flags.
  // isPersonal stays meaningful only as a *partial* private-use split on a
  // business expense; a wholly personal transaction is type === "personal".
  function handleTransactionTypeChange(newType: CoreTransactionType) {
    setType(newType);
    setCategoryId(null);
    setSubcategoryId(null);
    setAssetCategoryError("");
    setAssetInitialClass(null);
    if (!allowsAssetPurchase(newType)) {
      setAssetDraft(null);
    }
    if (newType !== "expense") {
      setIsRegularPayment(false);
    }
    // A private-use portion is expense-only. Retyping away from expense clears
    // it rather than leaving a hidden split that the API would 400 on.
    if (!allowsPersonalPortion(newType)) {
      setIsPersonal(false);
    }
    // A contra entry carries no GST — it is a transfer between the entity's own
    // accounts, not a purchase or a sale, and transaction_contra_no_gst_check
    // rejects a non-zero amount. Cleared here rather than validated on submit,
    // so the accountant never types a figure that is going to be refused.
    // Balance Sheet likewise carries no GST (transaction_balance_sheet_no_gst_check).
    if (newType === "contra" || newType === "balance_sheet") {
      setShowGstBreakdown(false);
      setGstAmount("");
    }
  }

  /**
   * A type button was pressed.
   *
   * Pressing Personal Transaction while the contra toggle is on leaves it a
   * contra: the toggle switching itself off because the accountant re-clicked
   * the button it hangs off would be a surprise. Every other type retypes.
   */
  function handleTypeButton(picked: CoreTransactionType) {
    const next = typeAfterPick(picked, type);
    if (next === type) return;
    handleTransactionTypeChange(next);
  }

  /** The contra toggle, offered on Personal Transaction only. */
  function handleContraToggle(checked: boolean) {
    handleTransactionTypeChange(checked ? "contra" : CONTRA_BASE_TYPE);
    if (!checked) setContraDirection("");
  }

  useEffect(() => {
    if (!token || !requireClientSelection) return;
    let cancelled = false;
    async function loadClients() {
      const res = await fetch("/api/users/me/clients?scope=mine", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as { clients?: ClientOption[] };
      if (!cancelled) {
        const loadedClients = data.clients || [];
        setClients(loadedClients);

        const prefillId = new URLSearchParams(window.location.search).get("prefillTransactionId");
        if (prefillId) {
          const matchedTx = findPrefillTransaction(prefillId);
          if (matchedTx) {
            const match = loadedClients.find(
              (c) => c.name.toLowerCase().trim() === matchedTx.clientName?.toLowerCase().trim() || c.id === matchedTx.clientId
            );
            if (match) {
              setActiveClientId(match.id);
            } else if (loadedClients.length > 0) {
              setActiveClientId(loadedClients[0].id);
            }
          }
        }
      }
    }
    loadClients();
    return () => {
      cancelled = true;
    };
  }, [requireClientSelection, token]);

  // Load entities for the picker (and to look up the locked entity name).
  useEffect(() => {
    if (!token) return;
    if (requireClientSelection && !activeClientId) {
      setEntities([]);
      setEntitiesLoaded(true);
      setActiveEntityId("");
      setIsEditingEntity(true);
      return;
    }
    let cancelled = false;
    async function loadEntities() {
      setEntitiesLoaded(false);
      try {
        const query = activeClientId
          ? `?client_id=${encodeURIComponent(activeClientId)}`
          : "";
        const res = await fetch(`/api/entities${query}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { items?: EntityOption[] };
        if (!cancelled) {
          const loadedEntities = data.items || [];
          setEntities(loadedEntities);

          const prefillId = new URLSearchParams(window.location.search).get("prefillTransactionId");
          if (prefillId) {
            const matchedTx = findPrefillTransaction(prefillId);
            if (matchedTx) {
              const match = loadedEntities.find(
                (e) => e.name.toLowerCase().trim() === matchedTx.entityName?.toLowerCase().trim() || e.id === matchedTx.entityId
              );
              if (match) {
                setActiveEntityId(match.id);
                setIsEditingEntity(false);
              } else if (loadedEntities.length > 0) {
                setActiveEntityId(loadedEntities[0].id);
                setIsEditingEntity(false);
              }
            }
          }
        }
      } finally {
        if (!cancelled) {
          setEntitiesLoaded(true);
        }
      }
    }
    loadEntities();
    return () => {
      cancelled = true;
    };
  }, [activeClientId, requireClientSelection, token]);

  // Load properties whenever the active entity changes.
  useEffect(() => {
    setPropertiesLoaded(false);
    if (!token || !activeEntityId) {
      setProperties([]);
      setPropertyId("");
      setIsSplit(false);
      if (!isPrefillingRef.current) {
        setSplitRows([{ id: makeSplitRowId(), propertyId: "", amount: "" }]);
      } else {
        isPrefillingRef.current = false;
      }
      return;
    }
    let cancelled = false;
    async function loadProperties() {
      const res = await fetch(
        `/api/entities/${encodeURIComponent(activeEntityId)}/properties`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as { items?: PropertyOption[] };
      if (!cancelled) {
        const loadedProperties = data.items || [];
        setProperties(loadedProperties);
        setPropertiesLoaded(true);

        const prefillId = new URLSearchParams(window.location.search).get("prefillTransactionId");
        let prefillMatchId = "";
        if (prefillId) {
          const matchedTx = findPrefillTransaction(prefillId);
          if (matchedTx) {
            const searchPropName = matchedTx.propertyNames?.[0] || "";
            const match = loadedProperties.find(
              (p) => pickerLabel(p).toLowerCase().includes(searchPropName.toLowerCase().trim()) || p.id === (matchedTx as any).propertyId || p.id === (matchedTx as any).propertyIds?.[0]
            );
            if (match) {
              prefillMatchId = match.id;
            } else if (loadedProperties.length > 0) {
              prefillMatchId = loadedProperties[0].id;
            }
          }
        }

        const currentPropertyValid =
          (prefillMatchId ? true : !!propertyIdRef.current &&
            loadedProperties.some((property) => property.id === propertyIdRef.current));
        const hasDefaultProperty =
          !!defaultPropertyId &&
          loadedProperties.some((property) => property.id === defaultPropertyId);

        if (prefillMatchId) {
          setPropertyId(prefillMatchId);
          setIsEditingProperty(false);
        } else if (currentPropertyValid) {
          setIsEditingProperty(false);
        } else if (hasDefaultProperty) {
          setPropertyId(defaultPropertyId);
          setIsEditingProperty(false);
        } else {
          setPropertyId("");
          setIsEditingProperty(true);
        }

        if (!isPrefillingRef.current) {
          setSplitRows([{ id: makeSplitRowId(), propertyId: "", amount: "" }]);
        } else {
          const matchedTx = prefillId ? findPrefillTransaction(prefillId) : null;
          if (matchedTx && matchedTx.propertyIds && matchedTx.propertyIds.length > 1) {
            const mappedSplits = matchedTx.propertyIds.map((dummyPId: string, idx: number) => {
              const dummyName = matchedTx.propertyNames?.[idx] || "";
              const match = loadedProperties.find(p => pickerLabel(p).toLowerCase().includes(dummyName.toLowerCase().trim()));
              return {
                id: makeSplitRowId(),
                propertyId: match ? match.id : (loadedProperties[idx % loadedProperties.length]?.id || ""),
                amount: (Number(matchedTx.grossAmount || 0) / matchedTx.propertyIds.length).toFixed(2)
              };
            });
            setSplitRows(mappedSplits);
          }
          isPrefillingRef.current = false;
        }

        if (loadedProperties.length < 2) {
          setIsSplit(false);
        }
      }
    }
    loadProperties();
    return () => {
      cancelled = true;
    };
  }, [token, activeEntityId, defaultPropertyId]);

  // Load categories whenever the type changes.
  useEffect(() => {
    if (!token || !type) {
      setCategories([]);
      setCategoryId(null);
      return;
    }
    let cancelled = false;
    async function loadCategories() {
      const res = await fetch(
        `/api/transactions/categories?type=${encodeURIComponent(type)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (cancelled) return;
      // A failed fetch must CLEAR the list, never leave the previous type's
      // categories in state. The picker is hidden for personal and contra, so
      // a stale expense list there was silently auto-selected and posted as
      // `{type: "contra", category_id: <expense>}` — the backend's "category
      // type does not match transaction type" 400, with nothing on screen to
      // show why. Matches the reconciliation drawer's `{ items: [] }` fallback.
      if (!res.ok) {
        setCategories([]);
        setCategoryId(null);
        setSubcategoryId(null);
        return;
      }
      const data = (await res.json()) as { items?: CoreTransactionCategory[] };
      if (!cancelled) {
        const items = withoutDedicatedFlowCategories(data.items || []);
        setCategories(items);
        // If a matched rule is pending and its category exists for this type,
        // select it (the subcategory effect will then apply the rule's subcat).
        const pending = pendingRuleRef.current;
        if (pending && items.some((c) => c.id === pending.categoryId)) {
          setCategoryId(pending.categoryId);
        } else {
          setCategoryId(null);
          setSubcategoryId(null);
        }
      }
    }
    loadCategories();
    return () => {
      cancelled = true;
    };
  }, [token, type]);

  // Load subcategories whenever the category changes.
  useEffect(() => {
    setSubcategories([]);
    if (!token || !categoryId) {
      setSubcategoryId(null);
      return;
    }
    let cancelled = false;
    async function loadSubcategories() {
      const res = await fetch(
        `/api/transactions/categories/${categoryId}/sub-categories`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as { items?: CoreTransactionSubcategory[] };
      if (!cancelled) {
        const loaded = data.items || [];
        setSubcategories(loaded);
        // A matched rule takes precedence: select its subcategory if present,
        // then clear the pending rule so manual edits behave normally.
        const pending = pendingRuleRef.current;
        if (pending && pending.categoryId === categoryId) {
          if (loaded.some((s) => s.id === pending.subcategoryId)) {
            setSubcategoryId(pending.subcategoryId);
          } else {
            setSubcategoryId(null);
          }
          pendingRuleRef.current = null;
          return;
        }
        const actual = loaded.filter((s) => s.name.toLowerCase() !== "general");
        if (actual.length === 0 && loaded.length > 0) {
          setSubcategoryId(loaded[0].id);
        } else {
          setSubcategoryId(null);
        }
      }
    }
    loadSubcategories();
    return () => {
      cancelled = true;
    };
  }, [token, categoryId]);

  // Only an expense can be an asset purchase. The draft is all-or-nothing, so
  // clearing it is the whole reset — there are no dependent fields left over.
  useEffect(() => {
    if (type !== "expense" && assetDraft) {
      setAssetDraft(null);
    }
  }, [assetDraft, type]);

  // When GST breakdown is unchecked, drop any entered GST so the body omits it.
  useEffect(() => {
    if (!showGstBreakdown) setGstAmount("");
  }, [showGstBreakdown]);

  useEffect(() => {
    if (!isMarked) return undefined;
    const timer = window.setTimeout(() => {
      router.push(effectiveBackHref);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [effectiveBackHref, isMarked, router]);

  useEffect(() => {
    if (feedback?.tone !== "success") return undefined;
    const timer = window.setTimeout(() => {
      setFeedback(null);
      router.push(effectiveBackHref);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [feedback, effectiveBackHref, router]);


  const grossNumberValue = Number.parseFloat(grossAmount);
  const splitTotal = splitRows.reduce(
    (sum, r) => sum + (Number.parseFloat(r.amount) || 0),
    0,
  );
  const splitPropertyCount = new Set(
    splitRows.map((row) => row.propertyId).filter(Boolean),
  ).size;
  const splitHasMultipleProperties = splitPropertyCount > 1;
  const splitMatches =
    !Number.isNaN(grossNumberValue) &&
    grossNumberValue > 0 &&
    Math.abs(splitTotal - grossNumberValue) < 0.01;

  // Private-use split of a business expense. A wholly personal transaction is
  // type === "personal" and carries no split, so isPersonal is false there.
  //
  // Both input modes collapse to a percentage before anything else reads them.
  // That is the only shape the API accepts: a fixed dollar amount cannot be
  // re-derived when the bill total later changes, and the two children have to
  // keep summing back to their parent.
  const grossNumValue = Number.isNaN(grossNumberValue) ? 0 : grossNumberValue;
  const personalPercentageValue = (() => {
    if (!isPersonal) return 0;
    const raw = Number.parseFloat(personalValue) || 0;
    if (personalAllocationType === "percentage") return raw;
    if (grossNumValue <= 0) return 0;
    return (raw / grossNumValue) * 100;
  })();
  const personalPortion = grossNumValue * (personalPercentageValue / 100);
  const businessPortion = grossNumValue - personalPortion;

  // The split is strictly partial at both ends. Nothing private is just an
  // expense; wholly private is the "Personal Transaction" type, which is a
  // different row shape rather than a 100% split.
  const personalSplitError = (() => {
    if (!isPersonal) return "";
    if (grossNumValue <= 0) return "Enter the amount first.";
    if (personalPercentageValue <= 0) {
      return personalAllocationType === "percentage"
        ? "Enter a personal percentage above 0."
        : "Enter a personal amount above 0.";
    }
    if (personalPercentageValue >= 100) {
      return personalAllocationType === "percentage"
        ? "Personal use must be under 100%. Choose the Personal Transaction type for a wholly private one."
        : "The personal amount must be less than the total. Choose the Personal Transaction type for a wholly private one.";
    }
    return "";
  })();

  const splitErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    if (!isSplit) return errors;
    if (splitRows.length < 2) {
      errors.__form = "Add at least two property rows for a split transaction.";
    }
    const seen = new Set<string>();
    const allBlank = splitRows.every((row) => !row.amount || !row.amount.trim());
    for (const r of splitRows) {
      if (!r.propertyId) {
        errors[r.id] = "Choose a property.";
      } else if (seen.has(r.propertyId)) {
        errors[r.id] = "Property already used in another split.";
      } else if (!allBlank && (!r.amount || Number.parseFloat(r.amount) <= 0)) {
        errors[r.id] = "Enter a positive amount.";
      }
      if (r.propertyId) seen.add(r.propertyId);
    }
    if (seen.size > 0 && seen.size < 2) {
      errors.__form = "Choose more than one property for a split transaction.";
    }
    return errors;
  }, [isSplit, splitRows]);

  const lockAssetPurchaseCategory = type === "expense" && isAssetPurchase;
  const mustChooseClientFirst = requireClientSelection && !activeClientId;
  const hasNoProperties =
    !!activeEntityId && propertiesLoaded && properties.length === 0;
  const canSplitTransaction = properties.length > 1;

  // An asset purchase is filed under the depreciation category its class maps
  // to — capital_allowance -> "Capital allowances" (5160), capital_works ->
  // "Capital works deductions" (5150). This used to take `categories[0]`,
  // which the endpoint's `ORDER BY lower(name)` made "Advertising for Tenants"
  // for every asset ever created here, posted to 5070 and greyed out so it
  // could not be corrected.
  //
  // `assetClass` is in the deps and the guard does NOT test `!categoryId`:
  // switching Capital Works <-> Capital Allowance has to re-resolve, and the
  // old guard meant the first pick stuck forever.
  const lockedAssetCategory = lockAssetPurchaseCategory
    ? findAssetCategory(categories, assetDraft?.assetClass ?? "")
    : null;

  useEffect(() => {
    if (lockedAssetCategory && categoryId !== lockedAssetCategory.id) {
      setCategoryId(lockedAssetCategory.id);
      setSubcategoryId(null);
    }
  }, [lockedAssetCategory, categoryId]);

  useEffect(() => {
    if (lockAssetPurchaseCategory && !subcategoryId && subcategories[0]) {
      setSubcategoryId(subcategories[0].id);
    }
  }, [lockAssetPurchaseCategory, subcategories, subcategoryId]);

  // Personal and contra hide the category picker, so the single seeded category
  // for that type is selected automatically.
  //
  // Filtered by TYPE rather than taking `categories[0]`: the list is refetched
  // asynchronously when the type changes, so on the render where `type` is
  // already "contra" but the fetch has not landed, `categories` still holds the
  // previous type's rows. Picking index 0 there posted an expense category on a
  // contra transaction.
  useEffect(() => {
    if (!hidesCategoryPicker(type) || categoryId) return;
    const match = firstCategoryOfType(categories, type);
    if (match) setCategoryId(match.id);
  }, [type, categories, categoryId]);

  useEffect(() => {
    // Also re-picks when the selected row is not in the list: changing a cost base
    // category does not clear the previous category's subcategory.
    if (
      hidesSubcategoryPicker(type) &&
      subcategories[0] &&
      !subcategories.some((s) => s.id === subcategoryId)
    ) {
      setSubcategoryId(autoSubcategory(subcategories)!.id);
    }
  }, [type, subcategories, subcategoryId]);

  // Only Selling Cost has real subcategories under Property Cost Base. The other
  // categories carry a single "General", so no picker is offered for them.
  const costBaseSubcategoryOptions = useMemo(
    () =>
      subcategories
        .filter((s) => s.name.toLowerCase() !== "general")
        .map((s) => ({ label: s.name, value: String(s.id) })),
    [subcategories],
  );

  useEffect(() => {
    if (!allowsBusinessExtras(type) && !propertyId && properties.length > 0) {
      setPropertyId(properties[0].id);
    }
  }, [type, propertyId, properties]);

  // A contra carries no other identifying information — the category is always
  // Contra, the subcategory General, the GST zero — so the description is the
  // only record of which two accounts the money moved between. Mirrors the
  // backend's validateContraDescription so the refusal happens before the round
  // trip. Every other type keeps description optional, which is why the `*` on
  // the label stayed cosmetic until now.
  const descriptionError = useMemo(() => {
    if (type === "contra" && !description.trim()) {
      return "A description is required on a contra entry: it is the only record of which accounts the money moved between.";
    }
    return "";
  }, [type, description]);

  const invoiceDateError = useMemo(() => {
    if (!invoiceDate) {
      return "Invoice date is required.";
    }
    const yearPart = invoiceDate.split("-")[0];
    if (yearPart && yearPart.length > 4) {
      return "Year cannot exceed 4 digits.";
    }
    const yearVal = parseInt(yearPart, 10);
    if (!isNaN(yearVal) && yearVal < 1900) {
      return "Year must be 1900 or later.";
    }
    const todayStr = getLocalDateString();
    if (invoiceDate > todayStr) {
      return "Invoice date cannot be in the future.";
    }
    return "";
  }, [invoiceDate]);

  const showDateError = !!invoiceDateError && (invoiceDateTouched || invoiceDateError !== "Invoice date is required.");

  const grossAmountError = useMemo(() => {
    if (!grossAmount) {
      return "Amount is required.";
    }
    const val = Number.parseFloat(grossAmount);
    if (Number.isNaN(val) || val <= 0) {
      return "Amount must be greater than 0.";
    }
    return "";
  }, [grossAmount]);

  const showGrossAmountError = !!grossAmountError && (grossAmountTouched || grossAmountError !== "Amount is required.");

  const dueDateError = useMemo(() => {
    if (!isRegularPayment) return "";
    if (!dueDate) {
      return "Due date is required.";
    }
    const todayStr = getLocalDateString();
    if (dueDate <= todayStr) {
      return "Due date must be in the future.";
    }
    return "";
  }, [isRegularPayment, dueDate]);

  const showDueDateError = !!dueDateError && (dueDateTouched || dueDateError !== "Due date is required.");

  const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name ?? "";
  const regular = useRegularPaymentAuto({
    type,
    categoryName: selectedCategoryName,
    invoiceDate,
    isRegular: isRegularPayment,
    setIsRegular: setIsRegularPayment,
    dueDate,
    setDueDate,
  });

  // Auto-fill Alert Name based on Property and Subcategory
  useEffect(() => {
    if (!userEditedAlertName) {
      const propName = properties.find((p) => p.id === propertyId)?.name || "";
      const subcatOnly = subcategories.find((s) => s.id === subcategoryId)?.name || "";
      // "General" says nothing; name the alert after the category instead.
      const subcatName =
        subcatOnly && subcatOnly.toLowerCase() !== "general" ? subcatOnly : selectedCategoryName || subcatOnly;
      if (subcatName && propName) {
        setAlertName(`${subcatName} - ${propName}`);
      } else if (subcatName) {
        setAlertName(subcatName);
      } else if (propName) {
        setAlertName(propName);
      } else {
        setAlertName("");
      }
    }
  }, [propertyId, subcategoryId, properties, subcategories, userEditedAlertName, selectedCategoryName]);

  // Whether this category actually offers a subcategory to choose. Mirrors
  // showSubcategorySelect further down, which cannot be referenced here — it is
  // declared after canSubmit in the same scope.
  const hasSubcategoryChoice = subcategories.some(
    (s) => s.name.toLowerCase() !== "general",
  );
  const balanceSheetAccounts = useBalanceSheetAccounts(type === "balance_sheet");
  const accountSelectOptions = type === "balance_sheet"
    ? balanceSheetAccountOptions(
        balanceSheetAccounts,
        categories.find((c) => c.id === categoryId)?.name,
        subcategories.find((s) => s.id === subcategoryId)?.name,
      )
    : [];
  const accountRequired = type === "balance_sheet" && accountSelectOptions.length > 0;

  // A category is required for every type; a subcategory only where one is on
  // offer. Personal and cost base have a seeded taxonomy of their own — their
  // pickers are hidden but auto-selected, so the ids are populated either way.
  // The asset-purchase clause no longer blocks cost base: it is not an asset
  // purchase.
  const canSubmit =
    !mustChooseClientFirst &&
    (!allowsBusinessExtras(type) || !hasNoProperties) &&
    !!activeEntityId &&
    !!type &&
    // Waived wherever the picker is hidden or locked, because there the user
    // has no control to satisfy it — a disabled Save with no visible reason is
    // exactly how the contra failure presented. handleSubmit re-checks and
    // reports which category could not be resolved.
    (lockAssetPurchaseCategory ||
      hidesCategoryPicker(type) ||
      !!categoryId) &&
    // Same reasoning, extended to a category that has no subcategories
    // configured at all: no picker renders, so there is nothing to select and
    // the backend resolves the category's default on save.
    (lockAssetPurchaseCategory ||
      hidesSubcategoryPicker(type) ||
      !hasSubcategoryChoice ||
      !!subcategoryId) &&
    (!accountRequired || !!chartOfAccountId) &&
    !descriptionError &&
    (type !== "contra" || !!contraDirection) &&
    !!invoiceDate &&
    !invoiceDateError &&
    !!grossAmount &&
    !grossAmountError &&
    (!isRegularPayment || !dueDateError) &&
    !!modeOfTransaction &&
    // No asset clause: AssetBuilder cannot emit an incomplete draft, so
    // `assetDraft !== null` already means "valid asset".

    (isSplit
      ? splitHasMultipleProperties &&
      Object.keys(splitErrors).length === 0 &&
      splitMatches
      : (!allowsBusinessExtras(type) || !!propertyId));

  function handleOpenBulkImport() {
    if (mustChooseClientFirst) {
      setFeedback({
        tone: "warning",
        title: "Select a client first",
        message: "Choose a client before importing transactions in bulk.",
      });
      return;
    }
    setIsBulkOpen(true);
  }

  function updateSplitRow(id: string, patch: Partial<SplitRowState>) {
    setSplitRows((rows) =>
      rows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );
  }

  function addSplitRow() {
    setSplitRows((rows) => [
      ...rows,
      { id: makeSplitRowId(), propertyId: "", amount: "" },
    ]);
  }

  function removeSplitRow(id: string) {
    setSplitRows((rows) =>
      rows.length <= 1 ? rows : rows.filter((r) => r.id !== id),
    );
  }

  function handleSplitToggle(checked: boolean) {
    if (checked && !canSplitTransaction) {
      const msg = properties.length === 1
        ? "Split transactions need at least two properties in this entity. This entity only has one property."
        : "Add at least two properties to this entity before creating a split transaction.";
      setSubmitError(msg);
    } else {
      if (submitError && submitError.toLowerCase().includes("split")) {
        setSubmitError("");
      }
    }
    setIsSplit(checked);
    if (checked) {
      setSplitRows((rows) => {
        if (
          rows.length === 1 &&
          !rows[0].propertyId &&
          !rows[0].amount &&
          propertyId
        ) {
          return [{ ...rows[0], propertyId, amount: grossAmount }];
        }
        return rows;
      });
      return;
    }

    setSplitRows([{ id: makeSplitRowId(), propertyId: "", amount: "" }]);
  }

  function handleEntityPicked(id: string) {
    setActiveEntityId(id);
    setSubmitError("");
    // If an actual entity was chosen, close the entity editor and
    // open the property editor. If the empty/placeholder option was
    // selected, keep the entity editor open so the user can choose again.
    if (id) {
      setIsEditingEntity(false);
      setIsEditingProperty(true);
    } else {
      setIsEditingEntity(true);
    }
  }

  function handleClientPicked(id: string) {
    setActiveClientId(id);
    setActiveEntityId("");
    setIsEditingEntity(true);
    setProperties([]);
    setPropertiesLoaded(false);
    setPropertyId("");
    setIsEditingProperty(true);
    setSplitRows([{ id: makeSplitRowId(), propertyId: "", amount: "" }]);
    setSubmitError("");
  }

  function handlePropertyPicked(id: string) {
    setPropertyId(id);
    if (id) setIsEditingProperty(false);
    setSubmitError("");
  }

  function handleExtracted(data: ExtractedDocumentData, docId: string, meta?: ExtractedMeta) {
    setDocumentId(docId);
    if (meta?.filename) setUploadedFilename(meta.filename);
    const filled = new Set<string>();

    // A matched rule decides type/category/subcategory. Stash its category +
    // subcategory in pendingRuleRef BEFORE setType triggers the async category
    // load, so the load effects apply the rule's values instead of defaults.
    const rule = meta?.matchedRule ?? null;
    // Remember the matched rule's id (or clear it if this extraction matched no
    // rule) so handleSubmit can stamp it onto the created transaction.
    appliedRuleIdRef.current = rule?.rule_id ?? null;
    const ruleType =
      rule?.assigned_type === "expense" || rule?.assigned_type === "revenue"
        ? rule.assigned_type
        : null;
    if (rule && rule.assigned_category_id && rule.assigned_subcategory_id) {
      pendingRuleRef.current = {
        categoryId: rule.assigned_category_id,
        subcategoryId: rule.assigned_subcategory_id,
      };
      filled.add("categoryId");
      filled.add("subcategoryId");
    }

    // parseTransactionType rather than an equality check on the two literals:
    // the model answers "income" often enough, and that used to fall through
    // and leave the type unset entirely.
    const effectiveType =
      ruleType ?? (data.type ? parseTransactionType(data.type) : null);
    if (effectiveType) {
      setType(effectiveType);
      filled.add("type");
    }

    // A rule can declare a standing private-use portion — "this vendor is
    // always 30% personal". It only pre-fills the form; the accountant still
    // sees the split and can change or clear it before saving.
    const rulePersonalPct = rule?.assigned_personal_percentage;
    if (
      typeof rulePersonalPct === "number" &&
      rulePersonalPct > 0 &&
      rulePersonalPct < 100 &&
      allowsPersonalPortion(effectiveType ?? "")
    ) {
      setIsPersonal(true);
      setPersonalAllocationType("percentage");
      setPersonalValue(String(rulePersonalPct));
      filled.add("personalSplit");
    }
    if (data.date && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
      setInvoiceDate(data.date);
      setInvoiceDateTouched(false);
      filled.add("invoiceDate");
    }
    if (typeof data.amount === "number" && Number.isFinite(data.amount)) {
      setGrossAmount(String(data.amount));
      filled.add("grossAmount");
    }
    if (
      data.gst_included &&
      typeof data.gst_amount === "number" &&
      Number.isFinite(data.gst_amount) &&
      data.gst_amount > 0
    ) {
      setShowGstBreakdown(true);
      setGstAmount(String(data.gst_amount));
      filled.add("gstAmount");
    }
    const desc = (data.description || data.title || "").trim();
    if (desc) {
      setDescription(desc);
      filled.add("description");
    }

    const remarkParts = [
      data.vendor && `Vendor: ${data.vendor}`,
      data.payer && `Payer: ${data.payer}`,
      data.reference && `Ref: ${data.reference}`,
      data.due_date &&
      /^\d{4}-\d{2}-\d{2}$/.test(data.due_date) &&
      `Due: ${displayDateAU(data.due_date)}`,
    ].filter(Boolean) as string[];
    if (remarkParts.length > 0) {
      setInternalRemarks(remarkParts.join(" · "));
      filled.add("internalRemarks");
    }

    setPrefilled(new Set());
    queueMicrotask(() => setPrefilled(filled));
    window.setTimeout(() => setPrefilled(new Set()), 2200);
  }

  async function resolveBulkCategory(
    importType: CoreTransactionType,
    row: BulkImportRow,
    tokenValue: string,
    cache: Map<CoreTransactionType, CoreTransactionCategory[]>,
  ) {
    const directId = Number.parseInt(row.category_id || "", 10);
    if (Number.isFinite(directId) && directId > 0) return directId;

    const categoryName = row.category || row.category_name || "";

    let options = cache.get(importType);
    if (!options) {
      const res = await fetch(
        `/api/transactions/categories?type=${encodeURIComponent(importType)}`,
        { headers: { Authorization: `Bearer ${tokenValue}` } },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { items?: CoreTransactionCategory[] };
      options = data.items || [];
      cache.set(importType, options);
    }

    if (!categoryName.trim()) return options[0]?.id ?? null;

    return options.find((category) =>
      namesMatchCsvLookup(category.name, categoryName),
    )?.id ?? (options[0]?.id ?? null);
  }

  async function resolveBulkSubcategory(
    categoryIdValue: number,
    row: BulkImportRow,
    tokenValue: string,
    cache: Map<number, CoreTransactionSubcategory[]>,
  ) {
    const directId = Number.parseInt(row.subcategory_id || row.sub_category_id || "", 10);
    if (Number.isFinite(directId) && directId > 0) return directId;

    const subcategoryName =
      row.subcategory || row.sub_category || row.subcategory_name || "";

    let options = cache.get(categoryIdValue);
    if (!options) {
      const res = await fetch(
        `/api/transactions/categories/${categoryIdValue}/sub-categories`,
        { headers: { Authorization: `Bearer ${tokenValue}` } },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { items?: CoreTransactionSubcategory[] };
      options = data.items || [];
      cache.set(categoryIdValue, options);
    }

    if (!subcategoryName.trim()) return options[0]?.id ?? null;

    return options.find((subcategory) =>
      namesMatchCsvLookup(subcategory.name, subcategoryName),
    )?.id ?? (options[0]?.id ?? null);
  }

  function resolveBulkSplits(
    row: BulkImportRow,
    fallbackPropertyId: string,
    grossNum: number,
    rowNumber: number,
  ) {
    const rawProperties =
      row.split_properties ||
      row.split_property_names ||
      row.split_property_ids ||
      row.property_splits ||
      "";
    const splitProperties = parseDelimitedCsvValue(rawProperties);

    if (splitProperties.length === 0) {
      return [{ property_id: fallbackPropertyId, split_percentage: 100 }];
    }

    if (splitProperties.length < 2) {
      throw new Error(
        `Row ${rowNumber}: split transactions must include more than one property.`,
      );
    }

    const propertyIds = splitProperties.map((value) =>
      resolvePropertyLookup(value, properties),
    );
    const missingPropertyIndex = propertyIds.findIndex((id) => !id);
    if (missingPropertyIndex >= 0) {
      throw new Error(
        `Row ${rowNumber}: split property "${splitProperties[missingPropertyIndex]}" was not found for the selected entity.`,
      );
    }

    const uniquePropertyIds = new Set(propertyIds);
    if (uniquePropertyIds.size !== propertyIds.length) {
      throw new Error(
        `Row ${rowNumber}: each split property must be used only once.`,
      );
    }

    const splitAmounts = parseDelimitedCsvValue(
      row.split_amounts || row.split_gross_amounts || "",
    ).map(parseMoneyValue);
    const splitPercentages = parseDelimitedCsvValue(
      row.split_percentages || row.split_percentage || "",
    ).map((value) => Number.parseFloat(value));

    if (splitAmounts.length > 0) {
      if (
        splitAmounts.length !== propertyIds.length ||
        splitAmounts.some((amount) => amount == null || amount <= 0)
      ) {
        throw new Error(
          `Row ${rowNumber}: split_amounts must contain one positive amount per split property.`,
        );
      }

      const amountTotal = splitAmounts.reduce<number>(
        (sum, amount) => sum + (amount ?? 0),
        0,
      );
      if (Math.abs(amountTotal - grossNum) > 0.01) {
        throw new Error(
          `Row ${rowNumber}: split_amounts must total ${formatAmountAU(grossNum)}.`,
        );
      }

      return propertyIds.map((propertyIdValue, index) => {
        const amount = splitAmounts[index] ?? 0;
        return {
          property_id: propertyIdValue,
          split_percentage: Number(((amount / grossNum) * 100).toFixed(4)),
          split_gross_amount: Number(amount.toFixed(2)),
        };
      });
    }

    if (splitPercentages.length > 0) {
      if (
        splitPercentages.length !== propertyIds.length ||
        splitPercentages.some(
          (percentage) => !Number.isFinite(percentage) || percentage <= 0,
        )
      ) {
        throw new Error(
          `Row ${rowNumber}: split_percentages must contain one positive percentage per split property.`,
        );
      }

      const percentageTotal = splitPercentages.reduce(
        (sum, percentage) => sum + percentage,
        0,
      );
      if (Math.abs(percentageTotal - 100) > 0.01) {
        throw new Error(`Row ${rowNumber}: split_percentages must total 100.`);
      }

      return propertyIds.map((propertyIdValue, index) => {
        const percentage = splitPercentages[index] ?? 0;
        return {
          property_id: propertyIdValue,
          split_percentage: Number(percentage.toFixed(4)),
        };
      });
    }

    throw new Error(
      `Row ${rowNumber}: provide split_amounts or split_percentages with split_properties.`,
    );
  }

  async function handleBulkImport({
    entityId: bulkEntityId,
    propertyId: bulkPropertyId,
    rows,
  }: {
    entityId: string;
    propertyId: string;
    rows: BulkImportRow[];
  }) {
    if (!token) {
      setFeedback({
        tone: "warning",
        title: "Sign-in required",
        message: "Please sign in again before importing transactions.",
      });
      return;
    }

    const categoryCache = new Map<CoreTransactionType, CoreTransactionCategory[]>();
    const subcategoryCache = new Map<number, CoreTransactionSubcategory[]>();
    let imported = 0;

    try {
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index];
        const rowNumber = index + 2;
        const importType: CoreTransactionType = parseTransactionType(
          normalizeCsvLookup(row.type || row.transaction_type || ""),
        );
        const isAsset = parseBooleanValue(row.is_asset_purchase || row.asset_purchase || "");
        const categoryValue = await resolveBulkCategory(
          importType,
          row,
          token,
          categoryCache,
        );
        if (!categoryValue) {
          throw new Error(`Row ${rowNumber}: category is missing or unknown.`);
        }
        const subcategoryValue = await resolveBulkSubcategory(
          categoryValue,
          row,
          token,
          subcategoryCache,
        );
        if (!subcategoryValue) {
          throw new Error(`Row ${rowNumber}: sub-category is missing or unknown.`);
        }
        const grossNum = parseMoneyValue(row.gross_amount || row.amount || "");
        if (grossNum == null || grossNum < 0) {
          throw new Error(`Row ${rowNumber}: amount must be a positive number.`);
        }
        const gstNum = parseMoneyValue(row.gst_amount || row.gst || "") ?? 0;
        const invoiceDateValue = String(row.invoice_date || row.date || "").trim();
        if (!invoiceDateValue) {
          throw new Error(`Row ${rowNumber}: invoice_date is required.`);
        }
        const yearPart = invoiceDateValue.split("-")[0];
        if (yearPart && yearPart.length > 4) {
          throw new Error(`Row ${rowNumber}: year cannot exceed 4 digits.`);
        }
        const yearVal = parseInt(yearPart, 10);
        if (isNaN(yearVal) || yearVal < 1900) {
          throw new Error(`Row ${rowNumber}: year must be 1900 or later.`);
        }
        const splits = resolveBulkSplits(
          row,
          bulkPropertyId,
          grossNum,
          rowNumber,
        );
        const body: Record<string, unknown> = {
          type: importType,
          category_id: categoryValue,
          subcategory_id: subcategoryValue,
          invoice_date: invoiceDateValue,
          gross_amount: grossNum,
          gst_amount: gstNum,
          description: row.description?.trim() || null,
          internal_remarks: row.internal_remarks?.trim() || null,
          is_asset_purchase: isAsset,
          metadata: {
            mode_of_transaction:
              row.mode_of_transaction?.trim() || row.mode?.trim() || "other",
            ...(row.category || row.category_name
              ? { csv_category: row.category || row.category_name }
              : {}),
            ...(row.subcategory || row.sub_category || row.subcategory_name
              ? {
                csv_subcategory:
                  row.subcategory || row.sub_category || row.subcategory_name,
              }
              : {}),
          },
          splits,
        };
        if (isAsset) {
          body.asset_class = row.asset_class?.trim() || "capital_works";
          const lifeYears = parseMoneyValue(row.effective_life_years || "");
          if (lifeYears != null) body.effective_life_years = lifeYears;
        }

        const res = await fetch(
          `/api/entities/${encodeURIComponent(bulkEntityId)}/transactions`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
          },
        );
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as {
            error?: string;
            message?: string;
          } | null;
          throw new Error(
            `Row ${rowNumber}: ${data?.message || data?.error || "save failed"}`,
          );
        }
        imported += 1;
      }

      setIsBulkOpen(false);
      setFeedback({
        tone: "success",
        title: "Transactions imported",
        message: `${imported} transaction${imported === 1 ? "" : "s"} imported successfully.`,
      });
    } catch (error) {
      setFeedback({
        tone: "warning",
        title: "Import needs attention",
        message: error instanceof Error ? error.message : "Unable to import CSV rows.",
      });
    }
  }

  async function resolveLockedCategorySelection() {
    if (!token) return null;

    let resolvedCategoryId = categoryId;
    let categoryOptions = categories;

    if (!resolvedCategoryId) {
      if (categoryOptions.length === 0) {
        // Asset purchases are expense-only (the backend rejects
        // is_asset_purchase on any other type), so the hardcoded type is right.
        const categoryRes = await fetch(
          `/api/transactions/categories?type=${encodeURIComponent("expense")}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!categoryRes.ok) return null;
        const data = (await categoryRes.json()) as {
          items?: CoreTransactionCategory[];
        };
        categoryOptions = data.items || [];
        setCategories(categoryOptions);
      }
      // Resolved from the asset class, and NOT falling back to
      // `categoryOptions[0]` — index 0 is "Advertising for Tenants" under the
      // endpoint's alphabetical ordering, which is the bug this replaces.
      // Null when the depreciation categories are missing, so handleSubmit
      // reports it rather than filing the asset under whatever came first.
      resolvedCategoryId =
        findAssetCategory(categoryOptions, assetDraft?.assetClass ?? "")?.id ??
        null;
    }

    if (!resolvedCategoryId) return null;

    let resolvedSubcategoryId = subcategoryId;
    let subcategoryOptions =
      categoryId === resolvedCategoryId ? subcategories : [];

    if (!resolvedSubcategoryId) {
      if (subcategoryOptions.length === 0) {
        const subcategoryRes = await fetch(
          `/api/transactions/categories/${resolvedCategoryId}/sub-categories`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!subcategoryRes.ok) return null;
        const data = (await subcategoryRes.json()) as {
          items?: CoreTransactionSubcategory[];
        };
        subcategoryOptions = data.items || [];
        setSubcategories(subcategoryOptions);
      }
      resolvedSubcategoryId = subcategoryOptions[0]?.id ?? null;
    }

    if (!resolvedSubcategoryId) return null;

    setCategoryId(resolvedCategoryId);
    setSubcategoryId(resolvedSubcategoryId);
    return { categoryId: resolvedCategoryId, subcategoryId: resolvedSubcategoryId };
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mustChooseClientFirst) {
      setFeedback({
        tone: "warning",
        title: "Client required",
        message: "Please select a client before choosing an entity.",
      });
      return;
    }
    if (!activeEntityId || !token) {
      setFeedback({
        tone: "warning",
        title: "Selection required",
        message: "Please select Entity Name and Property Name to continue.",
      });
      return;
    }
    if (hasNoProperties) {
      setSubmitError("Add a property to this entity before recording transactions.");
      return;
    }
    setSubmitError("");
    if (invoiceDateError) {
      setInvoiceDateTouched(true);
      setSubmitError(invoiceDateError);
      return;
    }
    if (type === "contra" && !contraDirection) {
      setSubmitError("Please select whether this contra entry is money in or money out.");
      return;
    }
    if (grossAmountError) {
      setGrossAmountTouched(true);
      setSubmitError(grossAmountError);
      return;
    }
    if (isRegularPayment && dueDateError) {
      setDueDateTouched(true);
      setSubmitError(dueDateError);
      return;
    }
    setIsSubmitting(true);
    try {
      const grossNum = Number.parseFloat(grossAmount);
      const allBlank = isSplit && splitRows.every((row) => !row.amount || !row.amount.trim());
      if (!allBlank) {
        if (Number.isNaN(grossNum) || grossNum <= 0) {
          setSubmitError("Amount must be a positive number.");
          return;
        }
      } else {
        if (!Number.isNaN(grossNum) && grossNum <= 0) {
          setSubmitError("Amount must be a positive number.");
          return;
        }
      }

      let gstNum: number | null = null;
      if (showGstBreakdown && gstAmount) {
        const parsed = Number.parseFloat(gstAmount);
        if (Number.isNaN(parsed) || parsed < 0) {
          setSubmitError("GST must be a non-negative number.");
          return;
        }
        gstNum = parsed;
      }

      let splits: Array<Record<string, unknown>>;
      if (isSplit) {
        if (!splitHasMultipleProperties) {
          setSubmitError(
            "Split transactions must include more than one property.",
          );
          return;
        }
        if (Object.keys(splitErrors).length > 0) {
          setSubmitError("Fix the errors in the split rows.");
          return;
        }
        if (!allBlank && !splitMatches) {
          setSubmitError(
            `Split amounts must total ${formatAmountAU(grossNum)} (currently ${formatAmountAU(splitTotal)}).`,
          );
          return;
        }
        if (allBlank) {
          splits = splitRows.map((r) => {
            return {
              property_id: r.propertyId,
            };
          });
        } else {
          splits = splitRows.map((r) => {
            const rowAmount = Number.parseFloat(r.amount);
            return {
              property_id: r.propertyId,
              split_percentage: Number(((rowAmount / grossNum) * 100).toFixed(4)),
              split_gross_amount: Number(rowAmount.toFixed(2)),
            };
          });
        }
      } else {
        const resolvedPropertyId = allowsBusinessExtras(type)
          ? propertyId
          : propertyId || (properties[0]?.id ?? "");
        if (!resolvedPropertyId) {
          setSubmitError("A property must be selected to continue.");
          return;
        }
        splits = [{ property_id: resolvedPropertyId, split_percentage: 100 }];
      }

      let resolvedCategoryId = categoryId;
      let resolvedSubcategoryId = subcategoryId;
      if (lockAssetPurchaseCategory && (!resolvedCategoryId || !resolvedSubcategoryId)) {
        const selection = await resolveLockedCategorySelection();
        resolvedCategoryId = selection?.categoryId ?? null;
        resolvedSubcategoryId = selection?.subcategoryId ?? null;
      }

      // Only the category is mandatory. A category with no subcategory
      // configured leaves resolvedSubcategoryId null, and the backend fills in
      // that category's default rather than rejecting the save.
      if (!resolvedCategoryId) {
        // When the picker is hidden or locked the user has nothing to "select",
        // so the generic message is a dead end. Both cases mean the seeded
        // category for this type is missing from the server's taxonomy.
        if (lockAssetPurchaseCategory) {
          setSubmitError(
            "The depreciation category for this asset class is unavailable. " +
            "The server may need updating before asset purchases can be saved.",
          );
        } else if (hidesCategoryPicker(type)) {
          setSubmitError(
            `The ${transactionTypeLabel(type)} category is unavailable. ` +
            "The server may need updating before this can be saved.",
          );
        } else {
          setSubmitError("Please select a category.");
        }
        return;
      }

      const body: Record<string, unknown> = {
        type,
        category_id: resolvedCategoryId,
        ...(resolvedSubcategoryId ? { subcategory_id: resolvedSubcategoryId } : {}),
        ...(accountRequired && chartOfAccountId ? { chart_of_account_id: chartOfAccountId } : {}),
        invoice_date: invoiceDate,
        gross_amount: Number.isNaN(grossNum) ? null : grossNum,
        description: description.trim() || null,
        internal_remarks: internalRemarks.trim() || null,
        is_asset_purchase: isAssetPurchase,
        splits,
      };
      // Reviewing an existing transaction updates that row. Its document_id is
      // already set, and re-sending it on a create is what tripped
      // transaction_document_id_unique_idx and 409'd the whole save.
      const reviewingId = new URLSearchParams(window.location.search).get(
        "prefillTransactionId",
      );
      if (documentId && !reviewingId) {
        body.document_id = documentId;
      }
      if (appliedRuleIdRef.current) {
        body.rule_id = appliedRuleIdRef.current;
      }
      if (gstNum !== null) {
        body.gst_amount = gstNum;
      }
      // The private-use split is a first-class field, not metadata. It used to
      // be written as is_personal / personal_portion / business_portion inside
      // the metadata blob, which nothing ever read back — the private portion
      // stayed fully deductible. The backend now turns `personal_split` into a
      // business child and a personal child and derives every amount itself, so
      // the form sends only the percentage.
      if (allowsPersonalPortion(type)) {
        if (isPersonal) {
          if (personalSplitError) {
            setSubmitError(personalSplitError);
            return;
          }
          body.personal_split = {
            percentage: Number(personalPercentageValue.toFixed(2)),
          };
        } else {
          // Sent explicitly rather than omitted: on an edit this is what
          // removes a split the transaction already had. Omitting the field
          // means "leave it alone", which would silently keep a private
          // portion the user has just switched off. On a create the backend
          // normalises a zero away.
          body.personal_split = { percentage: 0 };
        }
      }

      // Rent alerts only apply to business transactions; "personal" is already
      // wholly private and cost base is capitalised.
      const withBusinessExtras = allowsBusinessExtras(type);
      body.metadata = {
        ...(modeOfTransaction ? { mode_of_transaction: modeOfTransaction } : {}),
        is_regular_payment: withBusinessExtras ? isRegularPayment : false,
        due_date: withBusinessExtras && isRegularPayment ? (dueDate || null) : null,
        alert_name: withBusinessExtras && isRegularPayment ? (alertName.trim() || null) : null,
        regular_frequency: withBusinessExtras && isRegularPayment ? regular.frequency : null,
        ...(type === "balance_sheet" ? { balance_sheet_direction: balanceSheetDirection } : {}),
        ...(type === "contra" && contraDirection ? { contra_direction: contraDirection } : {}),
      };
      // asset_class / asset_name / depreciation_method / effective_life_years
      // are first-class body fields since migration 0037 — never metadata. The
      // builder cannot produce a partial draft, so there is nothing left to
      // validate here.
      Object.assign(body, assetRequestFields(assetDraft));

      if (reviewingId) {
        // Saving a review means the accountant has confirmed the values, so
        // the transaction leaves the queue and the placeholder marker goes.
        body.review_status = "reviewed";
        body.metadata = {
          ...(body.metadata as Record<string, unknown> | undefined),
          extraction_pending: undefined,
        };
      }

      const res = reviewingId
        ? await fetch(`/api/transactions/${encodeURIComponent(reviewingId)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        })
        : await fetch(
          `/api/entities/${encodeURIComponent(activeEntityId)}/transactions`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
          },
        );

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        setSubmitError(
          data?.message || data?.error || `Save failed (${res.status}).`,
        );
        return;
      }
      if (reviewingId) {
        PROCESSED_DUMMY_IDS.add(reviewingId);
      }
      if (inboxDoc && !reviewingId) {
        // The accountant filing it is the sign-off. Not fatal: the create has
        // already filed the document, so a failed approve leaves an active
        // transaction to approve from the grid, not a lost document.
        const created = (await res.json().catch(() => null)) as { id?: string } | null;
        if (created?.id) {
          const approve = await fetch(
            `/api/transactions/${encodeURIComponent(created.id)}/review`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({ action: "approve" }),
            },
          ).catch(() => null);
          if (!approve?.ok) {
            console.error("Filed emailed document, but approving its transaction failed", approve?.status);
          }
        }
      }
      setIsMarked(true);
    } catch (error) {
      console.error("Failed to save transaction:", error);
      setSubmitError("Unexpected error saving transaction.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const isSelectionComplete = !!activeEntityId && (isSplit ? true : !!propertyId);
  const showSelectionMessage = !isSelectionComplete && (!requireClientSelection || !!activeClientId);

  const selectionMessage = useMemo(() => {
    if (isSelectionComplete) return null;
    if (!tokenLoaded) return null;

    const clientSelectedIfNeeded = !requireClientSelection || !!activeClientId;
    if (!clientSelectedIfNeeded) return null;

    if (!activeEntityId) {
      const zeroEntities = entitiesLoaded && entities.length === 0;
      if (zeroEntities) {
        return "Add an entity to proceed";
      }
      return "An entity must be selected to continue.";
    }

    const zeroProperties = propertiesLoaded && properties.length === 0;
    if (zeroProperties) {
      return "Add a property to proceed";
    }
    return "A property must be selected to continue.";
  }, [isSelectionComplete, tokenLoaded, requireClientSelection, activeClientId, entitiesLoaded, entities.length, activeEntityId, propertiesLoaded, properties.length]);

  if (isMarked) {
    return (
      <section className="transactions-page">
        <div className="entity-success-layer" role="dialog" aria-modal="true">
          <div className="entity-success-backdrop" aria-hidden="true" />
          <div className="entity-success-card">
            <div className="entity-success-animation" aria-hidden="true">
              <span className="entity-success-confetti is-one" />
              <span className="entity-success-confetti is-two" />
              <span className="entity-success-confetti is-three" />
              <span className="entity-success-confetti is-four" />
              <svg viewBox="0 0 72 72">
                <circle
                  className="entity-success-badge"
                  cx="36"
                  cy="36"
                  r="28"
                />
                <path
                  className="entity-success-check"
                  d="M22 37.5 31.5 47 51 25"
                />
              </svg>
            </div>
            <span className="entity-success-body">
              {inboxDoc ? "Document Filed" : isReviewing ? "Transaction Saved" : "Transaction Added"}
            </span>
            <div className="entity-success-body">
              <strong>
                {isReviewing
                  ? "Transaction successfully updated and reviewed."
                  : "Transaction successfully recorded."}
              </strong>
              <p>
                The property ledger has been updated. Returning to transactions.
              </p>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (tokenLoaded && !token) {
    return (
      <section className="transactions-page">
        <div className="transaction-success-card">
          <h1>Sign-in required</h1>
          <p>Please sign in to add a transaction.</p>
        </div>
      </section>
    );
  }

  const categorySelectOptions: SelectOption[] = [
    { label: "Select category", value: "" },
    ...categories.map((c) => ({
      label: c.name,
      value: String(c.id),
      type: type || undefined,
    })),
  ];
  const subcategorySelectOptions: SelectOption[] = [
    { label: "Select sub-category", value: "" },
    ...subcategories.map((s) => ({ label: s.name, value: String(s.id) })),
  ];
  const showSubcategorySelect = !!categoryId && hasSubcategoryChoice;
  const splitPropertyBaseOptions = properties.map((p) => ({
    label: pickerLabel(p),
    value: p.id,
  }));
  const flashClass = (key: string) =>
    prefilled.has(key) ? " is-prefilled" : "";


  // "Is it a regular payment?" — under Category (highlighted, switched on) for
  // Council rates, Water charges, Body Corporate / Strata, Insurance and Land
  // tax; otherwise in its usual place further down the form.
  const regularPaymentSection = (
    <div
      className={`tx-regular${regular.isRegularCategory ? " is-featured" : ""}`}
      style={regular.isRegularCategory ? {
        border: "1.5px solid var(--regular-featured-line, #c7ccf0)",
        background: "var(--regular-featured-bg, #fafbff)",
        borderRadius: 14,
        padding: "14px 16px 4px",
        marginBottom: 16,
      } : undefined}
    >
      <label className="figma-toggle-container">
        <div className="figma-toggle-info">
          <span className="figma-toggle-title">Is it a regular payment?</span>
          <span className="figma-toggle-desc">Set a due date and reminder alert</span>
        </div>
        <span className="figma-switch">
          <input
            type="checkbox"
            checked={isRegularPayment}
            onChange={(e) => {
              const checked = e.target.checked;
              regular.onToggle(checked);
              setIsRegularPayment(checked);
              if (!checked) {
                setDueDate("");
                setDueDateTouched(false);
                setAlertName("");
              }
            }}
          />
          <span className="figma-switch-slider" />
        </span>
      </label>

      {regular.autoOn && (
        <p className="tx-regular-note">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 8h.01M11 12h1v4h1" /></svg>
          <span>Turned on because <b>{selectedCategoryName}</b> is usually a regular bill. Switch it off if this one isn&apos;t.</span>
        </p>
      )}

      {isRegularPayment && (
        <>
          <div className="figma-form-row">
            <div className="figma-field-container">
              <StaticSelect
                label="How often?"
                required
                value={regular.frequency}
                options={REGULAR_FREQUENCIES.map((f) => ({ label: f.label, value: f.value }))}
                onChange={(value) => regular.setFrequency(value as RegularFrequency)}
              />
            </div>
            <div className="figma-field-container">
              <span className="figma-field-label">Next due date<em>*</em></span>
              <input
                type="date"
                className="figma-input"
                aria-label="Next due date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  regular.onDueDateTyped();
                }}
                onBlur={() => setDueDateTouched(true)}
              />
              {showDueDateError ? (
                <p className="transaction-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4px", color: "#da3838", fontSize: "12px", fontWeight: "600" }}>
                  <svg style={{ width: "14px", height: "14px" }} viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                  </svg>
                  <span>{dueDateError}</span>
                </p>
              ) : (
                <span className="tx-regular-hint">{regular.dueHint}</span>
              )}
            </div>
          </div>
          <div className="figma-form-row">
            <div className="figma-field-container" style={{ gridColumn: "1 / -1" }}>
              <span className="figma-field-label">Alert Name<em>*</em></span>
              <input
                type="text"
                className="figma-input"
                aria-label="Alert name"
                placeholder="e.g. Quarterly insurance reminder"
                value={alertName}
                onChange={(e) => {
                  setAlertName(e.target.value);
                  setUserEditedAlertName(true);
                }}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
  return (
    <div className="figma-add-tx-container">
      <Link href={effectiveBackHref} className="figma-add-tx-back">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19 12H5M12 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {backLabel}
      </Link>

      <div className="figma-add-tx-header">
        <div className="figma-add-tx-title-section">
          <h1>{isReviewing ? "Review Transaction" : "Add Transactions"}</h1>
          <p>
            {isReviewing
              ? "Review and submit the transaction with the prefilled details below"
              : "Upload and process transaction documents with automatic data extraction"}
          </p>
        </div>
        {!isReviewing && (
          <button
            type="button"
            className={`figma-bulk-import-btn${mustChooseClientFirst ? " is-disabled" : ""}`}
            disabled={mustChooseClientFirst}
            title={mustChooseClientFirst ? "Select a client first" : undefined}
            onClick={handleOpenBulkImport}
          >
            <UploadIcon />
            Bulk Import from CSV
          </button>
        )}
      </div>

      <div className="figma-add-tx-card">
        {/* Two panes: the document on the left, the form on the right, so the
            invoice stays in view while the fields are filled in instead of the
            720px preview pushing the whole form below the fold. */}
        <div className="figma-add-tx-panes">
          {/* Attach Invoice section */}
          <div className="figma-uploader-section">
            <span className="figma-uploader-label">
              {inboxDoc ? "Emailed document" : "Attach Invoice (optional)"}
            </span>
            {inboxDoc && (
              <p className="transaction-field-hint" style={{ margin: "0 0 8px", fontSize: "13px" }}>
                From {inboxDoc.emailFrom || inboxDoc.clientName}
                {inboxDoc.emailSubject ? ` · “${inboxDoc.emailSubject}”` : ""}
                {inboxDoc.duplicate ? " · possible duplicate of an earlier email" : ""}
              </p>
            )}
            {inboxError && (
              <p className="transaction-field-error" style={{ margin: "0 0 8px", color: "#da3838", fontSize: "13px" }}>
                {inboxError}
              </p>
            )}
            {documentId && uploadedFilename && token ? (
              <DocumentPreviewPanel
                documentId={documentId}
                filename={uploadedFilename}
                token={token}
                onReset={inboxDoc ? undefined : () => {
                  setDocumentId(null);
                  setUploadedFilename(null);
                  appliedRuleIdRef.current = null;
                }}
              />
            ) : (
              <DocumentDropZone
                token={token}
                onExtracted={handleExtracted}
                scope={activeEntityId ? { entityId: activeEntityId } : undefined}
                isSubmitting={isSubmitting}
                submitError={submitError && !submitError.toLowerCase().includes("split") ? submitError : ""}
                primaryLabelText="Upload an invoice or receipt"
                secondaryLabelText="PDF, JPG or PNG — we'll read it and pre-fill the fields below"
                customIcon={
                  <div className="figma-uploader-icon">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="12" y1="18" x2="12" y2="12" />
                      <line x1="9" y1="15" x2="15" y2="15" />
                    </svg>
                  </div>
                }
              />
            )}
          </div>

          <form onSubmit={handleSubmit} noValidate>
            {inboxDoc && (
              <div className="figma-form-row">
                <div className="figma-field-container" style={{ gridColumn: "span 2" }}>
                  <StaticSelect
                    label="Client"
                    required
                    value={inboxDoc.clientId}
                    options={[{ label: inboxDoc.clientName || "Client", value: inboxDoc.clientId }]}
                    onChange={() => undefined}
                    disabled
                  />
                </div>
              </div>
            )}
            {requireClientSelection && !inboxDoc && (
              <div className="figma-form-row">
                <div className="figma-field-container" style={{ gridColumn: "span 2" }}>
                  <StaticSelect
                    label="Client"
                    required
                    value={activeClientId}
                    options={[
                      { label: "Select Client", value: "" },
                      ...clients.map((client) => ({
                        label: client.name,
                        value: client.id,
                      })),
                    ]}
                    onChange={handleClientPicked}
                  />
                  {requireClientSelection && !activeClientId && (
                    <p className="transaction-field-error" style={{ marginTop: "4px", color: "#da3838", fontSize: "12px" }}>
                      A client must be selected to continue.
                    </p>
                  )}
                </div>
              </div>
            )}

            {showSelectionMessage && selectionMessage && (
              <div className="transaction-detail-error" style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "16px", color: "#da3838" }}>
                <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor" style={{ width: "20px", height: "20px" }}>
                  <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                </svg>
                <span>{selectionMessage}</span>
              </div>
            )}

            {/* Entity Name & Property Name dropdowns */}
            <div className="figma-form-row">
              <div className="figma-field-container">
                <StaticSelect
                  label="Entity Name"
                  required
                  value={activeEntityId}
                  options={[
                    { label: "Select Entity", value: "" },
                    ...entities.map((e) => ({ label: pickerLabel(e), value: e.id })),
                  ]}
                  onChange={handleEntityPicked}
                  disabled={requireClientSelection && !activeClientId}
                />
              </div>

              <div className="figma-field-container">
                <StaticSelect
                  label="Property Name"
                  required={!isSplit}
                  value={propertyId}
                  options={[
                    { label: "Select Property", value: "" },
                    ...properties.map((p) => ({ label: pickerLabel(p), value: p.id })),
                  ]}
                  onChange={handlePropertyPicked}
                  disabled={!activeEntityId || isSplit}
                />
              </div>
            </div>

            <fieldset className="transaction-detail-fields" style={{ border: "none", padding: 0, margin: 0 }} disabled={!isSelectionComplete}>
              {/* Transaction Type control */}
              <div className="figma-field-container" style={{ marginBottom: "24px" }}>
                <span className="figma-field-label">Transaction Type<em>*</em></span>
                <div className="figma-type-row">
                  <button
                    type="button"
                    className={`figma-type-btn is-income${typeButtonActive("revenue", type) ? " active" : ""}`}
                    onClick={() => handleTypeButton("revenue")}
                  >
                    <span className="figma-type-circle is-income">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="12" y1="5" x2="12" y2="19" />
                        <polyline points="19 12 12 19 5 12" />
                      </svg>
                    </span>
                    <span className="figma-type-text">Income</span>
                  </button>

                  <button
                    type="button"
                    className={`figma-type-btn is-expense${typeButtonActive("expense", type) ? " active" : ""
                      }`}
                    onClick={() => handleTypeButton("expense")}
                  >
                    <span className="figma-type-circle is-expense">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="12" y1="19" x2="12" y2="5" />
                        <polyline points="5 12 12 5 19 12" />
                      </svg>
                    </span>
                    <span className="figma-type-text">Expense</span>
                  </button>

                  <button
                    type="button"
                    // Stays selected while the contra toggle is on — a contra
                    // is reached from Personal Transaction.
                    className={`figma-type-btn is-personal${typeButtonActive("personal", type) ? " active" : ""}`}
                    onClick={() => handleTypeButton("personal")}
                  >
                    <span className="figma-type-circle is-personal">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                    </span>
                    <span className="figma-type-text">Personal Transaction</span>
                  </button>

                  <button
                    type="button"
                    className={`figma-type-btn is-cost-base${type === "cost_base" ? " active" : ""}`}
                    onClick={() => handleTypeButton("cost_base")}
                  >
                    <span className="figma-type-circle is-cost-base">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <line x1="9" y1="9" x2="15" y2="9" />
                        <line x1="9" y1="13" x2="15" y2="13" />
                      </svg>
                    </span>
                    <span className="figma-type-text">Property Cost Base</span>
                  </button>

                  <button
                    type="button"
                    className={`figma-type-btn is-balance-sheet${type === "balance_sheet" ? " active" : ""}`}
                    onClick={() => handleTypeButton("balance_sheet")}
                  >
                    <span className="figma-type-circle is-balance-sheet">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="12" y1="3" x2="12" y2="21" />
                        <line x1="4" y1="7" x2="20" y2="7" />
                        <line x1="7" y1="21" x2="17" y2="21" />
                      </svg>
                    </span>
                    <span className="figma-type-text">Balance Sheet</span>
                  </button>
                </div>
              </div>

              {/* A transfer between the entity's own accounts — cash banked, a
              bank-to-bank transfer, cash drawn for petty cash. On a statement it
              looks like an ordinary line, but no income was earned and no expense
              incurred: it is excluded from the P&L and the BAS, and it posts to
              the seeded Contra / General category rather than a real account.

              Offered on Personal Transaction only — see allowsContraFlag.

              Deliberately outside the allowsBusinessExtras block below, which
              is false for contra — placing it inside would make the toggle
              vanish the moment it was switched on. */}
              {allowsContraFlag(type) && (
                <label className="figma-toggle-container">
                  <div className="figma-toggle-info">
                    <span className="figma-toggle-title">Is this a contra entry?</span>
                    <span className="figma-toggle-desc">
                      A transfer between your own accounts — money banked, moved
                      between accounts, or drawn as cash. It has no effect on the
                      profit and loss statement or your BAS.
                    </span>
                  </div>
                  <span className="figma-switch">
                    <input
                      type="checkbox"
                      checked={type === "contra"}
                      onChange={(e) => handleContraToggle(e.target.checked)}
                    />
                    <span className="figma-switch-slider" />
                  </span>
                </label>
              )}

              {/* Category / Sub-Category dropdowns */}
              {type === "cost_base" ? (
                <div className="figma-form-row">
                  <div className="figma-field-container">
                    <StaticSelect
                      label="Category"
                      required
                      value={categoryId == null ? "" : String(categoryId)}
                      options={categorySelectOptions}
                      onChange={(value) => setCategoryId(value ? Number(value) : null)}
                    />
                  </div>
                  {costBaseSubcategoryOptions.length > 0 ? (
                    <div className="figma-field-container">
                      <StaticSelect
                        label="Subcategory"
                        value={subcategoryId == null ? "" : String(subcategoryId)}
                        options={costBaseSubcategoryOptions}
                        onChange={(value) => setSubcategoryId(value ? Number(value) : null)}
                      />
                    </div>
                  ) : (
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    background: '#f0f9ff',
                    border: '1px solid #e0f2fe',
                    color: '#0284c7',
                    borderRadius: '8px',
                    padding: '12px 16px',
                    fontSize: '13px',
                    height: '48px',
                    marginTop: '22px',
                    boxSizing: 'border-box'
                  }}>
                    No subcategory for Property Cost Base — one free-text/typeable category only.
                  </div>
                  )}
                </div>
              ) : !hidesCategoryPicker(type) ? (
                <div className="figma-form-row">
                  <div className="figma-field-container" style={!showSubcategorySelect ? { gridColumn: "span 2" } : undefined}>
                    <StaticSelect
                      label="Category"
                      required
                      value={categoryId == null ? "" : String(categoryId)}
                      options={categorySelectOptions}
                      onChange={(value) => {
                        const nextCatId = value ? Number(value) : null;
                        setCategoryId(nextCatId);
                        setSubcategoryId(null);
                        setAssetCategoryError("");

                        const selectedCat = categories.find((c) => c.id === nextCatId);
                        if (selectedCat && isCapitalWorksCategory(selectedCat.name)) {
                          setAssetInitialClass("capital_works");
                          setAssetBuilderOpen(true);
                        } else if (selectedCat && isCapitalAllowanceCategory(selectedCat.name)) {
                          setAssetInitialClass("capital_allowance");
                          setAssetBuilderOpen(true);
                        } else {
                          if (assetDraft) {
                            setAssetDraft(null);
                          }
                          setAssetBuilderOpen(false);
                          setAssetInitialClass(null);
                        }
                      }}
                    />
                  </div>

                  {showSubcategorySelect && (
                    <div className="figma-field-container">
                      <StaticSelect
                        label="Subcategory"
                        required
                        value={subcategoryId == null ? "" : String(subcategoryId)}
                        options={subcategorySelectOptions}
                        onChange={(value) => {
                          setSubcategoryId(value ? Number(value) : null);
                          setChartOfAccountId(null);
                        }}
                      />
                    </div>
                  )}
                </div>
              ) : null}

              {/* A regular-bill category (Council rates, Water, Strata, Insurance,
                  Land tax) brings "Is it a regular payment?" up here, switched on. */}
              {regular.isRegularCategory && regularPaymentSection}

              {accountSelectOptions.length > 0 && (
                <div className="figma-form-row">
                  <div className="figma-field-container">
                    <StaticSelect
                      label="Account"
                      required
                      value={chartOfAccountId == null ? "" : String(chartOfAccountId)}
                      options={[{ label: "Select account", value: "" }, ...accountSelectOptions]}
                      onChange={(value) => setChartOfAccountId(value ? Number(value) : null)}
                    />
                  </div>
                </div>
              )}

              {type === "balance_sheet" && (
                <div className="figma-form-row">
                  <div className="figma-field-container">
                    <StaticSelect
                      label="Effect on the account"
                      required
                      value={balanceSheetDirection}
                      options={BALANCE_SHEET_DIRECTION_OPTIONS}
                      onChange={(value) => setBalanceSheetDirection(value as BalanceSheetDirection)}
                    />
                  </div>
                </div>
              )}

              {type === "contra" && (
                <div className="figma-form-row">
                  <div className="figma-field-container">
                    <StaticSelect
                      label="Direction"
                      required
                      placeholder="Select direction"
                      value={contraDirection}
                      options={CONTRA_DIRECTION_OPTIONS}
                      onChange={(value) => setContraDirection(value as ContraDirection)}
                    />
                  </div>
                </div>
              )}

              {/* Description & Amount */}
              <div className="figma-form-row">
                <div className="figma-field-container">
                  <span className="figma-field-label">Description<em>*</em></span>
                  <input
                    type="text"
                    className={`figma-input${descriptionError ? " has-error" : ""}`}
                    // The description is the only record of WHICH accounts the
                    // money moved between, so the hint names both ends.
                    placeholder={
                      type !== "contra"
                        ? "Short description"
                        : "e.g. Transfer from business account to savings"
                    }
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                  {descriptionError && (
                    <p className="transaction-field-error">{descriptionError}</p>
                  )}
                </div>

                <div className="figma-field-container">
                  <span className="figma-field-label">Amount<em>*</em></span>
                  <input
                    type="number"
                    className="figma-input"
                    inputMode="decimal"
                    step="0.01"
                    placeholder="0.00"
                    value={grossAmount}
                    onKeyDown={(e) => {
                      if (e.key === "-" || e.key === "Minus") {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) => {
                      const val = e.target.value.replace(/-/g, "");
                      setGrossAmount(val);
                      setGrossAmountTouched(true);
                    }}
                    onBlur={() => setGrossAmountTouched(true)}
                  />
                  {showGrossAmountError && (
                    <p className="transaction-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4px", color: "#da3838", fontSize: "12px", fontWeight: "600" }}>
                      <svg style={{ width: "14px", height: "14px" }} viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                      </svg>
                      <span>{grossAmountError}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Invoice Date */}
              <div className="figma-form-row">
                <div className="figma-field-container">
                  <span className="figma-field-label">Date<em>*</em></span>
                  <input
                    type="date"
                    className="figma-input"
                    value={invoiceDate}
                    min="1900-01-01"
                    max="9999-12-31"
                    onChange={(e) => {
                      const val = e.target.value;
                      const yearPart = val.split("-")[0];
                      if (yearPart && yearPart.length > 4) {
                        return;
                      }
                      setInvoiceDate(val);
                      setInvoiceDateTouched(true);
                    }}
                    onBlur={() => setInvoiceDateTouched(true)}
                  />
                  {showDateError && (
                    <p className="transaction-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4px", color: "#da3838", fontSize: "12px", fontWeight: "600" }}>
                      <svg style={{ width: "14px", height: "14px" }} viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                      </svg>
                      <span>{invoiceDateError}</span>
                    </p>
                  )}
                  {!showDateError && financialYearWarning(invoiceDate) && (
                    <p role="status" style={{ marginTop: "4px", color: "#92400e", fontSize: "12px", fontWeight: 600 }}>
                      ⚠ {financialYearWarning(invoiceDate)}
                    </p>
                  )}
                </div>
                <div className="figma-field-container" />
              </div>

              {/* GST Applicable */}
              <div className="figma-form-row">
                <div className="figma-field-container">
                  <span className="figma-field-label">GST Applicable</span>
                  <div className="figma-segmented-control">
                    <button
                      type="button"
                      className={`figma-segmented-btn${showGstBreakdown ? " active" : ""}`}
                      onClick={() => setShowGstBreakdown(true)}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      className={`figma-segmented-btn${!showGstBreakdown ? " active" : ""}`}
                      onClick={() => {
                        setShowGstBreakdown(false);
                        setGstAmount("");
                      }}
                    >
                      No
                    </button>
                  </div>
                </div>

                {showGstBreakdown && (
                  <div className="figma-field-container">
                    <span className="figma-field-label">GST Amount<em>*</em></span>
                    <input
                      type="number"
                      className="figma-input"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={gstAmount}
                      onKeyDown={(e) => {
                        if (e.key === "-" || e.key === "Minus") {
                          e.preventDefault();
                        }
                      }}
                      onChange={(e) => {
                        const val = e.target.value.replace(/-/g, "");
                        setGstAmount(val);
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Add Asset.
                  The whole builder — category, name, effective life, method —
                  lives in AssetBuilder now. It used to be ~200 lines inline
                  here, duplicated again in the reconciliation drawer and a
                  third time (without the method picker at all) in the client
                  form. Choosing a non-expense type clears the draft via the
                  effect above, so nothing invalid can be submitted. */}
              {allowsBusinessExtras(type) && (
                <>
                  {assetDraft && (
                    <AssetSummaryChip
                      draft={assetDraft}
                      onRemove={() => {
                        setAssetDraft(null);
                        setAssetInitialClass(null);
                        setAssetCategoryError("");
                      }}
                    />
                  )}

                  {!assetDraft && !assetBuilderOpen && type === "expense" && (
                    <div>
                      <button
                        type="button"
                        className="figma-add-asset-trigger"
                        onClick={() => {
                          const currentCat = categories.find((c) => c.id === categoryId);
                          if (!currentCat || !isAssetEligibleCategory(currentCat.name)) {
                            if (!currentCat) {
                              setAssetCategoryError(
                                "Please select a category (Capital Works Deductions or Capital Allowances) to add an asset."
                              );
                            } else {
                              setAssetCategoryError(
                                `"${currentCat.name}" is not an asset category. To add an asset, please select Capital Works Deductions or Capital Allowances as the category.`
                              );
                            }
                            return;
                          }
                          setAssetCategoryError("");
                          const isWorks = isCapitalWorksCategory(currentCat.name);
                          setAssetInitialClass(isWorks ? "capital_works" : "capital_allowance");
                          setAssetBuilderOpen(true);
                        }}
                      >
                        + Add Asset
                      </button>
                      {assetCategoryError && (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            padding: "10px 14px",
                            borderRadius: "10px",
                            background: "rgba(218, 56, 56, 0.08)",
                            border: "1px solid rgba(218, 56, 56, 0.24)",
                            color: "#da3838",
                            fontSize: "13px",
                            fontWeight: 500,
                            marginTop: "10px",
                          }}
                        >
                          <svg style={{ width: "16px", height: "16px", flexShrink: 0 }} viewBox="0 0 20 20" fill="currentColor">
                            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                          </svg>
                          <span>{assetCategoryError}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {assetBuilderOpen && (
                    <AssetBuilder
                      initial={
                        assetDraft ||
                        (assetInitialClass ? { assetClass: assetInitialClass } : null)
                      }
                      onAssetClassChange={(newClass) => {
                        setAssetInitialClass(newClass);
                        if (newClass === "capital_works") {
                          const worksCat = categories.find((c) => isCapitalWorksCategory(c.name));
                          if (worksCat) {
                            setCategoryId(worksCat.id);
                            setSubcategoryId(null);
                            setAssetCategoryError("");
                          }
                        } else if (newClass === "capital_allowance") {
                          const allowanceCat = categories.find((c) => isCapitalAllowanceCategory(c.name));
                          if (allowanceCat) {
                            setCategoryId(allowanceCat.id);
                            setSubcategoryId(null);
                            setAssetCategoryError("");
                          }
                        }
                      }}
                      onCancel={() => {
                        setAssetBuilderOpen(false);
                        setAssetInitialClass(null);
                        setAssetCategoryError("");
                      }}
                      onSubmit={(draft) => {
                        setAssetDraft(draft);
                        setAssetBuilderOpen(false);
                        setAssetInitialClass(null);
                        setAssetCategoryError("");
                        if (draft.assetClass === "capital_works") {
                          const worksCat = categories.find((c) => isCapitalWorksCategory(c.name));
                          if (worksCat) setCategoryId(worksCat.id);
                        } else if (draft.assetClass === "capital_allowance") {
                          const allowanceCat = categories.find((c) => isCapitalAllowanceCategory(c.name));
                          if (allowanceCat) setCategoryId(allowanceCat.id);
                        }
                      }}
                    />
                  )}

                  {/* Part of this was private use. Expense only — the backend
                rejects a personal split on any other type, and the wholly
                private case is the "Personal Transaction" type instead. */}
                  {allowsPersonalPortion(type) && (
                    <label className="figma-toggle-container">
                      <div className="figma-toggle-info">
                        <span className="figma-toggle-title">Was part of this personal?</span>
                        <span className="figma-toggle-desc">Split this transaction between business and personal use. Only the business share is deductible.</span>
                      </div>
                      <span className="figma-switch">
                        <input
                          type="checkbox"
                          checked={isPersonal}
                          onChange={(e) => setIsPersonal(e.target.checked)}
                        />
                        <span className="figma-switch-slider" />
                      </span>
                    </label>
                  )}

                  {allowsPersonalPortion(type) && isPersonal && (
                    <div className="figma-personal-alloc-section">
                      <div className="figma-form-row">
                        <div className="figma-field-container">
                          <StaticSelect
                            label="Personal Allocation"
                            value={personalAllocationType}
                            options={[
                              { label: "Percentage", value: "percentage" },
                              { label: "Amount", value: "amount" },
                            ]}
                            onChange={(value) => setPersonalAllocationType(value as "percentage" | "amount")}
                          />
                        </div>
                        <div className="figma-field-container">
                          <span className="figma-field-label">
                            {personalAllocationType === "percentage" ? "Personal %" : "Personal Amount"}
                          </span>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            className="figma-input"
                            value={personalValue}
                            onKeyDown={(e) => {
                              if (e.key === "e" || e.key === "E" || e.key === "-" || e.key === "+" || e.key === "Minus") {
                                e.preventDefault();
                              }
                              if (e.key === ".") {
                                const input = e.currentTarget;
                                const value = input.value;
                                const hasDot = value.includes(".");
                                if (hasDot) {
                                  const selectionStart = input.selectionStart ?? 0;
                                  const selectionEnd = input.selectionEnd ?? 0;
                                  const selectedText = value.substring(selectionStart, selectionEnd);
                                  if (!selectedText.includes(".")) {
                                    e.preventDefault();
                                  }
                                }
                              }
                            }}
                            onChange={(e) => {
                              const cleanVal = e.target.value.replace(/[^0-9.]/g, "");
                              const parts = cleanVal.split(".");
                              const finalVal = parts.length > 1 ? parts[0] + "." + parts.slice(1).join("") : parts[0];
                              setPersonalValue(finalVal);
                            }}
                          />
                        </div>
                      </div>

                      <div className="figma-portion-wrapper">
                        <div className="figma-portion-box">
                          <span className="figma-portion-label">Business portion (deductible)</span>
                          <span className="figma-portion-value">A$ {formatAmountAU(businessPortion)}</span>
                        </div>
                        <div className="figma-portion-box">
                          <span className="figma-portion-label">Personal portion</span>
                          <span className="figma-portion-value">A$ {formatAmountAU(personalPortion)}</span>
                        </div>
                      </div>

                      {personalSplitError && (
                        <p role="alert" style={{ color: "#da3838", fontSize: 13, fontWeight: 600, margin: "8px 0 0" }}>
                          {personalSplitError}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Is it a regular payment? — here unless the category moved it up (below Category). */}
                  {type === "expense" && !regular.isRegularCategory && regularPaymentSection}

                  {/* Is this a split transaction? */}
                  <label className="figma-toggle-container">
                    <div className="figma-toggle-info">
                      <span className="figma-toggle-title">Is this a split transaction?</span>
                      <span className="figma-toggle-desc">Divide this transaction across multiple categories</span>
                    </div>
                    <span className="figma-switch">
                      <input
                        type="checkbox"
                        checked={isSplit}
                        onChange={(e) => handleSplitToggle(e.target.checked)}
                      />
                      <span className="figma-switch-slider" />
                    </span>
                  </label>

                  {isSplit && (
                    <div className="transaction-split-section" style={{ marginBottom: "24px", padding: "4px 16px 20px 16px", borderLeft: `2px solid ${isDark ? "var(--border)" : "#eaecf0"}` }}>
                      {splitRows.map((row, index) => {
                        const rowError = splitErrors[row.id];
                        const propertyError = (rowError === "Choose a property." || rowError === "Property already used in another split.") ? rowError : undefined;
                        const amountError = rowError === "Enter a positive amount." ? rowError : undefined;

                        return (
                          <div key={row.id} className="transaction-split-row" style={{ display: "flex", gap: "16px", marginBottom: "16px", alignItems: "flex-start" }}>
                            <div className="figma-field-container" style={{ flex: 2 }}>
                              <StaticSelect
                                label="Property Name"
                                required
                                value={row.propertyId}
                                options={[
                                  { label: "Select Property", value: "" },
                                  ...splitPropertyBaseOptions,
                                ]}
                                onChange={(value) => updateSplitRow(row.id, { propertyId: value })}
                              />
                              {propertyError && <span style={{ color: "#da3838", fontSize: "11px" }}>{propertyError}</span>}
                            </div>

                            <div className="figma-field-container" style={{ flex: 1 }}>
                              <span className="figma-field-label">Amount<em>*</em></span>
                              <input
                                type="number"
                                className="figma-input"
                                placeholder="0.00"
                                value={row.amount}
                                onChange={(e) => updateSplitRow(row.id, { amount: e.target.value })}
                              />
                              {amountError && <span style={{ color: "#da3838", fontSize: "11px" }}>{amountError}</span>}
                            </div>

                            <button
                              type="button"
                              style={{
                                background: "transparent",
                                border: "none",
                                color: "#da3838",
                                fontWeight: "600",
                                fontSize: "14px",
                                cursor: "pointer",
                                padding: "12px 0",
                                marginTop: "22px",
                              }}
                              disabled={splitRows.length <= 1}
                              onClick={() => removeSplitRow(row.id)}
                            >
                              Remove
                            </button>
                          </div>
                        );
                      })}

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "16px" }}>
                        <span style={{ fontSize: "13px", fontWeight: "600", color: grossAmount && !splitMatches ? "#da3838" : "#667085" }}>
                          {grossAmount && !Number.isNaN(grossNumberValue)
                            ? `Split total: ${formatAmountAU(splitTotal)} of ${formatAmountAU(grossNumberValue)}`
                            : "Enter the total amount above to validate splits."}
                        </span>
                        <button
                          type="button"
                          className="figma-bulk-import-btn"
                          onClick={addSplitRow}
                          disabled={properties.length < 2}
                        >
                          + Add Property
                        </button>
                      </div>
                    </div>
                  )}

                </>
              )}

              {/* Internal Remarks */}
              <div className="figma-form-row">
                <div className="figma-field-container" style={{ gridColumn: "span 2" }}>
                  <span className="figma-field-label">Internal Remarks</span>
                  <textarea
                    className="figma-textarea"
                    placeholder="Notes visible only to your team"
                    value={internalRemarks}
                    onChange={(e) => setInternalRemarks(e.target.value)}
                  />
                </div>
              </div>

              {submitError && !submitError.toLowerCase().includes("split") && (
                <p className="transaction-field-error" style={{ color: "#da3838", fontWeight: "600", marginBottom: "16px" }}>
                  {submitError}
                </p>
              )}

              {/* Form actions */}
              <div className="figma-form-actions">
                <Link href={effectiveBackHref} className="figma-cancel-btn">
                  Cancel
                </Link>
                <button
                  type="submit"
                  className="figma-save-btn"
                  disabled={!canSubmit || isSubmitting}
                >
                  {isSubmitting
                    ? (isReviewing ? "Saving Transaction…" : "Adding Transaction…")
                    : (isReviewing ? "Save Transaction" : "Save Transaction")}
                </button>
              </div>
            </fieldset>
          </form>
        </div>
      </div>

      {isBulkOpen && (
        <BulkImportModal
          entities={entities}
          properties={properties}
          defaultEntityId={activeEntityId}
          defaultPropertyId={propertyId}
          onEntityChange={(id) => {
            setActiveEntityId(id);
            setIsEditingEntity(!id);
            setIsEditingProperty(true);
          }}
          onClose={() => setIsBulkOpen(false)}
          onImport={handleBulkImport}
        />
      )}
      {feedback ? (
        <TransactionFeedbackModal
          tone={feedback.tone}
          title={feedback.title}
          message={feedback.message}
          onClose={() => {
            setFeedback(null);
            if (feedback.tone === "success") {
              router.push(effectiveBackHref);
            }
          }}
        />
      ) : null}
    </div>
  );
}

type ConditionRow = { id: string; field: string; operator: string; value: string };

const RULE_FIELDS = ["description", "bank_text", "amount", "payee"];
const RULE_FIELD_LABELS: Record<string, string> = {
  description: "Description",
  bank_text: "Bank text",
  amount: "Amount",
  payee: "Payee",
};
const RULE_OPERATORS = ["contains", "equals", "starts_with", "greater_than", "less_than"];
const RULE_OPERATOR_LABELS: Record<string, string> = {
  contains: "Contains",
  equals: "Equals",
  starts_with: "Starts with",
  greater_than: "Is greater than",
  less_than: "Is less than",
};

function makeConditionId() {
  return Math.random().toString(36).slice(2);
}

function RuleModal({
  entityId: fixedEntityId,
  rule,
  onClose,
  onSaved,
}: {
  entityId?: string;
  rule?: CoreTransactionRule | null;
  onClose: () => void;
  onSaved: (rule: CoreTransactionRule) => void;
}) {
  const mode = rule ? "edit" : "create";

  const [token, setToken] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [entities, setEntities] = useState<EntityOption[]>([]);
  const [properties, setProperties] = useState<{ id: string; name: string }[]>([]);
  const [categories, setCategories] = useState<CoreTransactionCategory[]>([]);
  const [subcategories, setSubcategories] = useState<CoreTransactionSubcategory[]>([]);

  const [ruleName, setRuleName] = useState(rule?.name ?? "");
  const [clientId, setClientId] = useState("");
  const [entityId, setEntityId] = useState(fixedEntityId ?? rule?.entityId ?? "");
  const [propertyId, setPropertyId] = useState(rule?.propertyId ?? "");
  const [matchMode, setMatchMode] = useState(rule?.matchMode ?? "all");
  const [conditions, setConditions] = useState<ConditionRow[]>(() =>
    rule && rule.conditions.length > 0
      ? rule.conditions.map((c) => ({
        id: makeConditionId(),
        field: c.field,
        operator: c.operator,
        value: String(c.value ?? ""),
      }))
      : [{ id: makeConditionId(), field: "description", operator: "contains", value: "" }],
  );
  const [assignedType, setAssignedType] = useState<"expense" | "revenue">(
    (rule?.assignedType as "expense" | "revenue") ?? "expense",
  );
  const [categoryId, setCategoryId] = useState<string>(
    rule ? String(rule.assignedCategoryId) : "",
  );
  const [subcategoryId, setSubcategoryId] = useState<string>(
    rule ? String(rule.assignedSubcategoryId) : "",
  );
  const [autoConfirm, setAutoConfirm] = useState(rule?.autoConfirm ?? false);
  const [enabled, setEnabled] = useState(rule?.isEnabled ?? true);
  // A standing private-use share for everything this rule matches — "this
  // vendor is always 30% personal". Expense-only, like the split itself.
  const [rulePersonalPercentage, setRulePersonalPercentage] = useState<string>(
    rule?.assignedPersonalPercentage != null
      ? String(rule.assignedPersonalPercentage)
      : "",
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [entitiesLoaded, setEntitiesLoaded] = useState(false);
  const [propertiesLoaded, setPropertiesLoaded] = useState(false);

  const isSelectionComplete = !!entityId && (!propertiesLoaded || properties.length > 0);
  const showSelectionMessage = !isSelectionComplete && (!!fixedEntityId || !!clientId);

  const selectionMessage = useMemo(() => {
    if (isSelectionComplete) return null;
    if (!token) return null;

    const clientSelectedIfNeeded = fixedEntityId || !!clientId;
    if (!clientSelectedIfNeeded) return null;

    if (!entityId) {
      const zeroEntities = !fixedEntityId && entitiesLoaded && entities.length === 0;
      if (zeroEntities) {
        return "Add an entity to proceed";
      }
      return "An entity must be selected to continue.";
    }

    const zeroProperties = propertiesLoaded && properties.length === 0;
    if (zeroProperties) {
      return "Add a property to proceed";
    }
    return "A property must be selected to continue.";
  }, [isSelectionComplete, token, fixedEntityId, clientId, entitiesLoaded, entities.length, entityId, propertiesLoaded, properties.length]);

  useEffect(() => {
    if (fixedEntityId) {
      setEntitiesLoaded(true);
    }
  }, [fixedEntityId]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      const session = (await getSession()) as SessionWithIdToken | null;
      const t = session?.getIdToken().getJwtToken() ?? null;
      if (cancelled) return;
      setToken(t);
    }
    init();
    return () => { cancelled = true; };
  }, []);

  // Load the accountant's clients to drive the client → entity → property cascade.
  useEffect(() => {
    if (fixedEntityId || !token) return;
    let cancelled = false;
    fetch("/api/users/me/clients?scope=mine", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data: { clients?: ClientOption[] } | null) => {
        if (!cancelled && data) setClients(data.clients ?? []);
      })
      .catch(() => null);
    return () => { cancelled = true; };
  }, [fixedEntityId, token]);

  // Load entities for the selected client.
  useEffect(() => {
    if (fixedEntityId || !token) return;
    if (!clientId) { setEntities([]); setEntitiesLoaded(true); return; }
    let cancelled = false;
    setEntitiesLoaded(false);
    fetch(`/api/entities?client_id=${encodeURIComponent(clientId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data: { items?: EntityOption[] } | null) => {
        if (!cancelled && data) setEntities(data.items ?? []);
      })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setEntitiesLoaded(true);
      });
    return () => { cancelled = true; };
  }, [fixedEntityId, token, clientId]);

  // Edit mode: resolve the client owning the rule's entity so the cascade is pre-filled.
  useEffect(() => {
    if (fixedEntityId || !token || !rule?.entityId || clientId) return;
    let cancelled = false;
    fetch(`/api/entities/${encodeURIComponent(rule.entityId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data: { createdFor?: string } | null) => {
        if (!cancelled && data?.createdFor) setClientId(String(data.createdFor));
      })
      .catch(() => null);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedEntityId, token, rule?.entityId]);

  useEffect(() => {
    if (!token || !entityId) { setProperties([]); setPropertiesLoaded(false); return; }
    let cancelled = false;
    setPropertiesLoaded(false);
    fetch(`/api/entities/${encodeURIComponent(entityId)}/properties`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data: { items?: { id: string; name: string }[] } | null) => {
        if (!cancelled && data) setProperties(data.items ?? []);
      })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setPropertiesLoaded(true);
      });
    return () => { cancelled = true; };
  }, [token, entityId]);

  useEffect(() => {
    if (!token || !assignedType) { setCategories([]); return; }
    let cancelled = false;
    fetch(`/api/transactions/categories?type=${encodeURIComponent(assignedType)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data: { items?: CoreTransactionCategory[] } | null) => {
        if (!cancelled && data) {
          setCategories(data.items ?? []);
          setCategoryId((prev) => {
            const valid = (data.items ?? []).some((c) => String(c.id) === prev);
            return valid ? prev : "";
          });
        }
      })
      .catch(() => null);
    return () => { cancelled = true; };
  }, [token, assignedType]);

  useEffect(() => {
    setSubcategories([]);
    if (!token || !categoryId) { return; }
    let cancelled = false;
    fetch(`/api/transactions/categories/${encodeURIComponent(categoryId)}/sub-categories`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data: { items?: CoreTransactionSubcategory[] } | null) => {
        if (!cancelled && data) {
          const loaded = data.items ?? [];
          setSubcategories(loaded);
          const actual = loaded.filter((s) => s.name.toLowerCase() !== "general");
          if (actual.length === 0 && loaded.length > 0) {
            setSubcategoryId(String(loaded[0].id));
          } else {
            setSubcategoryId((prev) => {
              const valid = loaded.some((c) => String(c.id) === prev);
              return valid ? prev : "";
            });
          }
        }
      })
      .catch(() => null);
    return () => { cancelled = true; };
  }, [token, categoryId]);

  function addCondition() {
    setConditions((prev) => [
      ...prev,
      { id: makeConditionId(), field: "description", operator: "contains", value: "" },
    ]);
  }

  function removeCondition(id: string) {
    setConditions((prev) => prev.filter((c) => c.id !== id));
  }

  function updateCondition(id: string, patch: Partial<Omit<ConditionRow, "id">>) {
    setConditions((prev) => prev.map((c) => c.id === id ? { ...c, ...patch } : c));
  }

  // Blank means "no private-use portion" and is the common case, so an empty
  // field is valid; only a value outside (0,100) is an error.
  const rulePersonalPercentageValue = Number.parseFloat(rulePersonalPercentage) || 0;
  const rulePersonalError =
    assignedType === "expense" &&
      rulePersonalPercentage.trim() !== "" &&
      (rulePersonalPercentageValue <= 0 || rulePersonalPercentageValue >= 100)
      ? "Personal use must be above 0 and under 100%."
      : "";

  const canSave =
    isSelectionComplete &&
    Boolean(ruleName.trim()) &&
    Boolean(entityId) &&
    conditions.every((c) => c.field && c.operator && c.value.trim()) &&
    Boolean(categoryId) &&
    Boolean(subcategoryId) &&
    !rulePersonalError &&
    !isSaving;

  async function handleSave() {
    if (!token || !canSave) return;
    setIsSaving(true);
    setSaveError("");
    try {
      const body = {
        name: ruleName.trim(),
        property_id: propertyId || null,
        match_mode: matchMode,
        conditions: conditions.map((c) => ({ field: c.field, operator: c.operator, value: c.value })),
        assigned_type: assignedType,
        assigned_category_id: Number(categoryId),
        assigned_subcategory_id: Number(subcategoryId),
        auto_confirm: autoConfirm,
        is_enabled: enabled,
        // Always sent, so clearing the field on an edit clears the stored
        // value: the API treats 0 as "no private-use portion" and omitting the
        // field as "leave whatever is there".
        assigned_personal_percentage:
          assignedType === "expense" ? rulePersonalPercentageValue : 0,
      };

      let res: Response;
      if (mode === "edit" && rule) {
        res = await fetch(
          `/api/entities/${encodeURIComponent(entityId)}/transaction-rules/${encodeURIComponent(rule.id)}`,
          {
            method: "PATCH",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
      } else {
        res = await fetch(
          `/api/entities/${encodeURIComponent(entityId)}/transaction-rules`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { message?: string };
        setSaveError(err.message || `Failed to save rule (${res.status})`);
        return;
      }
      const saved = (await res.json()) as Record<string, unknown>;
      onSaved(normalizeRule(saved));
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Unexpected error");
    } finally {
      setIsSaving(false);
    }
  }

  const clientSelectOptions: SelectOption[] = [
    { label: "Select client", value: "" },
    ...clients.map((c) => ({ label: c.name, value: c.id })),
  ];

  const entitySelectOptions: SelectOption[] = fixedEntityId
    ? []
    : [
      { label: "Select entity", value: "" },
      ...entities.map((e) => ({ label: e.name, value: e.id })),
    ];

  const propertySelectOptions: SelectOption[] = [
    { label: "All Properties", value: "" },
    ...properties.map((p) => ({ label: p.name, value: p.id })),
  ];

  const categorySelectOptions: SelectOption[] = [
    { label: "Select category", value: "" },
    ...categories.map((c) => ({ label: c.name, value: String(c.id) })),
  ];

  const subcategorySelectOptions: SelectOption[] = [
    { label: "Select sub-category", value: "" },
    ...subcategories.map((c) => ({ label: c.name, value: String(c.id) })),
  ];
  const showSubcategorySelect =
    !!categoryId &&
    subcategories.some((s) => s.name.toLowerCase() !== "general");

  const fieldSelectOptions: SelectOption[] = RULE_FIELDS.map((f) => ({
    label: RULE_FIELD_LABELS[f] ?? f,
    value: f,
  }));
  const operatorSelectOptions: SelectOption[] = RULE_OPERATORS.map((o) => ({
    label: RULE_OPERATOR_LABELS[o] ?? o,
    value: o,
  }));

  return (
    <div className="transaction-modal-layer">
      <button
        type="button"
        className="transaction-modal-backdrop"
        aria-label="Close rule"
        onClick={onClose}
      />
      <section className="transaction-modal transaction-rule-modal">
        <header className="transaction-modal-header">
          <div>
            <h2>{mode === "edit" ? "Edit Rule" : "Create Rule"}</h2>
            <p>Rules only apply to unreviewed transactions</p>
          </div>
          <button type="button" aria-label="Close rule" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="transaction-modal-body rule-modal-body">
          <label className="transaction-field">
            <span className="transaction-field-label">Rule Name<em>*</em></span>
            <input
              type="text"
              placeholder="e.g., Rental income"
              value={ruleName}
              onChange={(event) => setRuleName(event.target.value)}
            />
          </label>

          <h3>Entity & Property</h3>
          {!fixedEntityId && (
            <>
              <StaticSelect
                label="Client Name"
                value={clientId}
                options={clientSelectOptions}
                onChange={(v) => { setClientId(v); setEntityId(""); setPropertyId(""); }}
                showSearch
                className="is-full-width"
              />
              {clients.length > 0 && !clientId && (
                <p className="transaction-field-error" style={{ marginTop: "6px", marginBottom: "0px" }}>
                  <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="white">
                    <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                  </svg>
                  A client must be selected to continue.
                </p>
              )}
              {clients.length === 0 && (
                <p style={{ color: "#d92d20", fontSize: "14px", marginTop: "6px", marginBottom: "0px" }}>
                  To create a rule, please add a client to your account first.
                </p>
              )}
            </>
          )}
          <div className="transaction-two-grid">
            {!fixedEntityId && (
              <StaticSelect
                label="Entity"
                required
                value={entityId}
                options={entitySelectOptions}
                onChange={(v) => { setEntityId(v); setPropertyId(""); }}
                disabled={!clientId}
              />
            )}
            <StaticSelect
              label="Property"
              value={propertyId}
              options={propertySelectOptions}
              onChange={setPropertyId}
              disabled={!fixedEntityId && !clientId}
            />
          </div>

          {showSelectionMessage && selectionMessage && (
            <div className="transaction-detail-error" style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "12px", marginBottom: "12px" }}>
              <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
              </svg>
              <span>{selectionMessage}</span>
            </div>
          )}

          <fieldset className="transaction-detail-fields" disabled={!isSelectionComplete}>
            <h3>If</h3>
            <section className="rule-condition-card">
              <div className="rule-match-row">
                <span>Match</span>
                <StaticSelect
                  value={matchMode}
                  options={[
                    { label: "All", value: "all" },
                    { label: "Any", value: "any" },
                  ]}
                  onChange={setMatchMode}
                  className="is-mini"
                />
                <span>of the following:</span>
              </div>
              {conditions.map((cond, idx) => (
                <div key={cond.id} className={`rule-condition-row${conditions.length > 1 ? " has-remove-button" : ""}`}>
                  <StaticSelect
                    value={cond.field}
                    options={fieldSelectOptions}
                    onChange={(v) => updateCondition(cond.id, { field: v })}
                  />
                  <StaticSelect
                    value={cond.operator}
                    options={operatorSelectOptions}
                    onChange={(v) => updateCondition(cond.id, { operator: v })}
                  />
                  <input
                    type="text"
                    placeholder="Enter value"
                    value={cond.value}
                    onChange={(e) => updateCondition(cond.id, { value: e.target.value })}
                  />
                  {conditions.length > 1 && (
                    <button
                      type="button"
                      className="rule-condition-remove-btn"
                      aria-label={`Remove condition ${idx + 1}`}
                      onClick={() => removeCondition(cond.id)}
                      title="Remove condition"
                    >
                      <TrashIcon />
                    </button>
                  )}
                </div>
              ))}
              <button type="button" className="rule-add-condition" onClick={addCondition}>
                + Add a condition
              </button>
            </section>

            <h3>Then Assign</h3>
            <div className="transaction-type-control">
              <span className="transaction-field-label">Transaction Type<em>*</em></span>
              <div>
                <button
                  type="button"
                  className={assignedType === "expense" ? "is-selected" : ""}
                  onClick={() => { setAssignedType("expense"); setCategoryId(""); setSubcategoryId(""); }}
                >
                  Expense
                </button>
                <button
                  type="button"
                  className={assignedType === "revenue" ? "is-selected is-revenue" : ""}
                  onClick={() => { setAssignedType("revenue"); setCategoryId(""); setSubcategoryId(""); }}
                >
                  Revenue
                </button>
              </div>
            </div>
            <StaticSelect
              label="Category"
              required
              value={categoryId}
              options={categorySelectOptions}
              onChange={(v) => { setCategoryId(v); setSubcategoryId(""); }}
            />
            {showSubcategorySelect && (
              <div className="transaction-field-animate">
                <StaticSelect
                  label="Sub Category"
                  required
                  value={subcategoryId}
                  options={subcategorySelectOptions}
                  onChange={setSubcategoryId}
                />
              </div>
            )}

            {/* Standing private-use share. Expense only, and optional — most
                rules have none. It pre-fills the Add Transaction form rather
                than writing anything on its own, so whoever saves the
                transaction still sees and owns the split. */}
            {assignedType === "expense" && (
              <div className="transaction-field-animate">
                <label className="transaction-field-label" htmlFor="rule-personal-pct">
                  Personal use % <span style={{ fontWeight: 400, opacity: 0.65 }}>(optional)</span>
                </label>
                <input
                  id="rule-personal-pct"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="100"
                  step="any"
                  className="figma-input"
                  placeholder="e.g. 30 — leave blank if fully business"
                  value={rulePersonalPercentage}
                  onChange={(e) => {
                    const clean = e.target.value.replace(/[^0-9.]/g, "");
                    const parts = clean.split(".");
                    setRulePersonalPercentage(
                      parts.length > 1 ? `${parts[0]}.${parts.slice(1).join("")}` : parts[0],
                    );
                  }}
                />
                <p style={{ fontSize: 12.5, opacity: 0.7, margin: "6px 0 0" }}>
                  Matching transactions are pre-filled with this private-use share. Only the
                  business portion is deductible.
                </p>
                {rulePersonalError && (
                  <p role="alert" style={{ color: "#da3838", fontSize: 13, fontWeight: 600, margin: "6px 0 0" }}>
                    {rulePersonalError}
                  </p>
                )}
              </div>
            )}

            <ToggleCard
              checked={autoConfirm}
              onChange={setAutoConfirm}
              title="Automatically confirm transactions this rule applies to"
              subtitle="If disabled, the rule will suggest the category but require manual confirmation"
            />
            <ToggleCard
              checked={enabled}
              onChange={setEnabled}
              title="Enable this rule"
              subtitle="If disabled, the rule will not be applied to transactions"
              green
            />

            {saveError && (
              <p className="transaction-warning-card" role="alert">{saveError}</p>
            )}
          </fieldset>
        </div>

        <footer className="transaction-modal-footer">
          <button type="button" className="transaction-cancel-button" onClick={onClose} disabled={isSaving}>
            Cancel
          </button>
          <button
            type="button"
            className="transaction-save-button"
            disabled={!canSave}
            onClick={handleSave}
          >
            {isSaving ? "Saving…" : "Save"}
          </button>
        </footer>
      </section>
    </div>
  );
}

function ToggleCard({
  checked,
  onChange,
  title,
  subtitle,
  green = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  subtitle: string;
  green?: boolean;
}) {
  return (
    <button
      type="button"
      className="rule-toggle-card"
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    >
      <span
        className={`rule-toggle${checked ? " is-on" : ""}${green ? " is-green" : ""
          }`}
      >
        <i />
      </span>
      <span>
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </span>
    </button>
  );
}

export function TransactionRulesView({
  backHref = "/dashboard/accountant/transactions",
  entityId,
  isPropertyPage = false,
  disabled = false,
  disabledReason,
}: {
  backHref?: string;
  entityId?: string;
  isPropertyPage?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [query, setQuery] = useState("");
  const [rules, setRules] = useState<CoreTransactionRule[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [selectedRule, setSelectedRule] = useState<CoreTransactionRule | null>(null);
  const [showModal, setShowModal] = useState<"create" | "edit" | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadRules() {
      setIsLoading(true);
      setLoadError("");
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        const token = session?.getIdToken().getJwtToken();
        if (!token || cancelled) return;
        const url = entityId
          ? `/api/entities/${encodeURIComponent(entityId)}/transaction-rules`
          : `/api/transaction-rules`;
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok || cancelled) {
          if (!cancelled) setLoadError(`Failed to load rules (${res.status})`);
          return;
        }
        const data = (await res.json()) as { items?: Record<string, unknown>[] };
        if (!cancelled) setRules((data.items ?? []).map(normalizeRule));
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "Unexpected error");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    loadRules();
    return () => { cancelled = true; };
  }, [entityId]);

  async function handleDelete(rule: CoreTransactionRule) {
    const targetEntityId = entityId || rule.entityId;
    if (!targetEntityId) return;
    setDeletingId(rule.id);
    setDeleteError("");
    try {
      const session = (await getSession()) as SessionWithIdToken | null;
      const token = session?.getIdToken().getJwtToken();
      if (!token) {
        setDeleteError("Session expired. Please refresh the page.");
        return;
      }
      const res = await fetch(
        `/api/entities/${encodeURIComponent(targetEntityId)}/transaction-rules/${encodeURIComponent(rule.id)}`,
        { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
      );
      if (res.ok) {
        setRules((prev) => prev.filter((r) => r.id !== rule.id));
      } else {
        const err = await res.json().catch(() => ({})) as { message?: string };
        setDeleteError(err.message || `Failed to delete rule (${res.status})`);
      }
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Unexpected error deleting rule");
    } finally {
      setDeletingId(null);
    }
  }

  function handleSaved(saved: CoreTransactionRule) {
    setRules((prev) => {
      const idx = prev.findIndex((r) => r.id === saved.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [saved, ...prev];
    });
    setShowModal(null);
    setSelectedRule(null);
  }

  const filteredRules = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return rules;
    return rules.filter((rule) =>
      rule.name.toLowerCase().includes(normalized) ||
      rule.conditions.some((c) => `${c.field} ${c.operator} ${c.value}`.toLowerCase().includes(normalized)),
    );
  }, [query, rules]);

  if (isPropertyPage) {
    return (
      <div className="property-page-rules-container">
        {deleteError && (
          <p className="transaction-warning-card" role="alert">{deleteError}</p>
        )}

        {isLoading ? (
          <div className="transactions-showing-copy py-10">Loading rules…</div>
        ) : loadError ? (
          <div className="transactions-showing-copy">{loadError}</div>
        ) : rules.length === 0 ? (
          <div className="property-rules-empty-card">
            <div className="property-rules-empty-header">
              {/* <h2>Transaction Rules</h2> */}
            </div>
            <div className="property-rules-empty-content">
              <div className="property-rules-icon-box">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="property-rules-gear-icon"
                >
                  <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.1a2 2 0 0 1-1-1.72v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </div>
              <h3>No transaction rules yet</h3>
              <p>
                Create rules to automatically classify your transactions by category, subcategory, and type.
              </p>
              <button
                type="button"
                className="premium-docs-upload-btn"
                disabled={disabled}
                title={disabled ? disabledReason : undefined}
                style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                onClick={() => { setSelectedRule(null); setShowModal("create"); }}
              >
                Create Rule
              </button>
            </div>
          </div>
        ) : (
          <section className="transactions-page transaction-rules-page">
            <div className="transactions-page-head">
              <div>
                <h1>Transaction Rules</h1>
                <p>Automate transaction categorisation with custom rules</p>
              </div>
              <button
                type="button"
                className="transaction-green-button"
                disabled={disabled}
                title={disabled ? disabledReason : undefined}
                style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                onClick={() => { setSelectedRule(null); setShowModal("create"); }}
              >
                <span>+</span>
                New Rule
              </button>
            </div>

            <section className="transaction-rule-search-card">
              <div className="transaction-rule-search">
                <SearchIcon />
                <input
                  type="text"
                  value={query}
                  placeholder="Search by name or conditions"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
            </section>

            <div className="transaction-rule-table-wrap">
              <table className="transaction-rule-table">
                <thead>
                  <tr>
                    <th>Rule Name</th>
                    <th>Conditions</th>
                    <th>Assigns</th>
                    <th>Auto-Confirm</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRules.length === 0 ? (
                    <tr>
                      <td colSpan={6}>
                        <div className="transactions-empty-state">
                          <strong>No rules match your search.</strong>
                        </div>
                      </td>
                    </tr>
                  ) : filteredRules.map((rule) => (
                    <tr key={rule.id}>
                      <td>
                        <button
                          type="button"
                          disabled={disabled}
                          title={disabled ? disabledReason : undefined}
                          style={disabled ? { cursor: "not-allowed" } : undefined}
                          onClick={() => { setSelectedRule(rule); setShowModal("edit"); }}
                        >
                          {rule.name}
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                          </svg>
                        </button>
                      </td>
                      <td>
                        {rule.conditions.map((c, i) => (
                          <span key={i} className="rule-property-pill">
                            {RULE_FIELD_LABELS[c.field] ?? c.field}{" "}
                            {RULE_OPERATOR_LABELS[c.operator] ?? c.operator}{" "}
                            &ldquo;{String(c.value)}&rdquo;
                          </span>
                        ))}
                      </td>
                      <td>
                        {rule.assignedType} — #{rule.assignedCategoryId} / #{rule.assignedSubcategoryId}
                      </td>
                      <td>{rule.autoConfirm ? "Yes" : "No"}</td>
                      <td>
                        <span className="rule-status-pill">{rule.isEnabled ? "Active" : "Inactive"}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="transaction-detail-delete-button"
                          disabled={disabled || deletingId === rule.id}
                          title={disabled ? disabledReason : undefined}
                          style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                          onClick={() => handleDelete(rule)}
                          aria-label={`Delete rule ${rule.name}`}
                        >
                          {deletingId === rule.id ? "…" : (
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M3 6h18" />
                              <path d="M8 6V4h8v2" />
                              <path d="M19 6l-1 14H6L5 6" />
                            </svg>
                          )}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination copy={`Showing ${filteredRules.length} of ${rules.length} items`} />
          </section>
        )}

        {showModal && (
          <RuleModal
            entityId={entityId}
            rule={showModal === "edit" ? selectedRule : null}
            onClose={() => { setShowModal(null); setSelectedRule(null); }}
            onSaved={handleSaved}
          />
        )}
      </div>
    );
  }

  return (
    <section className="transactions-page transaction-rules-page">
      <Link href={backHref} className="entity-wizard-back transaction-back-link">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 18l-6-6 6-6" />
        </svg>
        Back
      </Link>

      <div className="transactions-page-head">
        <div>
          <h1>Transaction Rules</h1>
          <p>Automate transaction categorisation with custom rules</p>
        </div>
        <button
          type="button"
          className="transaction-green-button"
          disabled={disabled}
          title={disabled ? disabledReason : undefined}
          style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
          onClick={() => { setSelectedRule(null); setShowModal("create"); }}
        >
          <span>+</span>
          New Rule
        </button>
      </div>

      <section className="transaction-rule-search-card">
        <div className="transaction-rule-search">
          <SearchIcon />
          <input
            type="text"
            value={query}
            placeholder="Search by name or conditions"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </section>

      {deleteError && (
        <p className="transaction-warning-card" role="alert">{deleteError}</p>
      )}

      {isLoading ? (
        <div className="transactions-showing-copy">Loading rules…</div>
      ) : loadError ? (
        <div className="transactions-showing-copy">{loadError}</div>
      ) : (
        <>
          <div className="transaction-rule-table-wrap">
            <table className="transaction-rule-table">
              <thead>
                <tr>
                  <th>Rule Name</th>
                  <th>Conditions</th>
                  <th>Assigns</th>
                  <th>Auto-Confirm</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filteredRules.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="transactions-empty-state">
                        <strong>{rules.length === 0 ? "No rules yet." : "No rules match your search."}</strong>
                      </div>
                    </td>
                  </tr>
                ) : filteredRules.map((rule) => (
                  <tr key={rule.id}>
                    <td>
                      <button
                        type="button"
                        disabled={disabled}
                        title={disabled ? disabledReason : undefined}
                        style={disabled ? { cursor: "not-allowed" } : undefined}
                        onClick={() => { setSelectedRule(rule); setShowModal("edit"); }}
                      >
                        {rule.name}
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                        </svg>
                      </button>
                    </td>
                    <td>
                      {rule.conditions.map((c, i) => (
                        <span key={i} className="rule-property-pill">
                          {RULE_FIELD_LABELS[c.field] ?? c.field}{" "}
                          {RULE_OPERATOR_LABELS[c.operator] ?? c.operator}{" "}
                          &ldquo;{String(c.value)}&rdquo;
                        </span>
                      ))}
                    </td>
                    <td>
                      {rule.assignedType} — #{rule.assignedCategoryId} / #{rule.assignedSubcategoryId}
                    </td>
                    <td>{rule.autoConfirm ? "Yes" : "No"}</td>
                    <td>
                      <span className="rule-status-pill">{rule.isEnabled ? "Active" : "Inactive"}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="transaction-detail-delete-button"
                        disabled={disabled || deletingId === rule.id}
                        title={disabled ? disabledReason : undefined}
                        style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                        onClick={() => handleDelete(rule)}
                        aria-label={`Delete rule ${rule.name}`}
                      >
                        {deletingId === rule.id ? "…" : (
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M3 6h18" />
                            <path d="M8 6V4h8v2" />
                            <path d="M19 6l-1 14H6L5 6" />
                          </svg>
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination copy={`Showing ${filteredRules.length} of ${rules.length} items`} />
        </>
      )}

      {showModal && (
        <RuleModal
          entityId={entityId}
          rule={showModal === "edit" ? selectedRule : null}
          onClose={() => { setShowModal(null); setSelectedRule(null); }}
          onSaved={handleSaved}
        />
      )}
    </section>
  );
}

interface ConfirmationDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  isDanger?: boolean;
}

function ConfirmationDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  isDanger = false,
}: ConfirmationDialogProps) {
  return (
    <div className="transaction-modal-layer" style={{ zIndex: 9999 }}>
      <div
        className="transaction-modal-backdrop"
        style={{
          background: "rgba(15, 23, 42, 0.4)",
          cursor: "default",
        }}
      />
      <div
        className="transaction-detail-modal"
        style={{
          width: "min(100%, 380px)",
          padding: "24px",
          gap: "16px",
          display: "flex",
          flexDirection: "column",
          borderRadius: "12px",
          border: "1px solid #e2e8f0",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15), 0 10px 10px -5px rgba(0, 0, 0, 0.05)",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <h3 style={{ margin: 0, fontSize: "18px", fontWeight: 800, color: "#0f172a" }}>
            {title}
          </h3>
          <p style={{ margin: 0, fontSize: "14px", lineHeight: "1.5", color: "#475569" }}>
            {message}
          </p>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px", marginTop: "8px" }}>
          <button
            type="button"
            className="transaction-cancel-button"
            onClick={onCancel}
            style={{
              minWidth: "auto",
              minHeight: "36px",
              padding: "0 16px",
              fontSize: "13px",
              fontWeight: 800,
              borderRadius: "8px",
              cursor: "pointer",
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={isDanger ? "transaction-detail-delete-button" : "transaction-detail-edit-button"}
            onClick={onConfirm}
            style={{
              minWidth: "auto",
              minHeight: "36px",
              padding: "0 16px",
              fontSize: "13px",
              fontWeight: 800,
              borderRadius: "8px",
              cursor: "pointer",
              boxShadow: "none",
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}


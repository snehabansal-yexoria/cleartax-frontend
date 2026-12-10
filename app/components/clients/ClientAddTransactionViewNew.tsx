"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useState, useRef } from "react";
import { useTheme } from "next-themes";

import { parseCsv } from "@/src/lib/csv";
import { resolveBackTarget } from "./backTarget";
import { getSession } from "@/src/lib/session";
import { formatAmountAU, formatCurrency, formatTransactionCurrency } from "@/src/lib/currency";
import type {
  CoreAssetClass,
  CoreTransactionCategory,
  CoreTransactionSubcategory,
  CoreTransactionType,
} from "@/src/lib/coreApi";
import {
  TRANSACTION_TYPE_OPTIONS,
  allowsAssetPurchase,
  allowsBusinessExtras,
  hidesCategoryPicker,
  hidesSubcategoryPicker,
  parseTransactionType,
} from "@/src/lib/transactionTypes";
import { withoutDedicatedFlowCategories } from "@/src/lib/borrowingCost";
import { findAssetCategory, firstCategoryOfType } from "@/src/lib/assetCategory";
import { formatFileSize } from "@/app/components/DocumentsListView";
import {
  DocumentDropZone,
  type ExtractedDocumentData,
  type ExtractedMeta,
  type MatchedRule,
} from "@/app/components/DocumentDropZone";
import { EmailDocumentsHint } from "@/app/components/documentInbox/ClientEmailedDocuments";
import { DocumentPreviewPanel } from "@/app/components/DocumentPreviewPanel";
import {
  announceDropdownOpen,
  dropdownRegistryEvent,
  isDropdownRegistryEvent,
} from "@/src/lib/dropdownRegistry";
import { CURRENCY_PREFIX } from "./CurrencyFormatter";
import { displayDateAU, financialYearWarning } from "@/src/lib/dates";
import { useRegularPaymentAuto } from "@/src/lib/useRegularPaymentAuto";
import { REGULAR_FREQUENCIES, type RegularFrequency } from "@/src/lib/regularPayments";


interface SessionWithIdToken {
  getIdToken(): { getJwtToken(): string };
}

type TransactionFeedbackTone = "success" | "warning";
type ClientOption = { id: string; name: string };
type EntityOption = { id: string; name: string; createdFor?: string };
type PropertyOption = { id: string; name: string };
type BulkImportRow = Record<string, string>;

interface PropertyWithEntity {
  id: string;
  name: string;
  entityId: string;
  entityName: string;
}

const MODE_OF_TRANSACTION_OPTIONS = [
  { label: "Select mode of transaction", value: "" },
  { label: "Cash", value: "cash" },
  { label: "Bank Transfer", value: "bank_transfer" },
  { label: "Credit Card", value: "credit_card" },
  { label: "Cheque", value: "cheque" },
  { label: "Direct Debit", value: "direct_debit" },
  { label: "Other", value: "other" },
];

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

function EditPencilIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "16px", height: "16px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "16px", height: "16px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
      <path d="M12 16V5" />
      <path d="m7 10 5-5 5 5" />
      <path d="M5 19h14" />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "24px", height: "24px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM18.75 10.5h.008v.008h-.008V10.5z" />
    </svg>
  );
}

function ChecklistIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "24px", height: "24px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.03 0 1.9.693 2.166 1.638m-7.377 0A48.536 48.536 0 0112 3m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664M4.5 6.108V16.5A2.25 2.25 0 006.75 18.75h.75m-3-12.642c0-1.135.845-2.098 1.976-2.192a48.424 48.424 0 011.123-.08" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: '14px', height: '14px', fill: 'none', stroke: 'currentColor', strokeWidth: 2 }}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: '16px', height: '16px', fill: 'none', stroke: 'currentColor', strokeWidth: 2 }}>
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </svg>
  );
}

type SelectOption = {
  label: string;
  value: string;
  type?: string;
};

type StaticSelectProps = {
  label?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  className?: string;
  triggerClassName?: string;
  disabled?: boolean;
  horizontal?: boolean;
  error?: string;
};

function StaticSelect({
  label,
  value,
  options,
  onChange,
  placeholder,
  required,
  className = "",
  triggerClassName = "",
  disabled = false,
  horizontal = false,
  error,
}: StaticSelectProps) {
  const reactId = useId();
  const dropdownId = `client-tx-select-${reactId}`;
  const [isOpen, setIsOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  const selectRef = useRef<HTMLDivElement>(null);
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  useEffect(() => {
    function closeIfAnotherOpened(event: Event) {
      if (
        isDropdownRegistryEvent(event) &&
        event.detail?.id &&
        event.detail.id !== dropdownId
      ) {
        setIsOpen(false);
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
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isOpen]);

  return (
    <div
      className={`client-tx-field-wrapper ${className}`}
      style={{
        display: "flex",
        flexDirection: "column",
        minWidth: '200px',
        ...(horizontal && {
          flexDirection: 'row',
          alignItems: 'center',
          gap: '12px',
          minWidth: 'fit-content',
        }),
      }}
    >
      {label && (
        <span
          className="client-tx-field-label"
          style={{
            fontSize: '13px',
            fontWeight: '500',
            color: isDark ? 'var(--text-secondary)' : '#344054',
            marginBottom: '6px',
            display: 'inline-block',
            ...(horizontal && { margin: 0, whiteSpace: 'nowrap' }),
          }}
        >
          {label}
          {required && (
            <em
              className="client-tx-required"
              style={{
                color: '#da3838',
                fontStyle: 'normal',
                marginLeft: '3px',
              }}
            >
              *
            </em>
          )}
        </span>
      )}
      <div
        ref={selectRef}
        className={`client-tx-select${isOpen ? " is-open" : ""}${disabled ? " is-disabled" : ""}`}
        style={{ position: 'relative', width: '100%' }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setIsOpen(false);
          }
        }}
      >
        <button
          type="button"
          className={triggerClassName || "client-tx-select-trigger"}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          disabled={disabled}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: isDark ? 'var(--surface-2)' : '#ffffff',
            border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
            borderRadius: '12px',
            padding: '12px 16px',
            fontSize: '14.5px',
            fontWeight: '500',
            color: isDark ? 'var(--text-primary)' : '#1d2939',
            width: '100%',
            boxSizing: 'border-box',
            cursor: disabled ? 'not-allowed' : 'pointer',
            outline: 'none',
            textAlign: 'left',
            height: '50px',
          }}
          onClick={() => {
            if (!disabled) {
              setIsOpen((current) => !current);
            }
          }}
        >
          <span>{selected?.label || placeholder || "Select"}</span>
          <ChevronIcon />
        </button>
        {isOpen && !disabled && (
          <div
            className="client-tx-select-menu"
            role="listbox"
            style={{
              position: 'absolute',
              top: 'calc(100% + 6px)',
              left: 0,
              right: 0,
              background: isDark ? 'var(--surface-1)' : '#ffffff',
              border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              borderRadius: '12px',
              boxShadow: '0 10px 30px rgba(0, 0, 0, 0.08)',
              zIndex: 999,
              maxHeight: '250px',
              overflowY: 'auto',
              padding: '6px',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={value === option.value}
                className={value === option.value ? "is-selected" : ""}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  width: '100%',
                  padding: '11px 12px',
                  background: value === option.value ? (isDark ? 'rgba(244, 161, 23, 0.12)' : 'rgba(29, 36, 82, 0.06)') : 'transparent',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: value === option.value ? '600' : '500',
                  color: value === option.value ? (isDark ? 'var(--accent)' : '#1d2452') : (isDark ? 'var(--text-primary)' : '#1d2939'),
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
              >
                <span>{option.label}</span>
                {value === option.value && (
                  <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: '16px', height: '16px', fill: 'none', stroke: 'currentColor', strokeWidth: 2, color: isDark ? 'var(--accent)' : '#1d2452' }}>
                    <path d="M5 12l4 4 10-10" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
      {error && (
        <p
          className="client-tx-field-error"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            marginTop: "4.5px",
            color: '#da3838',
            fontSize: '11.5px',
            fontWeight: '600',
          }}
        >
          <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
          </svg>
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

function PropertyIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg
      className={className}
      style={{ width: '16px', height: '16px', flexShrink: 0, opacity: 0.8, ...style }}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  );
}

type PropertySelectProps = {
  label?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  className?: string;
  triggerClassName?: string;
  disabled?: boolean;
  error?: string;
};

function PropertySelect({
  label,
  value,
  options,
  onChange,
  placeholder = "Select Property",
  required,
  className = "",
  triggerClassName = "",
  disabled = false,
  error,
}: PropertySelectProps) {
  const reactId = useId();
  const dropdownId = `client-tx-property-select-${reactId}`;
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isMobileScreen, setIsMobileScreen] = useState(false);

  const selectRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionsListRef = useRef<HTMLDivElement>(null);

  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    setIsMobileScreen(window.innerWidth < 768);
    function handleResize() {
      setIsMobileScreen(window.innerWidth < 768);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  const filteredOptions = useMemo(() => {
    if (!searchQuery.trim()) return options;
    return options.filter((option) =>
      option.value !== "" && option.label.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [options, searchQuery]);

  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (selectRef.current && !selectRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (!isMobileScreen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("touchstart", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isOpen, isMobileScreen]);

  useEffect(() => {
    function closeIfAnotherOpened(event: Event) {
      if (
        isDropdownRegistryEvent(event) &&
        event.detail?.id &&
        event.detail.id !== dropdownId
      ) {
        setIsOpen(false);
      }
    }
    window.addEventListener(dropdownRegistryEvent, closeIfAnotherOpened);
    return () =>
      window.removeEventListener(dropdownRegistryEvent, closeIfAnotherOpened);
  }, [dropdownId]);

  useEffect(() => {
    if (isOpen) {
      announceDropdownOpen(dropdownId);
      setSearchQuery("");
      setHighlightedIndex(0);
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 80);
    }
  }, [dropdownId, isOpen]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [filteredOptions]);

  useEffect(() => {
    if (!isOpen || !optionsListRef.current || isMobileScreen) return;
    const activeEl = optionsListRef.current.children[highlightedIndex] as HTMLElement;
    if (activeEl) {
      const container = optionsListRef.current;
      const scrollBottom = container.clientHeight + container.scrollTop;
      const elementBottom = activeEl.offsetTop + activeEl.clientHeight;
      if (elementBottom > scrollBottom) {
        container.scrollTop = elementBottom - container.clientHeight;
      } else if (activeEl.offsetTop < container.scrollTop) {
        container.scrollTop = activeEl.offsetTop;
      }
    }
  }, [highlightedIndex, isOpen, isMobileScreen]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!isMobileScreen) {
          setHighlightedIndex((prev) => (filteredOptions.length > 0 ? (prev + 1) % filteredOptions.length : 0));
        }
        break;
      case "ArrowUp":
        e.preventDefault();
        if (!isMobileScreen) {
          setHighlightedIndex((prev) => (filteredOptions.length > 0 ? (prev - 1 + filteredOptions.length) % filteredOptions.length : 0));
        }
        break;
      case "Enter":
        e.preventDefault();
        if (!isMobileScreen && filteredOptions[highlightedIndex]) {
          onChange(filteredOptions[highlightedIndex].value);
          setIsOpen(false);
        }
        break;
      case "Escape":
        e.preventDefault();
        setIsOpen(false);
        break;
      case "Tab":
        setIsOpen(false);
        break;
    }
  }

  const selected = options.find((option) => option.value === value);
  const totalPropertiesCount = options.filter(o => o.value !== "").length;

  return (
    <div
      ref={selectRef}
      className={`client-tx-field-wrapper ${className}`}
      style={{
        display: "flex",
        flexDirection: "column",
        minWidth: '200px',
        position: 'relative',
      }}
      onKeyDown={handleKeyDown}
    >
      {label && (
        <span
          className="client-tx-field-label"
          style={{
            fontSize: '13px',
            fontWeight: '500',
            color: isDark ? 'var(--text-secondary)' : '#344054',
            marginBottom: '6px',
            display: 'inline-block',
          }}
        >
          {label}
          {required && (
            <em
              className="client-tx-required"
              style={{
                color: '#da3838',
                fontStyle: 'normal',
                marginLeft: '3px',
              }}
            >
              *
            </em>
          )}
        </span>
      )}
      <div
        className={`client-tx-select${isOpen ? " is-open" : ""}${disabled ? " is-disabled" : ""}`}
        style={{ position: 'relative', width: '100%' }}
      >
        <button
          type="button"
          className={triggerClassName || "client-tx-select-trigger"}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          disabled={disabled}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: isDark ? 'var(--surface-2)' : '#ffffff',
            border: `1px solid ${isOpen ? (isDark ? 'var(--accent)' : '#1c2452') : (isDark ? 'var(--border)' : '#d0d5dd')}`,
            borderRadius: '12px',
            padding: '12px 16px',
            fontSize: '14.5px',
            fontWeight: '500',
            color: isDark ? 'var(--text-primary)' : '#1d2939',
            width: '100%',
            boxSizing: 'border-box',
            cursor: disabled ? 'not-allowed' : 'pointer',
            outline: 'none',
            textAlign: 'left',
            height: '50px',
            transition: 'all 0.2s ease',
            boxShadow: isOpen ? `0 0 0 3px ${isDark ? 'rgba(244, 161, 23, 0.15)' : 'rgba(28, 36, 82, 0.08)'}` : 'none',
          }}
          onClick={() => {
            if (!disabled) {
              setIsOpen((current) => !current);
            }
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', overflow: 'hidden' }}>
            <PropertyIcon style={{ color: selected?.value ? (isDark ? 'var(--accent)' : '#1c2452') : (isDark ? 'var(--text-muted)' : '#667085') }} />
            <span style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: selected?.value ? (isDark ? 'var(--text-primary)' : '#1d2939') : (isDark ? 'var(--text-muted)' : '#667085')
            }}>
              {selected?.value ? selected.label : placeholder}
            </span>
          </div>
          <ChevronIcon />
        </button>

        {isOpen && !disabled && !isMobileScreen && (
          <div
            className="client-tx-select-menu"
            role="listbox"
            style={{
              position: 'absolute',
              top: 'calc(100% + 6px)',
              left: 0,
              right: 0,
              background: isDark ? 'var(--surface-1)' : '#ffffff',
              border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              borderRadius: '12px',
              boxShadow: '0 10px 30px rgba(0, 0, 0, 0.08)',
              zIndex: 999,
              display: 'flex',
              flexDirection: 'column',
              padding: '6px',
              overflow: 'hidden',
            }}
          >
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 12px',
              borderBottom: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              marginBottom: '4px',
            }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} style={{ width: '15px', height: '15px', color: isDark ? 'var(--text-muted)' : '#667085', flexShrink: 0 }}>
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search property..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  outline: 'none',
                  fontSize: '13.5px',
                  color: 'var(--text-primary)',
                  padding: 0,
                }}
              />
              <span style={{
                fontSize: '11px',
                fontWeight: '600',
                background: isDark ? 'var(--surface-2)' : '#f2f4f7',
                color: isDark ? 'var(--text-secondary)' : '#475467',
                padding: '2px 6px',
                borderRadius: '6px',
                whiteSpace: 'nowrap',
              }}>
                {filteredOptions.length}
              </span>
              {searchQuery && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: '2px',
                    cursor: 'pointer',
                    color: isDark ? 'var(--text-muted)' : '#667085',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CloseIcon />
                </button>
              )}
            </div>

            <div
              ref={optionsListRef}
              style={{
                maxHeight: '200px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
              }}
            >
              {filteredOptions.length === 0 ? (
                <div style={{
                  padding: '16px',
                  textAlign: 'center',
                  fontSize: '13px',
                  color: isDark ? 'var(--text-muted)' : '#667085',
                }}>
                  No properties found
                </div>
              ) : (
                filteredOptions.map((option, index) => {
                  const isSelected = value === option.value;
                  const isHighlighted = highlightedIndex === index;

                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        padding: '10px 12px',
                        background: isSelected
                          ? (isDark ? 'rgba(244, 161, 23, 0.15)' : 'rgba(28, 36, 82, 0.08)')
                          : isHighlighted
                            ? (isDark ? 'rgba(255, 255, 255, 0.05)' : '#f8f9fb')
                            : 'transparent',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '14px',
                        fontWeight: isSelected ? '600' : '500',
                        color: isSelected
                          ? (isDark ? 'var(--accent)' : '#1c2452')
                          : (isDark ? 'var(--text-primary)' : '#1d2939'),
                        cursor: 'pointer',
                        textAlign: 'left',
                        transition: 'background-color 0.15s, color 0.15s',
                        outline: 'none',
                      }}
                      onClick={() => {
                        onChange(option.value);
                        setIsOpen(false);
                      }}
                      onMouseEnter={() => setHighlightedIndex(index)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                        <PropertyIcon style={{
                          color: isSelected
                            ? (isDark ? 'var(--accent)' : '#1c2452')
                            : (isDark ? 'var(--text-muted)' : '#98a2b3'),
                          opacity: isSelected ? 1 : 0.7
                        }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {option.label}
                        </span>
                      </div>
                      {isSelected && (
                        <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: '16px', height: '16px', fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, color: isDark ? 'var(--accent)' : '#1c2452', flexShrink: 0 }}>
                          <path d="M5 12l4 4 10-10" />
                        </svg>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {isOpen && !disabled && isMobileScreen && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: isDark ? 'rgba(15, 19, 48, 0.6)' : 'rgba(29, 36, 82, 0.4)',
            backdropFilter: 'blur(4px)',
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            animation: 'fadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
          }}
          onClick={() => setIsOpen(false)}
        >
          <div
            style={{
              background: isDark ? 'var(--surface-1)' : '#ffffff',
              borderTopLeftRadius: '24px',
              borderTopRightRadius: '24px',
              maxHeight: '85vh',
              height: '80vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 -10px 40px rgba(0, 0, 0, 0.15)',
              overflow: 'hidden',
              width: '100%',
              animation: 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'center', padding: '10px 0' }}>
              <div style={{ width: '40px', height: '4px', background: isDark ? 'rgba(255, 255, 255, 0.15)' : '#e4e7ec', borderRadius: '2px' }} />
            </div>

            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '8px 20px 16px 20px',
              borderBottom: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#1d2939' }}>
                  Select Property
                </h3>
                <span style={{ fontSize: '12px', color: isDark ? 'var(--text-muted)' : '#667085', fontWeight: '500' }}>
                  {totalPropertiesCount > 0 ? `${totalPropertiesCount} properties available` : '0 properties available'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                style={{
                  background: isDark ? 'var(--surface-2)' : '#f2f4f7',
                  border: 'none',
                  borderRadius: '50%',
                  width: '32px',
                  height: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: isDark ? 'var(--text-primary)' : '#1d2939',
                }}
              >
                <CloseIcon />
              </button>
            </div>

            <div style={{
              padding: '16px 20px 12px 20px',
              borderBottom: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                background: isDark ? 'var(--surface-2)' : '#f8f9fb',
                border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
                borderRadius: '12px',
                padding: '10px 14px',
                width: '100%',
              }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} style={{ width: '16px', height: '16px', color: isDark ? 'var(--text-muted)' : '#667085', flexShrink: 0 }}>
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder={`Search ${totalPropertiesCount > 0 ? totalPropertiesCount : ''} properties...`}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{
                    width: '100%',
                    border: 'none',
                    background: 'transparent',
                    outline: 'none',
                    fontSize: '15px',
                    color: 'var(--text-primary)',
                    padding: 0,
                  }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '2px',
                      cursor: 'pointer',
                      color: isDark ? 'var(--text-muted)' : '#667085',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <CloseIcon />
                  </button>
                )}
              </div>
            </div>

            <div
              ref={optionsListRef}
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: '12px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                WebkitOverflowScrolling: 'touch',
              }}
            >
              {filteredOptions.length === 0 ? (
                <div style={{
                  padding: '40px 16px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '12px',
                }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} style={{ width: '48px', height: '48px', color: isDark ? 'rgba(255,255,255,0.15)' : '#d0d5dd' }}>
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <span style={{ fontSize: '14.5px', color: isDark ? 'var(--text-muted)' : '#667085', fontWeight: '500' }}>
                    No properties match your search
                  </span>
                </div>
              ) : (
                filteredOptions.map((option) => {
                  const isSelected = value === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        minHeight: '52px',
                        padding: '14px 16px',
                        background: isSelected
                          ? (isDark ? 'rgba(244, 161, 23, 0.15)' : 'rgba(28, 36, 82, 0.08)')
                          : isDark ? 'rgba(255, 255, 255, 0.02)' : '#f8f9fb',
                        border: `1px solid ${isSelected ? (isDark ? 'rgba(244, 161, 23, 0.3)' : 'rgba(28, 36, 82, 0.15)') : (isDark ? 'rgba(255, 255, 255, 0.05)' : '#f2f4f7')}`,
                        borderRadius: '12px',
                        fontSize: '15px',
                        fontWeight: isSelected ? '600' : '500',
                        color: isSelected
                          ? (isDark ? 'var(--accent)' : '#1c2452')
                          : (isDark ? 'var(--text-primary)' : '#1d2939'),
                        cursor: 'pointer',
                        textAlign: 'left',
                        outline: 'none',
                        transition: 'background-color 0.15s, border-color 0.15s',
                      }}
                      onClick={() => {
                        onChange(option.value);
                        setIsOpen(false);
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', overflow: 'hidden' }}>
                        <PropertyIcon style={{
                          color: isSelected
                            ? (isDark ? 'var(--accent)' : '#1c2452')
                            : (isDark ? 'var(--text-muted)' : '#98a2b3'),
                          opacity: isSelected ? 1 : 0.8
                        }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {option.label}
                        </span>
                      </div>
                      {isSelected && (
                        <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: '18px', height: '18px', fill: 'none', stroke: 'currentColor', strokeWidth: 3, color: isDark ? 'var(--accent)' : '#1c2452', flexShrink: 0 }}>
                          <path d="M5 12l4 4 10-10" />
                        </svg>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <p
          className="client-tx-field-error"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            marginTop: "4.5px",
            color: '#da3838',
            fontSize: '11.5px',
            fontWeight: '600',
          }}
        >
          <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
          </svg>
          <span>{error}</span>
        </p>
      )}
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

  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <div
      className="client-tx-grid cols-2"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
        gap: '20px',
        marginBottom: '20px',
      }}
    >
      <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
        {isEditingEntity ? (
          <StaticSelect
            label="Entity Name"
            required={true}
            placeholder="Select Entity"
            value={activeEntityId}
            options={[
              { label: "Select Entity", value: "" },
              ...entities.map((e) => ({ label: e.name, value: e.id })),
            ]}
            onChange={onSelectEntity}
            disabled={disabled}
          />
        ) : (
          <div className="client-tx-locked-field" style={{ display: 'flex', flexDirection: 'column' }}>
            <span
              className="client-tx-field-label"
              style={{
                fontSize: '13px',
                fontWeight: '500',
                color: isDark ? 'var(--text-secondary)' : '#344054',
                marginBottom: '6px',
                display: 'inline-block',
              }}
            >
              Entity Name
              <em className="client-tx-required" style={{ color: '#da3838', fontStyle: 'normal', marginLeft: '3px' }}>*</em>
            </span>
            <div
              className="client-tx-locked-input"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: isDark ? 'rgba(255, 255, 255, 0.02)' : '#ffffff',
                border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
                borderRadius: '12px',
                padding: '12px 16px',
                fontSize: '14.5px',
                fontWeight: '500',
                color: isDark ? 'var(--text-primary)' : '#1d2939',
                width: '100%',
                boxSizing: 'border-box',
                height: '50px',
                boxShadow: '0 1px 2px rgba(16, 24, 40, 0.04)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', overflow: 'hidden' }}>
                <svg
                  style={{ width: '16px', height: '16px', color: isDark ? 'var(--accent)' : '#1c2452', opacity: 0.8, flexShrink: 0 }}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M7 20h10" />
                  <path d="M12 20v-4" />
                  <path d="M12 4v4" />
                </svg>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: '600' }}>
                  {entityName}
                </span>
              </div>
              {!disabled && isEntityLockable && (
                <button
                  type="button"
                  className="client-tx-edit-btn"
                  aria-label="Edit entity"
                  onClick={onEditEntity}
                  style={{
                    background: isDark ? 'var(--surface-2)' : '#f2f4f7',
                    border: 'none',
                    borderRadius: '8px',
                    color: isDark ? 'var(--text-secondary)' : '#566474',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '28px',
                    height: '28px',
                    padding: 0,
                    transition: 'all 0.2s ease',
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.transform = 'scale(1.05)';
                    e.currentTarget.style.background = isDark ? 'rgba(255, 255, 255, 0.08)' : '#e4e7ec';
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.transform = 'scale(1)';
                    e.currentTarget.style.background = isDark ? 'var(--surface-2)' : '#f2f4f7';
                  }}
                >
                  <EditPencilIcon />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
        {isEditingProperty ? (
          <PropertySelect
            label="Select Property"
            required={isPropertyRequired}
            placeholder="Select Property"
            value={activePropertyId}
            options={[
              { label: "Select Property", value: "" },
              ...properties.map((p) => ({ label: p.name, value: p.id })),
            ]}
            onChange={onSelectProperty}
            disabled={disabled}
          />
        ) : (
          <div className="client-tx-locked-field" style={{ display: 'flex', flexDirection: 'column' }}>
            <span
              className="client-tx-field-label"
              style={{
                fontSize: '13px',
                fontWeight: '500',
                color: isDark ? 'var(--text-secondary)' : '#344054',
                marginBottom: '6px',
                display: 'inline-block',
              }}
            >
              Select Property
              {isPropertyRequired && <em className="client-tx-required" style={{ color: '#da3838', fontStyle: 'normal', marginLeft: '3px' }}>*</em>}
            </span>
            <div
              className="client-tx-locked-input"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: isDark ? 'rgba(255, 255, 255, 0.02)' : '#ffffff',
                border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
                borderRadius: '12px',
                padding: '12px 16px',
                fontSize: '14.5px',
                fontWeight: '500',
                color: isDark ? 'var(--text-primary)' : '#1d2939',
                width: '100%',
                boxSizing: 'border-box',
                height: '50px',
                boxShadow: '0 1px 2px rgba(16, 24, 40, 0.04)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', overflow: 'hidden' }}>
                <PropertyIcon style={{ color: isDark ? 'var(--accent)' : '#1c2452', flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: '600' }}>
                  {propertyName}
                </span>
              </div>
              {!disabled && isPropertyLockable && (
                <button
                  type="button"
                  className="client-tx-edit-btn"
                  aria-label="Edit property"
                  onClick={onEditProperty}
                  style={{
                    background: isDark ? 'var(--surface-2)' : '#f2f4f7',
                    border: 'none',
                    borderRadius: '8px',
                    color: isDark ? 'var(--text-secondary)' : '#566474',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '28px',
                    height: '28px',
                    padding: 0,
                    transition: 'all 0.2s ease',
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.transform = 'scale(1.05)';
                    e.currentTarget.style.background = isDark ? 'rgba(255, 255, 255, 0.08)' : '#e4e7ec';
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.transform = 'scale(1)';
                    e.currentTarget.style.background = isDark ? 'var(--surface-2)' : '#f2f4f7';
                  }}
                >
                  <EditPencilIcon />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function makeSplitRowId() {
  return Math.random().toString(36).slice(2);
}

type SplitRowState = {
  id: string;
  propertyId: string;
  amount: string;
};

export default function ClientAddTransactionViewNew({
  entityId,
  backHref: propBackHref,
  backLabel: propBackLabel,
}: {
  entityId?: string;
  backHref?: string;
  backLabel?: string;
}) {
  const router = useRouter();
  const [backHref, setBackHref] = useState(
    propBackHref || (entityId ? `/dashboard/client/entities/${entityId}` : "/dashboard/client/transactions")
  );
  const [backLabel, setBackLabel] = useState(
    propBackLabel || (entityId ? "Entity" : "Transactions")
  );
  const [effectiveBackHref, setEffectiveBackHref] = useState(backHref);

  useEffect(() => {
    const defaultBackHref = propBackHref || (entityId ? `/dashboard/client/entities/${entityId}` : "/dashboard/client/transactions");
    const defaultBackLabel = propBackLabel || (entityId ? "Entity" : "Transactions");

    setBackHref(defaultBackHref);
    setBackLabel(defaultBackLabel);

    // Explicit props win; otherwise go back to the page the user came from.
    if (!propBackHref || !propBackLabel) {
      const target = resolveBackTarget(window.location.pathname);
      if (target) {
        if (!propBackHref) setBackHref(target.href);
        if (!propBackLabel) setBackLabel(target.label);
      }
    }
  }, [propBackHref, propBackLabel, entityId]);
  const [selectedMethod, setSelectedMethod] = useState<"submit_invoice" | "review_submit" | null>(null);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | "form">(1);
  const [allProperties, setAllProperties] = useState<PropertyWithEntity[]>([]);
  const [allPropertiesLoaded, setAllPropertiesLoaded] = useState(false);
  const [propertySearchQuery, setPropertySearchQuery] = useState("");
  const [activeEntityFilter, setActiveEntityFilter] = useState("all");

  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  const [isMobile, setIsMobile] = useState(false);
  const [mobileStep, setMobileStep] = useState(1);

  useEffect(() => {
    if (!mounted) return;
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, [mounted]);

  const [token, setToken] = useState<string | null>(null);
  const [tokenLoaded, setTokenLoaded] = useState(false);

  // Keep all states to ensure 100% functionality under the hood
  const [type, setType] = useState<CoreTransactionType | "">("expense");
  const [categories, setCategories] = useState<CoreTransactionCategory[]>([]);
  const [subcategories, setSubcategories] = useState<CoreTransactionSubcategory[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [subcategoryId, setSubcategoryId] = useState<number | null>(null);
  // The category whose fetch produced `subcategories`, set only once that
  // fetch settles. Until it equals categoryId the list describes some other
  // category (or none), so nothing may be decided from it.
  const [subcategoriesFor, setSubcategoriesFor] = useState<number | null>(null);

  const pendingRuleRef = useRef<{ categoryId: number; subcategoryId: number } | null>(null);
  const appliedRuleIdRef = useRef<number | null>(null);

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

  const [invoiceDate, setInvoiceDate] = useState("");
  const [invoiceDateTouched, setInvoiceDateTouched] = useState(false);
  const [grossAmount, setGrossAmount] = useState("");

  const [showGstBreakdown, setShowGstBreakdown] = useState(false);
  const [gstAmount, setGstAmount] = useState("");
  const [gstOption, setGstOption] = useState<"10" | "0" | "none">("none");

  const [isRegularPayment, setIsRegularPayment] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [dueDateTouched, setDueDateTouched] = useState(false);
  const [alertName, setAlertName] = useState("");
  const [userEditedAlertName, setUserEditedAlertName] = useState(false);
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

  const [isSplit, setIsSplit] = useState(false);
  const [splitRows, setSplitRows] = useState<SplitRowState[]>(() => [
    { id: makeSplitRowId(), propertyId: "", amount: "" },
  ]);

  const [modeOfTransaction, setModeOfTransaction] = useState<string>("");
  const [description, setDescription] = useState("");
  const [internalRemarks, setInternalRemarks] = useState("");

  const [isAssetPurchase, setIsAssetPurchase] = useState(false);
  const [assetItemName, setAssetItemName] = useState("");
  const [assetClass, setAssetClass] = useState<CoreAssetClass | "">("");
  const [effectiveLifeYears, setEffectiveLifeYears] = useState("");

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
  const [uploadedFileSize, setUploadedFileSize] = useState<number | null>(null);
  // Kept from the upload so "Review & submit" can run the extraction that no
  // longer happens at upload time.
  const [documentS3Key, setDocumentS3Key] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);

  // Auto-calculate GST amount when GST Option or Gross Amount changes
  useEffect(() => {
    if (gstOption === "10") {
      const grossVal = Number.parseFloat(grossAmount);
      if (!Number.isNaN(grossVal) && grossVal > 0) {
        setGstAmount((grossVal / 11).toFixed(2));
      } else {
        setGstAmount("");
      }
    } else if (gstOption === "0") {
      setGstAmount("0.00");
    } else if (gstOption === "none") {
      setGstAmount("");
    }
  }, [gstOption, grossAmount]);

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
    setActiveEntityId(entityId ?? "");
    setIsEditingEntity(!entityId);
  }, [entityId]);

  // Load entities for the picker.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    async function loadEntities() {
      setEntitiesLoaded(false);
      try {
        const res = await fetch(`/api/entities`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { items?: EntityOption[] };
        if (!cancelled) {
          const loadedEntities = data.items || [];
          setEntities(loadedEntities);
          if (
            activeEntityId &&
            !loadedEntities.some((entity) => entity.id === activeEntityId)
          ) {
            setActiveEntityId("");
            setIsEditingEntity(true);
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
  }, [activeEntityId, token]);

  // Load properties for all entities in parallel for Step 1
  useEffect(() => {
    if (!token || !entitiesLoaded || entities.length === 0) return;
    let cancelled = false;
    async function loadAllProperties() {
      setAllPropertiesLoaded(false);
      try {
        const promises = entities.map(async (entity) => {
          const res = await fetch(
            `/api/entities/${encodeURIComponent(entity.id)}/properties`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (!res.ok) return [];
          const data = (await res.json()) as { items?: PropertyOption[] };
          return (data.items || []).map((p) => ({
            id: p.id,
            name: p.name,
            entityId: entity.id,
            entityName: entity.name,
          }));
        });
        const results = await Promise.all(promises);
        if (!cancelled) {
          setAllProperties(results.flat());
          setAllPropertiesLoaded(true);
        }
      } catch (err) {
        console.error("Error loading properties for all entities:", err);
      }
    }
    loadAllProperties();
    return () => {
      cancelled = true;
    };
  }, [token, entities, entitiesLoaded]);

  // Load properties whenever activeEntityId changes.
  useEffect(() => {
    setPropertiesLoaded(false);
    if (!token || !activeEntityId) {
      setProperties([]);
      setPropertyId("");
      setIsSplit(false);
      setSplitRows([{ id: makeSplitRowId(), propertyId: "", amount: "" }]);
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
        const currentPropertyValid =
          !!propertyIdRef.current &&
          loadedProperties.some((property) => property.id === propertyIdRef.current);
        const hasDefaultProperty =
          !!defaultPropertyId &&
          loadedProperties.some((property) => property.id === defaultPropertyId);
        if (currentPropertyValid) {
          setIsEditingProperty(false);
        } else if (hasDefaultProperty) {
          setPropertyId(defaultPropertyId);
          setIsEditingProperty(false);
        } else {
          setPropertyId("");
          setIsEditingProperty(true);
        }
        setSplitRows([{ id: makeSplitRowId(), propertyId: "", amount: "" }]);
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

  // Load categories when type changes.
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
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as { items?: CoreTransactionCategory[] };
      if (!cancelled) {
        const items = withoutDedicatedFlowCategories(data.items || []);
        setCategories(items);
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

  // Load subcategories when category changes.
  useEffect(() => {
    setSubcategories([]);
    setSubcategoriesFor(null);
    if (!token || !categoryId) {
      setSubcategoryId(null);
      return;
    }
    let cancelled = false;
    async function loadSubcategories() {
      let loaded: CoreTransactionSubcategory[] = [];
      try {
        const res = await fetch(
          `/api/transactions/categories/${categoryId}/sub-categories`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (cancelled) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { items?: CoreTransactionSubcategory[] };
        loaded = data.items || [];
      } catch (err) {
        // Settle on an empty list rather than leaving Save waiting on a load
        // that will never finish: no picker renders, the save omits
        // subcategory_id, and the backend resolves the category's default.
        console.error("Failed to load sub-categories:", err);
      }
      if (!cancelled) {
        setSubcategories(loaded);
        setSubcategoriesFor(categoryId);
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

  useEffect(() => {
    if (type !== "expense" && isAssetPurchase) {
      setIsAssetPurchase(false);
    }
  }, [isAssetPurchase, type]);

  // Personal posts to the single seeded "Personal" category, so its picker is
  // hidden and the category auto-selected. (Cost base keeps a visible category
  // picker; its lone "General" subcategory is auto-selected by the subcategory
  // loader above.)
  // Filtered by type, never `categories[0]`: the list is refetched
  // asynchronously on a type change, so index 0 can still hold the previous
  // type's rows.
  useEffect(() => {
    if (!hidesCategoryPicker(type) || categoryId) return;
    const match = firstCategoryOfType(categories, type);
    if (match) setCategoryId(match.id);
  }, [type, categories, categoryId]);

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
    if (!isMarked) return undefined;
    const timer = window.setTimeout(() => {
      router.refresh();
      router.push(effectiveBackHref);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [effectiveBackHref, isMarked, router]);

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
  const hasNoProperties =
    !!activeEntityId && propertiesLoaded && properties.length === 0;
  const canSplitTransaction = properties.length > 1;

  const invoiceDateError = useMemo(() => {
    if (!invoiceDate) {
      return "Invoice date is required.";
    }
    const yearPart = invoiceDate.split("-")[0];
    if (yearPart && yearPart.length > 4) {
      return "Year cannot exceed 4 digits.";
    }
    const year = Number.parseInt(yearPart);
    if (!Number.isNaN(year) && year < 1900) {
      return "Invoice date cannot be earlier than the year 1900.";
    }
    const todayStr = getLocalDateString();
    if (invoiceDate > todayStr) {
      return "Invoice date cannot be in the future.";
    }
    return "";
  }, [invoiceDate]);

  const showDateError = !!invoiceDateError && (invoiceDateTouched || invoiceDateError !== "Invoice date is required.");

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

  const grossAmountError = useMemo(() => {
    if (!grossAmount) return "";
    const parsed = Number.parseFloat(grossAmount);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return "Amount must be greater than 0.";
    }
    return "";
  }, [grossAmount]);

  const gstAmountError = useMemo(() => {
    if (!gstAmount) return "";
    // 0 is a real GST amount — "GST Free (0%)" sets exactly that.
    const parsed = Number.parseFloat(gstAmount.replace(/[^0-9.]/g, ""));
    if (Number.isNaN(parsed) || parsed < 0) {
      return "Enter a valid GST amount.";
    }
    return "";
  }, [gstAmount]);

  const preventExponentialAndNegative = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "e" || e.key === "E" || e.key === "-" || e.key === "+" || e.key === "Minus") {
      e.preventDefault();
    }
  };

  // Whether the list in `subcategories` was loaded for the current category.
  // On the render where the category changes it still holds the previous
  // category's rows, and they stay meaningless until the new fetch settles.
  const subcategoriesReady = !categoryId || subcategoriesFor === categoryId;

  // Whether this category actually offers a subcategory to choose — a list
  // that is empty or holds only "General" does not, and then no picker renders
  // and the save omits subcategory_id for the backend to resolve. Mirrors
  // showSubcategorySelect further down, which cannot be referenced here — it is
  // declared after canSubmit in the same scope. Never read off a list still
  // belonging to the previous category.
  const hasSubcategoryChoice =
    subcategoriesReady &&
    subcategories.some((s) => s.name.toLowerCase() !== "general");

  // The selected subcategory, only while it is in the list loaded for the
  // current category. Both save paths send this rather than subcategoryId, so
  // one category's subcategory can never be posted with another category —
  // the API rejects that pair ("subcategory does not belong to category").
  const loadedSubcategoryId =
    subcategoriesReady &&
      subcategoryId != null &&
      subcategories.some((s) => s.id === subcategoryId)
      ? subcategoryId
      : null;

  // Every reason Save is disabled, in form order. canSubmit is "none left", and
  // the first one is printed under the button, so a disabled Save always says
  // why. Mode of transaction is deliberately absent: its picker was replaced by
  // the GST select and the API never required it (it is optional metadata).
  const submitBlockers: string[] = [];
  if (hasNoProperties) submitBlockers.push("Add a property to this entity first.");
  if (!activeEntityId) submitBlockers.push("Select an entity.");
  if (!type) submitBlockers.push("Select a transaction type.");
  if (!lockAssetPurchaseCategory && !categoryId) submitBlockers.push("Select a category.");
  // Whether a subcategory is required is only known once the category's list
  // has loaded. Saving before then would omit subcategory_id, and the backend
  // never rejects that — it quietly files the default for a category that may
  // offer a real choice. Waived where the picker is hidden or locked: there the
  // default is the intended result.
  if (!lockAssetPurchaseCategory && !hidesSubcategoryPicker(type)) {
    if (categoryId && !subcategoriesReady) {
      submitBlockers.push("Loading sub-categories…");
    } else if (hasSubcategoryChoice && !loadedSubcategoryId) {
      submitBlockers.push("Select a subcategory.");
    }
  }
  if (!invoiceDate) submitBlockers.push("Enter the invoice date.");
  else if (invoiceDateError) submitBlockers.push(invoiceDateError);
  if (!grossAmount) submitBlockers.push("Enter the amount.");
  else if (grossAmountError) submitBlockers.push(grossAmountError);
  if (gstAmountError) submitBlockers.push(gstAmountError);
  if (isRegularPayment && dueDateError) submitBlockers.push(dueDateError);
  if (isAssetPurchase) {
    if (assetClass !== "capital_works" && assetClass !== "capital_allowance") {
      submitBlockers.push("Select the asset class.");
    } else if (assetClass === "capital_allowance" && !effectiveLifeYears) {
      submitBlockers.push("Enter the effective life.");
    }
  }
  if (isSplit) {
    if (!splitHasMultipleProperties) submitBlockers.push("Split across at least two properties.");
    else if (Object.keys(splitErrors).length > 0) submitBlockers.push("Fix the split rows.");
    else if (!splitMatches) submitBlockers.push("Split amounts must add up to the total.");
  } else if (!propertyId) {
    submitBlockers.push("Select a property.");
  }
  const canSubmit = submitBlockers.length === 0;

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
    if (id) {
      setIsEditingEntity(false);
      setIsEditingProperty(true);
    } else {
      setIsEditingEntity(true);
    }
  }

  function handlePropertyPicked(id: string) {
    setPropertyId(id);
    if (id) setIsEditingProperty(false);
    setSubmitError("");
  }

  function handleExtracted(data: ExtractedDocumentData, docId: string, meta?: ExtractedMeta) {
    setDocumentId(docId);
    if (meta?.filename) setUploadedFilename(meta.filename);
    setUploadedFileSize(meta?.fileSize ?? null);
    const filled = new Set<string>();

    const rule = meta?.matchedRule ?? null;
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
      setGstOption("10");
    } else {
      setGstOption("none");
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

  /**
   * Runs the extraction that used to fire automatically at upload.
   *
   * Uploads no longer extract — "Submit to accountant" must not spend a
   * Bedrock call on a document the accountant will process later. So the
   * "Review & submit" path, which genuinely needs the pre-filled values, runs
   * it here instead. Returns an error message to display, or null on success.
   */
  const runExtraction = async (): Promise<string | null> => {
    if (!token) return "You're signed out. Refresh and log in again.";
    if (!documentS3Key || !documentId) return null; // nothing uploaded to read

    setIsExtracting(true);
    try {
      const res = await fetch("/api/documents/extract", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          s3_key: documentS3Key,
          ...(activeEntityId ? { entity_id: activeEntityId } : {}),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        return (
          data?.message ||
          data?.error ||
          `We couldn't read the document (${res.status}). Enter the details manually.`
        );
      }
      const result = (await res.json()) as {
        data?: ExtractedDocumentData;
        matched_rule?: MatchedRule | null;
      };
      handleExtracted(result.data ?? {}, documentId, {
        filename: uploadedFilename ?? "",
        jobId: "",
        matchedRule: result.matched_rule ?? null,
      });
      return null;
    } catch (err) {
      console.error("Extraction failed:", err);
      return "We couldn't read the document. Enter the details manually.";
    } finally {
      setIsExtracting(false);
    }
  };

  // POSTs a create-transaction body to the core API via the BFF. Returns an
  // error message to display, or null on success.
  const postTransaction = async (
    body: Record<string, unknown>,
  ): Promise<string | null> => {
    if (!token) return "You're signed out. Refresh and log in again.";
    if (!activeEntityId) return "Select a property before submitting.";
    const res = await fetch(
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
        message?: string;
        error?: string;
      } | null;
      return (
        data?.message || data?.error || `Failed to save transaction (${res.status}).`
      );
    }
    return null;
  };

  // Fallback categorisation for the quick "Submit to Accountant" path: the
  // first category for the type (same convention as bulk import). No
  // subcategory is resolved — the create endpoint fills in the category's
  // General row when subcategory_id is omitted, so a default category with no
  // subcategories configured no longer fails the submit. The accountant
  // re-categorises during review anyway.
  const resolveDefaultCategoryId = async (
    txnType: CoreTransactionType,
  ): Promise<number | null> => {
    if (!token) return null;
    const catRes = await fetch(
      `/api/transactions/categories?type=${encodeURIComponent(txnType)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!catRes.ok) return null;
    const catData = (await catRes.json()) as { items?: CoreTransactionCategory[] };
    return withoutDedicatedFlowCategories(catData.items || [])[0]?.id ?? null;
  };

  const submitToAccountant = async () => {
    setSelectedMethod("submit_invoice");
    setIsSubmitting(true);
    setSubmitError("");

    try {
      if (!activeEntityId || !propertyId) {
        setSubmitError("Select a property before submitting.");
        return;
      }

      // No extraction has run on this path by design, so there is usually no
      // amount to read — this is a placeholder the accountant fills in when
      // they open it to review. A parsed amount is used only in the rare case
      // where the client typed one before switching to this option.
      const grossNum = Number.parseFloat(grossAmount);
      const placeholderGross =
        Number.isNaN(grossNum) || grossNum <= 0 ? 0 : grossNum;

      const effectiveType: CoreTransactionType =
        type === "revenue" ? "revenue" : "expense";

      // Prefer the form's category (selected, or applied from a matched rule),
      // then a rule still pending, then the type's default — but only a
      // category of the type actually being sent. effectiveType folds every
      // type but revenue into expense, and a cost base category posted as an
      // expense is rejected ("category type does not match").
      const ofEffectiveType = (id: number | null) =>
        id != null &&
        type === effectiveType &&
        categories.some((c) => c.id === id && c.type === effectiveType);
      const pendingCategoryId = pendingRuleRef.current?.categoryId ?? null;
      let resolvedCategoryId = ofEffectiveType(categoryId)
        ? categoryId
        : ofEffectiveType(pendingCategoryId)
          ? pendingCategoryId
          : null;
      if (!resolvedCategoryId) {
        resolvedCategoryId = await resolveDefaultCategoryId(effectiveType);
      }
      // Only the category has to resolve. The subcategory goes only with the
      // category it was picked under, from that category's loaded list; a
      // default or still-pending category omits it and the backend fills in
      // the category's General row rather than rejecting the save.
      const resolvedSubcategoryId =
        resolvedCategoryId === categoryId ? loadedSubcategoryId : null;
      if (!resolvedCategoryId) {
        setSubmitError(
          "Couldn't pick a category automatically. Use 'Review & Submit' to choose one.",
        );
        return;
      }

      const body: Record<string, unknown> = {
        type: effectiveType,
        category_id: resolvedCategoryId,
        ...(resolvedSubcategoryId ? { subcategory_id: resolvedSubcategoryId } : {}),
        invoice_date: invoiceDate || getLocalDateString(),
        gross_amount: placeholderGross,
        // Falling back to the filename gives the accountant something to
        // recognise in the queue before extraction has filled in the details.
        description:
          description.trim() || uploadedFilename || "Uploaded document",
        internal_remarks: internalRemarks.trim() || null,
        is_asset_purchase: false,
        splits: [{ property_id: propertyId, split_percentage: 100 }],
        // extraction_pending marks this as a placeholder: no extraction has
        // run, so the amount and category are stand-ins. List rows carry
        // metadata but not the document's status, so this is what the
        // "Awaiting extraction" badge keys off. The accountant's save clears it.
        metadata: { source: "client_submit_invoice", extraction_pending: true },
        // This is the one path that asks for accountant sign-off, so it is the
        // one path that puts the transaction in the review queue. "Review &
        // submit" below saves it as 'active', same as an accountant's upload.
        submit_for_review: true,
      };
      if (documentId) body.document_id = documentId;
      if (appliedRuleIdRef.current) body.rule_id = appliedRuleIdRef.current;
      if (gstAmount) {
        const gstNum = Number.parseFloat(gstAmount.replace(/[^0-9.]/g, ""));
        if (!Number.isNaN(gstNum) && gstNum > 0) body.gst_amount = gstNum;
      }

      const errorMessage = await postTransaction(body);
      if (errorMessage) {
        setSubmitError(errorMessage);
        return;
      }
      setIsMarked(true);
    } catch (err) {
      console.error(err);
      setSubmitError("An error occurred during submission.");
    } finally {
      setIsSubmitting(false);
    }
  };

  function handleOpenBulkImport() {
    setIsBulkOpen(true);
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
      options = withoutDedicatedFlowCategories(data.items || []);
      cache.set(importType, options);
    }
    if (!categoryName.trim()) return options[0]?.id ?? null;
    return options.find((category) =>
      category.name.toLowerCase() === categoryName.toLowerCase()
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
      subcategory.name.toLowerCase() === subcategoryName.toLowerCase()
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
    const splitProperties = rawProperties.split(";").map(p => p.trim()).filter(Boolean);

    if (splitProperties.length === 0) {
      return [{ property_id: fallbackPropertyId, split_percentage: 100 }];
    }

    if (splitProperties.length < 2) {
      throw new Error(
        `Row ${rowNumber}: split transactions must include more than one property.`,
      );
    }

    const propertyIds = splitProperties.map((value) => {
      const propObj = properties.find(p => p.name.toLowerCase() === value.toLowerCase() || p.id === value);
      return propObj ? propObj.id : null;
    });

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

    const splitAmounts = (row.split_amounts || row.split_gross_amounts || "")
      .split(";")
      .map(p => p.trim())
      .filter(Boolean)
      .map(p => Number.parseFloat(p));

    const splitPercentages = (row.split_percentages || row.split_percentage || "")
      .split(";")
      .map(p => p.trim())
      .filter(Boolean)
      .map(p => Number.parseFloat(p));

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
          property_id: propertyIdValue!,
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
          property_id: propertyIdValue!,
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
        const typeRaw = (row.type || row.transaction_type || "").trim().toLowerCase();
        const importType: CoreTransactionType =
          typeRaw === "revenue" || typeRaw === "income" ? "revenue" : "expense";
        const isAsset = (row.is_asset_purchase || row.asset_purchase || "").trim().toLowerCase() === "true";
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

        const rawDate = row.date || row.invoice_date || "";
        if (!rawDate || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
          throw new Error(`Row ${rowNumber}: invalid date format. Expected YYYY-MM-DD.`);
        }

        const grossNum = Number.parseFloat(row.amount || row.gross_amount || "");
        if (Number.isNaN(grossNum) || grossNum <= 0) {
          throw new Error(`Row ${rowNumber}: amount is missing or invalid.`);
        }

        const docId = row.document_id || null;
        const ruleIdStr = row.rule_id || "";
        const ruleId = ruleIdStr ? Number.parseInt(ruleIdStr, 10) : null;
        const gstValStr = row.gst_amount || row.gst || "";
        const gstNum = gstValStr ? Number.parseFloat(gstValStr) : null;
        const mode = row.mode_of_transaction || row.payment_mode || "bank_transfer";
        const desc = (row.description || row.desc || "").trim();
        const remarks = (row.remarks || row.internal_remarks || "").trim();

        const rowProperties =
          row.split_properties ||
          row.split_property_names ||
          row.split_property_ids ||
          row.property_splits ||
          "";

        const isSplitImport = !!rowProperties.trim();
        const splits = resolveBulkSplits(row, bulkPropertyId, grossNum, rowNumber);

        const body: Record<string, unknown> = {
          type: importType,
          category_id: categoryValue,
          subcategory_id: subcategoryValue,
          invoice_date: rawDate,
          gross_amount: grossNum,
          description: desc || null,
          internal_remarks: remarks || null,
          is_asset_purchase: isAsset,
          splits,
        };

        if (docId) body.document_id = docId;
        if (ruleId) body.rule_id = ruleId;
        if (gstNum !== null) body.gst_amount = gstNum;
        if (mode) body.metadata = { mode_of_transaction: mode };

        if (isAsset) {
          const rawClass = row.asset_class || "";
          body.asset_class = rawClass === "capital_works" ? "capital_works" : "capital_allowance";
          // Same column-not-metadata rule as the single-transaction path above.
          const csvAssetName = (row.asset_item_name || row.asset_name || "").trim();
          if (!csvAssetName) {
            throw new Error(`Row ${rowNumber}: asset purchases require an asset name.`);
          }
          body.asset_name = csvAssetName;
          if (body.asset_class === "capital_allowance") {
            const lifeYears = Number.parseFloat(row.effective_life_years || row.life_years || "");
            if (Number.isNaN(lifeYears) || lifeYears <= 0) {
              throw new Error(`Row ${rowNumber}: asset purchases with Capital Allowance require effective life in years.`);
            }
            body.effective_life_years = lifeYears;
          }
        }

        const res = await fetch(`/api/entities/${encodeURIComponent(bulkEntityId)}/transactions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          throw new Error(`Row ${rowNumber}: API rejected transaction (${res.status}).`);
        }
        imported += 1;
      }

      setFeedback({
        tone: "success",
        title: "Import complete",
        message: `Successfully imported ${imported} transactions.`,
      });
      setIsBulkOpen(false);
      setIsMarked(true);
    } catch (err: any) {
      setFeedback({
        tone: "warning",
        title: "Import failed",
        message: err?.message || "An unexpected error occurred during bulk import.",
      });
    }
  }

  async function resolveLockedCategorySelection() {
    if (!token || !lockAssetPurchaseCategory || categories.length === 0) return null;
    // Resolved from the asset class, not `categories[0]`. The list endpoint
    // sorts alphabetically, so index 0 was always "Advertising for Tenants" and
    // every asset purchase was filed under it and posted to account 5070.
    const cat = findAssetCategory(categories, assetClass);
    if (!cat) return null;
    const catRes = await fetch(
      `/api/transactions/categories/${cat.id}/sub-categories`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!catRes.ok) return null;
    const data = (await catRes.json()) as { items?: CoreTransactionSubcategory[] };
    const items = data.items || [];
    return {
      categoryId: cat.id,
      subcategoryId: items[0]?.id ?? null,
    };
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeEntityId) return;

    setIsSubmitting(true);
    setSubmitError("");

    try {
      if (hasNoProperties) {
        setSubmitError("Add a property to this entity before recording transactions.");
        setIsSubmitting(false);
        return;
      }
      if (invoiceDateError) {
        setInvoiceDateTouched(true);
        setSubmitError(invoiceDateError);
        setIsSubmitting(false);
        return;
      }
      if (isRegularPayment && dueDateError) {
        setDueDateTouched(true);
        setSubmitError(dueDateError);
        setIsSubmitting(false);
        return;
      }
      const grossNum = Number.parseFloat(grossAmount);
      const allBlank = isSplit && splitRows.every((row) => !row.amount || !row.amount.trim());
      if (!allBlank) {
        if (Number.isNaN(grossNum) || grossNum <= 0) {
          setSubmitError("Amount must be greater than 0.");
          setIsSubmitting(false);
          return;
        }
      } else {
        if (!Number.isNaN(grossNum) && grossNum <= 0) {
          setSubmitError("Amount must be greater than 0.");
          setIsSubmitting(false);
          return;
        }
      }

      let gstNum: number | null = null;
      if (gstAmount) {
        const parsed = Number.parseFloat(gstAmount.replace(/[^0-9.]/g, ""));
        if (Number.isNaN(parsed) || parsed < 0) {
          setSubmitError("Enter a valid GST amount.");
          setIsSubmitting(false);
          return;
        }
        gstNum = parsed;
      }

      let splits: Array<Record<string, unknown>>;
      if (isSplit) {
        if (!splitHasMultipleProperties) {
          setSubmitError("Split transactions must include more than one property.");
          setIsSubmitting(false);
          return;
        }
        if (Object.keys(splitErrors).length > 0) {
          setSubmitError("Fix the errors in the split rows.");
          setIsSubmitting(false);
          return;
        }
        if (!allBlank && !splitMatches) {
          setSubmitError(
            `Split amounts must total ${formatAmountAU(grossNum)} (currently ${formatAmountAU(splitTotal)}).`,
          );
          setIsSubmitting(false);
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
        if (!propertyId) {
          setSubmitError("A property must be selected to continue.");
          setIsSubmitting(false);
          return;
        }
        splits = [{ property_id: propertyId, split_percentage: 100 }];
      }

      let resolvedCategoryId = categoryId;
      // Only a subcategory from the list loaded for this category; otherwise
      // it is omitted and the backend resolves the category's General row.
      let resolvedSubcategoryId = loadedSubcategoryId;

      if (lockAssetPurchaseCategory && (!resolvedCategoryId || !resolvedSubcategoryId)) {
        const selection = await resolveLockedCategorySelection();
        resolvedCategoryId = selection?.categoryId ?? null;
        resolvedSubcategoryId = selection?.subcategoryId ?? null;
      }

      // Subcategory omitted from the check for the same reason as above: where
      // the category offers none, there is nothing to select.
      if (!resolvedCategoryId) {
        setSubmitError("Please select a category.");
        return;
      }

      const body: Record<string, unknown> = {
        type,
        category_id: resolvedCategoryId,
        ...(resolvedSubcategoryId ? { subcategory_id: resolvedSubcategoryId } : {}),
        invoice_date: invoiceDate || getLocalDateString(), // Redesign fallback to today if hidden
        gross_amount: Number.isNaN(grossNum) ? null : grossNum,
        description: description.trim() || null,
        internal_remarks: internalRemarks.trim() || null,
        is_asset_purchase: isAssetPurchase,
        splits,
      };

      if (documentId) {
        body.document_id = documentId;
      }
      if (appliedRuleIdRef.current) {
        body.rule_id = appliedRuleIdRef.current;
      }
      if (gstNum !== null) {
        body.gst_amount = gstNum;
      }
      body.metadata = {
        ...(modeOfTransaction ? { mode_of_transaction: modeOfTransaction } : {}),
        is_regular_payment: isRegularPayment,
        due_date: isRegularPayment ? (dueDate || null) : null,
        alert_name: isRegularPayment ? (alertName.trim() || null) : null,
        regular_frequency: isRegularPayment ? regular.frequency : null,
      };
      if (isAssetPurchase) {
        body.asset_class = assetClass || null;
        // asset_name is a COLUMN (migration 0037) and the API rejects an asset
        // purchase without it — "asset_name is required when
        // is_asset_purchase=true" (validate.go). Writing it only into
        // metadata.asset_item_name, as this form used to, made every asset the
        // client portal created fail with a 400, and 0037 strips that key
        // anyway.
        if (!assetItemName.trim()) {
          setSubmitError("Asset purchases need an asset name.");
          return;
        }
        body.asset_name = assetItemName.trim();
        if (assetClass === "capital_allowance") {
          const yearsNum = Number.parseFloat(effectiveLifeYears);
          if (Number.isNaN(yearsNum) || yearsNum <= 0) {
            setSubmitError("Effective life must be a positive number.");
            return;
          }
          body.effective_life_years = yearsNum;
        }
      }

      const errorMessage = await postTransaction(body);
      if (errorMessage) {
        setSubmitError(errorMessage);
        return;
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
  const showSelectionMessage = !isSelectionComplete;

  const selectionMessage = useMemo(() => {
    if (isSelectionComplete) return null;
    if (!tokenLoaded) return null;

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
  }, [isSelectionComplete, tokenLoaded, entitiesLoaded, entities.length, activeEntityId, propertiesLoaded, properties.length]);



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
    label: p.name,
    value: p.id,
  }));
  const flashClass = (key: string) =>
    prefilled.has(key) ? " is-prefilled" : "";

  // Extract unique entities and count properties per entity for step 1 filtering
  const uniqueEntities = useMemo(() => {
    const entitiesMap = new Map<string, { id: string; name: string; count: number }>();
    allProperties.forEach((p) => {
      if (!p.entityId) return;
      const existing = entitiesMap.get(p.entityId);
      if (existing) {
        existing.count += 1;
      } else {
        entitiesMap.set(p.entityId, { id: p.entityId, name: p.entityName, count: 1 });
      }
    });
    return Array.from(entitiesMap.values());
  }, [allProperties]);

  // Filter properties by search query and selected entity tab
  const filteredProperties = useMemo(() => {
    return allProperties.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(propertySearchQuery.toLowerCase()) ||
        p.entityName.toLowerCase().includes(propertySearchQuery.toLowerCase());
      const matchesEntity = activeEntityFilter === "all" || p.entityId === activeEntityFilter;
      return matchesSearch && matchesEntity;
    });
  }, [allProperties, propertySearchQuery, activeEntityFilter]);

  if (isMarked) {
    return (
      <section className="client-tx-container" style={{ width: '100%', maxWidth: '1280px', margin: '0 auto', fontFamily: "'Inter', sans-serif" }}>
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: isDark ? 'rgba(15, 19, 48, 0.8)' : 'rgba(29, 36, 82, 0.4)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 9999,
        }} role="dialog" aria-modal="true">
          <div style={{
            background: isDark ? 'var(--surface-1)' : '#ffffff',
            border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
            borderRadius: '20px',
            padding: '40px 32px',
            textAlign: 'center',
            maxWidth: '450px',
            width: '90%',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.15)',
          }}>
            <div style={{ display: 'inline-flex', justifyContent: 'center', alignItems: 'center', position: 'relative', marginBottom: '24px' }}>
              <svg viewBox="0 0 72 72" style={{ width: "72px", height: "72px" }}>
                <circle cx="36" cy="36" r="28" fill="none" stroke="#12B76A" strokeWidth="4" />
                <path d="M22 37.5 31.5 47 51 25" fill="none" stroke="#12B76A" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <h2 style={{ fontSize: '20px', fontWeight: '800', color: isDark ? 'var(--text-primary)' : '#0f1330', margin: '0 0 12px 0', fontFamily: "'Inter', sans-serif" }}>
              {selectedMethod === "submit_invoice" ? "Submitted to accountant" : "Transaction Added"}
            </h2>
            <div style={{ fontSize: '14.5px', color: isDark ? 'var(--text-secondary)' : '#566474', lineHeight: 1.6, fontFamily: "'Inter', sans-serif" }}>
              {selectedMethod === "submit_invoice" ? (
                <span>They'll review, categorize, and confirm it — you'll see it under “To Be Reviewed”.</span>
              ) : (
                <>
                  <strong style={{ display: 'block', color: isDark ? 'var(--text-primary)' : '#0f1330', marginBottom: '8px', fontSize: '15.5px' }}>Transaction successfully recorded.</strong>
                  <span>The property ledger has been updated. Returning to transactions...</span>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (tokenLoaded && !token) {
    return (
      <section className="client-tx-container" style={{ width: '100%', maxWidth: '1280px', margin: '0 auto', fontFamily: "'Inter', sans-serif" }}>
        <div style={{
          background: isDark ? 'var(--surface-1)' : '#ffffff',
          border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
          borderRadius: '16px',
          padding: '32px',
          textAlign: 'center',
          boxShadow: '0px 1px 3px rgba(16, 24, 40, 0.05)',
        }}>
          <h2 style={{ fontSize: '18px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#0f1330', marginBottom: '12px' }}>Sign-in required</h2>
          <p style={{ fontSize: '14px', color: isDark ? 'var(--text-secondary)' : '#566474', margin: 0 }}>Please sign in to add a transaction.</p>
        </div>
      </section>
    );
  }

  if (wizardStep === 1) {
    return (
      <section className="client-tx-container" style={{ width: '100%', maxWidth: '800px', margin: '0 auto', fontFamily: "'Inter', sans-serif" }}>
        {/* Header */}
        <div className="client-tx-header-bar">
          <Link href={effectiveBackHref} className="client-tx-back-link">
            <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "16px", height: "16px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
              <path d="M19 12H5M12 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {backLabel}
          </Link>
          <h1 className="client-tx-page-title">Add transaction</h1>
          <p className="client-tx-page-subtitle">
            Select a property to continue.
          </p>
        </div>

        {/* Search & Entity Filters Section */}
        <div className="client-tx-search-filter-section">
          <div className="client-tx-search-bar">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="client-tx-search-icon">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="text"
              placeholder="Search properties by name or entity..."
              value={propertySearchQuery}
              onChange={(e) => setPropertySearchQuery(e.target.value)}
              className="client-tx-search-input"
            />
            {propertySearchQuery && (
              <button
                type="button"
                onClick={() => setPropertySearchQuery("")}
                className="client-tx-search-clear-btn"
              >
                <CloseIcon />
              </button>
            )}
            <span className="client-tx-search-count-badge">
              {filteredProperties.length} of {allProperties.length}
            </span>
          </div>

          {/* Horizontal Entity Tabs */}
          {uniqueEntities.length > 0 && (
            <div className="client-tx-entity-tabs-row">
              <button
                type="button"
                onClick={() => setActiveEntityFilter("all")}
                className={`client-tx-entity-tab-pill ${activeEntityFilter === "all" ? "is-active" : ""}`}
              >
                All Entities ({allProperties.length})
              </button>
              {uniqueEntities.map((ent) => {
                const isActive = activeEntityFilter === ent.id;
                return (
                  <button
                    key={ent.id}
                    type="button"
                    onClick={() => setActiveEntityFilter(ent.id)}
                    className={`client-tx-entity-tab-pill ${isActive ? "is-active" : ""}`}
                  >
                    {ent.name} ({ent.count})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Skeleton Loading State */}
        {!allPropertiesLoaded ? (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
            gap: '20px',
            marginTop: '8px',
            width: '100%',
          }}>
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '24px 20px',
                  borderRadius: '16px',
                  border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
                  background: isDark ? 'var(--surface-1)' : '#ffffff',
                  opacity: 0.6,
                  width: '100%',
                  boxSizing: 'border-box',
                }}
              >
                <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: isDark ? 'var(--surface-2)' : '#f0f2f5', marginBottom: '16px' }} />
                <div style={{ height: '14px', background: isDark ? 'var(--surface-2)' : '#f0f2f5', borderRadius: '4px', width: '70%', marginBottom: '10px' }} />
                <div style={{ height: '10px', background: isDark ? 'var(--surface-2)' : '#f0f2f5', borderRadius: '4px', width: '40%' }} />
              </div>
            ))}
          </div>
        ) : filteredProperties.length === 0 ? (
          /* Empty Search State */
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '60px 20px',
            textAlign: 'center',
            width: '100%',
            boxSizing: 'border-box',
          }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} style={{ width: '56px', height: '56px', color: isDark ? 'rgba(255,255,255,0.15)' : '#d0d5dd', marginBottom: '16px' }}>
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <h3 style={{ margin: '0 0 6px 0', fontSize: '17px', fontWeight: '600', color: isDark ? 'var(--text-primary)' : '#1d2939' }}>No properties found</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '14px', color: isDark ? 'var(--text-muted)' : '#667085' }}>Try adjusting your search query or selecting a different entity.</p>
            <button
              type="button"
              onClick={() => {
                setPropertySearchQuery("");
                setActiveEntityFilter("all");
              }}
              style={{
                background: isDark ? 'var(--surface-2)' : '#1c2452',
                border: 'none',
                borderRadius: '8px',
                color: '#ffffff',
                fontSize: '13.5px',
                fontWeight: '600',
                padding: '8px 16px',
                cursor: 'pointer',
              }}
            >
              Reset Filters
            </button>
          </div>
        ) : (
          /* Properties Card Grid */
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
            gap: '20px',
            marginTop: '8px',
            width: '100%',
          }}>
            {filteredProperties.map((prop) => {
              const isSelected = propertyId === prop.id;
              return (
                <button
                  key={prop.id}
                  type="button"
                  onClick={() => {
                    handlePropertyPicked(prop.id);
                    handleEntityPicked(prop.entityId);
                    setWizardStep(2);
                  }}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    position: 'relative',
                    padding: '24px 20px',
                    borderRadius: '16px',
                    border: `1px solid ${isSelected ? (isDark ? 'var(--accent)' : '#1c2452') : (isDark ? 'var(--border)' : '#eaeef4')}`,
                    background: isSelected
                      ? (isDark ? 'rgba(244, 161, 23, 0.08)' : '#f3f5fc')
                      : (isDark ? 'var(--surface-1)' : '#ffffff'),
                    color: isDark ? 'var(--text-primary)' : '#0f1330',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                    boxShadow: isSelected ? '0 10px 20px -5px rgba(28, 36, 82, 0.12)' : '0 2px 8px -1px rgba(0, 0, 0, 0.04)',
                    outline: 'none',
                    width: '100%',
                    boxSizing: 'border-box',
                  }}
                  onMouseOver={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.transform = 'translateY(-2px)';
                      e.currentTarget.style.boxShadow = '0 12px 24px -5px rgba(0, 0, 0, 0.06)';
                      e.currentTarget.style.borderColor = isDark ? 'rgba(255, 255, 255, 0.2)' : '#d0d5dd';
                    }
                  }}
                  onMouseOut={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.transform = 'none';
                      e.currentTarget.style.boxShadow = '0 2px 8px -1px rgba(0, 0, 0, 0.04)';
                      e.currentTarget.style.borderColor = isDark ? 'var(--border)' : '#eaeef4';
                    }
                  }}
                >
                  {/* Styled Icon */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: isSelected ? (isDark ? 'var(--accent)' : '#1c2452') : (isDark ? 'var(--surface-2)' : '#f2f5fa'),
                    color: isSelected ? '#ffffff' : (isDark ? 'var(--accent)' : '#1c2452'),
                    marginBottom: '16px',
                    transition: 'all 0.2s ease',
                    boxShadow: isSelected ? '0 4px 10px rgba(0, 0, 0, 0.1)' : 'none',
                  }}>
                    <PropertyIcon style={{ width: '20px', height: '20px', opacity: 1 }} />
                  </div>

                  {/* Property Name */}
                  <span style={{
                    fontSize: '16.5px',
                    fontWeight: '700',
                    lineHeight: '1.3',
                    marginBottom: '8px',
                    color: isSelected ? (isDark ? 'var(--accent)' : '#1c2452') : (isDark ? 'var(--text-primary)' : '#0f1330'),
                    width: '100%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}>
                    {prop.name}
                  </span>

                  {/* Entity Muted Tag */}
                  <span style={{
                    fontSize: '12px',
                    fontWeight: '600',
                    color: isDark ? 'var(--text-secondary)' : '#667085',
                    background: isDark ? 'var(--surface-2)' : '#f2f4f7',
                    padding: '3px 8px',
                    borderRadius: '6px',
                    maxWidth: '100%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    display: 'inline-block',
                  }}>
                    {prop.entityName}
                  </span>

                  {/* Corner Checkmark Check */}
                  {isSelected && (
                    <div style={{
                      position: 'absolute',
                      top: '16px',
                      right: '16px',
                      width: '20px',
                      height: '20px',
                      borderRadius: '50%',
                      background: isDark ? 'var(--accent)' : '#1c2452',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#ffffff',
                      boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
                    }}>
                      <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: '12px', height: '12px', fill: 'none', stroke: 'currentColor', strokeWidth: 3.5 }}>
                        <path d="M5 12l4 4 10-10" />
                      </svg>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  if (wizardStep === 2) {
    const selectedProp = allProperties.find(p => p.id === propertyId);
    const propName = selectedProp?.name || "Selected Property";
    const entityName = selectedProp?.entityName || "Johnson Family Trust";

    return (
      <section className="client-tx-container" style={{ width: '100%', maxWidth: '800px', margin: '0 auto', fontFamily: "'Inter', sans-serif" }}>
        <style>{`
          .client-tx-container .transaction-document-drop__choose-btn,
          .client-tx-dropzone-wrapper .transaction-document-drop__choose-btn {
            margin-left: auto !important;
            margin-right: auto !important;
            margin-top: 18px !important;
            align-self: center !important;
            display: inline-flex !important;
            align-items: center !important;
            justify-content: center !important;
            padding: 9px 22px !important;
            font-size: 13.5px !important;
            font-weight: 600 !important;
            border-radius: 10px !important;
            box-shadow: 0 1px 2px rgba(16, 24, 40, 0.05) !important;
            transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
          }
          .client-tx-container .transaction-document-drop:hover .transaction-document-drop__choose-btn,
          .client-tx-dropzone-wrapper .transaction-document-drop:hover .transaction-document-drop__choose-btn {
            transform: translateY(-1px) scale(1.02) !important;
            box-shadow: 0 4px 12px rgba(16, 24, 40, 0.08) !important;
          }
          .client-tx-container .transaction-document-drop__progress-badge,
          .client-tx-container .transaction-document-drop__status-badge,
          .client-tx-dropzone-wrapper .transaction-document-drop__progress-badge,
          .client-tx-dropzone-wrapper .transaction-document-drop__status-badge {
            margin-left: auto !important;
            margin-right: auto !important;
            margin-top: 14px !important;
            align-self: center !important;
          }
          .client-tx-container .transaction-document-drop__text-container,
          .client-tx-dropzone-wrapper .transaction-document-drop__text-container {
            flex: 0 0 auto !important;
          }
        `}</style>
        {/* Header */}
        <div className="client-tx-header-bar" style={{ marginBottom: '32px' }}>
          <button
            type="button"
            onClick={() => setWizardStep(1)}
            className="client-tx-back-link"
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
              color: isDark ? 'var(--text-secondary)' : '#667085',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "16px", height: "16px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
              <path d="M19 12H5M12 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Back
          </button>
          <h1 className="client-tx-page-title" style={{ fontSize: '30px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#0f1330', marginTop: '16px', marginBottom: '8px' }}>Upload invoice</h1>
          <p className="client-tx-page-subtitle" style={{ fontSize: '15px', color: isDark ? 'var(--text-secondary)' : '#667085', margin: 0 }}>
            For {propName} ({entityName}). Scan or upload the receipt for this transaction.
          </p>
        </div>

        {/* Upload Container */}
        <div style={{
          background: isDark ? 'var(--surface-1)' : '#ffffff',
          border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
          borderRadius: '24px',
          padding: 'clamp(16px, 5vw, 40px)',
          boxShadow: '0 8px 30px rgba(0,0,0,0.02)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '24px',
          width: '100%',
          boxSizing: 'border-box',
        }}>
          <EmailDocumentsHint compact />
          {/* Dashed Dropzone */}
          <div className="client-tx-dropzone-wrapper" style={{ width: '100%', marginBottom: 0 }}>
            <DocumentDropZone
              token={token}
              chooseBtnStyle={{
                marginLeft: 'auto',
                marginRight: 'auto',
                marginTop: '18px',
                alignSelf: 'center',
              }}
              // Upload only. Which of the two options the client picks on step
              // 3 decides whether extraction ever runs, so paying for it here
              // would waste a Bedrock call on every "Submit to accountant".
              deferExtraction
              onUploaded={({ documentId: docId, s3Key, filename, fileSize }) => {
                setDocumentId(docId);
                setDocumentS3Key(s3Key);
                setUploadedFilename(filename);
                setUploadedFileSize(fileSize);
                setWizardStep(3);
              }}
              onExtracted={(data, docId, meta) => {
                handleExtracted(data, docId, meta);
                setWizardStep(3);
              }}
              // Step 1 sets both ids off the picked property card, so the
              // document is scoped to the same entity + property the
              // transaction will carry.
              scope={
                activeEntityId
                  ? {
                    entityId: activeEntityId,
                    ...(propertyId ? { propertyId } : {}),
                  }
                  : undefined
              }
              isSubmitting={isSubmitting}
              submitError={submitError && !submitError.toLowerCase().includes("split") ? submitError : ""}
              primaryLabelText="Scan or upload invoice / receipt"
              secondaryLabelText="PDF, JPG, PNG · max 10MB · camera or gallery"
              hideIconOnIdle={false}
              customIcon={
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '64px',
                  height: '64px',
                  borderRadius: '50%',
                  background: isDark ? 'var(--surface-2)' : '#f8f9fb',
                  border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
                  color: isDark ? 'var(--text-primary)' : '#1c2452',
                  marginBottom: '16px',
                }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "28px", height: "28px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM18.75 10.5h.008v.008h-.008V10.5z" />
                  </svg>
                </div>
              }
              style={{
                border: `2px dashed ${isDark ? 'var(--border)' : '#d0d5dd'}`,
                background: isDark ? 'var(--surface-2)' : '#f8f9fb',
                borderRadius: '16px',
                padding: '60px 40px',
                minHeight: '220px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                alignItems: 'center',
                textAlign: 'center',
                cursor: 'pointer',
                width: '100%',
                boxSizing: 'border-box',
                transition: 'all 0.2s ease',
              }}
              strongStyle={{
                fontSize: '17px',
                fontWeight: '700',
                color: isDark ? 'var(--text-primary)' : '#0f1330',
                margin: '12px 0 6px 0',
                display: 'block',
              }}
              smallStyle={{
                fontSize: '13px',
                color: isDark ? 'var(--text-muted)' : '#667085',
                margin: 0,
                display: 'block',
              }}
            />
          </div>
        </div>
      </section>
    );
  }

  if (wizardStep === 3) {
    const selectedProp = allProperties.find(p => p.id === propertyId);
    const propName = selectedProp?.name || "Selected Property";
    const fileSizeStr = uploadedFileSize ? formatFileSize(uploadedFileSize) : "";

    return (
      <section className="client-tx-container" style={{ width: '100%', maxWidth: '800px', margin: '0 auto', fontFamily: "'Inter', sans-serif" }}>
        {/* Header */}
        <div className="client-tx-header-bar" style={{ marginBottom: '32px' }}>
          <button
            type="button"
            onClick={() => setWizardStep(2)}
            className="client-tx-back-link"
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
              color: isDark ? 'var(--text-secondary)' : '#667085',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "16px", height: "16px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
              <path d="M19 12H5M12 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Back
          </button>
          <h1 className="client-tx-page-title" style={{ fontSize: '30px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#0f1330', marginTop: '16px', marginBottom: '8px' }}>Add transaction</h1>
          <p className="client-tx-page-subtitle" style={{ fontSize: '15px', color: isDark ? 'var(--text-secondary)' : '#667085', margin: 0 }}>
            Choose how you'd like to process this transaction.
          </p>
        </div>

        {/* Wizard Card Body */}
        <div style={{
          background: isDark ? 'var(--surface-1)' : '#ffffff',
          border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
          borderRadius: '24px',
          padding: 'clamp(16px, 5vw, 36px)',
          boxShadow: '0 8px 30px rgba(0,0,0,0.02)',
          display: 'flex',
          flexDirection: 'column',
          gap: '20px',
          width: '100%',
          boxSizing: 'border-box',
        }}>
          {/* File Preview Card */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '16px',
            padding: '16px 20px',
            borderRadius: '16px',
            border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
            background: isDark ? 'var(--surface-2)' : '#ffffff',
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              background: isDark ? 'rgba(92, 133, 214, 0.1)' : '#f0f2f5',
              color: isDark ? 'var(--accent)' : '#1c2452',
              flexShrink: 0,
            }}>
              <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "20px", height: "20px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
              </svg>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, flex: '1 1 auto' }}>
              <span
                title={uploadedFilename || "receipt.pdf"}
                style={{ fontSize: '15px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#0f1330', overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: 1.35 }}
              >
                {uploadedFilename || "receipt.pdf"}
              </span>
              <span style={{ fontSize: '13px', color: isDark ? 'var(--text-muted)' : '#667085', fontWeight: '500' }}>
                {fileSizeStr}
              </span>
            </div>
          </div>

          {/* Option 1: Submit to Accountant */}
          <button
            type="button"
            onClick={submitToAccountant}
            disabled={isSubmitting}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '20px',
              padding: '24px',
              borderRadius: '16px',
              border: `1.5px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              background: isDark ? 'var(--surface-2)' : '#ffffff',
              cursor: isSubmitting ? 'not-allowed' : 'pointer',
              textAlign: 'left',
              width: '100%',
              boxSizing: 'border-box',
              transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
              outline: 'none',
            }}
          >
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              background: isDark ? 'rgba(92, 133, 214, 0.1)' : '#f0f4ff',
              color: isDark ? 'var(--accent)' : '#1e3a7a',
              flexShrink: 0,
            }}>
              <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "24px", height: "24px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
              </svg>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
              <span style={{ fontSize: '17px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#0f1330' }}>
                Submit to accountant
              </span>
              <span style={{ fontSize: '14px', color: isDark ? 'var(--text-secondary)' : '#475467', lineHeight: '1.4' }}>
                Send as-is — your accountant will categorize it. Quickest option.
              </span>
            </div>
          </button>

          {/* Option 2: Review & Submit */}
          <button
            type="button"
            onClick={async () => {
              setIsEditingEntity(false);
              setIsEditingProperty(false);
              setSelectedMethod("review_submit");
              setSubmitError("");
              // This is the path that needs the extracted values, so run the
              // extraction the upload skipped. A failure is non-blocking: the
              // form still opens and the client types the details in.
              const extractError = await runExtraction();
              if (extractError) setSubmitError(extractError);
              setWizardStep("form");
            }}
            disabled={isSubmitting || isExtracting}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '20px',
              padding: '24px',
              borderRadius: '16px',
              border: `1.5px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              background: isDark ? 'var(--surface-2)' : '#ffffff',
              cursor: isSubmitting ? 'not-allowed' : 'pointer',
              textAlign: 'left',
              width: '100%',
              boxSizing: 'border-box',
              transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
              outline: 'none',
            }}
          >
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              background: isDark ? 'rgba(92, 133, 214, 0.1)' : '#f0f4ff',
              color: isDark ? 'var(--accent)' : '#1e3a7a',
              flexShrink: 0,
            }}>
              <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "24px", height: "24px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 01-1.043 3.296 3.745 3.745 0 01-3.296 1.043A3.745 3.745 0 0112 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 01-3.296-1.043 3.745 3.745 0 01-1.043-3.296A3.745 3.745 0 013 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 011.043-3.296 3.746 3.746 0 013.296-1.043A3.746 3.746 0 0112 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 013.296 1.043 3.746 3.746 0 011.043 3.296A3.745 3.745 0 0121 12z" />
              </svg>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
              <span style={{ fontSize: '17px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#0f1330' }}>
                {isExtracting ? "Reading your receipt…" : "Review & submit"}
              </span>
              <span style={{ fontSize: '14px', color: isDark ? 'var(--text-secondary)' : '#475467', lineHeight: '1.4' }}>
                {isExtracting
                  ? "This takes a few seconds. We'll pre-fill what we find."
                  : "We'll pre-fill the details from your receipt — check them and save."}
              </span>
            </div>
          </button>

          {/* Submit/Save error messages */}
          {submitError && (
            <p style={{ color: '#da3838', fontSize: '14px', fontWeight: '600', margin: '8px 0 0 0', textAlign: 'center' }}>
              {submitError}
            </p>
          )}
        </div>
      </section>
    );
  }

  const selectedProperty = allProperties.find((p) => p.id === propertyId);
  const selectedPropertyName = selectedProperty?.name || "Not selected";
  const selectedEntityName = entities.find((e) => e.id === activeEntityId)?.name || selectedProperty?.entityName || "Johnson Family Trust";


  // "Is this a regular payment?" — shown under Sub-category (highlighted, and
  // switched on) for the five regular-bill categories, otherwise near the end
  // of the form as before.
  const regularInputStyle: React.CSSProperties = {
    background: isDark ? 'var(--surface-2)' : '#ffffff',
    border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
    borderRadius: '12px',
    padding: '14px 16px',
    fontSize: '14.5px',
    fontWeight: '500',
    color: isDark ? 'var(--text-primary)' : '#1d2939',
    width: '100%',
    boxSizing: 'border-box',
    outline: 'none',
    height: '50px',
  };
  const regularLabelStyle: React.CSSProperties = { fontSize: '13px', fontWeight: '500', color: isDark ? 'var(--text-secondary)' : '#344054', marginBottom: '6px', display: 'inline-block' };
  const regularPaymentSection = (
    <div
      className={`client-tx-regular${regular.isRegularCategory ? ' is-featured' : ''}`}
      style={regular.isRegularCategory ? {
        marginTop: '20px',
        border: `1.5px solid ${isDark ? 'var(--border)' : '#c7ccf0'}`,
        background: isDark ? 'var(--surface-2)' : '#fafbff',
        borderRadius: '16px',
        padding: '16px',
      } : undefined}
    >
      <div className="client-tx-split-toggle-container" style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        ...(regular.isRegularCategory
          ? { padding: 0 }
          : { padding: '24px 0 20px 0', marginTop: '24px', borderTop: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}` }),
      }}>
        <div className="client-tx-split-toggle-info" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <span className="client-tx-split-toggle-title" style={{ fontSize: '14.5px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#1d2939' }}>Is this a regular payment?</span>
          <span className="client-tx-split-toggle-desc" style={{ fontSize: '12.5px', color: isDark ? 'var(--text-secondary)' : '#667085' }}>We'll flag it in your dashboard alerts so nothing gets missed.</span>
        </div>
        <label className="client-tx-switch" style={{ position: 'relative', display: 'inline-block', width: '46px', height: '24px', cursor: 'pointer' }}>
          <input
            type="checkbox"
            aria-label="Is this a regular payment?"
            checked={isRegularPayment}
            onChange={(e) => {
              const checked = e.target.checked;
              regular.onToggle(checked);
              setIsRegularPayment(checked);
              if (!checked) {
                setDueDate("");
                setDueDateTouched(false);
              }
            }}
            style={{ opacity: 0, width: 0, height: 0 }}
          />
          <span className="client-tx-slider" style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: isRegularPayment ? '#1d2452' : '#eaeef4',
            transition: '.2s',
            borderRadius: '24px',
          }} />
        </label>
      </div>

      {regular.autoOn && (
        <p className="client-tx-regular-note" style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', margin: '12px 0 0', background: isDark ? 'rgba(79,91,196,0.18)' : '#eef0fb', color: isDark ? 'var(--text-primary)' : '#262c66', borderRadius: '10px', padding: '8px 10px', fontSize: '12.5px', lineHeight: 1.45 }}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', marginTop: '2px' }}><circle cx="12" cy="12" r="9" /><path d="M12 8h.01M11 12h1v4h1" /></svg>
          <span>Turned on because <b>{selectedCategoryName}</b> is usually a regular bill. Switch it off if this one isn&apos;t.</span>
        </p>
      )}

      {isRegularPayment && (
        <div className="client-tx-grid cols-3" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '20px', marginTop: '16px', marginBottom: regular.isRegularCategory ? 0 : '16px' }}>
          <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
            <label htmlFor="client-tx-regular-frequency" className="client-tx-field-label" style={regularLabelStyle}>How often?</label>
            <select
              id="client-tx-regular-frequency"
              value={regular.frequency}
              onChange={(e) => regular.setFrequency(e.target.value as RegularFrequency)}
              style={{ ...regularInputStyle, padding: '0 12px', cursor: 'pointer' }}
            >
              {REGULAR_FREQUENCIES.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          </div>

          <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
            <label htmlFor="client-tx-regular-due" className="client-tx-field-label" style={regularLabelStyle}>Next due date</label>
            <input
              id="client-tx-regular-due"
              type="date"
              min="1900-01-01"
              max="9999-12-31"
              value={dueDate}
              onChange={(e) => {
                setDueDate(e.target.value);
                regular.onDueDateTyped();
              }}
              onBlur={() => setDueDateTouched(true)}
              style={regularInputStyle}
            />
            {showDueDateError ? (
              <p className="client-tx-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4.5px", color: '#da3838', fontSize: '11.5px', fontWeight: '600' }}>
                <svg style={{ width: '14px', height: '14px', flexShrink: 0 }} viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                </svg>
                <span>{dueDateError}</span>
              </p>
            ) : (
              <span style={{ marginTop: '5px', fontSize: '12px', lineHeight: 1.4, color: isDark ? 'var(--text-secondary)' : '#667085' }}>{regular.dueHint}</span>
            )}
          </div>

          <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
            <label htmlFor="client-tx-regular-alert" className="client-tx-field-label" style={regularLabelStyle}>Alert name</label>
            <input
              id="client-tx-regular-alert"
              type="text"
              value={alertName}
              onChange={(e) => {
                setAlertName(e.target.value);
                setUserEditedAlertName(true);
              }}
              placeholder="Enter alert name"
              style={regularInputStyle}
            />
          </div>
        </div>
      )}
    </div>
  );
  return (
    <section className={`client-tx-container${isMobile ? ' mobile-submit-invoice' : ''}`} style={{
      width: '100%',
      maxWidth: '1280px',
      margin: '0 auto',
      fontFamily: "'Inter', sans-serif",
      background: isDark ? 'var(--surface-0)' : '#ffffff',
    }}>
      <style>{`
        .client-tx-container .transaction-document-drop__choose-btn,
        .client-tx-dropzone-wrapper .transaction-document-drop__choose-btn {
          margin-left: auto !important;
          margin-right: auto !important;
          margin-top: 18px !important;
          align-self: center !important;
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          padding: 9px 22px !important;
          font-size: 13.5px !important;
          font-weight: 600 !important;
          border-radius: 10px !important;
          box-shadow: 0 1px 2px rgba(16, 24, 40, 0.05) !important;
          transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
        }
        .client-tx-container .transaction-document-drop:hover .transaction-document-drop__choose-btn,
        .client-tx-dropzone-wrapper .transaction-document-drop:hover .transaction-document-drop__choose-btn {
          transform: translateY(-1px) scale(1.02) !important;
          box-shadow: 0 4px 12px rgba(16, 24, 40, 0.08) !important;
        }
        .client-tx-container .transaction-document-drop__progress-badge,
        .client-tx-container .transaction-document-drop__status-badge,
        .client-tx-dropzone-wrapper .transaction-document-drop__progress-badge,
        .client-tx-dropzone-wrapper .transaction-document-drop__status-badge {
          margin-left: auto !important;
          margin-right: auto !important;
          margin-top: 14px !important;
          align-self: center !important;
        }
        .client-tx-container .transaction-document-drop__text-container,
        .client-tx-dropzone-wrapper .transaction-document-drop__text-container {
          flex: 0 0 auto !important;
        }
      `}</style>
      {isMobile ? (
        <>
          {/* Mobile Header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
            background: isDark ? 'var(--surface-1)' : '#ffffff',
            height: '60px',
            boxSizing: 'border-box',
            position: 'sticky',
            top: 0,
            zIndex: 100,
          }}>
            <button
              type="button"
              onClick={() => setWizardStep(3)}
              style={{
                background: 'none',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                color: isDark ? 'var(--accent)' : '#1c2452',
                fontSize: '15px',
                fontWeight: '600',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "18px", height: "18px", fill: "none", stroke: "currentColor", strokeWidth: 2.5 }}>
                <path d="M19 12H5M12 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Back
            </button>
            <span style={{
              fontSize: '17px',
              fontWeight: '700',
              color: isDark ? 'var(--text-primary)' : '#0f1330',
              position: 'absolute',
              left: '50%',
              transform: 'translateX(-50%)',
            }}>
              Add Transaction
            </span>
            <div style={{ width: '48px' }}></div>
          </div>

          {/* Step Banner */}
          <div style={{
            background: isDark ? 'rgba(92, 133, 214, 0.08)' : '#f2f5fa',
            padding: '12px 16px',
            textAlign: 'center',
            marginBottom: '20px',
          }}>
            <span style={{
              fontSize: '13.5px',
              fontWeight: '600',
              color: isDark ? 'var(--text-primary)' : '#1e3a7a',
            }}>
              Enter the below values to complete the step
            </span>
          </div>
        </>
      ) : (
        <div className="client-tx-header-bar">
          <button
            type="button"
            className="client-tx-back-link"
            onClick={() => setWizardStep(3)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "16px", height: "16px", fill: "none", stroke: "currentColor", strokeWidth: 2 }}>
              <path d="M19 12H5M12 19l-7-7 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Back
          </button>
          <h1 className="client-tx-page-title">Add Transaction</h1>
        </div>
      )}

      <div className="client-tx-card" style={{
        background: isDark ? 'var(--surface-1)' : '#ffffff',
        border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
        borderRadius: '16px',
        padding: isMobile ? '24px 20px' : '36px 40px',
        boxShadow: '0px 1px 3px rgba(16, 24, 40, 0.05)',
      }}>
        <div style={{ marginBottom: '28px' }}>
          <h2 style={{
            fontSize: '24px',
            fontWeight: '700',
            color: isDark ? 'var(--text-primary)' : '#0f1330',
            margin: '0 0 6px 0',
            fontFamily: "'Inter', sans-serif"
          }}>
            Review & submit
          </h2>
          <p style={{
            fontSize: '14.5px',
            color: isDark ? 'var(--text-secondary)' : '#667085',
            margin: 0,
            fontFamily: "'Inter', sans-serif"
          }}>
            We used OCR to read your receipt — check everything looks right.
          </p>
        </div>

        <form className="client-tx-form" onSubmit={handleSubmit}>

          {showSelectionMessage && selectionMessage && (
            <div className="client-tx-banner-error" style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "16px", color: '#da3838', fontSize: '13px', fontWeight: '600' }}>
              <svg style={{ width: '20px', height: '20px', flexShrink: 0 }} viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
              </svg>
              <span>{selectionMessage}</span>
            </div>
          )}

          {/* Upload Invoice or Receipt */}
          <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%', boxSizing: 'border-box', marginBottom: "24px" }}>
            <span className="client-tx-field-label" style={{ fontSize: '13px', fontWeight: '500', color: isDark ? 'var(--text-secondary)' : '#344054', marginBottom: '6px', display: 'inline-block' }}>Upload Invoice or Receipt</span>
            {documentId && uploadedFilename && token ? (
              <DocumentPreviewPanel
                documentId={documentId}
                filename={uploadedFilename}
                token={token}
                onReset={() => {
                  setDocumentId(null);
                  setUploadedFilename(null);
                  setUploadedFileSize(null);
                  appliedRuleIdRef.current = null;
                }}
              />
            ) : (
              <div className="client-tx-dropzone-wrapper" style={{ width: '100%' }}>
                <DocumentDropZone
                  token={token}
                  onExtracted={handleExtracted}
                  scope={activeEntityId ? { entityId: activeEntityId } : undefined}
                  isSubmitting={isSubmitting}
                  submitError={submitError && !submitError.toLowerCase().includes("split") ? submitError : ""}
                  primaryLabelText="Upload invoice or receipt"
                  secondaryLabelText="PDF, JPG, PNG · Max 10 MB"
                  hideIconOnIdle={true}
                  chooseBtnStyle={{
                    marginLeft: 'auto',
                    marginRight: 'auto',
                    marginTop: '16px',
                    alignSelf: 'center',
                  }}
                  style={{
                    border: '1.5px dashed #c4ccd8',
                    background: 'transparent',
                    borderRadius: '12px',
                    padding: '40px 24px',
                    minHeight: '120px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                    textAlign: 'center',
                    cursor: 'pointer',
                    width: '100%',
                    boxSizing: 'border-box',
                  }}
                  strongStyle={{
                    fontSize: '15px',
                    fontWeight: '500',
                    color: isDark ? 'var(--text-primary)' : '#344054',
                    margin: '0 0 4px 0',
                    display: 'block',
                  }}
                  smallStyle={{
                    fontSize: '12px',
                    color: isDark ? 'var(--text-muted)' : '#667085',
                    margin: 0,
                    display: 'block',
                  }}
                />
              </div>
            )}
          </div>

          <fieldset className="client-tx-fieldset" disabled={!isSelectionComplete} style={{ border: 'none', padding: 0, margin: 0 }}>

            {/* Row 1: Entity name & Property */}
            <div className="client-tx-grid cols-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px', marginTop: '16px' }}>
              <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                <label className="client-tx-field-label" style={{ fontSize: '13px', fontWeight: '500', color: isDark ? 'var(--text-secondary)' : '#344054', marginBottom: '6px', display: 'inline-block' }}>Entity name</label>
                <input
                  type="text"
                  className="client-tx-input"
                  value={selectedEntityName}
                  readOnly
                  disabled
                  style={{
                    background: isDark ? 'var(--surface-2)' : '#ffffff',
                    border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
                    borderRadius: '12px',
                    padding: '14px 16px',
                    fontSize: '14.5px',
                    fontWeight: '500',
                    color: isDark ? 'var(--text-muted)' : '#667085',
                    width: '100%',
                    boxSizing: 'border-box',
                    outline: 'none',
                    height: '50px',
                    cursor: 'not-allowed',
                  }}
                />
              </div>
              <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                <StaticSelect
                  label="Property"
                  required={!isSplit}
                  placeholder="Select Property"
                  value={isSplit ? "split" : propertyId}
                  disabled={isSplit}
                  options={isSplit ? [{ label: "Split transaction", value: "split" }] : [
                    { label: "Select property", value: "" },
                    ...properties.map((p) => ({ label: p.name, value: p.id })),
                  ]}
                  onChange={(val) => {
                    setPropertyId(val);
                    setSubmitError("");
                  }}
                />
              </div>
            </div>

            {/* Row 2: Transaction type. Kept on its own row so Category and
                Sub-category below stay paired side by side — a third field in
                that row wraps it onto two lines. The type is pre-filled from the
                uploaded document or a matching rule, but the client can override
                it; before this control existed the only way to get anything but
                an expense was for OCR to say so. */}
            <div className="client-tx-grid cols-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px', marginTop: '20px' }}>
              <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                <StaticSelect
                  label="Transaction type"
                  required={true}
                  placeholder="Select transaction type"
                  value={type}
                  options={TRANSACTION_TYPE_OPTIONS}
                  onChange={(value) => {
                    const nextType = parseTransactionType(value);
                    setType(nextType);
                    setCategoryId(null);
                    setSubcategoryId(null);
                    if (!allowsAssetPurchase(nextType)) {
                      setIsAssetPurchase(false);
                    }
                  }}
                />
              </div>
              {/* Invoice date. The API requires it, and before this input the
                  only thing that could set it was OCR — a receipt without a
                  readable date left Save disabled for good. */}
              <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                <label htmlFor="client-tx-invoice-date" className="client-tx-field-label" style={{ fontSize: '13px', fontWeight: '500', color: isDark ? 'var(--text-secondary)' : '#344054', marginBottom: '6px', display: 'inline-block' }}>
                  Invoice date
                  <em className="client-tx-required" style={{ color: '#da3838', fontStyle: 'normal', marginLeft: '3px' }}>*</em>
                </label>
                <input
                  id="client-tx-invoice-date"
                  type="date"
                  className="client-tx-input"
                  value={invoiceDate}
                  max={getLocalDateString()}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  onBlur={() => setInvoiceDateTouched(true)}
                  style={{
                    background: isDark ? 'var(--surface-2)' : '#ffffff',
                    border: `1px solid ${showDateError ? '#da3838' : isDark ? 'var(--border)' : '#d0d5dd'}`,
                    borderRadius: '12px',
                    padding: '14px 16px',
                    fontSize: '14.5px',
                    fontWeight: '500',
                    color: isDark ? 'var(--text-primary)' : '#1d2939',
                    width: '100%',
                    boxSizing: 'border-box',
                    outline: 'none',
                    height: '50px',
                  }}
                />
                {showDateError && (
                  <span className="client-tx-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4.5px", color: '#da3838', fontSize: '11.5px', fontWeight: '600' }}>
                    {invoiceDateError}
                  </span>
                )}
                {!showDateError && financialYearWarning(invoiceDate) && (
                    <p role="status" style={{ marginTop: "4px", color: "#92400e", fontSize: "12px", fontWeight: 600 }}>
                      ⚠ {financialYearWarning(invoiceDate)}
                    </p>
                  )}
              </div>
            </div>

            {/* Row 3: Category and Sub-category. Personal posts to its single
                seeded category and cost base to a single "General"
                subcategory, so those pickers are hidden and auto-selected.
                Elsewhere the Sub-category picker appears only once the chosen
                category's list has loaded with a real choice in it (not just
                "General"); without it the auto-fit grid lets Category take
                the whole row. */}
            {!hidesCategoryPicker(type) && (
              <div className="client-tx-grid cols-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px', marginTop: '20px' }}>
                <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                  <StaticSelect
                    label="Category"
                    required={true}
                    placeholder="Select category"
                    value={categoryId == null ? "" : String(categoryId)}
                    options={categorySelectOptions}
                    onChange={(value) => {
                      const nextCategoryId = value ? Number(value) : null;
                      if (nextCategoryId === categoryId) return;
                      // A manual pick supersedes a matched rule still waiting
                      // to apply — otherwise the next category reload would
                      // put the rule's category back over the user's choice.
                      // The rule path sets the category directly, never
                      // through here, so it still fills both fields.
                      pendingRuleRef.current = null;
                      setCategoryId(nextCategoryId);
                      setSubcategoryId(null);
                    }}
                    disabled={lockAssetPurchaseCategory}
                  />
                </div>

                {!hidesSubcategoryPicker(type) && showSubcategorySelect && (
                  <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                    <StaticSelect
                      label="Sub-category"
                      required={true}
                      placeholder="Select sub-category"
                      value={subcategoryId == null ? "" : String(subcategoryId)}
                      options={subcategorySelectOptions}
                      onChange={(value) =>
                        setSubcategoryId(value ? Number(value) : null)
                      }
                      disabled={lockAssetPurchaseCategory}
                    />
                  </div>
                )}
              </div>
            )}

            {/* A regular-bill category (Council rates, Water, Strata, Insurance,
                Land tax) brings "Is this a regular payment?" up here, switched on. */}
            {regular.isRegularCategory && regularPaymentSection}

            {/* Row 4: Amount (AUD) and GST (optional) */}
            <div className="client-tx-grid cols-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px', marginTop: '20px' }}>
              <div className={`client-tx-field-group ${flashClass("grossAmount")}`} style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                <label className="client-tx-field-label" style={{ fontSize: '13px', fontWeight: '500', color: isDark ? 'var(--text-secondary)' : '#344054', marginBottom: '6px', display: 'inline-block' }}>
                  Amount (AUD)
                  <em className="client-tx-required" style={{ color: '#da3838', fontStyle: 'normal', marginLeft: '3px' }}>*</em>
                </label>
                <input
                  type="number"
                  className="client-tx-input"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  placeholder="312.00"
                  value={grossAmount}
                  onKeyDown={preventExponentialAndNegative}
                  onChange={(e) => {
                    const val = e.target.value.replace(/-/g, "");
                    setGrossAmount(val);
                  }}
                  style={{
                    background: isDark ? 'var(--surface-2)' : '#ffffff',
                    border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
                    borderRadius: '12px',
                    padding: '14px 16px',
                    fontSize: '14.5px',
                    fontWeight: '500',
                    color: isDark ? 'var(--text-primary)' : '#1d2939',
                    width: '100%',
                    boxSizing: 'border-box',
                    outline: 'none',
                    height: '50px',
                  }}
                />
                {grossAmount && grossAmountError && (
                  <p className="client-tx-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4.5px", color: '#da3838', fontSize: '11.5px', fontWeight: '600' }}>
                    <svg style={{ width: '14px', height: '14px', flexShrink: 0 }} viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                    </svg>
                    <span>{grossAmountError}</span>
                  </p>
                )}
              </div>

              <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                <StaticSelect
                  label="GST (optional)"
                  value={gstOption}
                  options={[
                    { label: "GST 10%", value: "10" },
                    { label: "GST Free (0%)", value: "0" },
                    { label: "No GST", value: "none" },
                  ]}
                  onChange={(value) => {
                    setGstOption(value as any);
                  }}
                />
              </div>
            </div>

            {/* Split Toggle Switch — a personal transaction or a cost-base
                entry belongs to one property, so it is not split. */}
            {allowsBusinessExtras(type) && (
              <div className="client-tx-split-toggle-container" style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '24px 0 20px 0',
                marginTop: '24px',
                borderTop: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              }}>
                <div className="client-tx-split-toggle-info" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span className="client-tx-split-toggle-title" style={{ fontSize: '14.5px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#1d2939' }}>Is this a split transaction?</span>
                  <span className="client-tx-split-toggle-desc" style={{ fontSize: '12.5px', color: isDark ? 'var(--text-secondary)' : '#667085' }}>Allocate the amount across multiple properties.</span>
                </div>
                <label className="client-tx-switch" style={{ position: 'relative', display: 'inline-block', width: '46px', height: '24px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={isSplit}
                    onChange={(e) => handleSplitToggle(e.target.checked)}
                    style={{ opacity: 0, width: 0, height: 0 }}
                  />
                  <span className="client-tx-slider" style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: isSplit ? '#1d2452' : '#eaeef4',
                    transition: '.2s',
                    borderRadius: '24px',
                  }} />
                  <span style={{
                    position: 'absolute',
                    content: '""',
                    height: '18px',
                    width: '18px',
                    left: isSplit ? '24px' : '4px',
                    bottom: '3px',
                    backgroundColor: 'white',
                    transition: '.2s',
                    borderRadius: '50%',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
                    pointerEvents: 'none',
                  }} />
                </label>
              </div>
            )}

            {!isSplit && submitError && submitError.toLowerCase().includes("split") && (
              <p className="client-tx-warning-banner" role="alert" style={{ color: '#da3838', fontSize: '13px', fontWeight: '600', margin: '8px 0' }}>
                {submitError}
              </p>
            )}

            {/* Split Rows Cards */}
            {isSplit && (
              <div className="client-tx-split-section" style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginBottom: '24px', width: '100%' }}>
                {splitRows.map((row, index) => {
                  const rowError = splitErrors[row.id];
                  const propertyError = (rowError === "Choose a property." || rowError === "Property already used in another split.") ? rowError : undefined;
                  const amountError = rowError === "Enter a positive amount." ? rowError : undefined;

                  return (
                    <div key={row.id} className="client-tx-split-card" style={{
                      background: isDark ? 'var(--surface-2)' : '#ffffff',
                      border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
                      borderRadius: '12px',
                      padding: '20px',
                      boxSizing: 'border-box',
                    }}>
                      <div className="client-tx-split-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                        <span className="client-tx-split-card-title" style={{ fontSize: '11px', fontWeight: '800', letterSpacing: '0.8px', color: isDark ? 'var(--text-muted)' : '#667085' }}>PROPERTY {index + 1}</span>
                        <button
                          type="button"
                          className="client-tx-split-remove-btn"
                          disabled={splitRows.length <= 1}
                          onClick={() => removeSplitRow(row.id)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: isDark ? 'var(--danger)' : '#da3838',
                            fontSize: '12.5px',
                            fontWeight: '700',
                            cursor: 'pointer',
                            padding: '2px 6px',
                          }}
                        >
                          Remove
                        </button>
                      </div>

                      <div className="client-tx-grid cols-split-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', marginTop: '4px' }}>
                        <div className="client-tx-field-group flex-2" style={{ display: 'flex', flexDirection: 'column' }}>
                          <PropertySelect
                            placeholder="Select Property"
                            value={row.propertyId}
                            options={[
                              { label: "Select Property", value: "" },
                              ...splitPropertyBaseOptions,
                            ]}
                            onChange={(value) =>
                              updateSplitRow(row.id, { propertyId: value })
                            }
                            error={propertyError}
                          />
                        </div>

                        <div className="client-tx-field-group flex-1" style={{ display: 'flex', flexDirection: 'column' }}>
                          <div className="client-tx-amount-input-wrap" style={{ position: 'relative', width: '100%' }}>
                            <span className="client-tx-amount-prefix" style={{ position: 'absolute', left: '16px', top: '50%', transform: 'translateY(-50%)', fontSize: '14.5px', fontWeight: '600', color: isDark ? 'var(--text-primary)' : '#1d2939', pointerEvents: 'none' }}>{CURRENCY_PREFIX}</span>
                            <input
                              type="number"
                              className="client-tx-input has-prefix"
                              inputMode="decimal"
                              step="0.01"
                              min="0.01"
                              placeholder="00"
                              value={row.amount}
                              onKeyDown={preventExponentialAndNegative}
                              onChange={(e) => {
                                const val = e.target.value.replace(/-/g, "");
                                updateSplitRow(row.id, { amount: val });
                              }}
                              style={{
                                background: isDark ? 'var(--surface-1)' : '#f8f9fb',
                                border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
                                borderRadius: '12px',
                                padding: `14px 16px 14px ${24 + CURRENCY_PREFIX.length * 9}px`,
                                ['--prefix-padding' as any]: `${24 + CURRENCY_PREFIX.length * 9}px`,
                                fontSize: '14.5px',
                                fontWeight: '500',
                                color: isDark ? 'var(--text-primary)' : '#1d2939',
                                width: '100%',
                                boxSizing: 'border-box',
                                outline: 'none',
                                height: '50px',
                              }}
                            />
                          </div>
                          {amountError && (
                            <p className="client-tx-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "4.5px", color: '#da3838', fontSize: '11.5px', fontWeight: '600' }}>
                              <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                              </svg>
                              <span>{amountError}</span>
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {splitErrors.__form && (
                  <p className="client-tx-field-error" style={{ display: "flex", alignItems: "center", gap: "6px", margin: "8px 0", color: '#da3838', fontSize: '11.5px', fontWeight: '600' }}>
                    <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                    </svg>
                    <span>{splitErrors.__form}</span>
                  </p>
                )}

                <div className="client-tx-split-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', gap: '16px' }}>
                  <span className={`client-tx-split-total-label ${grossAmount && !splitMatches ? "is-mismatch" : ""}`} style={{
                    fontSize: '13px',
                    fontWeight: '600',
                    color: grossAmount && !splitMatches ? '#da3838' : (isDark ? 'var(--text-secondary)' : '#566474'),
                  }}>
                    {grossAmount && !Number.isNaN(grossNumberValue)
                      ? `Split total: ${formatAmountAU(splitTotal)} of ${formatAmountAU(grossNumberValue)}`
                      : "Enter the total amount above to validate splits."}
                  </span>
                  <button
                    type="button"
                    className="client-tx-add-split-btn"
                    onClick={addSplitRow}
                    disabled={properties.length < 2}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: isDark ? 'var(--accent)' : '#1d2452',
                      fontSize: '13.5px',
                      fontWeight: '700',
                      cursor: properties.length < 2 ? 'not-allowed' : 'pointer',
                      padding: '4px 8px',
                    }}
                  >
                    + Add Property
                  </button>
                </div>
              </div>
            )}

            {isSplit && submitError && submitError.toLowerCase().includes("split") && (
              <p className="client-tx-warning-banner" role="alert" style={{ color: '#da3838', fontSize: '13px', fontWeight: '600', marginTop: "12px", marginBottom: "12px" }}>
                {submitError}
              </p>
            )}

            {/* Description */}
            <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%', boxSizing: 'border-box', marginTop: "16px" }}>
              <label className="client-tx-field-label" style={{ fontSize: '13px', fontWeight: '500', color: isDark ? 'var(--text-secondary)' : '#344054', marginBottom: '6px', display: 'inline-block' }}>Description</label>
              <textarea
                className="client-tx-textarea"
                placeholder="Add remarks..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                style={{
                  background: isDark ? 'var(--surface-2)' : '#ffffff',
                  border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
                  borderRadius: '12px',
                  padding: '14px 16px',
                  fontSize: '14.5px',
                  fontWeight: '500',
                  color: isDark ? 'var(--text-primary)' : '#1d2939',
                  width: '100%',
                  boxSizing: 'border-box',
                  outline: 'none',
                  minHeight: '120px',
                  resize: 'vertical',
                  lineHeight: '1.5',
                }}
              />
            </div>

            {/* Is this a regular payment? — here unless the category moved it up (below Sub-category). */}
            {!regular.isRegularCategory && regularPaymentSection}

            {submitError && !submitError.toLowerCase().includes("split") && (
              <p className="client-tx-warning-banner" role="alert" style={{ color: '#da3838', fontSize: '13px', fontWeight: '600', marginTop: "16px" }}>
                {submitError}
              </p>
            )}

            {/* Save / Delete Actions */}
            <div className="client-tx-form-actions" style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: '32px',
              gap: '16px',
              paddingTop: '24px',
              borderTop: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
              width: '100%',
              boxSizing: 'border-box',
            }}>
              {!isMobile && (
                <Link href={effectiveBackHref} className="client-tx-delete-btn" style={{
                  flex: 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'transparent',
                  border: 'none',
                  borderRadius: '12px',
                  padding: '16px 24px',
                  fontSize: '14.5px',
                  fontWeight: '700',
                  color: isDark ? 'var(--danger)' : '#da3838',
                  textDecoration: 'none',
                  cursor: 'pointer',
                  height: '50px',
                  boxSizing: 'border-box',
                }}>
                  {/* Nothing is saved yet on this form, so there is nothing to
                      delete — this only leaves without saving. */}
                  Discard
                </Link>
              )}
              <button
                type="submit"
                className="client-tx-save-btn"
                disabled={!canSubmit || isSubmitting}
                style={{
                  flex: 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: isDark ? 'var(--brand)' : '#1d2452',
                  border: 'none',
                  borderRadius: '12px',
                  padding: '16px 24px',
                  fontSize: '14.5px',
                  fontWeight: '700',
                  color: '#ffffff',
                  cursor: (!canSubmit || isSubmitting) ? 'not-allowed' : 'pointer',
                  height: '50px',
                  boxSizing: 'border-box',
                  opacity: (!canSubmit || isSubmitting) ? 0.65 : 1,
                }}
              >
                {isSubmitting ? "Saving transaction..." : "Save transaction"}
              </button>
            </div>
            {!canSubmit && !isSubmitting && isSelectionComplete && (
              <div
                className="client-tx-submit-hint"
                aria-live="polite"
                style={{ marginTop: '10px', textAlign: 'right', fontSize: '12.5px', fontWeight: '500', color: isDark ? 'var(--text-muted)' : '#667085' }}
              >
                To save: {submitBlockers[0]}
              </div>
            )}

          </fieldset>
        </form>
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
      {feedback && (
        <TransactionFeedbackModal
          tone={feedback.tone}
          title={feedback.title}
          message={feedback.message}
          onClose={() => setFeedback(null)}
        />
      )}
    </section>
  );
}

// Subcomponents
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
  defaultEntityId?: string;
  defaultPropertyId?: string;
  onEntityChange: (id: string) => void;
  onClose: () => void;
  onImport: (params: { entityId: string; propertyId: string; rows: BulkImportRow[] }) => void;
}) {
  const [entityId, setEntityId] = useState(defaultEntityId ?? "");
  const [propertyId, setPropertyId] = useState(defaultPropertyId ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  useEffect(() => {
    setEntityId(defaultEntityId ?? "");
  }, [defaultEntityId]);

  useEffect(() => {
    setPropertyId(defaultPropertyId ?? "");
  }, [defaultPropertyId]);

  function handleEntityPicked(id: string) {
    setEntityId(id);
    onEntityChange(id);
    setPropertyId("");
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    if (selected) {
      setFile(selected);
      setErrorMsg("");
    }
  }

  async function handleImport() {
    if (!entityId) {
      setErrorMsg("Please select an entity.");
      return;
    }
    if (!propertyId) {
      setErrorMsg("Please select a property.");
      return;
    }
    if (!file) {
      setErrorMsg("Please select a CSV file.");
      return;
    }

    setIsLoading(true);
    setErrorMsg("");

    try {
      const text = await file.text();
      const rows = parseCsv(text);
      if (rows.length === 0) {
        throw new Error("The CSV file is empty.");
      }
      onImport({ entityId, propertyId, rows });
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to parse CSV file.");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: isDark ? 'rgba(15, 19, 48, 0.8)' : 'rgba(29, 36, 82, 0.4)',
      backdropFilter: 'blur(4px)',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 9999,
    }} role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Close bulk import"
        onClick={onClose}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'none',
          border: 'none',
          cursor: 'pointer',
        }}
      />
      <section style={{
        background: isDark ? 'var(--surface-1)' : '#ffffff',
        border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
        borderRadius: '20px',
        maxWidth: '550px',
        width: '90%',
        boxShadow: '0 20px 50px rgba(0, 0, 0, 0.15)',
        zIndex: 10000,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }} onClick={(e) => e.stopPropagation()}>
        <header style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '24px 32px',
          borderBottom: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
        }}>
          <div>
            <h2 style={{ fontSize: '18px', fontWeight: '700', color: isDark ? 'var(--text-primary)' : '#0f1330', margin: 0 }}>Bulk Import from CSV</h2>
            <p style={{ fontSize: '13px', color: isDark ? 'var(--text-secondary)' : '#566474', margin: '4px 0 0 0' }}>Upload multiple transactions at once</p>
          </div>
          <button type="button" aria-label="Close bulk import" onClick={onClose} style={{
            background: 'none',
            border: 'none',
            color: isDark ? 'var(--text-secondary)' : '#566474',
            cursor: 'pointer',
            padding: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <CloseIcon />
          </button>
        </header>

        <div style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <StaticSelect
            label="Entity"
            required
            value={entityId}
            options={[
              { label: "Select Entity", value: "" },
              ...entities.map((e) => ({ label: e.name, value: e.id })),
            ]}
            onChange={handleEntityPicked}
          />

          <PropertySelect
            label="Default Property"
            required
            value={propertyId}
            options={[
              { label: "Select Property", value: "" },
              ...properties.map((p) => ({ label: p.name, value: p.id })),
            ]}
            onChange={setPropertyId}
            disabled={!entityId}
          />

          <div className="client-tx-field-group" style={{ display: 'flex', flexDirection: 'column', width: '100%', boxSizing: 'border-box', marginTop: "16px" }}>
            <span className="client-tx-field-label" style={{ fontSize: '13px', fontWeight: '500', color: isDark ? 'var(--text-secondary)' : '#344054', marginBottom: '6px', display: 'inline-block' }}>CSV File</span>
            <input type="file" accept=".csv" onChange={handleFileChange} style={{
              background: isDark ? 'var(--surface-2)' : '#f8f9fb',
              border: `1px solid ${isDark ? 'var(--border)' : '#d0d5dd'}`,
              borderRadius: '12px',
              padding: '12px 16px',
              fontSize: '14px',
              color: isDark ? 'var(--text-primary)' : '#1d2939',
              width: '100%',
              boxSizing: 'border-box',
              outline: 'none',
            }} />
          </div>

          {errorMsg && <p style={{ color: '#da3838', fontSize: '12px', fontWeight: '600', margin: '8px 0 0 0' }}>{errorMsg}</p>}
        </div>

        <footer style={{
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center',
          gap: '12px',
          padding: '24px 32px',
          background: isDark ? 'var(--surface-2)' : '#f8f9fb',
          borderTop: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
        }}>
          <button type="button" onClick={onClose} disabled={isLoading} style={{
            background: 'transparent',
            border: 'none',
            color: isDark ? 'var(--danger)' : '#da3838',
            fontSize: '14.5px',
            fontWeight: '700',
            cursor: isLoading ? 'not-allowed' : 'pointer',
            padding: '10px 16px',
          }}>
            Cancel
          </button>
          <button type="button" onClick={handleImport} disabled={isLoading} style={{
            background: isDark ? 'var(--brand)' : '#1d2452',
            border: 'none',
            borderRadius: '10px',
            padding: '10px 24px',
            fontSize: '14.5px',
            fontWeight: '700',
            color: '#ffffff',
            cursor: isLoading ? 'not-allowed' : 'pointer',
            opacity: isLoading ? 0.65 : 1,
          }}>
            {isLoading ? "Importing..." : "Import"}
          </button>
        </footer>
      </section>
    </div>
  );
}

// Subcomponents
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
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: isDark ? 'rgba(15, 19, 48, 0.8)' : 'rgba(29, 36, 82, 0.4)',
      backdropFilter: 'blur(4px)',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 9999,
    }} role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Close message"
        onClick={onClose}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'none',
          border: 'none',
          cursor: 'pointer',
        }}
      />
      <section style={{
        background: isDark ? 'var(--surface-1)' : '#ffffff',
        border: `1px solid ${isDark ? 'var(--border)' : '#eaeef4'}`,
        borderRadius: '20px',
        padding: '40px 32px',
        textAlign: 'center',
        maxWidth: '450px',
        width: '90%',
        boxShadow: '0 20px 50px rgba(0, 0, 0, 0.15)',
        zIndex: 10000,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}>
        <div style={{
          width: '56px',
          height: '56px',
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: tone === "success" ? 'rgba(18, 183, 106, 0.1)' : 'rgba(240, 149, 149, 0.15)',
          color: tone === "success" ? '#12B76A' : '#da3838',
          marginBottom: '20px',
        }} aria-hidden="true">
          {tone === "success" ? (
            <svg viewBox="0 0 24 24" style={{ width: "28px", height: "28px", fill: "none", stroke: "currentColor", strokeWidth: 2.5 }}>
              <path d="M5 12l4 4 10-10" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" style={{ width: "28px", height: "28px", fill: "none", stroke: "currentColor", strokeWidth: 2.5 }}>
              <path d="M12 8v5" />
              <path d="M12 17h.01" />
              <path d="M10.3 4.3 2.8 17.2A2 2 0 0 0 4.5 20h15a2 2 0 0 0 1.7-2.8L13.7 4.3a2 2 0 0 0-3.4 0z" />
            </svg>
          )}
        </div>
        <h2 style={{ fontSize: '20px', fontWeight: '800', color: isDark ? 'var(--text-primary)' : '#0f1330', margin: '0 0 8px 0' }}>{title}</h2>
        <p style={{ fontSize: '14.5px', color: isDark ? 'var(--text-secondary)' : '#566474', margin: '0 0 24px 0', lineHeight: 1.5 }}>{message}</p>
        <button type="button" onClick={onClose} style={{
          width: '100%',
          background: isDark ? 'var(--brand)' : '#1d2452',
          border: 'none',
          borderRadius: '12px',
          padding: '14px 24px',
          fontSize: '14.5px',
          fontWeight: '700',
          color: '#ffffff',
          cursor: 'pointer',
        }}>
          Continue
        </button>
      </section>
    </div>
  );
}

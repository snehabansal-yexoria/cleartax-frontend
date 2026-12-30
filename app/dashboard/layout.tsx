"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useState, useRef, type ReactNode } from "react";

interface CatalogClient {
  id: string;
  email: string;
  status: string;
  name: string;
  phoneNumber?: string;
  invitedByEmail?: string;
  joinedAt?: string | null;
  assignedAccountantId?: string;
  assignedAccountantName?: string;
  isAssignedToCurrentAccountant?: boolean;
  isAssignedToAnotherAccountant?: boolean;
}

interface CatalogEntity {
  id: string;
  name: string;
  entityType?: string;
  orgId?: string;
}

interface CatalogProperty {
  id: string;
  name: string;
  entityId: string;
  entityName: string;
  clientId?: string;
  clientName?: string;
  locationText?: string;
}

interface SearchSuggestion {
  id: string;
  type: "nav" | "action" | "client" | "entity" | "property";
  title: string;
  subtitle?: string;
  href: string;
  keywords?: string[];
}
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { getSession } from "../../src/lib/session";
import { getAuthSession } from "../../src/lib/authToken";
import { logout } from "../../src/lib/logout";
import { triggerClientLogout } from "./client/ClientLogoutAnimation";
import { normalizeRoleName } from "../../src/lib/roleNames";
import {
  readSessionBootstrap,
  saveSessionBootstrap,
} from "../../src/lib/sessionBootstrap";
import {
  announceDropdownOpen,
  dropdownRegistryEvent,
  isDropdownRegistryEvent,
} from "@/src/lib/dropdownRegistry";
import ReconciliationJobMonitor from "@/app/components/ReconciliationJobMonitor";
import NotificationBell from "@/app/components/notifications/NotificationBell";
import { fetchCurrentUser } from "@/app/components/currentUser";
import ThemeToggle from "@/app/components/ThemeToggle";
import MaintenanceBanner from "@/app/components/MaintenanceBanner";
import { permissionForPath, usePermissions } from "@/src/lib/permissions";
import { NoAccess } from "./_console/components/NoAccess";
import { installAccessGuard, startAccessMonitor } from "@/src/lib/accessGuard";

// Suspended organisation / disabled account: any blocked 403 from our APIs
// signs the user out (src/lib/accessGuard.ts). Installed when this module
// loads rather than in an effect: child effects run before the parent's, and
// the client mock interceptor captures window.fetch in one, so it must find
// the guarded fetch already in place (and restore it, not the native one).
if (typeof window !== "undefined") installAccessGuard();

interface SessionWithIdToken {
  getIdToken(): {
    getJwtToken(): string;
  };
}

interface MeResponse {
  email: string;
  role: string;
  orgName?: string;
}

type PortalMenuItem = {
  id: string;
  href?: string;
  label: string;
  icon?: ReactNode;
  section?: string;
  badge?: string;
};

function DashboardShellSkeleton() {
  return (
    <div className="accountant-shell dashboard-shell-skeleton">
      <aside className="hidden lg:flex w-[92px] hover:w-[272px] shrink-0 rounded-[24px] bg-[#ffffff]/80 border border-[#ced5ec]/80 pt-7 pb-4 px-3.5 flex-col justify-between transition-all duration-300 ease-in-out group/sidebar z-30">
        <div className="flex flex-col gap-9 w-full">
          <div className="flex items-center justify-start w-full px-1.5 h-12 overflow-hidden">
            <div className="w-11 h-11 rounded-xl bg-slate-200 animate-pulse" />
          </div>

          <nav className="flex flex-col gap-2" aria-label="Loading navigation">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="w-full h-12 px-2.5 py-2.5 flex items-center justify-start gap-3.5">
                <div className="w-11 h-11 rounded-lg bg-slate-200 animate-pulse" />
                <div className="w-24 h-4 bg-slate-200 rounded animate-pulse opacity-0 max-w-0 -translate-x-3 transition-all duration-300 group-hover/sidebar:opacity-100 group-hover/sidebar:max-w-xs group-hover/sidebar:translate-x-0 overflow-hidden" />
              </div>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-3.5 w-full justify-start px-1.5 pt-4 border-t border-slate-200">
          <div className="w-11 h-11 rounded-full bg-slate-200 animate-pulse" />
          <div className="flex flex-col gap-1.5 text-left opacity-0 max-w-0 -translate-x-3 transition-all duration-300 group-hover/sidebar:opacity-100 group-hover/sidebar:max-w-xs group-hover/sidebar:translate-x-0 overflow-hidden">
            <div className="w-20 h-3.5 bg-slate-200 rounded animate-pulse" />
            <div className="w-16 h-2.5 bg-slate-200 rounded animate-pulse" />
          </div>
        </div>
      </aside>

      <div className="accountant-main-shell">
        <div className="accountant-mobile-brand dashboard-mobile-brand-skeleton">
          <div className="skeleton-circle skeleton-circle-brand" />
          <div className="skeleton-line dashboard-mobile-brand-line" />
        </div>

        <header className="accountant-topbar">
          <div className="skeleton-input dashboard-search-skeleton" />
          <div className="accountant-topbar-actions">
            <div className="skeleton-circle skeleton-circle-sm" />
            <div className="skeleton-row">
              <div className="skeleton-stack dashboard-header-copy-skeleton">
                <div className="skeleton-line skeleton-line-md" />
                <div className="skeleton-line skeleton-line-sm" />
              </div>
              <div className="skeleton-circle" />
            </div>
          </div>
        </header>

        <main className="accountant-main-content">
          <section className="portal-page boneyard-fallback">
            <div className="portal-page-header">
              <div className="skeleton-stack">
                <div className="skeleton-line skeleton-line-sm" />
                <div className="skeleton-line skeleton-line-lg" />
                <div className="skeleton-line skeleton-line-md" />
              </div>
              <div className="skeleton-pill skeleton-pill-wide" />
            </div>

            <div className="portal-summary-grid">
              {Array.from({ length: 3 }).map((_, index) => (
                <article key={index} className="portal-summary-card">
                  <div className="skeleton-line skeleton-line-sm" />
                  <div className="skeleton-line skeleton-line-xl" />
                  <div className="skeleton-line skeleton-line-md" />
                </article>
              ))}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

const accountantMenuItems: PortalMenuItem[] = [
  {
    id: "dashboard",
    href: "/dashboard/accountant",
    label: "Dashboard",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    id: "clients",
    href: "/dashboard/accountant/clients?tab=mine",
    label: "Clients",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1" />
        <circle cx="9.5" cy="7" r="4" />
        <path d="M20 19v-1.2a3.4 3.4 0 0 0-2.7-3.3" />
        <path d="M15.8 4.8a3.6 3.6 0 0 1 0 6.9" />
      </svg>
    ),
  },
  {
    id: "transactions",
    href: "/dashboard/accountant/transactions",
    label: "Transactions",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8" />
        <path d="M8 12h8" />
        <path d="M10.5 16h3" />
        <path d="M12 6v12" />
      </svg>
    ),
  },
  {
    id: "tasks",
    href: "/dashboard/accountant/task",
    label: "Tasks",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="m8 12 2.5 2.5L16 9" />
      </svg>
    ),
  },
  {
    id: "reports",
    href: "/dashboard/accountant/reports",
    label: "Reports",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5" />
        <path d="M9 13h6" />
        <path d="M9 17h4" />
      </svg>
    ),
  },

];

// {
//     id: "settings",
//     label: "Settings",
//     icon: (
//       <svg viewBox="0 0 24 24" aria-hidden="true">
//         <circle cx="12" cy="12" r="3" />
//         <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 0 1 0 2.8 2 2 0 0 1-2.8 0l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 0 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h.1a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 0 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z" />
//       </svg>
//     ),
//   },
const adminMenuItems: PortalMenuItem[] = [
  {
    id: "dashboard",
    href: "/dashboard/admin",
    label: "Dashboard",
    section: "OVERVIEW",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    id: "accountants",
    href: "/dashboard/admin/accountants",
    label: "Accountants",
    section: "PEOPLE",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    id: "clients",
    href: "/dashboard/admin/clients",
    label: "Clients",
    section: "PEOPLE",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1" />
        <circle cx="9.5" cy="7" r="4" />
        <path d="M20 19v-1.2a3.4 3.4 0 0 0-2.7-3.3" />
        <path d="M15.8 4.8a3.6 3.6 0 0 1 0 6.9" />
      </svg>
    ),
  },
  {
    id: "invite",
    href: "/dashboard/admin/invite",
    label: "Invite users",
    section: "PEOPLE",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <line x1="19" y1="8" x2="19" y2="14" />
        <line x1="16" y1="11" x2="22" y2="11" />
      </svg>
    ),
  },
  {
    id: "portfolio",
    href: "/dashboard/admin/portfolio",
    label: "Portfolio",
    section: "REPORTS",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <line x1="18" y1="20" x2="18" y2="10" />
        <line x1="12" y1="20" x2="12" y2="4" />
        <line x1="6" y1="20" x2="6" y2="14" />
      </svg>
    ),
  },
  {
    id: "transactions",
    href: "/dashboard/admin/transactions",
    label: "Transactions",
    section: "REPORTS",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8" />
        <path d="M8 12h8" />
        <path d="M10.5 16h3" />
        <path d="M12 6v12" />
      </svg>
    ),
  },
  {
    id: "properties",
    href: "/dashboard/admin/properties",
    label: "Properties",
    section: "REPORTS",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="7" width="20" height="14" rx="2" />
        <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
      </svg>
    ),
  },
  {
    id: "entities",
    href: "/dashboard/admin/entities",
    label: "Entities",
    section: "REPORTS",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M3 9h18" />
        <path d="M9 21V9" />
      </svg>
    ),
  },
  {
    id: "audit-trail",
    href: "/dashboard/admin/audit-trail",
    label: "Audit trail",
    section: "REPORTS",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="16" y1="13" x2="8" y2="13" />
        <line x1="16" y1="17" x2="8" y2="17" />
        <polyline points="10 9 9 9 8 9" />
      </svg>
    ),
  },
  {
    id: "data-settings",
    href: "/dashboard/admin/data-settings",
    label: "Data settings",
    section: "CONFIGURATION",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <line x1="4" y1="21" x2="4" y2="14" />
        <line x1="4" y1="10" x2="4" y2="3" />
        <line x1="12" y1="21" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="3" />
        <line x1="20" y1="21" x2="20" y2="16" />
        <line x1="20" y1="12" x2="20" y2="3" />
        <line x1="2" y1="14" x2="6" y2="14" />
        <line x1="10" y1="8" x2="14" y2="8" />
        <line x1="18" y1="16" x2="22" y2="16" />
      </svg>
    ),
  },
  {
    id: "organisation",
    href: "/dashboard/admin/organisation",
    label: "Organisation",
    section: "CONFIGURATION",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 0 1 0 2.8 2 2 0 0 1-2.8 0l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 0 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h.1a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 0 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z" />
      </svg>
    ),
  },
  {
    id: "access-control",
    href: "/dashboard/admin/access-control",
    label: "Access control",
    section: "CONFIGURATION",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
  },  {
    id: "security-logs",
    href: "/dashboard/admin/security-logs",
    label: "Security logs",
    section: "CONFIGURATION",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "permissions",
    href: "/dashboard/admin/permissions",
    label: "Permissions",
    section: "CONFIGURATION",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="8" cy="15" r="4" />
        <path d="M10.8 12.2L20 3M17 6l3 3M14 9l2 2" />
      </svg>
    ),
  },
];

const superAdminMenuItems: PortalMenuItem[] = [
  {
    id: "dashboard",
    href: "/dashboard/super-admin",
    label: "Dashboard",
    section: "Overview",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    id: "organisations",
    href: "/dashboard/super-admin/organisations",
    label: "Organisations",
    section: "Organisations",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="4" width="7" height="16" rx="1.5" />
        <rect x="13" y="8" width="7" height="12" rx="1.5" />
        <path d="M7.5 8h0.01" />
        <path d="M7.5 12h0.01" />
        <path d="M7.5 16h0.01" />
      </svg>
    ),
  },
  {
    id: "add-organisation",
    href: "/dashboard/super-admin/create-organization",
    label: "Add organisation",
    section: "Organisations",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="3" />
        <path d="M12 8v8" />
        <path d="M8 12h8" />
      </svg>
    ),
  },
  {
    id: "admins",
    href: "/dashboard/super-admin/admins",
    label: "Admins",
    section: "Admins",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1" />
        <circle cx="9.5" cy="7" r="4" />
        <path d="M17 11l2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "audit-log",
    href: "/dashboard/super-admin/audit",
    label: "Audit log",
    section: "Platform",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5" />
        <path d="M9 13h6" />
        <path d="M9 17h6" />
      </svg>
    ),
  },
  {
    id: "security-logs",
    href: "/dashboard/super-admin/security-logs",
    label: "Security logs",
    section: "Platform",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "action-timing",
    href: "/dashboard/super-admin/action-timing",
    label: "Action timing",
    section: "Platform",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l3 2" />
        <path d="M9 2h6" />
      </svg>
    ),
  },
  {
    id: "system-health",
    href: "/dashboard/super-admin/system-health",
    label: "System health",
    section: "Platform",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 12h4l3-8 4 16 3-8h4" />
      </svg>
    ),
  },
  {
    id: "system-settings",
    href: "/dashboard/super-admin/settings",
    label: "System settings",
    section: "Platform",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1" />
      </svg>
    ),
  },
  {
    id: "profile",
    href: "/dashboard/super-admin/profile",
    label: "My profile",
    section: "Account",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20a8 8 0 0 1 16 0" />
      </svg>
    ),
  },
];

/** Super admin menu while working inside one organisation's workspace. */
function superAdminWorkspaceMenuItems(orgId: string): PortalMenuItem[] {
  const base = `/dashboard/super-admin/organisations/${encodeURIComponent(orgId)}`;
  return [
    {
      id: "ws-back",
      href: "/dashboard/super-admin/organisations",
      label: "All organisations",
      section: "Workspace",
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      ),
    },
    {
      id: "ws-dashboard",
      href: `${base}/workspace`,
      label: "Dashboard",
      section: "Organisation",
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      ),
    },
    {
      id: "ws-details",
      href: base,
      label: "Organisation details",
      section: "Organisation",
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="7" height="16" rx="1.5" />
          <rect x="13" y="8" width="7" height="12" rx="1.5" />
        </svg>
      ),
    },
    {
      id: "ws-users",
      href: `${base}/workspace/users`,
      label: "Users & roles",
      section: "Control",
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1" />
          <circle cx="9.5" cy="7" r="4" />
          <path d="M20 19v-1a4 4 0 0 0-3-3.87" />
        </svg>
      ),
    },
    {
      id: "ws-data",
      href: `${base}/workspace/data-settings`,
      label: "Data settings & values",
      section: "Control",
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
        </svg>
      ),
    },
    {
      id: "ws-permissions",
      href: `${base}/workspace/permissions`,
      label: "Permissions",
      section: "Control",
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="8" cy="15" r="4" />
          <path d="M10.8 12.2L20 3M17 6l3 3M14 9l2 2" />
        </svg>
      ),
    },
  ];
}

const clientMenuItems: PortalMenuItem[] = [
  {
    id: "dashboard",
    href: "/dashboard/client",
    label: "Dashboard",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    id: "transactions",
    href: "/dashboard/client/transactions",
    label: "Transactions",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8" />
        <path d="M8 12h8" />
        <path d="M10.5 16h3" />
        <path d="M12 6v12" />
      </svg>
    ),
  },
  {
    id: "entities",
    href: "/dashboard/client/entities",
    label: "Entities",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 21h18" />
        <path d="M3 10h18" />
        <path d="M5 6l7-3 7 3" />
        <path d="M4 10v11" />
        <path d="M20 10v11" />
        <line x1="8" y1="14" x2="8" y2="17" />
        <line x1="12" y1="14" x2="12" y2="17" />
        <line x1="16" y1="14" x2="16" y2="17" />
      </svg>
    ),
  },
  {
    id: "property",
    href: "/dashboard/client/properties",
    label: "Properties",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="7" width="20" height="14" rx="2" />
        <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
      </svg>
    ),
  },
  {
    id: "insights",
    href: "/dashboard/client/insights",
    label: "Insights",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <line x1="18" y1="20" x2="18" y2="10" />
        <line x1="12" y1="20" x2="12" y2="4" />
        <line x1="6" y1="20" x2="6" y2="14" />
      </svg>
    ),
  },
  {
    id: "reports",
    href: "/dashboard/client/reports",
    label: "Reports",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5" />
        <path d="M9 13h6" />
        <path d="M9 17h4" />
      </svg>
    ),
  },
  {
    id: "profile",
    href: "/dashboard/client/profile",
    label: "Profile",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
  },
];

function highlightMatch(text: string, query: string) {
  if (!query) return <span>{text}</span>;
  const cleanQuery = query.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");
  const parts = text.split(new RegExp(`(${cleanQuery})`, "gi"));
  return (
    <span>
      {parts.map((part, i) =>
        part.toLowerCase() === query.toLowerCase() ? (
          <strong key={i} className="search-highlight">
            {part}
          </strong>
        ) : (
          part
        ),
      )}
    </span>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const permissions = usePermissions();

  useEffect(() => {
    if (typeof window !== "undefined" && window.sessionStorage) {
      const current = sessionStorage.getItem("currentDashboardPath");
      if (current && current !== pathname) {
        sessionStorage.setItem("prevDashboardPath", current);
      }
      sessionStorage.setItem("currentDashboardPath", pathname);
    }
  }, [pathname]);

  const isClientPage = pathname.startsWith("/dashboard/client");

  const [email, setEmail] = useState<string>("");
  const [role, setRole] = useState<string>("");
  const [organizationName, setOrganizationName] = useState<string>("");
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");

  // Autocomplete states
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [hasPrefetched, setHasPrefetched] = useState(false);

  // Data catalogs for in-memory matching
  const [clientsCatalog, setClientsCatalog] = useState<CatalogClient[]>([]);
  const [entitiesCatalog, setEntitiesCatalog] = useState<CatalogEntity[]>([]);
  const [propertiesCatalog, setPropertiesCatalog] = useState<CatalogProperty[]>([]);

  const searchRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function loadSession() {
      try {
        const bootstrap = readSessionBootstrap();
        if (bootstrap) {
          setEmail(bootstrap.email);
          setRole(bootstrap.role);
          setOrganizationName(bootstrap.orgName);
        }

        // getAuthSession primes the shared token cache, so every page hook
        // that runs after this is a cache hit rather than its own decode.
        const session = await getAuthSession();

        if (!session) {
          router.replace("/login");
          return;
        }

        const idToken = session.getIdToken();
        const token = idToken.getJwtToken();

        if (!bootstrap) {
          // Cold load: let children mount now on the role claim, provided it
          // agrees with the `role` cookie proxy.ts already admitted this
          // request on. No security change — APIs authorise from the bearer
          // token; `role` only picks menus. /api/users/me below stays
          // authoritative and overwrites, exactly as it does for the
          // sessionStorage bootstrap path.
          const claimRole = normalizeRoleName(idToken.payload?.["custom:role"]);
          const cookieMatch = /(?:^|;\s*)role=([^;]*)/.exec(document.cookie);
          const cookieRole = cookieMatch
            ? normalizeRoleName(decodeURIComponent(cookieMatch[1]))
            : "unknown";
          if (claimRole !== "unknown" && claimRole === cookieRole) {
            setRole(claimRole);
            const claimEmail = idToken.payload?.email;
            if (typeof claimEmail === "string") setEmail(claimEmail);
          }
        }

        // No invitation accept here: it ran on every dashboard mount (twice
        // under StrictMode) — a token check, a user list, a user PATCH and a
        // DB write per page load. The invite is accepted where the invitee
        // sets their password (login NEW_PASSWORD_REQUIRED / set-password).
        // Shared with the page and its hooks: one /api/users/me per token.
        let me: MeResponse;
        try {
          me = (await fetchCurrentUser(token)) as MeResponse;
        } catch {
          router.replace("/login");
          return;
        }

        setEmail(me.email || "");
        const roleName = normalizeRoleName(me.role);

        setRole(roleName);
        setOrganizationName(me.orgName || "");

        saveSessionBootstrap({
          email: me.email,
          role: roleName,
          orgName: me.orgName,
        });
        document.cookie = `role=${roleName}; path=/`;
      } catch (error) {
        console.error("Session error:", error);
        router.replace("/login");
      }
    }

    loadSession();
  }, [router]);

  // Signed-in users who make no requests are signed out too once their
  // organisation is suspended or their account disabled: check on mount,
  // every minute, and on focus / tab visible.
  useEffect(() => startAccessMonitor(), []);

  function handleLogout() {
    setIsAccountMenuOpen(false);

    if (isClientPage) {
      triggerClientLogout();
      return;
    }

    logout();

    router.replace("/login");
  }

  function getInitials(value: string) {
    if (!value) return "AP";

    const localPart = value.split("@")[0] || value;
    const parts = localPart
      .split(/[._-]/)
      .map((part) => part.trim())
      .filter(Boolean);

    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }

    return localPart.slice(0, 2).toUpperCase();
  }

  const initials = getInitials(email);

  // Admin and super admin share the same sidebar/topbar look.
  const adminLook = role === "admin" || role === "super_admin";

  const workspaceOrgId =
    role === "super_admin" ? pathname.match(/^\/dashboard\/super-admin\/organisations\/([^/]+)\/workspace/)?.[1] : undefined;

  const roleMenuItems =
    role === "super_admin"
      ? workspaceOrgId
        ? superAdminWorkspaceMenuItems(decodeURIComponent(workspaceOrgId))
        : superAdminMenuItems
      : role === "admin"
        ? adminMenuItems
        : role === "client" || role === "user"
          ? clientMenuItems
          : accountantMenuItems;
  // Hide nav items the caller's permissions don't cover (fail-open until loaded).
  const portalMenuItems = roleMenuItems.filter((item) => permissions.can(permissionForPath(item.href)));
  const pagePermission = permissionForPath(pathname);
  const pageDenied = !permissions.loading && !permissions.can(pagePermission);

  const portalTitle =
    role === "super_admin"
      ? "Super Admin Control"
      : role === "admin"
        ? organizationName || "Admin Workspace"
        : role === "client" || role === "user"
          ? organizationName || "Client Dashboard"
          : organizationName || "Accountant Dashboard";

  const portalSubtitle =
    role === "super_admin"
      ? email || "Platform oversight"
      : email || "Account access";
  const accountDropdownId = "dashboard-account-menu";
  const mobileNavDropdownId = "dashboard-mobile-nav";

  useEffect(() => {
    function closeIfAnotherOpened(event: Event) {
      if (!isDropdownRegistryEvent(event)) return;
      const id = event.detail?.id;
      if (!id) return;
      if (id !== accountDropdownId) setIsAccountMenuOpen(false);
      if (id !== mobileNavDropdownId) setIsMobileNavOpen(false);
    }

    window.addEventListener(dropdownRegistryEvent, closeIfAnotherOpened);
    return () =>
      window.removeEventListener(dropdownRegistryEvent, closeIfAnotherOpened);
  }, []);

  useEffect(() => {
    if (isAccountMenuOpen) {
      announceDropdownOpen(accountDropdownId);
    }
  }, [isAccountMenuOpen]);

  useEffect(() => {
    if (isMobileNavOpen) {
      announceDropdownOpen(mobileNavDropdownId);
    }
  }, [isMobileNavOpen]);

  // Prefetch data based on role
  async function prefetchSearchData() {
    if (hasPrefetched || !role) return;

    try {
      const session = (await getSession()) as SessionWithIdToken | null;
      if (!session) return;
      const token = session.getIdToken().getJwtToken();
      const headers = { Authorization: `Bearer ${token}` };

      if (role === "accountant") {
        const res = await fetch("/api/users/me/clients?scope=all", { headers });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          setClientsCatalog(data.clients || []);
        }
      } else if (role === "client" || role === "user") {
        const res = await fetch("/api/entities", { headers });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          setEntitiesCatalog(data.items || []);
        }
      }

      if (["accountant", "client", "user", "admin"].includes(role)) {
        const res = await fetch("/api/properties", { headers });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          setPropertiesCatalog(data.items || []);
        }
      }
      setHasPrefetched(true);
    } catch (err) {
      console.warn("Failed to prefetch autocomplete data", err);
    }
  }

  // NOTE: search-bar autocomplete data is prefetched on search focus only (see
  // the onFocus handler), not eagerly on mount — eager prefetch hit the
  // fan-out /api/properties route on every dashboard load. Search will be
  // rebuilt on a dedicated backend endpoint.

  // Click outside to dismiss suggestions
  useEffect(() => {
    if (!isSearchFocused) return;

    function handleClickOutside(event: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setIsSearchFocused(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isSearchFocused]);

  // Click outside to dismiss account menu dropdown
  useEffect(() => {
    if (!isAccountMenuOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setIsAccountMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isAccountMenuOpen]);

  // Compute and filter search suggestions on typing
  useEffect(() => {
    if (!isSearchFocused) {
      setSuggestions([]);
      return;
    }

    const query = globalSearch.trim().toLowerCase();

    // 1. Static navigation/action suggestions
    const actions: SearchSuggestion[] = [];

    if (role === "accountant") {
      actions.push(
      );
    } else if (role === "admin") {
      actions.push(
        { id: "nav-dash", type: "nav", title: "Go to Dashboard", href: "/dashboard/admin", keywords: ["dashboard", "home"] },
        { id: "nav-invite", type: "action", title: "Invite User", href: "/dashboard/admin/invite", keywords: ["invite", "add", "new user"] },
        { id: "nav-upload", type: "action", title: "Bulk Upload", href: "/dashboard/admin/bulk-upload", keywords: ["bulk", "upload", "csv", "excel", "import"] }
      );
    } else if (role === "super_admin") {
      actions.push(
        { id: "nav-dash", type: "nav", title: "Go to Dashboard", href: "/dashboard/super-admin", keywords: ["dashboard", "home"] },
        { id: "nav-invite-admin", type: "action", title: "Invite Admin", href: "/dashboard/super-admin/invite-admin", keywords: ["invite", "admin", "add"] },
        { id: "nav-upload", type: "action", title: "Bulk Upload", href: "/dashboard/super-admin/bulk-upload", keywords: ["bulk", "upload", "csv", "import"] },
        { id: "nav-org", type: "action", title: "Create Organization", href: "/dashboard/super-admin/create-organization", keywords: ["organization", "org", "create", "new"] }
      );
    } else if (role === "client" || role === "user") {
      actions.push(
        { id: "nav-dash", type: "nav", title: "Go to Dashboard", href: "/dashboard/client", keywords: ["dashboard", "home", "entities"] },
        { id: "nav-add-entity", type: "action", title: "Add Entity", href: "/dashboard/client/entities/new", keywords: ["add entity", "new entity", "create company", "trust"] },
        { id: "nav-add-tx", type: "action", title: "Add Transaction", href: "/dashboard/client/transactions/new", keywords: ["add transaction", "new payment", "create transaction"] }
      );
    }

    const filteredActions = actions.filter(act => {
      if (!query) return true;
      return (
        act.title.toLowerCase().includes(query) ||
        act.keywords?.some((k: string) => k.toLowerCase().includes(query))
      );
    });

    // 2. Dynamic matching from pre-fetched catalogs
    const dynamicResults: SearchSuggestion[] = [];
    if (query) {
      if (role === "accountant") {
        clientsCatalog.forEach(client => {
          const nameMatch = client.name?.toLowerCase().includes(query);
          const emailMatch = client.email?.toLowerCase().includes(query);
          if (nameMatch || emailMatch) {
            dynamicResults.push({
              id: `client-${client.id}`,
              type: "client",
              title: client.name || "Unnamed Client",
              subtitle: client.email || "",
              href: `/dashboard/accountant/clients/${client.id}`
            });
          }
        });
      } else if (role === "client" || role === "user") {
        entitiesCatalog.forEach(entity => {
          if (entity.name?.toLowerCase().includes(query)) {
            dynamicResults.push({
              id: `entity-${entity.id}`,
              type: "entity",
              title: entity.name || "Unnamed Entity",
              subtitle: entity.entityType ? entity.entityType.replace(/_/g, " ").toUpperCase() : "ENTITY",
              href: `/dashboard/client/entities/${entity.id}`
            });
          }
        });
      }

      // Match properties
      propertiesCatalog.forEach((property) => {
        if (property.name?.toLowerCase().includes(query)) {
          let href = "";
          let subtitle = "";
          if (role === "accountant" || role === "admin") {
            href = `/dashboard/accountant/clients/${property.clientId}/entities/${property.entityId}/properties/${property.id}`;
            subtitle = `${property.clientName} / ${property.entityName}`;
          } else {
            href = `/dashboard/client/properties/${property.id}`;
            subtitle = property.entityName;
          }

          dynamicResults.push({
            id: `property-${property.id}`,
            type: "property",
            title: property.name || "Unnamed Property",
            subtitle: subtitle,
            href: href,
          });
        }
      });
    }

    const combined = [...filteredActions, ...dynamicResults].slice(0, 8);
    console.log("Suggestions calculated array:", combined);
    setSuggestions(combined);
    setHighlightedIndex(-1);
  }, [globalSearch, isSearchFocused, role, clientsCatalog, entitiesCatalog, propertiesCatalog]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (suggestions.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter") {
      if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
        event.preventDefault();
        const selected = suggestions[highlightedIndex];
        if (selected.href && selected.href !== "#") {
          router.push(selected.href);
        }
        setIsSearchFocused(false);
      }
    } else if (event.key === "Escape") {
      setIsSearchFocused(false);
      event.currentTarget.blur();
    }
  }

  function handleGlobalSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = globalSearch.trim();
    if (!query) return;

    setIsSearchFocused(false);

    if (role === "accountant") {
      router.push(
        `/dashboard/accountant/clients?q=${encodeURIComponent(query)}`,
      );
      return;
    }

    router.push(`/dashboard?search=${encodeURIComponent(query)}`);
  }

  function renderPortalMenuItem(item: PortalMenuItem, isMobile: boolean = false) {
    const hrefPath = item.href ? item.href.split("?")[0] : "";
    const isActive = hrefPath && hrefPath !== "#"
      ? hrefPath === "/dashboard/accountant" ||
        hrefPath === "/dashboard/admin" ||
        hrefPath === "/dashboard/super-admin" ||
        hrefPath === "/dashboard/client" ||
        item.id === "ws-back" ||
        item.id === "ws-dashboard" ||
        item.id === "ws-details"
        ? pathname === hrefPath
        : pathname.startsWith(hrefPath)
      : false;

    // Prevent route change on placeholder '#' links
    const handlePlaceholderClick = (e: React.MouseEvent) => {
      if (item.href === "#") {
        e.preventDefault();
      }
    };

    if (isMobile) {
      if (!item.href || item.href === "#") {
        return (
          <button
            key={item.id}
            type="button"
            className="accountant-nav-item accountant-nav-item-static"
            aria-label={item.label}
          >
            <span className="accountant-nav-icon">{item.icon || <div className="w-5 h-5" />}</span>
            <span className="accountant-nav-label" style={{ display: 'flex', alignItems: 'center', width: '100%', justifyContent: 'space-between', }}>
              {item.label}
              {item.badge && (
                <span className={`px-1.5 py-0.5 text-[10px] ${adminLook ? 'font-normal' : 'font-bold'} rounded-full bg-[#f04438] text-white`}>
                  {item.badge}
                </span>
              )}
            </span>
          </button>
        );
      }

      return (
        <Link
          key={item.id}
          href={item.href}
          className={`accountant-nav-item${isActive ? " is-active" : ""}`}
          aria-label={item.label}
          onClick={(e) => {
            handlePlaceholderClick(e);
            setIsMobileNavOpen(false);
          }}
        >
          <span className="accountant-nav-icon">{item.icon || <div className="w-5 h-5" />}</span>
          <span className="accountant-nav-label" style={{ display: 'flex', alignItems: 'center', width: '100%', justifyContent: 'space-between', fontWeight: adminLook ? '400' : undefined }}>
            {item.label}
            {item.badge && (
              <span className={`px-1.5 py-0.5 text-[10px] ${adminLook ? 'font-normal' : 'font-bold'} rounded-full bg-[#f04438] text-white`}>
                {item.badge}
              </span>
            )}
          </span>
        </Link>
      );
    }

    // Desktop styling with Tailwind matching Figma
    const navItemClass = `w-full ${adminLook ? "h-10 min-h-8 py-0" : "h-12 py-2.5"} px-2.5 rounded-xl flex items-center justify-start gap-3.5 transition-all duration-200 ${isActive
      ? "bg-white/12 text-white shadow-sm"
      : "text-white/80 hover:text-white hover:bg-white/5"
      }`;

    const iconWrapperClass = `${adminLook ? "w-11 h-8" : "w-11 h-11"} min-w-11 flex items-center justify-center rounded-lg transition-all duration-200 [&>svg]:w-5 [&>svg]:h-5 [&>svg]:fill-none [&>svg]:stroke-current [&>svg]:stroke-[1.8] [&>svg]:stroke-round [&>svg]:stroke-linejoin ${isActive ? "text-white" : "text-white/80"
      }`;

    const labelClass = `${adminLook ? 'font-normal' : 'font-semibold'} text-[15px] tracking-wide transition-all duration-300 ${isActive ? "text-white" : "text-white/80"
      } opacity-0 max-w-0 -translate-x-3 transition-all duration-300 group-hover/sidebar:opacity-100 group-hover/sidebar:max-w-xs group-hover/sidebar:translate-x-0 overflow-hidden whitespace-nowrap flex items-center justify-between w-full`;

    if (!item.href || item.href === "#") {
      return (
        <button
          key={item.id}
          type="button"
          className={navItemClass}
          aria-label={item.label}
          onClick={handlePlaceholderClick}
        >
          <span className={iconWrapperClass}>{item.icon || <div className="w-5 h-5" />}</span>
          <span className={labelClass}>
            {item.label}
            {item.badge && (
              <span className={`px-1.5 py-0.5 text-[10px] ${adminLook ? 'font-normal' : 'font-bold'} rounded-full bg-[#f04438] text-white mr-1.5`}>
                {item.badge}
              </span>
            )}
          </span>
        </button>
      );
    }

    return (
      <Link
        key={item.id}
        href={item.href}
        className={navItemClass}
        aria-label={item.label}
        onClick={handlePlaceholderClick}
      >
        <span className={iconWrapperClass}>{item.icon || <div className="w-5 h-5" />}</span>
        <span className={labelClass}>
          {item.label}
          {item.badge && (
            <span className={`px-1.5 py-0.5 text-[10px] ${adminLook ? 'font-normal' : 'font-bold'} rounded-full bg-[#f04438] text-white mr-1.5`}>
              {item.badge}
            </span>
          )}
        </span>
      </Link>
    );
  }

  if (!role) {
    return <DashboardShellSkeleton />;
  }

  if (
    role === "accountant" ||
    role === "admin" ||
    role === "super_admin" ||
    role === "client" ||
    role === "user"
  ) {
    return (
      <div className={`accountant-shell${isClientPage ? " client-dashboard-shell" : ""}`}>
        <aside className={`hidden lg:flex w-[92px] hover:w-[272px] shrink-0 rounded-[24px] bg-gradient-to-b from-[#2e387a] to-[#2b3470] pt-7 pb-4 px-3.5 flex-col justify-between shadow-[0_30px_80px_rgba(28,38,92,0.2)] transition-all duration-300 ease-in-out group/sidebar z-30${
          // Every role: pin the sidebar to the viewport height so it doesn't stretch
          // with long pages. Logo and footer stay put; only the menu scrolls,
          // and only when the window is too short to fit it.
          " lg:sticky lg:top-4 lg:self-start lg:h-[calc(100vh-32px)] overflow-hidden"
          }${adminLook ? " !pt-5" : ""
          }`}>
          <div className={`flex flex-col w-full min-h-0 flex-1 ${adminLook ? "gap-4" : "gap-9"}`}>
            <div className="flex items-center justify-start w-full px-1.5 h-12 shrink-0 overflow-hidden">
              <div className="flex items-center gap-3.5 w-full">
                <div className="w-11 h-11 min-w-11 flex items-center justify-center rounded-xl bg-gradient-to-b from-[#fbb228] to-[#f4a117] text-[#24316e] shadow-lg shadow-[#f4a117]/20 [&>svg]:w-5 [&>svg]:h-5 [&>svg]:fill-none [&>svg]:stroke-current [&>svg]:stroke-[1.8] [&>svg]:stroke-round [&>svg]:stroke-linejoin">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="5" y="5" width="6" height="6" rx="1.2" />
                    <rect x="13" y="5" width="6" height="6" rx="1.2" />
                    <rect x="5" y="13" width="6" height="6" rx="1.2" />
                    <rect x="13" y="13" width="6" height="6" rx="1.2" />
                  </svg>
                </div>
                <div className={`flex flex-col text-left ${adminLook ? 'font-normal' : 'font-extrabold'} text-[1.7rem] tracking-[-0.03em] leading-none text-[#ffb11f] opacity-0 max-w-0 -translate-x-3 transition-all duration-300 group-hover/sidebar:opacity-100 group-hover/sidebar:max-w-xs group-hover/sidebar:translate-x-0 overflow-hidden whitespace-nowrap`}>
                  <span>Clear <br /> Portfolio</span>
                </div>
              </div>
            </div>

            <nav className={`flex flex-col min-h-0 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${adminLook ? "gap-0.5" : "gap-2"}`}>
              {(() => {
                const rows: ReactNode[] = [];
                let currentSection = "";
                for (const [idx, item] of portalMenuItems.entries()) {
                  const showHeader = item.section && item.section !== currentSection;
                  if (showHeader) {
                    currentSection = item.section || "";
                  }
                  rows.push(
                    <div key={item.id || idx} className="contents">
                      {showHeader && (
                        <div
                          className={`shrink-0 text-white/40 text-[10px] ${adminLook ? 'font-normal mt-2.5 mb-0.5' : 'font-extrabold mt-4 mb-1'} tracking-wider uppercase px-3.5 select-none transition-all duration-300 opacity-0 max-w-0 overflow-hidden group-hover/sidebar:opacity-100 group-hover/sidebar:max-w-xs`}
                        >
                          {item.section}
                        </div>
                      )}
                      {renderPortalMenuItem(item, false)}
                    </div>,
                  );
                }
                return rows;
              })()}
            </nav>
          </div>

          <div className={`flex items-center gap-3.5 w-full justify-start px-1.5 border-t border-white/10 shrink-0 ${adminLook ? "pt-3 mt-2" : "pt-4"}`}>
            <div className="w-11 h-11 min-w-11 rounded-full bg-white/12 text-[#dbe2ff] flex items-center justify-center font-bold text-sm" style={{ fontWeight: adminLook ? '400' : undefined }}>
              {initials}
            </div>
            <div className="flex flex-col text-left opacity-0 max-w-0 -translate-x-3 transition-all duration-300 group-hover/sidebar:opacity-100 group-hover/sidebar:max-w-xs group-hover/sidebar:translate-x-0 overflow-hidden min-w-0">
              <strong className={`text-white text-sm truncate ${adminLook ? 'font-normal' : 'font-semibold'}`}>
                {role === "super_admin"
                  ? "Super Admin Portal"
                  : role === "admin"
                    ? "Admin Portal"
                    : role === "client" || role === "user"
                      ? "Client Portal"
                      : "Accountant Portal"}
              </strong>
              <span className="text-white/60 text-xs truncate" style={{ fontWeight: adminLook ? '400' : undefined }}>{portalSubtitle}</span>
            </div>
          </div>
        </aside>

        <div className={`accountant-main-shell${isClientPage ? " client-main-shell" : ""}`}>
          <div className={`accountant-mobile-brand${isClientPage ? " client-mobile-brand" : ""}`}>
            <div className="accountant-brand">
              <div className="accountant-brand-icon">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="5" y="5" width="6" height="6" rx="1.2" />
                  <rect x="13" y="5" width="6" height="6" rx="1.2" />
                  <rect x="5" y="13" width="6" height="6" rx="1.2" />
                  <rect x="13" y="13" width="6" height="6" rx="1.2" />
                </svg>
              </div>
              <div className="accountant-brand-copy">
                <span style={{ fontWeight: adminLook ? '400' : undefined }}>Clear Portfolio</span>
              </div>
            </div>
          </div>

          <header className="accountant-topbar">
            {/* Hamburger button on tablet/mobile where sidebar is hidden */}
            {role !== "accountant" && (
              <button
                type="button"
                className="lg:hidden mr-3 border border-[#eaeef4] bg-white rounded-lg p-2.5 flex items-center justify-center text-[#7b88ad] hover:bg-[#f7f8fe] focus:outline-none cursor-pointer"
                onClick={() => setIsMobileNavOpen((current) => !current)}
                aria-label="Toggle navigation menu"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '18px', height: '18px' }}>
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
            )}

            <div className="accountant-search-container" ref={searchRef}>
              <form className="accountant-search" onSubmit={handleGlobalSearch}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="11" cy="11" r="6" />
                  <path d="m20 20-4.2-4.2" />
                </svg>
                <input
                  type="text"
                  placeholder={isClientPage ? "Search properties, transactions..." : "Search clients, properties..."}
                  aria-label="Search dashboard"
                  value={globalSearch}
                  onChange={(event) => setGlobalSearch(event.target.value)}
                  onFocus={() => {
                    setIsSearchFocused(true);
                    prefetchSearchData();
                  }}
                  onKeyDown={handleKeyDown}
                />
              </form>

              {isSearchFocused && suggestions.length > 0 && (
                <div className="search-suggestions-dropdown">
                  <div className="suggestions-scrollable">
                    {suggestions.map((item, index) => {
                      const isHighlighted = index === highlightedIndex;
                      return (
                        <div
                          key={item.id}
                          className={`suggestion-item ${isHighlighted ? "is-highlighted" : ""}`}
                          onMouseEnter={() => setHighlightedIndex(index)}
                          onClick={() => {
                            if (item.href && item.href !== "#") {
                              router.push(item.href);
                            }
                            setIsSearchFocused(false);
                          }}
                        >
                          <div className="suggestion-icon-wrapper">
                            {item.type === "nav" || item.type === "action" ? (
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <polygon points="3 11 22 2 13 21 11 13 3 11" />
                              </svg>
                            ) : item.type === "client" ? (
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                <circle cx="12" cy="7" r="4" />
                              </svg>
                            ) : item.type === "property" ? (
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                                <polyline points="9 22 9 12 15 12 15 22" />
                              </svg>
                            ) : (
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                              </svg>
                            )}
                          </div>
                          <div className="suggestion-text-wrapper">
                            <span className="suggestion-title">
                              {highlightMatch(item.title, globalSearch)}
                            </span>
                            {item.subtitle && (
                              <span className="suggestion-subtitle">
                                {highlightMatch(item.subtitle, globalSearch)}
                              </span>
                            )}
                          </div>
                          {isHighlighted && (
                            <div className="suggestion-enter-badge">
                              <span>Enter ↵</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="accountant-topbar-actions">
              {isClientPage && <ThemeToggle />}
              {/* Clients and accountants are the only notification recipients.
                  key remounts the bell when the signed-in user changes, since
                  its "seen" marker is per user. */}
              {(role === "client" || role === "accountant") && email && (
                <NotificationBell key={email} role={role} viewer={email} />
              )}

              <div className="accountant-header-profile" ref={profileMenuRef}>
                <button
                  type="button"
                  className="accountant-profile-trigger"
                  onClick={() =>
                    setIsAccountMenuOpen((current) => !current)
                  }
                  aria-haspopup="menu"
                  aria-expanded={isAccountMenuOpen}
                >
                  <div className="accountant-header-copy">
                    <strong style={{ fontWeight: adminLook ? '400' : undefined }}>{portalTitle}</strong>
                    <span style={{ fontWeight: adminLook ? '400' : undefined }}>{portalSubtitle}</span>
                  </div>
                  <div className="accountant-avatar" style={{ fontWeight: adminLook ? '400' : undefined }}>{initials}</div>
                </button>

                {isAccountMenuOpen && (
                  <div className="accountant-profile-menu" role="menu">
                    {role === "accountant" ? (
                      <Link
                        href="/dashboard/accountant/account"
                        className="accountant-profile-menu-item"
                        role="menuitem"
                        onClick={() => setIsAccountMenuOpen(false)}
                      >
                        Account
                      </Link>
                    ) : (
                      <Link
                        href={
                          role === "super_admin"
                            ? "/dashboard/super-admin/profile"
                            : role === "admin"
                              ? "/dashboard/admin/profile"
                              : "/dashboard/client"
                        }
                        className="accountant-profile-menu-item"
                        role="menuitem"
                        onClick={() => setIsAccountMenuOpen(false)}
                      >
                        {role === "super_admin" || role === "admin" ? "Profile" : "Dashboard"}
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="accountant-profile-menu-item accountant-profile-menu-danger"
                      role="menuitem"
                    >
                      Logout
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          <MaintenanceBanner />

          <main className={`accountant-main-content${isClientPage ? " client-main-content" : ""}`}>{pageDenied ? <NoAccess permission={pagePermission} /> : children}</main>
        </div>
        <ReconciliationJobMonitor />

        {!isClientPage && role !== "accountant" && (
          <button
            type="button"
            className={`accountant-mobile-menu-button${isMobileNavOpen ? " is-open" : ""}`}
            aria-label="Open navigation menu"
            aria-expanded={isMobileNavOpen}
            onClick={() =>
              setIsMobileNavOpen((current) => !current)
            }
          >
            <span />
            <span />
            <span />
          </button>
        )}

        {isMobileNavOpen && (
          <div className={`accountant-mobile-nav-layer${isClientPage ? " client-tablet-drawer-layer" : ""}`}>
            <button
              type="button"
              className="accountant-mobile-nav-backdrop"
              aria-label="Close navigation menu"
              onClick={() => setIsMobileNavOpen(false)}
            />

            <aside className={`accountant-mobile-nav-sheet${isClientPage ? " client-tablet-drawer-sheet" : ""}`}>
              {isClientPage ? (
                <>
                  <div className="client-drawer-header">
                    <div className="client-drawer-brand">
                      <div className="client-drawer-logo-box">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <rect x="5" y="5" width="6" height="6" rx="1.2" />
                          <rect x="13" y="5" width="6" height="6" rx="1.2" />
                          <rect x="5" y="13" width="6" height="6" rx="1.2" />
                          <rect x="13" y="13" width="6" height="6" rx="1.2" />
                        </svg>
                      </div>
                      <strong>Clear Portfolio</strong>
                    </div>
                    <button
                      type="button"
                      aria-label="Close navigation menu"
                      onClick={() => setIsMobileNavOpen(false)}
                      className="client-drawer-close-btn"
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M6 6l12 12" />
                        <path d="M18 6 6 18" />
                      </svg>
                    </button>
                  </div>

                  <div className="client-drawer-body">
                    <div className="client-drawer-section-title">MAIN</div>
                    <nav className="client-drawer-nav-list">
                      {portalMenuItems.map((item) => {
                        const hrefPath = item.href ? item.href.split("?")[0] : "";
                        const isActive = hrefPath
                          ? hrefPath === "/dashboard/client"
                            ? pathname === hrefPath
                            : pathname.startsWith(hrefPath)
                          : false;

                        return (
                          <Link
                            key={item.id}
                            href={item.href || "#"}
                            className={`client-drawer-nav-item${isActive ? " is-active" : ""}`}
                            onClick={() => setIsMobileNavOpen(false)}
                          >
                            <span className="client-drawer-nav-icon">
                              {item.icon}
                            </span>
                            <span className="client-drawer-nav-label">{item.label}</span>
                          </Link>
                        );
                      })}
                    </nav>
                  </div>

                  <div className="client-drawer-footer">
                    <div className="client-drawer-avatar">{initials}</div>
                    <div className="client-drawer-user-info">
                      <span className="client-drawer-user-role">Client Portal</span>
                      <span className="client-drawer-user-email">{email}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileNavOpen(false);
                        handleLogout();
                      }}
                      className="client-drawer-logout-btn"
                      title="Log Out"
                      aria-label="Log Out"
                      style={{
                        marginLeft: "auto",
                        background: "rgba(239, 68, 68, 0.12)",
                        border: "1px solid rgba(239, 68, 68, 0.2)",
                        color: "#ef4444",
                        borderRadius: "10px",
                        padding: "8px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                        transition: "all 0.2s ease",
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                        <polyline points="16 17 21 12 16 7" />
                        <line x1="21" y1="12" x2="9" y2="12" />
                      </svg>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="accountant-mobile-nav-header">
                    <div>
                      <strong>Clear Portfolio</strong>
                      <span>
                        {role === "super_admin"
                          ? "Super Admin Portal"
                          : role === "admin"
                            ? "Admin Portal"
                            : role === "client" || role === "user"
                              ? organizationName || "Client Portal"
                              : organizationName || "Accountant Portal"}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label="Close navigation menu"
                      onClick={() => setIsMobileNavOpen(false)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M6 6l12 12" />
                        <path d="M18 6 6 18" />
                      </svg>
                    </button>
                  </div>

                  <nav className="accountant-mobile-nav-list">
                    {portalMenuItems.map((item) => renderPortalMenuItem(item, true))}
                  </nav>
                </>
              )}
            </aside>
          </div>
        )}
      </div>
    );
  }

  return <DashboardShellSkeleton />;
}

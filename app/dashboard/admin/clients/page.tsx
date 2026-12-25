"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { getSession } from "@/src/lib/session";
import ExportMenu from "../_components/ExportMenu";
import Pagination, { usePagination } from "../_components/Pagination";
import { PortalDashboardSkeleton } from "../../../components/PortalSkeletons";
import { displayDateAU } from "@/src/lib/dates";
import { resendInvite, type OrgUser } from "../../_console/lib/orgAdminApi";

interface SessionWithIdToken {
  getIdToken(): {
    getJwtToken(): string;
  };
}

interface InvitedUser {
  id: string;
  email: string;
  role: string;
  status: string;
  name: string;
  organizationName: string;
  invitedByEmail: string;
  createdAt: string | null;
}

interface ClientData {
  id: string;
  name: string;
  email: string;
  status: "Registered" | "Pending";
  accountant: string;
  accountantAvatar?: string;
  accountantBg?: string;
  properties: number | string;
  entities: number | string;
  transactions: number | string;
  portfolioValue: string;
  portfolioAmount: number | null;
  unclassified: number | string;
  documents: number | string;
  avatarBg: string;
  avatar: string;
  /** users.id of the org member (needed for resend-invite); null if not yet a member. */
  userId: string | null;
  invitedBy?: string;
}

interface RecentTxn {
  id: string;
  invoiceDate: string;
  description: string | null;
  categoryName: string;
  type: string;
  grossAmount: number;
}

const AVATAR_BGS = [
  "bg-purple-100 text-purple-700",
  "bg-blue-100 text-blue-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-indigo-100 text-indigo-700",
  "bg-pink-100 text-pink-700"
];

interface OrgReportClient {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  accountant: string;
  entities: number;
  properties: number;
  value: number;
  transactions: number;
  toReview: number;
  documents: number;
}

const initialsOf = (name: string, email: string) =>
  name
    ? name
        .split(" ")
        .filter(Boolean)
        .map((n) => n[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : email.slice(0, 2).toUpperCase();

/** Exact to the cent; never rounded or abbreviated. */
const exactMoney = (value: number) =>
  `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Toast {
  id: string;
  message: string;
  type: "success" | "info" | "error";
}

function accountantFields(name: string | null) {
  const trimmed = name?.trim();
  return trimmed
    ? { accountant: trimmed, accountantAvatar: initialsOf(trimmed, ""), accountantBg: "bg-blue-100 text-blue-800" }
    : { accountant: "Unassigned", accountantAvatar: "", accountantBg: "" };
}

export default function ClientsPage() {
  const [clients, setClients] = useState<ClientData[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | "Registered" | "Pending">("All");
  const [activeTab, setActiveTab] = useState<"all" | "pending">("all");
  const [accountantFilter, setAccountantFilter] = useState("All");
  const [propertiesFilter, setPropertiesFilter] = useState<"All" | "1-2" | "3-4" | "5+">("All");
  const [portfolioFilter, setPortfolioFilter] = useState<"All" | "lt2" | "2to5" | "gt5">("All");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Drawer details state
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [selectedClient, setSelectedClient] = useState<ClientData | null>(null);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  const [recentTxns, setRecentTxns] = useState<RecentTxn[] | null>(null);
  const [recentError, setRecentError] = useState<string | null>(null);

  // Toast notifications state
  const [toasts, setToasts] = useState<Toast[]>([]);

  const triggerToast = (message: string, type: "success" | "info" | "error" = "success") => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  };

  useEffect(() => {
    async function loadClients() {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        if (!session) {
          setLoadError("Your session has expired. Please sign in again.");
          return;
        }
        const token = session.getIdToken().getJwtToken();
        const headers = { Authorization: `Bearer ${token}` };

        // Registered clients and their holdings: core API orgreports
        // (GET /orgs/{orgId}/reports/clients). Pending invites still come
        // from the invited-users list, since they are not org members yet.
        const meRes = await fetch("/api/users/me", { headers });
        const me = meRes.ok ? await meRes.json() : null;
        const orgId: string | undefined = me?.orgId || me?.organization?.id || me?.org_id;
        if (!orgId) throw new Error("Couldn't work out your organisation");

        setOrgId(orgId);
        const [reportRes, invitedRes, usersRes] = await Promise.all([
          fetch(`/api/orgs/${encodeURIComponent(orgId)}/reports/clients`, { headers }),
          fetch("/api/users/me/invited", { headers }),
          fetch(`/api/orgs/${encodeURIComponent(orgId)}/users`, { headers }),
        ]);
        // Account status per member, the same source the Access control page
        // uses: a client who was invited but never set a password is "invited".
        const members = new Map<string, OrgUser>();
        if (usersRes.ok) {
          const data: { items?: OrgUser[] } = await usersRes.json().catch(() => ({}));
          for (const u of data.items ?? []) members.set(u.email.toLowerCase(), u);
        }
        if (!reportRes.ok) {
          const body = await reportRes.json().catch(() => ({}));
          throw new Error(body.error || `Failed to load clients (${reportRes.status})`);
        }
        const report: { items: OrgReportClient[] } = await reportRes.json();
        const list: ClientData[] = report.items.map((c, i) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          status: members.get(c.email.toLowerCase())?.status === "invited" ? "Pending" : "Registered",
          userId: members.get(c.email.toLowerCase())?.id ?? c.id,
          ...accountantFields(c.accountant || members.get(c.email.toLowerCase())?.assigned_accountant_name || null),
          properties: c.properties,
          entities: c.entities,
          transactions: c.transactions,
          portfolioValue: exactMoney(c.value),
          portfolioAmount: c.value,
          unclassified: c.toReview,
          documents: c.documents,
          avatarBg: AVATAR_BGS[i % AVATAR_BGS.length],
          avatar: initialsOf(c.name, c.email),
        }));

        if (invitedRes.ok) {
          const data = await invitedRes.json();
          const invitedUsers: InvitedUser[] = data.users || [];
          const known = new Set(list.map((c) => c.email.toLowerCase()));
          invitedUsers
            .filter((u) => u.role.toLowerCase() === "client" && u.status !== "ACCEPTED" && !known.has(u.email.toLowerCase()))
            .forEach((u, i) => {
              list.push({
                id: u.id,
                name: u.name || "Onboarding Client",
                email: u.email,
                status: "Pending",
                userId: members.get(u.email.toLowerCase())?.id ?? null,
                invitedBy: u.invitedByEmail || undefined,
                // Invitees are already org members (status "invited"), so the
                // users list carries their assigned accountant.
                ...accountantFields(members.get(u.email.toLowerCase())?.assigned_accountant_name ?? null),
                properties: "—",
                entities: "—",
                transactions: "—",
                portfolioValue: "—",
                portfolioAmount: null,
                unclassified: "—",
                documents: "—",
                avatarBg: AVATAR_BGS[i % AVATAR_BGS.length],
                avatar: initialsOf(u.name, u.email),
              });
            });
        }
        setClients(list);
        setLoadError(null);
      } catch (err) {
        console.error("Failed to load clients:", err);
        setLoadError(err instanceof Error ? err.message : "Failed to load clients");
      } finally {
        setIsLoading(false);
      }
    }

    loadClients();
  }, []);

  // Compute stats metrics
  const stats = useMemo(() => {
    const total = clients.length;
    const registered = clients.filter((c) => c.status === "Registered").length;
    const pending = total - registered;

    // Filter properties count and parse float value of portfolio
    const registeredClients = clients.filter((c) => c.status === "Registered");
    const totalProps = registeredClients.reduce((acc, c) => acc + (typeof c.properties === "number" ? c.properties : 0), 0);
    const avgProps = registered ? (totalProps / registered).toFixed(1) : "0.0";

    const valued = clients.filter((c) => c.portfolioAmount != null);
    const totalPortfolio = valued.reduce((acc, c) => acc + (c.portfolioAmount ?? 0), 0);
    const avgPortfolio = exactMoney(valued.length ? totalPortfolio / valued.length : 0);

    return {
      total,
      registered,
      pending,
      avgProps,
      avgPortfolio,
    };
  }, [clients]);

  // Handle client record click to open details drawer
  const handleClientClick = (client: ClientData) => {
    setSelectedClient(client);
    setIsDrawerOpen(true);
    setRecentTxns(null);
    setRecentError(null);
    if (client.status !== "Registered") return;
    (async () => {
      try {
        const session = (await getSession()) as SessionWithIdToken | null;
        if (!session) throw new Error("Your session has expired.");
        const res = await fetch(
          `/api/transactions?client_id=${encodeURIComponent(client.id)}&limit=5&sort=date&dir=desc`,
          { headers: { Authorization: `Bearer ${session.getIdToken().getJwtToken()}` } },
        );
        if (!res.ok) throw new Error(`Couldn't load transactions (${res.status})`);
        const data: { items?: RecentTxn[] } = await res.json();
        setRecentTxns(data.items ?? []);
      } catch (err) {
        setRecentError(err instanceof Error ? err.message : "Couldn't load transactions");
      }
    })();
  };

  const handleResend = async (client: ClientData) => {
    if (!orgId || !client.userId) {
      triggerToast(`Can't resend: ${client.email} has no account in this organisation yet`, "error");
      return;
    }
    setResending(client.email);
    try {
      await resendInvite(orgId, client.userId);
      triggerToast(`Invitation email resent to ${client.email}`);
    } catch (err) {
      triggerToast(err instanceof Error ? err.message : "Couldn't resend the invitation", "error");
    } finally {
      setResending(null);
    }
  };

  // Filter list based on active view tab, search input, and filter status dropdown
  const filteredClients = useMemo(() => {
    return clients.filter((client) => {
      // 1. Tab filtering: 'all' vs 'pending'
      if (activeTab === "pending" && client.status !== "Pending") {
        return false;
      }

      // 2. Dropdown status filtering
      if (statusFilter !== "All" && client.status !== statusFilter) {
        return false;
      }

      // 3. Accountant, properties and portfolio value
      if (accountantFilter !== "All" && client.accountant !== accountantFilter) return false;
      const props = typeof client.properties === "number" ? client.properties : null;
      if (propertiesFilter !== "All") {
        if (props == null) return false;
        if (propertiesFilter === "1-2" && props > 2) return false;
        if (propertiesFilter === "3-4" && (props < 3 || props > 4)) return false;
        if (propertiesFilter === "5+" && props < 5) return false;
      }
      if (portfolioFilter !== "All") {
        if (client.portfolioAmount == null) return false;
        const value = client.portfolioAmount / 1_000_000; // bands are in $M
        if (portfolioFilter === "lt2" && value >= 2) return false;
        if (portfolioFilter === "2to5" && (value < 2 || value > 5)) return false;
        if (portfolioFilter === "gt5" && value <= 5) return false;
      }

      // 4. Search query filtering
      const query = searchQuery.trim().toLowerCase();
      if (query !== "") {
        const matchesName = client.name.toLowerCase().includes(query);
        const matchesEmail = client.email.toLowerCase().includes(query);
        const matchesAccountant = client.accountant.toLowerCase().includes(query);
        return matchesName || matchesEmail || matchesAccountant;
      }

      return true;
    });
  }, [clients, activeTab, statusFilter, searchQuery, accountantFilter, propertiesFilter, portfolioFilter]);

  const accountantOptions = useMemo(
    () => [...new Set(clients.map((c) => c.accountant).filter((name) => name && name !== "—"))].sort(),
    [clients],
  );
  const activeFilterCount = [statusFilter !== "All", accountantFilter !== "All", propertiesFilter !== "All", portfolioFilter !== "All"].filter(Boolean).length;
  const pager = usePagination(filteredClients, 10, `${activeTab}|${statusFilter}|${searchQuery}|${accountantFilter}|${propertiesFilter}|${portfolioFilter}`);

  // Count tab metrics dynamically
  const pendingTabCount = useMemo(() => {
    return clients.filter((c) => c.status === "Pending").length;
  }, [clients]);

  if (isLoading) {
    return <PortalDashboardSkeleton />;
  }

  return (
    <div className="flex flex-col gap-8 pb-12 w-full animate-fade-in font-sans relative">
      {loadError ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <strong className="font-semibold">Couldn&apos;t load clients.</strong> {loadError}
        </div>
      ) : null}
      <style dangerouslySetInnerHTML={{__html: `
        @keyframes slideInRight {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
        .animate-slide-in-right {
          animation: slideInRight 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @keyframes toastFadeInUp {
          from { transform: translateY(20px) scale(0.95); opacity: 0; }
          to { transform: translateY(0) scale(1); opacity: 1; }
        }
        .animate-toast {
          animation: toastFadeInUp 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}} />

      {/* Header section */}
      <div className="flex justify-between items-center flex-wrap gap-4 border-b border-slate-100 pb-5">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">Clients</h1>
          <p className="text-sm text-slate-500 mt-1.5">
            {stats.total} total · {stats.registered} registered · {stats.pending} pending
          </p>
        </div>
        <div className="flex items-center gap-3 relative">

          <ExportMenu
            filename="clients"
            visibleRows={filteredClients}
            allRows={clients}
            columns={[
              { header: "Client", value: (c: ClientData) => c.name },
              { header: "Email", value: (c: ClientData) => c.email },
              { header: "Status", value: (c: ClientData) => c.status },
              { header: "Accountant", value: (c: ClientData) => c.accountant },
              { header: "Properties", value: (c: ClientData) => c.properties },
              { header: "Entities", value: (c: ClientData) => c.entities },
              { header: "Transactions", value: (c: ClientData) => c.transactions },
              { header: "Portfolio value", value: (c: ClientData) => c.portfolioValue },
              { header: "Documents", value: (c: ClientData) => c.documents },
            ]}
          />
          <Link href="/dashboard/admin/invite?role=client" className="inline-flex items-center gap-2 h-10 px-4 bg-blue-600 hover:bg-blue-700 rounded-lg text-sm font-semibold text-white transition shadow-sm">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.374 21c-2.331 0-4.512-.645-6.374-1.766z" />
            </svg>
            Invite client
          </Link>
        </div>
      </div>

      {/* Aggregate metrics grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.05)] transition hover:shadow-md hover:translate-y-[-2px] duration-200">
          <p className="!text-[11.5px] font-bold text-slate-400 uppercase tracking-wider font-sans">Registered</p>
          <span className="!text-[28px] font-semibold mt-1.5 block text-slate-900">{stats.registered}</span>
          <p className="!text-[12px] text-slate-500 mt-1">Active on platform</p>
        </div>

        <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.05)] transition hover:shadow-md hover:translate-y-[-2px] duration-200">
          <p className="!text-[11.5px] font-bold text-slate-400 uppercase tracking-wider font-sans">Pending</p>
          <span className="!text-[28px] font-semibold mt-1.5 block text-orange-600">{stats.pending}</span>
          <p className="!text-[12px] text-slate-500 mt-1">Invite sent, not activated</p>
        </div>

        <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.05)] transition hover:shadow-md hover:translate-y-[-2px] duration-200">
          <p className="!text-[11.5px] font-bold text-slate-400 uppercase tracking-wider font-sans">Avg properties / client</p>
          <span className="!text-[28px] font-semibold mt-1.5 block text-slate-900">{stats.avgProps}</span>
          <p className="!text-[12px] text-slate-500 mt-1">Across {stats.registered} registered</p>
        </div>

        <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.05)] transition hover:shadow-md hover:translate-y-[-2px] duration-200">
          <p className="!text-[11.5px] font-bold text-slate-400 uppercase tracking-wider font-sans">Avg portfolio / client</p>
          <span className="!text-[28px] font-semibold mt-1.5 block text-slate-900">{stats.avgPortfolio}</span>
          <p className="!text-[12px] text-slate-500 mt-1">Across all clients</p>
        </div>
      </div>

      {/* Main clients panel */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.05)] overflow-hidden">
        {/* Tab switcher controls */}
        <div className="flex justify-between items-center flex-wrap gap-4 px-6 pt-5 border-b border-slate-100">
          <div className="flex items-center gap-6">
            <button
              onClick={() => setActiveTab("all")}
              className={`pb-4 text-sm font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
                activeTab === "all"
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              All clients
              <span className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                activeTab === "all" ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"
              }`}>
                {stats.total}
              </span>
            </button>
            <button
              onClick={() => setActiveTab("pending")}
              className={`pb-4 text-sm font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
                activeTab === "pending"
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              Pending
              <span className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                activeTab === "pending" ? "bg-orange-50 text-orange-700" : "bg-slate-100 text-slate-600"
              }`}>
                {pendingTabCount}
              </span>
            </button>
          </div>

          <div className="relative min-w-[280px] mb-4">
            <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <svg className="h-4 w-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2">
                <circle cx="11" cy="11" r="6" />
                <path d="m20 20-4.2-4.2" />
              </svg>
            </span>
            <input
              type="text"
              placeholder="Search by client, email, or accountant..."
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm bg-slate-50/50 hover:bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-sans"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-4 px-6 py-4 border-b border-slate-100 bg-slate-50/50">
          {[
            {
              id: "f-status",
              label: "Status",
              value: statusFilter,
              set: (v: string) => setStatusFilter(v as typeof statusFilter),
              options: [["All", "All statuses"], ["Registered", "Registered"], ["Pending", "Pending"]],
            },
            {
              id: "f-accountant",
              label: "Accountant",
              value: accountantFilter,
              set: setAccountantFilter,
              options: [["All", "All accountants"], ...accountantOptions.map((name) => [name, name])],
            },
            {
              id: "f-props",
              label: "Properties",
              value: propertiesFilter,
              set: (v: string) => setPropertiesFilter(v as typeof propertiesFilter),
              options: [["All", "Any number"], ["1-2", "1–2"], ["3-4", "3–4"], ["5+", "5 or more"]],
            },
            {
              id: "f-portfolio",
              label: "Portfolio value",
              value: portfolioFilter,
              set: (v: string) => setPortfolioFilter(v as typeof portfolioFilter),
              options: [["All", "Any value"], ["lt2", "Under $2M"], ["2to5", "$2M – $5M"], ["gt5", "Over $5M"]],
            },
          ].map((field) => (
            <label key={field.id} htmlFor={field.id} className="flex flex-col gap-1.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              {field.label}
              <select
                id={field.id}
                value={field.value}
                onChange={(e) => field.set(e.target.value)}
                className="h-10 min-w-[170px] border border-slate-200 rounded-lg px-3 text-[13px] font-semibold normal-case tracking-normal text-slate-700 bg-white focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {field.options.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {activeFilterCount ? (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("All");
                setAccountantFilter("All");
                setPropertiesFilter("All");
                setPortfolioFilter("All");
              }}
              className="h-9 px-3 text-[13px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
            >
              Clear filters
            </button>
          ) : null}
        </div>

        {/* Responsive Table */}
        <div className="w-full overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50/50 border-b border-slate-100">
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider font-sans">Client</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider font-sans">Status</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider font-sans">Accountant</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-center font-sans">Properties</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-center font-sans">Entities</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-center font-sans">Transactions</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-right font-sans">Portfolio Value</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-center font-sans">Documents</th>
                <th className="py-4 px-6 text-[10px] font-bold text-slate-400 uppercase tracking-wider w-[120px] font-sans"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredClients.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-sm font-medium text-slate-400 font-sans">
                    No clients match these filters.
                  </td>
                </tr>
              ) : (
                pager.visible.map((client) => (
                  <tr
                    key={client.id}
                    className="hover:bg-slate-50/80 transition-colors duration-150 group cursor-pointer"
                    onClick={() => handleClientClick(client)}
                  >
                    <td className="py-3 px-6">
                      <div className="flex items-center gap-3">
                        <div className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-[13px] shrink-0 ${client.avatarBg} font-sans`}>
                          {client.avatar}
                        </div>
                        <div>
                          <span className="font-bold text-slate-900 block group-hover:text-blue-600 transition text-[13.5px] leading-tight font-sans">
                            {client.name}
                          </span>
                          <span className="text-xs text-slate-400 font-normal font-sans">{client.email}</span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-6">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold font-sans ${
                        client.status === "Registered"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-orange-50 text-orange-700"
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${
                          client.status === "Registered" ? "bg-emerald-500" : "bg-orange-500"
                        }`} />
                        {client.status}
                      </span>
                    </td>
                    <td className="py-3 px-6">
                      {client.status === "Pending" && client.accountant === "Unassigned" ? (
                        <span className="text-slate-400 font-sans">—</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-[10px] shrink-0 ${client.accountantBg || "bg-slate-100 text-slate-600"} font-sans`}>
                            {client.accountantAvatar || "—"}
                          </div>
                          <span className="text-[13px] font-semibold text-slate-700 font-sans">{client.accountant}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-6 text-center text-sm font-semibold text-slate-700 font-sans">{client.properties}</td>
                    <td className="py-3 px-6 text-center text-sm font-semibold text-slate-700 font-sans">{client.entities}</td>
                    <td className="py-3 px-6 text-center text-sm font-semibold text-slate-700 font-sans">{client.transactions}</td>
                    <td className="py-3 px-6 text-right text-sm font-bold text-slate-900 font-sans">{client.portfolioValue}</td>
                    <td className="py-3 px-6 text-center text-sm font-semibold text-slate-500 font-sans">{client.documents}</td>
                    <td className="py-3 px-6 text-right" onClick={(e) => e.stopPropagation()}>
                      {client.status === "Pending" ? (
                        <button
                          onClick={() => handleResend(client)}
                          disabled={resending === client.email}
                          className="disabled:opacity-50 h-8 px-3 whitespace-nowrap border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-bold text-slate-700 transition cursor-pointer font-sans"
                        >
                          Resend invite
                        </button>
                      ) : (
                        <button
                          onClick={() => handleClientClick(client)}
                          className="h-8 px-3 whitespace-nowrap bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-bold text-slate-800 transition cursor-pointer font-sans"
                        >
                          View
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination state={pager} noun="clients" />
      </div>

      {/* Slide-out details drawer */}
      {isDrawerOpen && selectedClient && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm transition-opacity duration-300"
            onClick={() => setIsDrawerOpen(false)}
          />
          {/* Drawer content panel */}
          <div className="relative w-full max-w-xl h-full bg-white shadow-2xl flex flex-col z-10 animate-slide-in-right font-sans overflow-y-auto">
            {/* Drawer Header */}
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center font-bold text-lg ${selectedClient.avatarBg}`}>
                  {selectedClient.avatar}
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">{selectedClient.name}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">{selectedClient.email}</p>
                </div>
              </div>
              <button
                onClick={() => setIsDrawerOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center border border-slate-200 hover:bg-slate-50 text-slate-500 hover:text-slate-800 transition cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Drawer Body */}
            <div className="p-6 flex flex-col gap-6 flex-1">
              {/* Account details section */}
              <div className="bg-slate-50/50 rounded-xl p-5 border border-slate-100 flex flex-col gap-4">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Account Overview</h3>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-400 block">Status</span>
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold mt-1 ${
                      selectedClient.status === "Registered"
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-orange-50 text-orange-700"
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${
                        selectedClient.status === "Registered" ? "bg-emerald-500" : "bg-orange-500"
                      }`} />
                      {selectedClient.status}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-slate-400 block">Assigned Accountant</span>
                    {selectedClient.status === "Pending" && selectedClient.accountant === "Unassigned" ? (
                      <span className="text-xs font-semibold text-slate-500 block mt-1.5">—</span>
                    ) : (
                      <div className="flex items-center gap-1.5 mt-1">
                        <div className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[9px] ${selectedClient.accountantBg}`}>
                          {selectedClient.accountantAvatar}
                        </div>
                        <span className="text-xs font-bold text-slate-800">{selectedClient.accountant}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Onboarding info / statistics section */}
              {selectedClient.status === "Pending" ? (
                <div className="border border-slate-200 rounded-xl p-5 flex flex-col gap-4">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Onboarding Progress</h3>
                  <div className="flex flex-col gap-3">
                    {selectedClient.invitedBy ? (
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500">Invited By</span>
                        <span className="font-semibold text-slate-800">{selectedClient.invitedBy}</span>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Status</span>
                      <span className="font-bold text-orange-600 bg-orange-50 px-2 py-0.5 rounded">Awaiting signup</span>
                    </div>
                    <div className="mt-4">
                      <button
                        onClick={() => handleResend(selectedClient)}
                        disabled={resending === selectedClient.email}
                        className="disabled:opacity-50 w-full py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-lg transition"
                      >
                        Resend Invitation Email
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Summary Metrics Grid */}
                  <div className="grid grid-cols-2 gap-4">
                    <div className="border border-slate-100 rounded-xl p-4 flex flex-col gap-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Portfolio Value</span>
                      <span className="text-xl font-bold text-slate-900">{selectedClient.portfolioValue}</span>
                    </div>
                    <div className="border border-slate-100 rounded-xl p-4 flex flex-col gap-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Properties</span>
                      <span className="text-xl font-bold text-slate-900">{selectedClient.properties} Properties</span>
                    </div>
                    <div className="border border-slate-100 rounded-xl p-4 flex flex-col gap-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Entities</span>
                      <span className="text-xl font-bold text-slate-900">{selectedClient.entities} Entities</span>
                    </div>
                    <div className="border border-slate-100 rounded-xl p-4 flex flex-col gap-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Documents Vault</span>
                      <span className="text-xl font-bold text-slate-900">{selectedClient.documents} Uploaded</span>
                    </div>
                  </div>

                  {/* Recent Transactions List */}
                  <div className="flex flex-col gap-3">
                    <div className="flex justify-between items-center">
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider font-sans">Recent Transactions</h3>
                      <Link href={`/dashboard/admin/transactions?client_id=${encodeURIComponent(selectedClient.id)}`} className="text-xs text-blue-600 font-semibold hover:underline cursor-pointer">View All</Link>
                    </div>
                    <div className="border border-slate-100 rounded-xl overflow-hidden">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-100 text-slate-400 font-bold font-sans">
                            <th className="py-2.5 px-4">Date</th>
                            <th className="py-2.5 px-4">Description</th>
                            <th className="py-2.5 px-4 font-sans">Category</th>
                            <th className="py-2.5 px-4 text-right font-sans">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {recentError ? (
                            <tr><td colSpan={4} className="py-3 px-4 text-red-600 font-sans">{recentError}</td></tr>
                          ) : recentTxns === null ? (
                            <tr><td colSpan={4} className="py-3 px-4 text-slate-400 font-sans">Loading…</td></tr>
                          ) : recentTxns.length === 0 ? (
                            <tr><td colSpan={4} className="py-3 px-4 text-slate-400 font-sans">No transactions yet</td></tr>
                          ) : (
                            recentTxns.map((tx) => {
                              const pos = tx.type === "revenue";
                              return (
                                <tr key={tx.id} className="hover:bg-slate-50/50">
                                  <td className="py-2.5 px-4 font-medium text-slate-400 font-sans">{displayDateAU(tx.invoiceDate)}</td>
                                  <td className="py-2.5 px-4 font-semibold text-slate-800 font-sans">{tx.description || "—"}</td>
                                  <td className="py-2.5 px-4 font-sans"><span className="bg-slate-100 text-slate-600 px-2 py-0.5 rounded font-medium">{tx.categoryName || "—"}</span></td>
                                  <td className={`py-2.5 px-4 text-right font-bold font-sans ${pos ? "text-emerald-600" : "text-slate-800"}`}>
                                    {pos ? "+" : ""}{exactMoney(pos ? Math.abs(tx.grossAmount) : tx.type === "expense" ? -Math.abs(tx.grossAmount) : tx.grossAmount)}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
            
            {/* Drawer Footer */}
            <div className="p-6 border-t border-slate-100 flex gap-3">
              <button
                onClick={() => setIsDrawerOpen(false)}
                className="flex-1 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-sm rounded-lg transition"
              >
                Close Drawer
              </button>
              {selectedClient.status === "Registered" && (
                <Link
                  href={`/dashboard/admin/transactions?client_id=${encodeURIComponent(selectedClient.id)}`}
                  className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-lg transition text-center"
                >
                  View transactions
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification Containers */}
      <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-3 pointer-events-none font-sans">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="flex items-center gap-3 bg-slate-900 text-white px-4 py-3.5 rounded-xl shadow-xl animate-toast min-w-[280px] pointer-events-auto border border-slate-800"
          >
            {toast.type === "success" ? (
              <div className="w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center shrink-0">
                <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="3">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                </svg>
              </div>
            ) : (
              <div className="w-5 h-5 rounded-full bg-blue-500 flex items-center justify-center shrink-0">
                <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="3">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 111.063.852l-.708 2.836a.75.75 0 001.063.852l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
                </svg>
              </div>
            )}
            <span className="text-xs font-bold flex-1">{toast.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

"use client";

import { use, useEffect, useState, useMemo } from "react";

import { getSession } from "@/src/lib/session";
import ConsoleScope from "../../_components/ConsoleScope";
import { DataTable } from "../../../_console/components/DataTable";
import { BackLink, Badge, Card, EmptyState, FilterBar, Kpi, KpiGrid, Legend, PageHeader, Person, SearchField, SelectField, Tabs } from "../../../_console/components/ui";
import { formatNumber } from "../../../_console/lib/format";
import { displayDateAU } from "@/src/lib/dates";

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

const ACCOUNTANT_DETAILS: Record<string, any> = {
  "akash-sharma": {
    name: "Akash Sharma",
    email: "akash@sunrise.com.au",
    role: "Senior Accountant",
    status: "Active",
    joined: "Mar 2021",
    lastActive: "Today",
    avatar: "AK",
    avatarBg: "bg-blue-100 text-blue-800",
    stats: {
      clients: 11,
      portfolio: "$18.4M",
      transactions: 842,
      reconciliation: 78,
      unclassified: 48,
    },
    performance: {
      properties: 32,
      entities: 24,
      revenue: "$2.1M",
      expenses: "$1.4M",
      netProfit: "$0.7M",
      documents: 94,
    },
    chartData: {
      months: ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      income: [52, 48, 60, 58, 72, 64, 55, 68, 78, 74, 80, 84],
      expenses: [22, 18, 28, 24, 28, 20, 18, 22, 30, 28, 32, 36]
    }
  },
  "satnam-singh": {
    name: "Satnam Singh",
    email: "satnam@sunrise.com.au",
    role: "Accountant",
    status: "Active",
    joined: "Jan 2022",
    lastActive: "Yesterday",
    avatar: "SN",
    avatarBg: "bg-teal-100 text-teal-800",
    stats: {
      clients: 9,
      portfolio: "$13.7M",
      transactions: 614,
      reconciliation: 55,
      unclassified: 32,
    },
    performance: {
      properties: 27,
      entities: 19,
      revenue: "$1.6M",
      expenses: "$1.0M",
      netProfit: "$0.6M",
      documents: 74,
    },
    chartData: {
      months: ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      income: [42, 38, 48, 45, 52, 44, 38, 55, 56, 54, 58, 60],
      expenses: [32, 28, 30, 24, 34, 28, 24, 20, 22, 25, 24, 22]
    }
  },
  "priya-rajan": {
    name: "Priya Rajan",
    email: "priya@sunrise.com.au",
    role: "Accountant",
    status: "Active",
    joined: "Jul 2022",
    lastActive: "Today",
    avatar: "PR",
    avatarBg: "bg-purple-100 text-purple-800",
    stats: {
      clients: 8,
      portfolio: "$9.8M",
      transactions: 498,
      reconciliation: 82,
      unclassified: 18,
    },
    performance: {
      properties: 22,
      entities: 15,
      revenue: "$1.2M",
      expenses: "$0.8M",
      netProfit: "$0.4M",
      documents: 61,
    },
    chartData: {
      months: ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      income: [58, 52, 68, 65, 80, 70, 58, 82, 84, 82, 85, 87],
      expenses: [12, 10, 14, 12, 16, 12, 10, 8, 12, 14, 10, 9]
    }
  },
  "michael-chen": {
    name: "Michael Chen",
    email: "michael@sunrise.com.au",
    role: "Junior Accountant",
    status: "Active",
    joined: "Mar 2023",
    lastActive: "3 days ago",
    avatar: "MC",
    avatarBg: "bg-amber-100 text-amber-800",
    stats: {
      clients: 5,
      portfolio: "$4.1M",
      transactions: 213,
      reconciliation: 31,
      unclassified: 66,
    },
    performance: {
      properties: 12,
      entities: 8,
      revenue: "$0.5M",
      expenses: "$0.3M",
      netProfit: "$0.2M",
      documents: 33,
    },
    chartData: {
      months: ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      income: [22, 18, 25, 22, 30, 24, 20, 28, 31, 29, 32, 34],
      expenses: [48, 42, 50, 44, 52, 46, 40, 36, 42, 45, 41, 38]
    }
  },
  "jessica-tran": {
    name: "Jessica Tran",
    email: "jessica@sunrise.com.au",
    role: "Accountant",
    status: "Active",
    joined: "Oct 2022",
    lastActive: "Today",
    avatar: "JT",
    avatarBg: "bg-indigo-100 text-indigo-800",
    stats: {
      clients: 7,
      portfolio: "$7.6M",
      transactions: 381,
      reconciliation: 69,
      unclassified: 28,
    },
    performance: {
      properties: 18,
      entities: 12,
      revenue: "$0.9M",
      expenses: "$0.6M",
      netProfit: "$0.3M",
      documents: 52,
    },
    chartData: {
      months: ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      income: [48, 44, 54, 52, 64, 54, 48, 65, 68, 66, 70, 72],
      expenses: [20, 18, 22, 18, 24, 18, 20, 14, 16, 18, 16, 15]
    }
  },
  "nina-wong": {
    name: "Nina Wong",
    email: "nina@sunrise.com.au",
    role: "Accountant",
    status: "Pending setup",
    joined: "Jul 2026",
    lastActive: "Invite sent",
    avatar: "NW",
    avatarBg: "bg-rose-100 text-rose-800",
    stats: {
      clients: "--",
      portfolio: "--",
      transactions: "--",
      reconciliation: 0,
      unclassified: "--",
    },
    performance: {
      properties: 0,
      entities: 0,
      revenue: "$0.0M",
      expenses: "$0.0M",
      netProfit: "$0.0M",
      documents: 0,
    },
    chartData: {
      months: ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      income: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      expenses: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    }
  }
};

const MOCK_CLIENTS = [
  { name: "Sneha Bansal", email: "sneha@email.com", avatar: "SB", avatarBg: "bg-indigo-50 text-indigo-600 border border-indigo-100", properties: 8, entities: 4, portfolio: "$7.2M", transactions: 312, unclassified: 24, netProfit: "$174K" },
  { name: "Mark Williams", email: "mark@email.com", avatar: "MW", avatarBg: "bg-amber-50 text-amber-700 border border-amber-100", properties: 4, entities: 2, portfolio: "$3.6M", transactions: 144, unclassified: 7, netProfit: "$98K" },
  { name: "Boris Petrov", email: "boris@email.com", avatar: "BP", avatarBg: "bg-blue-50 text-blue-600 border border-blue-100", properties: 6, entities: 4, portfolio: "$4.8M", transactions: 192, unclassified: 11, netProfit: "$122K" },
  { name: "John Doe", email: "john@email.com", avatar: "JD", avatarBg: "bg-emerald-50 text-emerald-700 border border-emerald-100", properties: 3, entities: 1, portfolio: "$1.2M", transactions: 64, unclassified: 2, netProfit: "$32K" },
  { name: "Sarah Connor", email: "sarah@email.com", avatar: "SC", avatarBg: "bg-rose-50 text-rose-700 border border-rose-100", properties: 5, entities: 3, portfolio: "$2.1M", transactions: 96, unclassified: 0, netProfit: "$58K" },
  { name: "David Miller", email: "david@email.com", avatar: "DM", avatarBg: "bg-purple-50 text-purple-700 border border-purple-100", properties: 2, entities: 2, portfolio: "$0.8M", transactions: 38, unclassified: 3, netProfit: "$15K" },
  { name: "Emily Watson", email: "emily@email.com", avatar: "EW", avatarBg: "bg-teal-50 text-teal-700 border border-teal-100", properties: 4, entities: 2, portfolio: "$1.5M", transactions: 72, unclassified: 4, netProfit: "$42K" },
  { name: "Michael Brown", email: "michael@email.com", avatar: "MB", avatarBg: "bg-indigo-50 text-indigo-700 border border-indigo-100", properties: 3, entities: 2, portfolio: "$1.1M", transactions: 50, unclassified: 1, netProfit: "$25K" },
  { name: "Lisa Ray", email: "lisa@email.com", avatar: "LR", avatarBg: "bg-amber-50 text-amber-700 border border-amber-100", properties: 2, entities: 1, portfolio: "$0.9M", transactions: 44, unclassified: 2, netProfit: "$20K" },
  { name: "Alex Turner", email: "alex@email.com", avatar: "AT", avatarBg: "bg-blue-50 text-blue-700 border border-blue-100", properties: 3, entities: 2, portfolio: "$1.4M", transactions: 58, unclassified: 3, netProfit: "$30K" },
  { name: "Clara Oswald", email: "clara@email.com", avatar: "CO", avatarBg: "bg-pink-50 text-pink-700 border border-pink-100", properties: 2, entities: 1, portfolio: "$0.7M", transactions: 32, unclassified: 2, netProfit: "$18K" }
];

const MOCK_TRANSACTIONS = [
  { date: "Jun 10", client: "Sneha Bansal", property: "12 Maple St", description: "Rental income — June", category: "Rental income", amount: "+$2,400", isPositive: true, source: "Bank" },
  { date: "Jun 9", client: "Mark Williams", property: "7 Oak Ave", description: "Council rates Q4", category: "Council rates", amount: "-$840", isPositive: false, source: "Bank" },
  { date: "Jun 8", client: "Boris Petrov", property: "22 Beach Rd", description: "Maintenance — plumbing", category: "Maintenance", amount: "-$380", isPositive: false, source: "Manual" },
  { date: "Jun 7", client: "Sneha Bansal", property: "4 River Ln", description: "Property management fee", category: "Management fees", amount: "-$310", isPositive: false, source: "Reconciliation" },
  { date: "Jun 6", client: "John Doe", property: "8 Pine Rd", description: "Water connection", category: "Utilities", amount: "-$120", isPositive: false, source: "Bank" },
  { date: "Jun 5", client: "Sarah Connor", property: "34 View St", description: "Quarterly Rent", category: "Rental income", amount: "+$3,100", isPositive: true, source: "Bank" },
  { date: "Jun 4", client: "David Miller", property: "15 Hill Rd", description: "Roof repair", category: "Maintenance", amount: "-$1,200", isPositive: false, source: "Manual" },
  { date: "Jun 3", client: "Emily Watson", property: "56 High St", description: "Insurance premium", category: "Insurance", amount: "-$450", isPositive: false, source: "Reconciliation" }
];

const MOCK_ACTIVITIES = [
  { timestamp: "Jun 10, 09:14", action: "Added property", actionType: "added", client: "Sneha Bansal", record: "12 Maple St · #PROP-0091", detail: "New: Residential · Vacant · $820K" },
  { timestamp: "Jun 9, 14:32", action: "Edited transaction", actionType: "edited", client: "Mark Williams", record: "#TXN-1820", detail: "Category: Other income → Rental income" },
  { timestamp: "Jun 8, 11:05", action: "Deleted entity", actionType: "deleted", client: "Mark Williams", record: "Old Partnership · #ENT-0014", detail: "Deleted — snapshot retained" },
  { timestamp: "Jun 7, 10:20", action: "Added transaction", actionType: "added_tx", client: "Boris Petrov", record: "22 Beach Rd · #TXN-1791", detail: "New: Expense · Maintenance · $380K" },
  { timestamp: "Jun 6, 16:45", action: "Edited transaction", actionType: "edited", client: "John Doe", record: "#TXN-1644", detail: "Amount: -$110 → -$120" },
  { timestamp: "Jun 5, 08:30", action: "Added property", actionType: "added", client: "Sarah Connor", record: "34 View St · #PROP-0084", detail: "New: Residential · Tenanted · $650K" }
];

const getClientsForAccountant = (accountant: any) => {
  if (!accountant || !accountant.stats) return [];
  const countStr = accountant.stats.clients;
  if (countStr === "--") return [];
  const count = typeof countStr === "number" ? countStr : parseInt(countStr) || 0;
  return MOCK_CLIENTS.slice(0, count);
};

const getTransactionsForAccountant = (accountant: any, clients: any[]) => {
  if (!accountant || !accountant.stats || accountant.stats.transactions === "--" || accountant.stats.transactions === 0) {
    return [];
  }
  const clientNames = clients.map(c => c.name);
  if (clientNames.length === 0) return [];
  const filtered = MOCK_TRANSACTIONS.filter(tx => clientNames.includes(tx.client));
  return filtered.length > 0 ? filtered : MOCK_TRANSACTIONS;
};

const getActivityLogForAccountant = (accountant: any, clients: any[]) => {
  if (!accountant || !accountant.stats || accountant.stats.clients === "--" || accountant.stats.clients === 0) {
    return [];
  }
  const clientNames = clients.map(c => c.name);
  if (clientNames.length === 0) return [];
  const filtered = MOCK_ACTIVITIES.filter(act => clientNames.includes(act.client));
  return filtered.length > 0 ? filtered : MOCK_ACTIVITIES;
};

export default function AccountantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  const [accountant, setAccountant] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState("overview");
  const [isLoading, setIsLoading] = useState(true);
  const [toast, setToast] = useState<{ message: string; type: "success" | "info" | "error" } | null>(null);

  const [clientSearchQuery, setClientSearchQuery] = useState("");
  const [transactionSourceFilter, setTransactionSourceFilter] = useState("All");

  const clients = useMemo(() => {
    const list = getClientsForAccountant(accountant);
    if (!clientSearchQuery) return list;
    const q = clientSearchQuery.toLowerCase();
    return list.filter(c => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q));
  }, [accountant, clientSearchQuery]);

  const transactions = useMemo(() => {
    const list = getTransactionsForAccountant(accountant, getClientsForAccountant(accountant));
    if (transactionSourceFilter === "All") return list;
    return list.filter(t => t.source === transactionSourceFilter);
  }, [accountant, transactionSourceFilter]);

  const activities = useMemo(() => {
    return getActivityLogForAccountant(accountant, getClientsForAccountant(accountant));
  }, [accountant]);

  const triggerToast = (message: string, type: "success" | "info" | "error" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  useEffect(() => {
    async function fetchAccountantData() {
      try {
        // First check mock database
        const decodedId = decodeURIComponent(id);
        if (ACCOUNTANT_DETAILS[decodedId]) {
          setAccountant(ACCOUNTANT_DETAILS[decodedId]);
          setIsLoading(false);
          return;
        }

        // If not found in mock, fetch from endpoint
        const session = (await getSession()) as SessionWithIdToken | null;
        if (!session) {
          setIsLoading(false);
          return;
        }

        const token = session.getIdToken().getJwtToken();
        const res = await fetch("/api/users/me/invited", {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (res.ok) {
          const data = await res.json();
          const invitedUsers: InvitedUser[] = data.users || [];
          const dbAcc = invitedUsers.find((u) => u.id === decodedId || u.email.toLowerCase() === decodedId.toLowerCase());

          if (dbAcc) {
            const initials = dbAcc.name
              ? dbAcc.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()
              : dbAcc.email.slice(0, 2).toUpperCase();

            const seed = dbAcc.email.length;
            const status = dbAcc.status === "ACCEPTED" ? "Active" : "Pending setup";
            const isPending = status === "Pending setup";

            // Generate deterministic mock stats for dynamic database user
            setAccountant({
              name: dbAcc.name || "Invite Pending",
              email: dbAcc.email,
              role: "Accountant",
              status: status,
              joined: dbAcc.createdAt ? new Date(dbAcc.createdAt).toLocaleDateString("en-AU", { month: "short", year: "numeric" }) : "Recently",
              lastActive: isPending ? "Invite sent" : "Today",
              avatar: initials,
              avatarBg: "bg-emerald-100 text-emerald-800",
              stats: {
                clients: isPending ? "--" : (seed % 6) + 4,
                portfolio: isPending ? "--" : `$${((seed % 12) + 2).toFixed(1)}M`,
                transactions: isPending ? "--" : (seed % 300) + 150,
                reconciliation: isPending ? 0 : (seed % 40) + 50,
                unclassified: isPending ? "--" : (seed % 20) + 10,
              },
              performance: {
                properties: isPending ? 0 : (seed % 15) + 10,
                entities: isPending ? 0 : (seed % 8) + 5,
                revenue: isPending ? "$0.0M" : `$${((seed % 3) + 0.5).toFixed(1)}M`,
                expenses: isPending ? "$0.0M" : `$${((seed % 2) + 0.2).toFixed(1)}M`,
                netProfit: isPending ? "$0.0M" : `$${((seed % 2) + 0.3).toFixed(1)}M`,
                documents: isPending ? 0 : (seed % 50) + 25,
              },
              chartData: {
                months: ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"],
                income: isPending ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] : [52, 48, 60, 58, 72, 64, 55, 68, 78, 74, 80, 84],
                expenses: isPending ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] : [22, 18, 28, 24, 28, 20, 18, 22, 30, 28, 32, 36]
              }
            });
          } else {
            // Fallback default
            setAccountant(ACCOUNTANT_DETAILS["akash-sharma"]);
          }
        }
      } catch (err) {
        console.error("Failed to load accountant details:", err);
      } finally {
        setIsLoading(false);
      }
    }

    fetchAccountantData();
  }, [id]);

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "clients", label: "Clients", count: getClientsForAccountant(accountant).length },
    { id: "transactions", label: "Transactions" },
    { id: "activity", label: "Activity log" },
  ];

  if (!isLoading && !accountant) {
    return (
      <ConsoleScope>
        <BackLink href="/dashboard/admin/accountants">Back to accountants</BackLink>
        <EmptyState title="Accountant not found">This accountant may have been removed.</EmptyState>
      </ConsoleScope>
    );
  }

  return (
    <ConsoleScope>
      <PageHeader
        crumbs={[{ label: "Accountants", href: "/dashboard/admin/accountants" }, { label: accountant?.name ?? "…" }]}
        title={accountant?.name ?? "Accountant"}
        subtitle={
          accountant
            ? `${accountant.role} · ${accountant.email} · Joined ${accountant.joined}${accountant.status === "Pending setup" ? "" : ` · Last active ${accountant.lastActive.toLowerCase()}`}`
            : undefined
        }
        actions={
          <>
            <button type="button" className="cpc-btn" onClick={() => triggerToast(`Editing ${accountant?.name ?? "accountant"}…`, "info")}>
              Edit
            </button>
            <button type="button" className="cpc-btn cpc-btn-danger" onClick={() => triggerToast(`Deactivating ${accountant?.name ?? "accountant"}…`, "error")}>
              Deactivate
            </button>
          </>
        }
      />

      <KpiGrid>
        <Kpi label="Clients" loading={isLoading} value={accountant?.stats.clients ?? "—"} hint="assigned" />
        <Kpi label="Portfolio value" loading={isLoading} value={accountant?.stats.portfolio ?? "—"} hint="under management" />
        <Kpi
          label="Transactions"
          loading={isLoading}
          value={typeof accountant?.stats.transactions === "number" ? formatNumber(accountant.stats.transactions) : "—"}
          hint="this financial year"
        />
      </KpiGrid>

      <Tabs label="Accountant sections" value={activeTab} onChange={setActiveTab} items={tabs} />

      {activeTab === "overview" && (
        <Card
          title="Monthly transactions"
          meta="Income + expenses = total transactions · FY 2025–26"
          actions={
            <Legend
              items={[
                { label: "Income", color: INCOME },
                { label: "Expenses", color: EXPENSE },
              ]}
            />
          }
        >
          {accountant ? <StackedColumns months={accountant.chartData.months} income={accountant.chartData.income} expenses={accountant.chartData.expenses} /> : null}
        </Card>
      )}

      {activeTab === "clients" && (
        <Card flush title="Assigned clients" meta={`${clients.length} clients`}>
          <FilterBar flat>
            <SearchField id="ac-cq" value={clientSearchQuery} onChange={setClientSearchQuery} placeholder="Client name or email" />
          </FilterBar>
          <DataTable<ClientRow>
            caption="Assigned clients"
            rows={clients}
            rowKey={(c) => c.email}
            pageSize={10}
            initialSort={{ id: "value", direction: "desc" }}
            empty={<EmptyState title="No clients match this search" />}
            columns={[
              { id: "name", header: "Client", cell: (c) => <Person name={c.name} sub={c.email} />, sortValue: (c) => c.name },
              { id: "props", header: "Properties", align: "right", cell: (c) => c.properties, sortValue: (c) => c.properties },
              { id: "entities", header: "Entities", align: "right", cell: (c) => c.entities, sortValue: (c) => c.entities },
              { id: "txns", header: "Transactions", align: "right", cell: (c) => formatNumber(c.transactions), sortValue: (c) => c.transactions },
              { id: "value", header: "Portfolio value", align: "right", cell: (c) => <strong>{c.portfolio}</strong>, sortValue: (c) => parseMoney(c.portfolio) },
              {
                id: "net",
                header: "Net profit",
                align: "right",
                cell: (c) => (
                  <strong className="cpc-num" style={{ color: "#067647" }}>
                    {c.netProfit}
                  </strong>
                ),
                sortValue: (c) => parseMoney(c.netProfit),
              },
            ]}
          />
        </Card>
      )}

      {activeTab === "transactions" && (
        <Card flush title="Recent transactions" meta={`${transactions.length} transactions`}>
          <FilterBar flat>
            <SelectField
              id="ac-src"
              label="Source"
              value={transactionSourceFilter}
              onChange={setTransactionSourceFilter}
              options={[
                { value: "All", label: "All sources" },
                { value: "Bank", label: "Bank" },
                { value: "Reconciliation", label: "Reconciliation" },
                { value: "Manual", label: "Manual" },
              ]}
            />
          </FilterBar>
          <DataTable<TxRow>
            caption="Recent transactions"
            rows={transactions}
            rowKey={(t) => `${t.date}-${t.description}`}
            pageSize={10}
            empty={<EmptyState title="No transactions from this source" />}
            columns={[
              { id: "date", header: "Date", cell: (t) => <span className="cpc-num">{displayDateAU(t.date)}</span> },
              { id: "client", header: "Client", cell: (t) => <span className="cpc-strong">{t.client}</span>, sortValue: (t) => t.client },
              { id: "property", header: "Property", cell: (t) => <span className="cpc-muted">{t.property}</span> },
              { id: "desc", header: "Description", cell: (t) => t.description },
              { id: "cat", header: "Category", cell: (t) => <Badge tone="gray">{t.category}</Badge>, sortValue: (t) => t.category },
              {
                id: "amount",
                header: "Amount",
                align: "right",
                cell: (t) => (
                  <strong className="cpc-num" style={{ color: t.isPositive ? "#067647" : "#b42318" }}>
                    {t.amount}
                  </strong>
                ),
              },
              { id: "source", header: "Source", cell: (t) => <Badge tone={t.source === "Bank" ? "blue" : t.source === "Reconciliation" ? "purple" : "gray"}>{t.source}</Badge>, sortValue: (t) => t.source },
            ]}
          />
        </Card>
      )}

      {activeTab === "activity" && (
        <Card flush title="Activity log" meta={`${activities.length} recent actions`}>
          <DataTable<ActivityRow>
            caption="Activity log"
            rows={activities}
            rowKey={(a) => `${a.timestamp}-${a.record}`}
            pageSize={10}
            empty={<EmptyState title="No activity yet" />}
            columns={[
              { id: "time", header: "Time", cell: (a) => <span className="cpc-num cpc-small">{a.timestamp}</span> },
              {
                id: "action",
                header: "Action",
                cell: (a) => <Badge tone={a.actionType === "deleted" ? "red" : a.actionType === "edited" ? "blue" : "green"}>{a.action}</Badge>,
              },
              { id: "client", header: "Client", cell: (a) => a.client },
              { id: "record", header: "Record", cell: (a) => <span className="cpc-muted">{a.record}</span> },
              { id: "detail", header: "Detail", wrap: true, cell: (a) => <span className="cpc-small">{a.detail}</span> },
            ]}
          />
        </Card>
      )}

      {toast ? (
        <div
          role="status"
          style={{ position: "fixed", right: 24, bottom: 24, zIndex: 60, background: "#101828", color: "#fff", padding: "12px 16px", borderRadius: 12, fontSize: 14, boxShadow: "0 12px 30px rgba(0,0,0,.25)" }}
        >
          {toast.message}
        </div>
      ) : null}
    </ConsoleScope>
  );
}

type ClientRow = (typeof MOCK_CLIENTS)[number];
type TxRow = (typeof MOCK_TRANSACTIONS)[number];
type ActivityRow = (typeof MOCK_ACTIVITIES)[number];

const INCOME = "#039855";
const EXPENSE = "#d92d20";

function parseMoney(value: string) {
  const n = Number.parseFloat(String(value).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n)) return 0;
  return /M/i.test(value) ? n * 1_000_000 : /K/i.test(value) ? n * 1000 : n;
}

/** Income stacked under expenses for each month; the bar's height is the month's total transactions. */
function StackedColumns({ months, income, expenses }: { months: string[]; income: number[]; expenses: number[] }) {
  const totals = months.map((_, i) => (income[i] ?? 0) + (expenses[i] ?? 0));
  const max = Math.max(1, ...totals);
  return (
    <div role="img" aria-label="Income and expense transactions by month" style={{ display: "flex", alignItems: "flex-end", gap: "1.2%", height: "16em", paddingTop: "1.2em" }}>
      {months.map((month, i) => (
        <div key={month} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: "0.45em", height: "100%" }}>
          <div
            title={`${month}: ${income[i]} income + ${expenses[i]} expenses = ${totals[i]} transactions`}
            style={{ flex: 1, width: "100%", maxWidth: "3.2em", display: "flex", flexDirection: "column", justifyContent: "flex-end" }}
          >
            <span className="cpc-small cpc-num cpc-muted" style={{ textAlign: "center", marginBottom: "0.3em" }}>
              {totals[i]}
            </span>
            <div style={{ height: `${((expenses[i] ?? 0) / max) * 85}%`, background: EXPENSE, borderRadius: "6px 6px 0 0" }} />
            <div style={{ height: `${((income[i] ?? 0) / max) * 85}%`, background: INCOME, borderRadius: (expenses[i] ?? 0) ? 0 : "6px 6px 0 0" }} />
          </div>
          <span className="cpc-small cpc-muted">{month}</span>
        </div>
      ))}
    </div>
  );
}

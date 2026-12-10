"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { getSession } from "@/src/lib/session";
import ConsoleScope from "../_components/ConsoleScope";
import { DataTable } from "../../_console/components/DataTable";
import { ExportMenu } from "../../_console/components/ExportMenu";
import { Badge, Card, EmptyState, FilterBar, Kpi, KpiGrid, PageHeader, Person, SearchField } from "../../_console/components/ui";
import { formatNumber } from "../../_console/lib/format";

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

interface AccountantData {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  clients: number | string;
  properties: number | string;
  entities: number | string;
  transactions: number | string;
  portfolioValue: string;
  reconciliationRate: number | null;
  lastActive: string;
  avatar: string;
  avatarBg: string;
  isMock?: boolean;
}

// Predefined mock accountants matching the Figma designs
const MOCK_ACCOUNTANTS: AccountantData[] = [
  {
    id: "akash-sharma",
    name: "Akash Sharma",
    email: "akash@sunrise.com.au",
    role: "Senior Accountant",
    status: "Active",
    clients: 11,
    properties: 32,
    entities: 24,
    transactions: 842,
    portfolioValue: "$18.4M",
    reconciliationRate: 78,
    lastActive: "Today",
    avatar: "AK",
    avatarBg: "bg-blue-100 text-blue-800",
    isMock: true,
  },
  {
    id: "satnam-singh",
    name: "Satnam Singh",
    email: "satnam@sunrise.com.au",
    role: "Accountant",
    status: "Active",
    clients: 9,
    properties: 27,
    entities: 19,
    transactions: 614,
    portfolioValue: "$13.7M",
    reconciliationRate: 55,
    lastActive: "Yesterday",
    avatar: "SN",
    avatarBg: "bg-teal-100 text-teal-800",
    isMock: true,
  },
  {
    id: "priya-rajan",
    name: "Priya Rajan",
    email: "priya@sunrise.com.au",
    role: "Accountant",
    status: "Active",
    clients: 8,
    properties: 22,
    entities: 15,
    transactions: 498,
    portfolioValue: "$9.8M",
    reconciliationRate: 82,
    lastActive: "Today",
    avatar: "PR",
    avatarBg: "bg-purple-100 text-purple-800",
    isMock: true,
  },
  {
    id: "michael-chen",
    name: "Michael Chen",
    email: "michael@sunrise.com.au",
    role: "Junior Accountant",
    status: "Active",
    clients: 5,
    properties: 12,
    entities: 8,
    transactions: 213,
    portfolioValue: "$4.1M",
    reconciliationRate: 31,
    lastActive: "3 days ago",
    avatar: "MC",
    avatarBg: "bg-amber-100 text-amber-800",
    isMock: true,
  },
  {
    id: "jessica-tran",
    name: "Jessica Tran",
    email: "jessica@sunrise.com.au",
    role: "Accountant",
    status: "Active",
    clients: 7,
    properties: 18,
    entities: 12,
    transactions: 381,
    portfolioValue: "$7.6M",
    reconciliationRate: 69,
    lastActive: "Today",
    avatar: "JT",
    avatarBg: "bg-indigo-100 text-indigo-800",
    isMock: true,
  },
  {
    id: "nina-wong",
    name: "Nina Wong",
    email: "nina@sunrise.com.au",
    role: "Accountant",
    status: "Pending setup",
    clients: "--",
    properties: "--",
    entities: "--",
    transactions: "--",
    portfolioValue: "--",
    reconciliationRate: null,
    lastActive: "Invite sent",
    avatar: "NW",
    avatarBg: "bg-rose-100 text-rose-800",
    isMock: true,
  },
];

export default function AccountantsPage() {
  const [accountants, setAccountants] = useState<AccountantData[]>(MOCK_ACCOUNTANTS);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function loadAccountants() {
      try {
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

          // Filter for accountants
          const dbAccountants = invitedUsers.filter(
            (user) => user.role.toLowerCase() === "accountant"
          );

          // Merge db accountants with the mock ones by email
          setAccountants((prev) => {
            const currentMockList = [...MOCK_ACCOUNTANTS];
            dbAccountants.forEach((dbAcc) => {
              // Check if already in mocks
              const alreadyExists = currentMockList.some(
                (mock) => mock.email.toLowerCase() === dbAcc.email.toLowerCase()
              );

              if (!alreadyExists) {
                // Determine a nice mock avatar
                const initials = dbAcc.name
                  ? dbAcc.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()
                  : dbAcc.email.slice(0, 2).toUpperCase();

                // Compute deterministic mock stats based on email length
                const seed = dbAcc.email.length;
                const status = dbAcc.status === "ACCEPTED" ? "Active" : "Pending setup";
                const isPending = status === "Pending setup";

                currentMockList.push({
                  id: dbAcc.id,
                  name: dbAcc.name || "Invite Pending",
                  email: dbAcc.email,
                  role: "Accountant",
                  status: status,
                  clients: isPending ? "--" : (seed % 6) + 4,
                  properties: isPending ? "--" : (seed % 15) + 10,
                  entities: isPending ? "--" : (seed % 8) + 5,
                  transactions: isPending ? "--" : (seed % 300) + 150,
                  portfolioValue: isPending ? "--" : `$${((seed % 12) + 2).toFixed(1)}M`,
                  reconciliationRate: isPending ? null : (seed % 40) + 50,
                  lastActive: isPending ? "Invite sent" : "Today",
                  avatar: initials,
                  avatarBg: "bg-emerald-100 text-emerald-800",
                });
              }
            });
            return currentMockList;
          });
        }
      } catch (err) {
        console.error("Failed to load dynamic accountants:", err);
      } finally {
        setIsLoading(false);
      }
    }

    loadAccountants();
  }, []);

  // Filter accountants based on search query and status filter
  const filteredAccountants = useMemo(() => {
    return accountants.filter((acc) => {
      const matchesSearch = searchQuery.trim() === "" ||
        acc.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        acc.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        acc.role.toLowerCase().includes(searchQuery.toLowerCase());


      return matchesSearch;
    });
  }, [accountants, searchQuery]);

  // Aggregate values
  const stats = useMemo(() => {
    const total = accountants.length;
    const values = accountants
      .map((a) => (typeof a.portfolioValue === "string" ? parseFloat(a.portfolioValue.replace(/[^0-9.]/g, "")) : NaN))
      .filter((value) => Number.isFinite(value));
    const avgPortfolio = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    const totalPortfolio = values.reduce((a, b) => a + b, 0);

    return {
      total,
      avgPortfolio,
      totalPortfolio,
    };
  }, [accountants]);

  const toNumber = (value: number | string) => (typeof value === "number" ? value : Number.NaN);
  const money = (value: string) => {
    const parsed = Number.parseFloat(String(value).replace(/[^0-9.]/g, ""));
    return Number.isFinite(parsed) ? parsed : -1;
  };
  const clientCounts = accountants.map((a) => toNumber(a.clients)).filter((n) => Number.isFinite(n));
  const avgClients = clientCounts.length ? clientCounts.reduce((a, b) => a + b, 0) / clientCounts.length : null;
  const dash = <span className="cpc-muted">—</span>;

  return (
    <ConsoleScope>
      <PageHeader
        title="Accountants"
        subtitle={`${stats.total} accountants in your organisation`}
        actions={
          <>
            <ExportMenu<AccountantData>
              build={() => ({
                title: "Accountants",
                filename: "accountants",
                columns: [
                  { header: "Accountant", value: (a) => a.name },
                  { header: "Email", value: (a) => a.email },
                  { header: "Clients", value: (a) => a.clients },
                  { header: "Properties", value: (a) => a.properties },
                  { header: "Entities", value: (a) => a.entities },
                  { header: "Transactions", value: (a) => a.transactions },
                  { header: "Portfolio value", value: (a) => a.portfolioValue },
                  { header: "Last active", value: (a) => (a.status === "Pending setup" ? "" : a.lastActive) },
                ],
                rows: filteredAccountants,
              })}
            />
            <Link href="/dashboard/admin/invite" className="cpc-btn cpc-btn-primary" style={{ color: "#fff", textDecoration: "none" }}>
              + Invite accountant
            </Link>
          </>
        }
      />

      <KpiGrid>
        <Kpi label="Total accountants" loading={isLoading} value={formatNumber(stats.total)} hint="in your organisation" />
        <Kpi
          label="Avg clients / accountant"
          loading={isLoading}
          value={avgClients != null ? avgClients.toFixed(1) : "—"}
          hint={clientCounts.length ? `Range ${Math.min(...clientCounts)}–${Math.max(...clientCounts)}` : undefined}
        />
        <Kpi
          label="Avg portfolio value"
          loading={isLoading}
          value={stats.avgPortfolio != null ? `$${stats.avgPortfolio.toFixed(1)}M` : "—"}
          hint={`per accountant · $${stats.totalPortfolio.toFixed(1)}M in total`}
        />
      </KpiGrid>

      <Card flush title="All accountants" meta={`${filteredAccountants.length} of ${accountants.length} shown`}>
        <FilterBar flat>
          <SearchField id="acc-q" value={searchQuery} onChange={setSearchQuery} placeholder="Name or email" />
        </FilterBar>
        <DataTable<AccountantData>
          caption="All accountants"
          loading={isLoading}
          rows={filteredAccountants}
          rowKey={(a) => a.id}
          pageSize={10}
          initialSort={{ id: "value", direction: "desc" }}
          empty={<EmptyState title="No accountants match this search" />}
          columns={[
            {
              id: "name",
              header: "Accountant",
              cell: (a) => <Person name={a.name} sub={a.email} href={`/dashboard/admin/accountants/${a.id}`} />,
              sortValue: (a) => a.name,
            },
            { id: "clients", header: "Clients", align: "right", cell: (a) => (typeof a.clients === "number" ? <strong>{a.clients}</strong> : dash), sortValue: (a) => toNumber(a.clients) || -1 },
            { id: "props", header: "Properties", align: "right", cell: (a) => (typeof a.properties === "number" ? a.properties : dash), sortValue: (a) => toNumber(a.properties) || -1 },
            { id: "entities", header: "Entities", align: "right", cell: (a) => (typeof a.entities === "number" ? a.entities : dash), sortValue: (a) => toNumber(a.entities) || -1 },
            { id: "txns", header: "Transactions", align: "right", cell: (a) => (typeof a.transactions === "number" ? formatNumber(a.transactions) : dash), sortValue: (a) => toNumber(a.transactions) || -1 },
            { id: "value", header: "Portfolio value", align: "right", cell: (a) => (money(a.portfolioValue) >= 0 ? <strong>{a.portfolioValue}</strong> : dash), sortValue: (a) => money(a.portfolioValue) },
            {
              id: "active",
              header: "Last active",
              cell: (a) =>
                a.status === "Pending setup" ? dash : <Badge tone={a.lastActive === "Today" ? "green" : a.lastActive === "Yesterday" ? "blue" : "amber"}>{a.lastActive}</Badge>,
            },
          ]}
        />
      </Card>
    </ConsoleScope>
  );
}

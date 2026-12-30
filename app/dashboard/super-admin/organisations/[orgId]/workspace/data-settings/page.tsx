"use client";

import { useEffect, useMemo, useState } from "react";
import { DataTable } from "../../../../../_console/components/DataTable";
import { SuspendedOrgBanner } from "../../../../../_console/components/OrgStatus";
import { useWorkspaceOrg, workspacePath } from "../../../../../_console/components/Workspace";
import { BackLink, Badge, Card, EmptyState, Notice, PageHeader, Tabs } from "../../../../../_console/components/ui";
import { exportRows } from "../../../../../_console/lib/export";
import { formatDateTime, formatNumber } from "../../../../../_console/lib/format";
import { LOCKED_MESSAGE, isLockedValue } from "../../../../../_console/lib/lockedValues";
import { fetchMasterData, type ApiOrgList } from "../../../../../_console/lib/masterDataApi";
import type { ListId, ListValue, OrgList } from "../../../../../_console/lib/workspaceData";

/** The value's name, or for account codes its code, as the locked list knows it. */
const lockKey = (listId: ListId, value: ListValue) => (listId === "account-codes" ? value.code ?? "" : value.name);
/** The API's `locked` flag wins; the frontend list is the fallback. */
const isLocked = (listId: ListId, value: ListValue) => (value as { locked?: boolean }).locked ?? isLockedValue(listId, lockKey(listId, value));

/**
 * Super admin: view-only look at one organisation's data settings. Only the
 * organisation's admin edits these lists, and values the app's logic depends
 * on are locked for everyone.
 */
export default function WorkspaceDataSettingsPage() {
  const { org, loading: orgLoading } = useWorkspaceOrg();
  const orgName = org?.name ?? "this organisation";

  const orgKey = org?.id ?? "";
  const [lists, setLists] = useState<ApiOrgList[]>([]);
  const [listsLoading, setListsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!orgKey) return;
    let cancelled = false;
    fetchMasterData(orgKey)
      .then((next) => {
        if (!cancelled) setLists(next);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Couldn't load data settings");
      })
      .finally(() => {
        if (!cancelled) setListsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgKey]);
  const loading = orgLoading || (Boolean(orgKey) && listsLoading);
  const [activeId, setActiveId] = useState<ListId>("account-codes");
  const [query, setQuery] = useState("");

  const active = lists.find((list) => list.id === activeId) ?? null;
  const visibleValues = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const values = active?.values ?? [];
    if (!needle) return values;
    return values.filter((value) => `${value.code ?? ""} ${value.name} ${value.type ?? ""} ${value.parent ?? ""}`.toLowerCase().includes(needle));
  }, [active, query]);

  function exportAll() {
    type Row = { list: OrgList; value: ListValue };
    exportRows("excel", {
      title: `${orgName} · data settings`,
      filename: "data-settings",
      columns: [
        { header: "List", value: (row: Row) => row.list.name },
        { header: "Code", value: (row: Row) => row.value.code ?? "" },
        { header: "Value", value: (row: Row) => row.value.name },
        { header: "Type", value: (row: Row) => row.value.type ?? "" },
        { header: "Category", value: (row: Row) => row.value.parent ?? "" },
        { header: "Locked", value: (row: Row) => (isLocked(row.list.id, row.value) ? "Yes" : "No") },
        { header: "Used in", value: (row: Row) => row.value.used },
        { header: "Last changed", value: (row: Row) => formatDateTime(row.value.changedAt) },
        { header: "Changed by", value: (row: Row) => row.value.changedBy },
      ],
      rows: lists.flatMap((list) => list.values.map((value) => ({ list, value }))),
    });
  }

  const isCodes = activeId === "account-codes";

  return (
    <>
      <BackLink href={workspacePath(org?.id ?? "")}>Back to {org?.name ?? "organisation"}</BackLink>
      <PageHeader
        title="Data settings & values"
        subtitle={`The account codes, categories and other lists ${orgName} uses, and what each one is called.`}
        actions={
          <button type="button" className="cpc-btn" onClick={exportAll} disabled={!lists.length}>
            Export all lists
          </button>
        }
      />

      <SuspendedOrgBanner organisation={org} />

      <Notice tone="blue" title="View only">
        Only {orgName}&apos;s admin can change these lists. Values marked Locked are used by the app&apos;s logic and can only be changed by the IT team.
      </Notice>

      {loadError ? (
        <Notice tone="red" title="Couldn't load data settings">
          {loadError}
        </Notice>
      ) : null}

      <Card
        flush
        title={`Values in use · ${orgName}`}
        meta="What this organisation runs on, and when its admin last changed each value"
        actions={
          <input
            type="search"
            className="cpc-input"
            aria-label={`Search ${active?.name.toLowerCase() ?? "values"}`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${active?.name.toLowerCase() ?? "values"}`}
            style={{ width: "16em" }}
          />
        }
      >
        <div style={{ padding: "0 1em" }}>
          <Tabs
            label="List"
            value={activeId}
            onChange={(id) => {
              setActiveId(id);
              setQuery("");
            }}
            items={lists.map((list) => ({ id: list.id, label: list.name, count: list.values.length }))}
          />
        </div>
        <DataTable<ListValue>
          caption={active?.name ?? "Values"}
          loading={loading}
          rows={visibleValues}
          rowKey={(value) => value.id}
          footer={`${formatNumber(visibleValues.length)} ${active?.name.toLowerCase() ?? "values"} · view only`}
          empty={<EmptyState title={query ? "No values match this search" : "No values in this list"} />}
          columns={[
            ...(isCodes
              ? [{ id: "code", header: "Code", cell: (value: ListValue) => <span className="cpc-num cpc-strong">{value.code}</span>, sortValue: (value: ListValue) => value.code ?? "" }]
              : []),
            { id: "name", header: isCodes ? "Name" : "Value", cell: (value) => <span className={isCodes ? undefined : "cpc-strong"}>{value.name}</span>, sortValue: (value) => value.name },
            ...(activeId === "categories"
              ? [{ id: "type", header: "Type", cell: (value: ListValue) => value.type ?? "—", sortValue: (value: ListValue) => value.type ?? "" }]
              : []),
            ...(activeId === "sub-categories"
              ? [{ id: "parent", header: "Category", cell: (value: ListValue) => value.parent ?? "—", sortValue: (value: ListValue) => value.parent ?? "" }]
              : []),
            {
              id: "locked",
              header: "Editing",
              cell: (value) =>
                isLocked(activeId, value) ? (
                  <span title={LOCKED_MESSAGE}>
                    <Badge tone="gray">Locked</Badge>
                  </span>
                ) : (
                  <Badge tone="green">Admin can edit</Badge>
                ),
              sortValue: (value) => (isLocked(activeId, value) ? 0 : 1),
            },
            { id: "used", header: "Used in", align: "right", cell: (value) => <span className="cpc-num">{formatNumber(value.used)}</span>, sortValue: (value) => value.used },
            {
              id: "changed",
              header: "Last changed",
              cell: (value) => <span className="cpc-small cpc-num">{formatDateTime(value.changedAt)}</span>,
              sortValue: (value) => value.changedAt ?? "",
            },
            { id: "by", header: "Changed by", cell: (value) => <span className="cpc-muted">{value.changedBy}</span>, sortValue: (value) => value.changedBy },
          ]}
        />
      </Card>
    </>
  );
}

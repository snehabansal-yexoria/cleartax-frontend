"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DataTable } from "../../../../../_console/components/DataTable";
import { Dialog } from "../../../../../_console/components/Dialog";
import { useWorkspaceOrg, workspacePath } from "../../../../../_console/components/Workspace";
import { BackLink, Badge, Card, EmptyState, Field, PageHeader, Tabs } from "../../../../../_console/components/ui";
import { exportRows } from "../../../../../_console/lib/export";
import { formatDate, formatDateTime, formatNumber } from "../../../../../_console/lib/format";
import { currentAdmin } from "../../../../../_console/lib/superAdminData";
import {
  CATEGORY_TYPES,
  lastChange,
  orgLists,
  type ListId,
  type ListValue,
  type OrgList,
} from "../../../../../_console/lib/workspaceData";

type RuleKey = "add" | "edit" | "del";
const RULES: { key: RuleKey; title: string; text: string }[] = [
  { key: "add", title: "Admin can add new values", text: "Add values to this list" },
  { key: "edit", title: "Admin can edit and reorder", text: "Rename values and change the dropdown order" },
  { key: "del", title: "Admin can delete", text: "Values in use always ask for a replacement" },
];

const SUPER_ADMIN = "You (Super admin)";

const allowed = (value: boolean) => <Badge tone={value ? "green" : "gray"}>{value ? "Allowed" : "Locked"}</Badge>;

type ValueForm = { name: string; code: string; type: string; parent: string };
type ValueDialog =
  | { kind: "add" }
  | { kind: "edit"; value: ListValue }
  | { kind: "delete"; value: ListValue }
  | null;

export default function WorkspaceDataSettingsPage() {
  const { org, loading } = useWorkspaceOrg();
  const adminName = org ? currentAdmin(org)?.name || currentAdmin(org)?.email : null;
  const orgName = org?.name ?? "this organisation";

  // Each organisation keeps its own lists. Edits are kept per organisation id.
  const orgKey = org?.id ?? "";
  const baseLists = useMemo(() => (orgKey ? orgLists(orgKey, adminName) : []), [orgKey, adminName]);
  const [edited, setEdited] = useState<Record<string, OrgList[]>>({});
  const lists = edited[orgKey] ?? baseLists;
  const setLists = (change: (all: OrgList[]) => OrgList[]) => setEdited((all) => ({ ...all, [orgKey]: change(all[orgKey] ?? baseLists) }));

  const [activeId, setActiveId] = useState<ListId>("account-codes");
  const [query, setQuery] = useState("");
  const [editingRules, setEditingRules] = useState<OrgList | null>(null);
  const [dialog, setDialog] = useState<ValueDialog>(null);
  const [form, setForm] = useState<ValueForm>({ name: "", code: "", type: CATEGORY_TYPES[1], parent: "" });
  const [moveTo, setMoveTo] = useState("");
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  function say(message: string) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 4000);
  }

  const active = lists.find((list) => list.id === activeId) ?? null;
  const categories = lists.find((list) => list.id === "categories")?.values.map((value) => value.name) ?? [];
  const visibleValues = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const values = active?.values ?? [];
    if (!needle) return values;
    return values.filter((value) => `${value.code ?? ""} ${value.name} ${value.type ?? ""} ${value.parent ?? ""}`.toLowerCase().includes(needle));
  }, [active, query]);

  function updateList(id: ListId, change: (list: OrgList) => OrgList) {
    setLists((all) => all.map((list) => (list.id === id ? change(list) : list)));
  }

  function applyRules() {
    if (!editingRules) return;
    updateList(editingRules.id, () => editingRules);
    say(`Rules for ${editingRules.name} saved for ${orgName}`);
    setEditingRules(null);
  }

  function openValue(next: ValueDialog) {
    if (next?.kind === "add") setForm({ name: "", code: "", type: CATEGORY_TYPES[1], parent: categories[0] ?? "" });
    if (next?.kind === "edit") {
      const { value } = next;
      setForm({ name: value.name, code: value.code ?? "", type: value.type ?? CATEGORY_TYPES[1], parent: value.parent ?? categories[0] ?? "" });
    }
    if (next?.kind === "delete") setMoveTo(active?.values.find((value) => value.id !== next.value.id)?.id ?? "");
    setDialog(next);
  }

  const formValid = Boolean(form.name.trim()) && (activeId !== "account-codes" || /^\d{3,6}$/.test(form.code.trim()));

  function saveValue() {
    if (!active || !dialog || dialog.kind === "delete" || !formValid) return;
    const stamp = { changedAt: new Date().toISOString(), changedBy: SUPER_ADMIN };
    const fields = {
      name: form.name.trim(),
      code: active.id === "account-codes" ? form.code.trim() : undefined,
      type: active.id === "categories" ? form.type : undefined,
      parent: active.id === "sub-categories" ? form.parent : undefined,
    };
    if (dialog.kind === "add") {
      updateList(active.id, (list) => ({
        ...list,
        values: [...list.values, { id: `${list.id}-new-${Date.now()}`, used: 0, ...fields, ...stamp }],
      }));
      say(`${fields.name} added to ${active.name} for ${orgName}`);
    } else {
      updateList(active.id, (list) => ({
        ...list,
        values: list.values.map((value) => (value.id === dialog.value.id ? { ...value, ...fields, ...stamp } : value)),
      }));
      say(`${fields.name} updated for ${orgName}`);
    }
    setDialog(null);
  }

  function deleteValue() {
    if (!active || dialog?.kind !== "delete") return;
    const { value } = dialog;
    if (value.used > 0 && !moveTo) return;
    const stamp = { changedAt: new Date().toISOString(), changedBy: SUPER_ADMIN };
    updateList(active.id, (list) => ({
      ...list,
      values: list.values
        .filter((item) => item.id !== value.id)
        .map((item) => (item.id === moveTo && value.used > 0 ? { ...item, used: item.used + value.used, ...stamp } : item)),
    }));
    say(`${value.name} deleted from ${active.name} for ${orgName}`);
    setDialog(null);
  }

  function move(value: ListValue, step: -1 | 1) {
    if (!active) return;
    updateList(active.id, (list) => {
      const values = [...list.values];
      const from = values.findIndex((item) => item.id === value.id);
      const to = from + step;
      if (to < 0 || to >= values.length) return list;
      [values[from], values[to]] = [values[to], values[from]];
      values[to] = { ...values[to], changedAt: new Date().toISOString(), changedBy: SUPER_ADMIN };
      return { ...list, values };
    });
  }

  function exportAll() {
    exportRows("excel", {
      title: `${orgName} · data settings`,
      filename: "data-settings",
      columns: [
        { header: "List", value: (row: { list: OrgList; value: ListValue }) => row.list.name },
        { header: "Code", value: (row: { list: OrgList; value: ListValue }) => row.value.code ?? "" },
        { header: "Value", value: (row: { list: OrgList; value: ListValue }) => row.value.name },
        { header: "Type", value: (row: { list: OrgList; value: ListValue }) => row.value.type ?? "" },
        { header: "Category", value: (row: { list: OrgList; value: ListValue }) => row.value.parent ?? "" },
        { header: "Used in", value: (row: { list: OrgList; value: ListValue }) => row.value.used },
        { header: "Last changed", value: (row: { list: OrgList; value: ListValue }) => formatDateTime(row.value.changedAt) },
        { header: "Changed by", value: (row: { list: OrgList; value: ListValue }) => row.value.changedBy },
      ],
      rows: lists.flatMap((list) => list.values.map((value) => ({ list, value }))),
    });
  }

  const isCodes = activeId === "account-codes";
  const noun = active?.noun ?? "value";

  return (
    <>
      <BackLink href={workspacePath(org?.id ?? "")}>Back to {org?.name ?? "organisation"}</BackLink>
      <PageHeader
        title="Data settings & values"
        subtitle={`The account codes, categories and other lists ${orgName} uses. Changes here apply to ${orgName} only.`}
        actions={
          <button type="button" className="cpc-btn" onClick={exportAll} disabled={!lists.length}>
            Export all lists
          </button>
        }
      />

      <Card flush title="Who can edit each list" meta="Locked = the admin sees the list but can’t change it">
        <DataTable<OrgList>
          caption="Who can edit each list"
          loading={loading}
          rows={lists}
          rowKey={(list) => list.id}
          empty={<EmptyState title="No lists yet">This organisation&apos;s lists appear here once the data-settings API is connected.</EmptyState>}
          columns={[
            {
              id: "name",
              header: "List",
              cell: (list) => (
                <button type="button" className="cpc-link cpc-strong" onClick={() => setActiveId(list.id)} style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }}>
                  {list.name}
                </button>
              ),
            },
            { id: "values", header: "Values", align: "right", cell: (list) => <span className="cpc-num">{formatNumber(list.values.length)}</span> },
            { id: "add", header: "Admin can add", cell: (list) => allowed(list.add) },
            { id: "edit", header: "Admin can edit & reorder", cell: (list) => allowed(list.edit) },
            { id: "del", header: "Admin can delete", cell: (list) => allowed(list.del) },
            {
              id: "changed",
              header: "Last changed",
              cell: (list) => {
                const last = lastChange(list);
                return last ? (
                  <div>
                    <div className="cpc-small">{formatDate(last.changedAt)}</div>
                    <div className="cpc-person-sub">{last.changedBy}</div>
                  </div>
                ) : (
                  <span className="cpc-muted">—</span>
                );
              },
            },
            {
              id: "actions",
              header: "",
              align: "right",
              cell: (list) => (
                <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => setEditingRules({ ...list })}>
                  Change
                </button>
              ),
            },
          ]}
        />
      </Card>

      <Card
        flush
        title={`Values in use · ${orgName}`}
        meta="What this organisation runs on, and when its admin last changed each value"
        actions={
          <>
            <input
              type="search"
              className="cpc-input"
              aria-label={`Search ${active?.name.toLowerCase() ?? "values"}`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${active?.name.toLowerCase() ?? "values"}`}
              style={{ width: "16em" }}
            />
            <button type="button" className="cpc-btn cpc-btn-primary" onClick={() => openValue({ kind: "add" })} disabled={!active}>
              + Add {noun}
            </button>
          </>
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
          footer={`${formatNumber(visibleValues.length)} ${active?.name.toLowerCase() ?? "values"} · changes apply to ${orgName} only and are written to the audit log`}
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
            { id: "used", header: "Used in", align: "right", cell: (value) => <span className="cpc-num">{formatNumber(value.used)}</span>, sortValue: (value) => value.used },
            {
              id: "changed",
              header: "Last changed",
              cell: (value) => <span className="cpc-small cpc-num">{formatDateTime(value.changedAt)}</span>,
              sortValue: (value) => value.changedAt,
            },
            { id: "by", header: "Changed by", cell: (value) => <span className="cpc-muted">{value.changedBy}</span>, sortValue: (value) => value.changedBy },
            {
              id: "actions",
              header: "",
              align: "right",
              cell: (value) => {
                const index = active?.values.findIndex((item) => item.id === value.id) ?? -1;
                const searching = Boolean(query.trim());
                return (
                  <div className="cpc-actions" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
                    <button type="button" className="cpc-btn cpc-btn-sm" aria-label={`Move ${value.name} up`} disabled={searching || index <= 0} onClick={() => move(value, -1)}>
                      ↑
                    </button>
                    <button
                      type="button"
                      className="cpc-btn cpc-btn-sm"
                      aria-label={`Move ${value.name} down`}
                      disabled={searching || index < 0 || index >= (active?.values.length ?? 0) - 1}
                      onClick={() => move(value, 1)}
                    >
                      ↓
                    </button>
                    <button type="button" className="cpc-btn cpc-btn-sm" onClick={() => openValue({ kind: "edit", value })}>
                      Edit
                    </button>
                    <button type="button" className="cpc-btn cpc-btn-sm cpc-btn-danger" onClick={() => openValue({ kind: "delete", value })}>
                      Delete
                    </button>
                  </div>
                );
              },
            },
          ]}
        />
      </Card>

      {/* Admin rules for one list */}
      <Dialog
        open={Boolean(editingRules)}
        onClose={() => setEditingRules(null)}
        title={editingRules ? `Rules for ${editingRules.name}` : ""}
        subtitle={`What ${orgName}'s admin can do`}
        footer={
          <>
            <button type="button" className="cpc-btn" onClick={() => setEditingRules(null)}>
              Cancel
            </button>
            <button type="button" className="cpc-btn cpc-btn-primary" onClick={applyRules}>
              Save rules
            </button>
          </>
        }
      >
        {editingRules
          ? RULES.map((rule) => (
              <div key={rule.key} className="cpc-switch-row">
                <div style={{ flex: 1 }}>
                  <div className="cpc-strong">{rule.title}</div>
                  <div className="cpc-person-sub">{rule.text}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  className="cpc-switch"
                  aria-checked={editingRules[rule.key]}
                  aria-label={rule.title}
                  onClick={() => setEditingRules({ ...editingRules, [rule.key]: !editingRules[rule.key] })}
                />
              </div>
            ))
          : null}
      </Dialog>

      {/* Add or edit a value */}
      <Dialog
        open={dialog?.kind === "add" || dialog?.kind === "edit"}
        onClose={() => setDialog(null)}
        title={dialog?.kind === "edit" ? `Edit ${noun}` : `Add ${noun}`}
        subtitle={`${active?.name ?? ""} · ${orgName} only`}
        footer={
          <>
            <button type="button" className="cpc-btn" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button type="button" className="cpc-btn cpc-btn-primary" disabled={!formValid} onClick={saveValue}>
              {dialog?.kind === "edit" ? "Save changes" : `Add ${noun}`}
            </button>
          </>
        }
      >
        {isCodes ? (
          <Field label="Code" htmlFor="dv-code">
            <input id="dv-code" className="cpc-input cpc-num" inputMode="numeric" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="e.g. 6430" />
          </Field>
        ) : null}
        <Field label={isCodes ? "Name" : "Value"} htmlFor="dv-name">
          <input id="dv-name" className="cpc-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        {activeId === "categories" ? (
          <Field label="Type" htmlFor="dv-type">
            <select id="dv-type" className="cpc-select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {CATEGORY_TYPES.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </Field>
        ) : null}
        {activeId === "sub-categories" ? (
          <Field label="Category" htmlFor="dv-parent">
            <select id="dv-parent" className="cpc-select" value={form.parent} onChange={(e) => setForm({ ...form, parent: e.target.value })}>
              {categories.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </Field>
        ) : null}
        {dialog?.kind === "edit" && dialog.value.used > 0 ? (
          <p className="cpc-small cpc-muted">
            Used in {formatNumber(dialog.value.used)} records. They keep this value under its new name.
          </p>
        ) : null}
      </Dialog>

      {/* Delete a value */}
      <Dialog
        open={dialog?.kind === "delete"}
        onClose={() => setDialog(null)}
        title={dialog?.kind === "delete" ? `Delete ${dialog.value.code ? `${dialog.value.code} · ` : ""}${dialog.value.name}?` : ""}
        subtitle={`${active?.name ?? ""} · ${orgName} only`}
        footer={
          <>
            <button type="button" className="cpc-btn" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="cpc-btn cpc-btn-danger"
              disabled={dialog?.kind === "delete" && dialog.value.used > 0 && !moveTo}
              onClick={deleteValue}
            >
              Delete
            </button>
          </>
        }
      >
        {dialog?.kind === "delete" && dialog.value.used > 0 ? (
          <Field label={`Move its ${formatNumber(dialog.value.used)} records to`} htmlFor="dv-move">
            <select id="dv-move" className="cpc-select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              {active?.values
                .filter((value) => value.id !== dialog.value.id)
                .map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.code ? `${value.code} · ` : ""}
                    {value.name}
                  </option>
                ))}
            </select>
          </Field>
        ) : (
          <p className="cpc-small cpc-muted">Nothing uses this value, so it can be removed straight away.</p>
        )}
      </Dialog>

      {toast ? (
        <div role="status" style={{ position: "fixed", right: 24, bottom: 24, zIndex: 60, background: "#101828", color: "#fff", padding: "12px 16px", borderRadius: 12, fontSize: 14, boxShadow: "0 12px 30px rgba(0,0,0,.25)" }}>
          {toast}
        </div>
      ) : null}
    </>
  );
}

import { useState } from "react";
import type { ColumnDef } from "../../components/shared/table-features";
import { Trash2 } from "lucide-react";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { LabelT, Plural, T, useCopy } from "../../app/copy";
import { Button, ConfirmationDialog, DataTable, DateTimeCell, EmptyState, ErrorText, FilterBar, ListLimit, LoadingSkeleton, SearchInput, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { LayoutRow } from "../../app/live-edit/layout-row";
import { useFilterSet } from "../../components/filter-row";
import { FilterItem } from "../../components/table-filters";
import { usePageLayoutContext } from "../../app/live-edit/layout-state";
import { deletableEntities, deletableLabels, type ClearResult, type DeletedRecord } from "../../../shared/deletions";
import { utcToBusinessTime } from "../../../shared/time";
import { deletionsApi } from "../../services/deletions";
import { restoreRecords } from "../../app/live-edit/restore";
import { rolesApi } from "../../services/roles";
import { setRoles } from "../../../shared/access";
import { counted } from "../../../shared/plural";
import { SaveMessages } from "./tabs/common";

// The day with the time beneath it.
export const dateTimeOf = (iso: string) => {
  const at = utcToBusinessTime(new Date(iso));
  return <DateTimeCell date={at.date} time={at.time} />;
};

const skippedText = (skipped: { name: string; reason: string }[]) =>
  skipped.map((row) => `${row.name || "Untitled"}: ${row.reason}`).join("; ");

// Company settings › History › Deleted records: records deleted from a
// table, newest first. The Admin restores one once its Undo toast has gone (a
// BEO whose event has another one asks to swap the two), deletes one
// permanently, or clears them all (oldest first; a record still used by a live
// record is kept and listed with the reason).
export function DeletedRecordsCard() {
  const { can } = usePermissions();
  const editing = usePageLayoutContext()?.editing;
  const searchPlaceholder = useCopy("settings.deleted-records.search.placeholder", "Search deleted records…");
  const deleted = useResource(["deletions"], deletionsApi.list);
  // All of them, for Clear History's question: the list may leave some out.
  const count = useResource(["deletions", "count"], deletionsApi.count);
  const total = count.error || count.refreshing ? undefined : count.data?.count;
  const reload = () => { deleted.reload(); count.reload(); };
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const filters = useFilterSet({ search: [search, setSearch, ""], type: [type, setType, ""] });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [purging, setPurging] = useState<DeletedRecord | null>(null);
  const [clearing, setClearing] = useState(false);
  const title = <T id="settings.deleted-records.title">Deleted Records</T>;
  if (!can("settings.manage"))
    return <Section title={title} collapsible>
      <p role="alert"><T id="settings.deleted-records.no-access">Only an Admin can restore deleted records.</T></p>
    </Section>;
  const all = deleted.data?.rows ?? [];
  const rows = all.filter((row) =>
    (!type || row.entityType === type) &&
    (!search || `${row.name} ${deletableLabels[row.entityType]} ${row.deletedBy?.name ?? ""}`.toLowerCase().includes(search.toLowerCase())));
  const restore = async (row: DeletedRecord) => {
    setBusy(row.id); setError(""); setNotice("");
    try {
      if (!(await restoreRecords(row.entityType, [row.entityId]))) return;
      setNotice(`${row.name || "Record"} restored.`);
      reload();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(""); }
  };
  const purge = async (row: DeletedRecord) => {
    setError(""); setNotice("");
    try {
      const result = await deletionsApi.purge(row.entityType, [row.entityId]);
      if (result.skipped.length) setError(`Not deleted. ${skippedText(result.skipped)}`);
      else setNotice(`${row.name || "Record"} deleted permanently.`);
    } catch (cause) { setError((cause as Error).message); }
    setPurging(null);
    reload();
  };
  const clear = async () => {
    setError(""); setNotice("");
    let result: ClearResult;
    try { result = await deletionsApi.clear(); }
    catch (cause) { setError((cause as Error).message); setClearing(false); return; }
    setClearing(false);
    reload();
    const purged = result.purged.length;
    setNotice(`${counted(purged, "record")} deleted permanently.`);
    if (result.skipped.length) setError(`${result.skipped.length} kept. ${skippedText(result.skipped)}`);
  };
  const columns: ColumnDef<DeletedRecord, unknown>[] = [
    { id: "name", accessorFn: (row) => row.name || "—", header: "Name" },
    { id: "type", accessorFn: (row) => deletableLabels[row.entityType], header: "Type",
      cell: ({ row }) => <LabelT id="labels.deletable-entity" value={row.original.entityType}>{deletableLabels[row.original.entityType]}</LabelT> },
    { accessorKey: "deletedAt", header: "Deleted", cell: ({ row }) => dateTimeOf(row.original.deletedAt) },
    { id: "deletedBy", accessorFn: (row) => row.deletedBy?.name ?? "—", header: "Deleted By" },
    { id: "actions", header: "", enableSorting: false, cell: ({ row }) => <span className="settings-actions">
      <Button variant="outline" disabled={busy === row.original.id} aria-label={`Restore ${row.original.name}`}
        onClick={() => void restore(row.original)}><T id="settings.deleted-records.restore">Restore</T></Button>
      <Button variant="destructive-outline" disabled={busy === row.original.id} aria-label={`Delete ${row.original.name} Permanently`}
        onClick={() => setPurging(row.original)}><T id="settings.deleted-records.purge">Delete Permanently</T></Button>
    </span> },
  ];
  return (
    <Section title={title} collapsible>
      <LayoutRow rowKey="deleted-records.hint"><p className="settings-hint"><T id="settings.deleted-records.hint">Records deleted from a table. Restore puts one back where it was; Delete Permanently removes it and its files for good.</T></p></LayoutRow>
      <SaveMessages error={error || deleted.error || count.error || ""} notice={notice} />
      {!deleted.data ? <LoadingSkeleton /> : !all.length && !editing ? (
        <EmptyState icon={Trash2} title={<T id="settings.deleted-records.empty">Nothing has been deleted.</T>} />
      ) : <>
        <FilterBar table="settings.deleted-records" state={filters} clear={false}>
          <FilterItem id="deleted-records-search" name="Search" keys={["search"]}><SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="settings.deleted-records.search.placeholder" /></FilterItem>
          <FilterItem id="deleted-records-type" name="Type" keys={["type"]}><Dropdown aria-label="Type" value={type} onValueChange={setType}>
            <option value="">All Types</option>
            {deletableEntities.map((entry) => <option key={entry} value={entry}>{deletableLabels[entry]}</option>)}
          </Dropdown></FilterItem>
        </FilterBar>
        <DataTable search={false} copyKey="settings.deleted-records" data={rows} columns={columns} label={<T id="settings.deleted-records.label">deleted records</T>} labelOne={<T id="settings.deleted-records.label-one">deleted record</T>} />
        <ListLimit more={deleted.data.more}><T id="settings.deleted-records.limit">Only the 500 records deleted last are listed.</T></ListLimit>
      </>}
      {/* Clear history at the bottom of the card, after the records it deletes. */}
      <LayoutRow rowKey="deleted-records.clear"><div className="deleted-records__clear">
        <Button variant="destructive" disabled={!total} onClick={() => setClearing(true)}>
          <Trash2 size={16} /><T id="settings.deleted-records.clear">Clear History</T>
        </Button>
      </div></LayoutRow>
      <ConfirmationDialog
        open={!!purging}
        onClose={() => setPurging(null)}
        title={<T id="settings.deleted-records.purge-title">Delete permanently?</T>}
        confirmLabel={<T id="settings.deleted-records.purge-confirm">Delete Permanently</T>}
        onConfirm={() => (purging ? purge(purging) : undefined)}
      >
        <T id="settings.deleted-records.purge-body" values={{ name: purging?.name ?? "" }}>
          {"\"{name}\" and all its files will be deleted for good. This can't be undone."}
        </T>
      </ConfirmationDialog>
      <ConfirmationDialog
        open={clearing && total !== undefined}
        onClose={() => setClearing(false)}
        title={<Plural id="settings.deleted-records.clear-title" count={total ?? 0} one="Permanently delete {count} record?" other="Permanently delete {count} records?" />}
        confirmLabel={<T id="settings.deleted-records.clear-confirm">Clear History</T>}
        onConfirm={clear}
      >
        <T id="settings.deleted-records.clear-body">Every deleted record and its files will be removed for good. This can't be undone. Records still used by a live record are kept.</T>
      </ConfirmationDialog>
    </Section>
  );
}

// Company settings › History › Archived roles.
export function ArchivedRolesCard() {
  const roles = useResource(["roles"], rolesApi.list);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const archived = (roles.data ?? []).filter((role) => role.archived);
  return (
    <Section title={<T id="archived.roles.title">Archived Roles</T>} collapsible>
      <ErrorText message={error || roles.error} />
      {archived.length === 0 ?
        <p className="muted"><T id="archived.roles.empty">No archived roles.</T></p> :
        <ul className="settings-list">{archived.map((role) => <li key={role.key}>
          <span>{role.label}</span>
          <Button variant="outline" disabled={busy === role.key}
            onClick={async () => {
              setBusy(role.key); setError("");
              try {
                await rolesApi.restore(role.key);
                const next = await roles.refresh();
                if (next) setRoles(next);
                window.dispatchEvent(new Event("flowbase:policy-changed"));
              } catch (cause) { setError((cause as Error).message); }
              finally { setBusy(""); }
            }}><T id="archived.roles.restore">Restore Role</T></Button>
        </li>)}</ul>}
    </Section>
  );
}

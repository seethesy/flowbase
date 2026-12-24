import { History } from "lucide-react";
import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { DataTable, EmptyState, ErrorText, FilterBar, LoadingSkeleton, SearchInput, Section } from "../../../components/shared";
import { useResource } from "../../../app/useResource";
import { usePermissions } from "../../../app/permissions";
import { useBusinessSettings, settingsApi } from "../../../services/settings";
import { isPermanentDelete } from "../../../../shared/audit";
import type { SettingsHistoryEntry } from "../../../../shared/settings";
import { T, useCopy } from "../../../app/copy";
import { ArchivedRolesCard, DeletedRecordsCard, dateTimeOf } from "../archived";
import { useFilterSet } from "../../../components/filter-row";
import { FilterItem } from "../../../components/table-filters";
import { usePageLayoutContext } from "../../../app/live-edit/layout-state";

export function HistoryTab() {
  const manage = usePermissions().can("settings.manage");
  return <PageGrid pageKey="settings.history">
    {manage && <Block id="deleted-records" name="Deleted records" h={16}><DeletedRecordsCard /></Block>}
    {manage && <Block id="roles" name="Archived roles" h={8}><ArchivedRolesCard /></Block>}
    <Block id="history" name="Recent changes" h={14}><SettingsHistory /></Block>
  </PageGrid>;
}

const describe = (value: unknown): string =>
  value === null || value === undefined || value === ""
    ? "—"
    : Array.isArray(value)
      ? value.length
        ? value.map(describe).join(", ")
        : "—"
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);

const changesOf = (entry: SettingsHistoryEntry) =>
  entry.action === "archive" || entry.action === "restore" || isPermanentDelete(entry)
    ? []
    : Object.entries(entry.changes)
        .filter(([field]) => field !== "key")
        .map(([field, change]) => `${field}: ${describe(change.before)} → ${describe(change.after)}`);

const actionOf = (entry: SettingsHistoryEntry) => (isPermanentDelete(entry) ? "delete" : entry.action);

const columns: ColumnDef<SettingsHistoryEntry, unknown>[] = [
  { accessorKey: "at", header: "When", cell: ({ row }) => dateTimeOf(row.original.at) },
  { id: "who", accessorFn: (row) => row.actorName ?? "System", header: "Who" },
  { accessorKey: "subject", header: "What" },
  { id: "action", accessorFn: actionOf, header: "Action" },
  { id: "changes", header: "Changes", enableSorting: false, accessorFn: (row) => changesOf(row).join("\n"),
    cell: ({ row }) => {
      const lines = changesOf(row.original);
      return lines.length ? <ul className="settings-changes">{lines.map((line) => <li key={line}>{line}</li>)}</ul> : "—";
    } },
];

function SettingsHistory() {
  const editing = usePageLayoutContext()?.editing;
  const searchPlaceholder = useCopy("settings.settings-history.search.placeholder", "Search changes…");
  const settings = useBusinessSettings();
  const [search, setSearch] = useState("");
  const filters = useFilterSet({ search: [search, setSearch, ""] });
  // Reloads after each change, which republishes the settings.
  const history = useResource(
    ["settings-history", settings],
    () => settingsApi.history(),
    // Refetched after each save; the previous entries stay until it arrives.
    { keepPrevious: true },
  );
  const all = history.data ?? [];
  const rows = search
    ? all.filter((entry) => `${entry.subject} ${actionOf(entry)} ${entry.actorName ?? "System"} ${changesOf(entry).join(" ")}`
        .toLowerCase().includes(search.toLowerCase()))
    : all;
  return (
    <Section title={<T id="settings.settings-history.recent-changes">Recent Changes</T>} collapsible>
      {history.error && <ErrorText message="Unable to load the change history." />}
      {!history.data ? !history.error && <LoadingSkeleton /> : !all.length && !editing ? (
        <EmptyState icon={History}
          title={<T id="settings.settings-history.no-changes-yet">No changes yet</T>}
        />
      ) : <>
        <FilterBar table="settings.settings-history" state={filters} clear={false}>
          <FilterItem id="settings-history-search" name="Search" keys={["search"]}><SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="settings.settings-history.search.placeholder" /></FilterItem>
        </FilterBar>
        <DataTable search={false} copyKey="settings.settings-history" data={rows} columns={columns} label={<T id="settings.settings-history.label">changes</T>} />
      </>}
    </Section>
  );
}

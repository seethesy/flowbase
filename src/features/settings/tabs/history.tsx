import { History } from "lucide-react";
import { useState } from "react";
import type { ColumnDef } from "../../../components/shared/table-features";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { DataTable, EmptyState, ErrorText, FilterBar, LoadingSkeleton, SearchInput, Section } from "../../../components/shared";
import { useDebounced, usePagedList } from "../../../app/paging";
import { usePermissions } from "../../../app/permissions";
import { useBusinessSettings, settingsApi } from "../../../services/settings";
import { recentChangeActionLabels, recentChangeKindLabels, recentChangeKinds, recentChangeLines, type RecentChange, type RecentChangeKind } from "../../../../shared/recent-changes";
import { LabelT, T, useCopy } from "../../../app/copy";
import { ArchivedRolesCard, DeletedRecordsCard, dateTimeOf } from "../archived";
import { useFilterSet } from "../../../components/filter-row";
import { FilterItem, useTableWhere } from "../../../components/table-filters";
import { Dropdown } from "../../../components/ui/Dropdown";
import { usePageLayoutContext } from "../../../app/live-edit/layout-state";

export function HistoryTab() {
  const manage = usePermissions().can("settings.manage");
  return <PageGrid pageKey="settings.history">
    {manage && <Block id="deleted-records" name="Deleted Records" h={16}><DeletedRecordsCard /></Block>}
    {manage && <Block id="roles" name="Archived Roles" h={8}><ArchivedRolesCard /></Block>}
    <Block id="history" name="Recent Changes" h={14}><SettingsHistory /></Block>
  </PageGrid>;
}

const columns: ColumnDef<RecentChange, unknown>[] = [
  { accessorKey: "at", header: "When", cell: ({ row }) => dateTimeOf(row.original.at) },
  { id: "who", accessorKey: "actorName", header: "Who" },
  { accessorKey: "subject", header: "What" },
  { id: "action", accessorFn: (row) => recentChangeActionLabels[row.action], header: "Action",
    cell: ({ row }) => <LabelT id="labels.recent-change-action" value={row.original.action}>{recentChangeActionLabels[row.original.action]}</LabelT> },
  { id: "changes", header: "Changes", enableSorting: false, accessorFn: (row) => recentChangeLines(row).join("\n"),
    cell: ({ row }) => {
      const lines = recentChangeLines(row.original);
      return lines.length ? <ul className="settings-changes">{lines.map((line) => <li key={line}>{line}</li>)}</ul> : "—";
    } },
];

// Changes to settings and lists, to people and their accounts, and to files on
// other records, a page at a time; the search covers the whole list.
function SettingsHistory() {
  const editing = usePageLayoutContext()?.editing;
  const searchPlaceholder = useCopy("settings.settings-history.search.placeholder", "Search changes…");
  const settings = useBusinessSettings();
  const [search, setSearch] = useState("");
  // Pay changes are only for people with the Staff Pay area.
  const seesPay = usePermissions().can("staff.pay.read");
  const kinds = recentChangeKinds.filter((each) => each !== "pay" || seesPay);
  const [kind, setKind] = useState<RecentChangeKind | "">("");
  const filters = useFilterSet({ search: [search, setSearch, ""], kind: [kind, setKind, ""] });
  const term = useDebounced(search.trim());
  const tableWhere = useTableWhere("settings.settings-history");
  // Loads again after each save here, which republishes the settings; the
  // entries before it stay until it arrives.
  const history = usePagedList(
    ["settings-history", settings, kind, term, tableWhere],
    (cursor) => settingsApi.history({ kind: kind || undefined, search: term || undefined, tableWhere }, cursor),
  );
  const rows = history.data ?? [];
  const filtered = Boolean(kind || term || tableWhere);
  return (
    <Section title={<T id="settings.settings-history.recent-changes">Recent Changes</T>} collapsible>
      {history.error && <ErrorText message="Unable to load the change history." />}
      {!history.data ? !history.error && <LoadingSkeleton /> : !rows.length && !filtered && !history.hasMore && !editing ? (
        <EmptyState icon={History}
          title={<T id="settings.settings-history.no-changes-yet">No changes yet</T>}
        />
      ) : <>
        <FilterBar table="settings.settings-history" state={filters} clear={false}>
          <FilterItem id="settings-history-search" name="Search" keys={["search"]}><SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="settings.settings-history.search.placeholder" /></FilterItem>
          <FilterItem id="settings-history-kind" name="Show" keys={["kind"]}><Dropdown aria-label="Show" value={kind} onValueChange={(value) => setKind(value as RecentChangeKind | "")}>
            <option value="">All Changes</option>
            {kinds.map((each) => <option key={each} value={each}>{recentChangeKindLabels[each]}</option>)}
          </Dropdown></FilterItem>
        </FilterBar>
        <DataTable search={false} copyKey="settings.settings-history" data={rows} columns={columns} label={<T id="settings.settings-history.label">changes</T>} labelOne={<T id="settings.settings-history.label-one">change</T>} paging={history} />
      </>}
    </Section>
  );
}

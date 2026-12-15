import type { ColumnDef } from "@tanstack/react-table";
import {
  beoListStatuses,
  beoListStatusLabels,
  beoListWhens,
  beoListWhenLabels,
  type BeoListRow,
  type BeoListStatus,
  type BeoListWhen,
} from "../../../shared/beo-list";
import { utcToBusinessTime } from "../../../shared/time";
import { useResource } from "../../app/useResource";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LabelT, T } from "../../app/copy";
import { beoApi } from "../../services/beo";
import { DataTable, DateTimeCell, FilterBar, LoadingSkeleton, ErrorText, RecordBubble } from "../../components/shared";
import { rowLinkTip } from "../../components/shared/row-link";
import { useBackState } from "../../app/back-state";
import { Dropdown } from "../../components/ui/Dropdown";
import { useDeletable } from "../../app/live-edit/deletable";
import { calendarWhenParts, weekday } from "../events/calendar-entries";
import { EventsHeading } from "../events/events-heading";
import { NewBeoButton } from "./new-beo";
import { ImportBeoButton } from "./import-beo";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { MultiFilter, useFilterSet } from "../../components/filter-row";

// One BEO list for Leads › BEOs, Events › BEOs and Documents › BEOs:
// every event's BEO the viewer may open, with Event,
// Date, Status (Final = approved on a Finished event), Owner and Updated.
// The BEO version, guests, last editor and the approved PDF saved in Documents
// are columns an Admin can add in live edit's Columns. BEO content
// is edited on the BEO page. A row opens the BEO page (Ctrl or
// middle-click a new tab, and Back returns to the list with its filters, sort,
// page and scroll). Rows select (drag or Shift-click) for bulk Delete with Undo;
// approved and Final BEOs are skipped with the reason.

const tone: Record<BeoListStatus, string> = {
  draft: "neutral",
  awaiting_approval: "warning",
  approved: "success",
  final: "info",
};
function BeoStatusBadge({ status }: { status: BeoListStatus }) {
  return (
    <span className={`badge ${tone[status]}`}>
      <LabelT id="labels.beo-list-status" value={status}>{beoListStatusLabels[status]}</LabelT>
    </span>
  );
}

const day = (instant: string) => weekday(utcToBusinessTime(new Date(instant)).date);
// The event's day with its time beneath it.
const eventDay = (row: BeoListRow) => {
  const { date, time } = utcToBusinessTime(new Date(row.eventStartsAt));
  const parts = calendarWhenParts({ start: `${date}T${time}` });
  return <DateTimeCell date={parts.date} time={parts.time} />;
};

// Leads › BEOs: the Leads heading reads "All BEOs".
export function BeoListPage() {
  return (
    <>
      <EventsHeading tab="beos">
        <LayoutItem id="beo-list.import-beo" name="Import BEO"><ImportBeoButton /></LayoutItem>
        <LayoutItem id="beo-list.new-beo" name="New BEO"><NewBeoButton /></LayoutItem>
      </EventsHeading>
      <PageGrid pageKey="beos.list">
        <Block id="list" name="List" h={24}><BeoList /></Block>
      </PageGrid>
    </>
  );
}

// The filters and the table, the same on every BEOs tab.
export function BeoList() {
  const [when, setWhen] = useBackState<BeoListWhen>("beo-list.when", "upcoming");
  const [status, setStatus] = useBackState<BeoListStatus[]>("beo-list.status", []);
  const [owner, setOwner] = useBackState<string[]>("beo-list.owner", []);
  const filters = useFilterSet({ when: [when, setWhen, "upcoming"], status: [status, setStatus, []], owner: [owner, setOwner, []] });
  // Status and Owner pick any number, matched here on the BEOs in view.
  const ownerList = useResource(["beos", when, "owners"], () => beoApi.list({ when }));
  const beos = {
    ...ownerList,
    data: ownerList.data?.filter((row) =>
      (!status.length || status.includes(row.status)) && (!owner.length || (row.owner !== null && owner.includes(row.owner.id)))),
  };
  const owners = [
    ...new Map(
      (ownerList.data ?? []).flatMap((row) => (row.owner ? [[row.owner.id, row.owner.name] as const] : [])),
    ),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const deletable = useDeletable("beo", () => ownerList.reload());

  const columns: ColumnDef<BeoListRow, unknown>[] = [
    { id: "event", header: "Event", accessorFn: (row) => row.eventTitle, cell: ({ row }) => <RecordBubble kind="beo" to={`/events/${row.original.eventId}/beo/${row.original.id}`}>{row.original.eventTitle}</RecordBubble> },
    { id: "date", header: "Date", accessorFn: (row) => row.eventStartsAt, cell: ({ row }) => eventDay(row.original) },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => beoListStatusLabels[row.status],
      cell: ({ row }) => <BeoStatusBadge status={row.original.status} />,
    },
    { id: "owner", header: "Owner", accessorFn: (row) => row.owner?.name ?? "—" },
    { id: "updated", header: "Updated", accessorFn: (row) => row.updatedAt, cell: ({ row }) => day(row.original.updatedAt) },
    // Added by an Admin in Columns.
    {
      id: "version",
      header: "BEO version",
      accessorFn: (row) => row.version,
      cell: ({ row }) => <T id="beo-list.table.version" values={{ version: row.original.version }}>{"v{version}"}</T>,
      meta: { defaultHidden: true },
    },
    { id: "guests", header: "Guests", accessorFn: (row) => row.guestCount ?? "—", meta: { defaultHidden: true } },
    { id: "editedBy", header: "Last edited by", accessorFn: (row) => row.lastEditedBy?.name ?? "—", meta: { defaultHidden: true } },
    {
      id: "pdf",
      header: "Saved PDF",
      accessorFn: (row) => row.pdf?.name ?? "",
      cell: ({ row }) =>
        row.original.pdf ? (
          <RecordBubble kind="document" id={row.original.pdf.documentId} onClick={(event) => event.stopPropagation()}>
            {row.original.pdf.name}
          </RecordBubble>
        ) : (
          "—"
        ),
      meta: { defaultHidden: true },
    },
  ];

  return (
    <>
      <FilterBar state={filters} actionsOf="beo-list.table">
        <LayoutItem id="beo-list.when" name="When"><Dropdown
          variant="filter"
          aria-label="When"
          value={when}
          options={beoListWhens.map((value) => ({
            value,
            label: <LabelT id="labels.beo-list-when" value={value}>{beoListWhenLabels[value]}</LabelT>,
            text: beoListWhenLabels[value],
          }))}
          onValueChange={(next) => setWhen(next as BeoListWhen)}
        /></LayoutItem>
        <LayoutItem id="beo-list.status" name="Status"><MultiFilter
          label="Status"
          value={status}
          options={beoListStatuses.map((value) => ({
            value,
            label: <LabelT id="labels.beo-list-status" value={value}>{beoListStatusLabels[value]}</LabelT>,
            text: beoListStatusLabels[value],
          }))}
          onChange={(next) => setStatus(next as BeoListStatus[])}
        /></LayoutItem>
        <LayoutItem id="beo-list.owner" name="Owner"><MultiFilter
          label="Owner"
          value={owner}
          options={owners.map(([id, name]) => ({ value: id, label: name }))}
          onChange={setOwner}
        /></LayoutItem>
      </FilterBar>
      <ErrorText message={beos.error} />
      {!beos.data && !beos.error && <LoadingSkeleton />}
      {beos.data && (
        <DataTable
          copyKey="beo-list.table"
          data={beos.data}
          columns={columns}
          rowHref={(row) => `/events/${row.eventId}/beo/${row.id}`}
          selection={{ rowId: (row) => row.id, ...deletable }}
          label={<T id="beo-list.table.beos">BEOs</T>}
          exportName="beos"
          tip={rowLinkTip}
          empty={{ title: <T id="beo-list.table.none">No BEOs</T>, description: <T id="beo-list.table.none-description">BEOs appear here once they are generated for an event.</T> }}
        />
      )}
    </>
  );
}

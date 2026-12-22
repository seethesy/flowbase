import { usePermissions } from "../../app/permissions";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { type ColumnDef } from "@tanstack/react-table";
import { eventStatusLabelFor, eventStatusLabels, eventStatusSchema, internalStatusLabels, isInternalStatus, type EventInput, type FlowEvent } from "../../../shared/core-records";
import { allPages, clientsApi, eventsApi, venuesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { DataTable, DateTimeCell, dateTimeSortKey, RecordBubble, type TablePaging, type TableSearch, type TableSelection, ErrorText } from "../../components/shared";
import { date, time } from "./event-format";
import { calendarWhen, calendarWhenParts } from "./calendar-entries";
import { LabelT, T } from "../../app/copy";
import { calendarStatusGroup, calendarStatusGroupLabels } from "../../../shared/calendar";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { mayOverrideStatus } from "../../../shared/policy";
import { formatBusinessDate } from "../../../shared/time";
import { confirmArchive } from "./record-confirm";
import { useLeadMove } from "../leads/lead-move";
import { BalanceDuePill } from "./event-status";
import { askStatusReason, InternalTag, statusOptionsFor } from "./internal-event";
import { Button } from "../../components/ui/button";
import { Archive } from "lucide-react";
import { SalespeopleNames, salespeopleText } from "./event-salesperson";

// The shared events table, with inline field saves. Events ›
// Overview lists it under the calendar; the old events list page is gone

export const statusLabels = eventStatusLabels;

// A record with no date yet (a lead that gave none) says so.
export const when = (event: FlowEvent) =>
  event.dateTbd ? "No date yet" : `${date(event.date)}, ${time(event.startTime)}${event.endTime ? `–${time(event.endTime)}` : ""}`;

// One or more of an event's fields saved from a table cell or a bulk action:
// the rest is read back first, so the save never undoes someone else's change.
type EventFieldChange = Partial<Pick<EventInput, "title" | "date" | "startTime" | "endTime" | "guestCount" | "clientId" | "venueId" | "assignedSalespersonId">>;

export async function saveEventFields(eventId: string, change: EventFieldChange) {
  const current = await eventsApi.get(eventId);
  await eventsApi.update(eventId, {
    title: current.title, date: current.date, startTime: current.startTime,
    endTime: current.endTime, clientId: current.client?.id ?? null, pocContactId: current.pocContactId,
    venueId: current.venue?.id ?? null, address: current.address,
    eventType: current.eventType, serviceType: current.serviceType,
    foodServiceStyle: current.foodServiceStyle, guestCount: current.guestCount,
    servingsCount: current.servingsCount, assignedSalespersonId: current.assignedSalespersonId,
    dressCode: current.dressCode, arrivalTime: current.arrivalTime,
    status: current.status, updatedAt: current.updatedAt,
    ...(change.clientId !== undefined && change.clientId !== (current.client?.id ?? null) && { pocContactId: null }),
    ...(change.venueId && change.venueId !== current.venue?.id && { address: "" }),
    ...change,
  });
}

// An internal event has a small Internal tag beside its name.
const eventBubble = (event: FlowEvent) => <>
  <RecordBubble kind="event" id={event.id}>{event.title}</RecordBubble>
  {event.internal && <>{" "}<InternalTag /></>}
</>;
const clientBubble = (event: FlowEvent) => event.client ? <RecordBubble kind="client" id={event.client.id}>{event.client.name}</RecordBubble> : "—";
const venueBubble = (event: FlowEvent) => event.venue ? <RecordBubble kind="venue" id={event.venue.id}>{event.venue.name}</RecordBubble> : "—";

// A status cell with what a Finished event still owes beside it.
const withBalanceDue = (event: FlowEvent, status: ReactNode) => event.balanceDueCents
  ? <span className="event-status-cell">{status}<BalanceDuePill event={event} /></span>
  : status;

export function EventTable({
  events,
  error,
  exportName,
  exportAll,
  selection,
  onSaved,
  variant = "list",
  owners = [],
  paging,
  allRows,
  search,
  loading,
}: {
  events: FlowEvent[];
  // The first load: the table's header with grey rows (DataTable's loading;
  // a paged list's comes with `paging`).
  loading?: boolean;
  error?: string;
  // The Calendar tab's List view: Status first, the date and time in
  // one column, and the owner.
  variant?: "list" | "calendar";
  // The people an event can be assigned to, for the Owner column.
  owners?: { id: string; name: string }[];
  // Selection and bulk delete, on the events list.
  selection?: TableSelection<FlowEvent>;
  exportName?: string;
  // Every matching event when the list is paged.
  exportAll?: (onProgress: (rows: number) => void) => Promise<FlowEvent[]>;
  onSaved?: () => void;
  // An API-paged list: the pager fetches more in place of Load more.
  paging?: TablePaging;
  // On a record page (a client's or venue's events): every row, no pager.
  allRows?: boolean;
  // A paged list's Search box, sent to GET /api/events as `search`.
  search?: TableSearch;
}) {
  const navigate = useNavigate();
  const { actor, can } = usePermissions();
  const [statusError, setStatusError] = useState("");
  const moves = useLeadMove(setStatusError);
  const clientOptions = useResource(["clients", "event-table-options"], () => allPages((cursor) => clientsApi.list({}, cursor)), { reference: true });
  const venueOptions = useResource(["venues", "event-table-options"], () => allPages((cursor) => venuesApi.list({}, cursor)), { reference: true });
  const edit = async (event: FlowEvent, change: EventFieldChange) => {
    await saveEventFields(event.id, change);
    onSaved?.();
  };
  if (error) return <ErrorText message={error} />;
  // An Archive button per row, left out until the Admin adds the
  // column from live edit's Columns list. It asks first; the archived row
  // leaves the list (restore it from the event page or Settings › History).
  const archiveColumn: ColumnDef<FlowEvent, unknown> = {
    id: "archive",
    header: "Archive",
    enableSorting: false,
    cell: ({ row }) => can("events.write") && !row.original.archivedAt ? (
      <span data-row-control onClick={(event) => event.stopPropagation()}>
        <Button variant="ghost" aria-label={`Archive ${row.original.title}`}
          onClick={async () => {
            if (!(await confirmArchive(row.original.title))) return;
            setStatusError("");
            try { await eventsApi.setArchived(row.original.id, true); onSaved?.(); }
            catch (cause) { setStatusError((cause as Error).message); }
          }}>
          <Archive size={14} /><T id="events.event-table.archive">Archive</T>
        </Button>
      </span>
    ) : null,
    meta: { defaultHidden: true, exportable: false, opensRecord: true },
  };
  const listColumns: ColumnDef<FlowEvent, unknown>[] = [
    // With no Open column the name opens the record; rename it there.
    // The name is the event's record bubble.
    { accessorKey: "title", header: "Event", cell: ({ row }) => eventBubble(row.original), meta: { opensRecord: true } },
    // The date with the start time beneath it, sorted by both and
    // edited together.
    { id: "date", header: "Date", accessorFn: (row) => dateTimeSortKey(row.date, row.startTime),
      cell: ({ row }) => <DateTimeCell date={row.original.date} time={row.original.startTime} />,
      meta: { edit: "datetime", canEdit: () => can("events.write"), editValue: (row) => dateTimeSortKey(row.date, row.startTime),
        csv: (row) => `${formatBusinessDate(row.date)}, ${time(row.startTime)}`,
        onEdit: (row, value) => {
          const [date, startTime] = value.split("T");
          if (!date || !startTime) return Promise.reject(new Error("An event needs a date and a start time."));
          return edit(row, { date, startTime });
        } } },
    // Shown as 6:00 PM, like the start time, not 18:00.
    { accessorKey: "endTime", header: "End", cell: ({ row }) => row.original.endTime ? time(row.original.endTime) : "—", meta: { field: { source: "events", key: "endsAt" }, edit: "time", canEdit: () => can("events.write"), onEdit: (row, value) => edit(row, { endTime: value || null }) } },
    {
      id: "client",
      header: "Client",
      accessorFn: (event) => event.client?.name ?? "—",
      // A bubble for whoever can't edit it here.
      cell: ({ row }) => clientBubble(row.original),
      meta: { field: { source: "events", key: "client" }, edit: "select", canEdit: () => can("events.write"), editValue: (row) => row.client?.id ?? "",
        editOptions: (clientOptions.data ?? []).map((row) => ({ value: row.id, label: row.name })),
        onEdit: (row, value) => edit(row, { clientId: value }) },
    },
    {
      id: "venue",
      header: "Venue",
      accessorFn: (event) => event.venue?.name ?? event.address,
      cell: ({ row }) => row.original.venue ? venueBubble(row.original) : row.original.address || "—",
      meta: { field: { source: "events", key: "venue" }, edit: "select", canEdit: () => can("events.write"), editValue: (row) => row.venue?.id ?? "",
        editOptions: [{ value: "", label: "None" }, ...(venueOptions.data ?? []).map((row) => ({ value: row.id, label: row.name }))],
        onEdit: (row, value) => edit(row, { venueId: value || null }) },
    },
    {
      id: "guests",
      header: "Guests",
      accessorFn: (event) => event.guestCount ?? "",
      meta: { field: { source: "events", key: "guestCount" }, edit: "number", canEdit: () => can("events.write"), onEdit: (row, value) => edit(row, { guestCount: value ? Number(value) : null }) },
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (event) => eventStatusLabelFor(event),
      // The status pill dropdown, for whoever may change it by hand
      // (Admin or the event's salesperson, as on the event page). An event
      // its lead canceled shows the pill only: the lead brings it back.
      cell: ({ row }) => {
        const event = row.original;
        const canceledByLead = event.status === "canceled" && !event.internal && Boolean(event.leadId);
        const control = actor && mayOverrideStatus(actor, event) && !canceledByLead
          ? <StatusSelect label={`Status for ${event.title}`} value={event.status} includeEventStages
            internal={Boolean(event.internal)}
            options={statusOptionsFor(event)}
            onChange={async (value) => {
              const status = eventStatusSchema.parse(value);
              // An internal event's Canceled asks to confirm first.
              const reason = await askStatusReason(event, status);
              if (reason === null) return;
              setStatusError("");
              await moves.moveEvent(event, status, async (answers) => {
                await eventsApi.setStatus(event.id, { status, reason, ...answers });
                onSaved?.();
              });
            }} />
          : <StatusPill status={event.status} internal={Boolean(event.internal)} />;
        return withBalanceDue(event, control);
      },
    },
    archiveColumn,
  ];
  // Every salesperson, named by the response (the owners list
  // names someone an older row only has by id).
  const salespeopleOf = (event: FlowEvent) => event.salespeople
    ?? (event.assignedSalespersonId ? owners.filter((person) => person.id === event.assignedSalespersonId) : []);
  const ownerName = (event: FlowEvent) => salespeopleText(salespeopleOf(event)) || "—";
  // Each salesperson's bubble opens their staff page.
  const ownerBubble = (event: FlowEvent) => <SalespeopleNames people={salespeopleOf(event)} oneLine empty="—" />;
  // Events › Calendar's upcoming events: read-only (edits happen on
  // the event page), Status as the calendar's plain status, then Date & Time,
  // Event Type, the event, client, Address, guests and owner.
  const calendarStatus = (event: FlowEvent) => calendarStatusGroup(event.status);
  const columns: ColumnDef<FlowEvent, unknown>[] = variant === "list" ? listColumns : [
    {
      id: "status",
      header: "Status",
      accessorFn: (event) => {
        if (event.internal && isInternalStatus(event.status)) return internalStatusLabels[event.status];
        const group = calendarStatus(event);
        return group ? calendarStatusGroupLabels[group] : "";
      },
      cell: ({ row }) => {
        const group = calendarStatus(row.original);
        // An internal event reads Scheduled, Done or Canceled.
        if (row.original.internal && isInternalStatus(row.original.status) && group)
          return <span className={`status-pill status-pill--calendar-${group}`}>
            <LabelT id="labels.internal-status" value={row.original.status}>{internalStatusLabels[row.original.status]}</LabelT>
          </span>;
        const pill = group ? <span className={`status-pill status-pill--calendar-${group}`}>
          <LabelT id="labels.calendar-status" value={group}>{calendarStatusGroupLabels[group]}</LabelT>
        </span> : null;
        return withBalanceDue(row.original, pill);
      },
    },
    {
      id: "when",
      header: "Date & Time",
      accessorFn: (event) => event.startsAt,
      cell: ({ row }) => {
        const parts = calendarWhenParts({ start: `${row.original.date}T${row.original.startTime}` });
        return <DateTimeCell date={parts.date} time={parts.time} />;
      },
      meta: { csv: (row) => calendarWhen({ start: `${row.date}T${row.startTime}` }) },
    },
    { id: "eventType", header: "Event Type", accessorFn: (event) => event.eventType || "—", meta: { field: { source: "events", key: "eventType" } } },
    // The event, its client, venue and salesperson are record bubbles;
    // a click elsewhere on the row still opens the event.
    { accessorKey: "title", header: "Event", cell: ({ row }) => eventBubble(row.original) },
    { id: "client", header: "Client", accessorFn: (event) => event.client?.name ?? "—", cell: ({ row }) => clientBubble(row.original),
      meta: { field: { source: "events", key: "client" } } },
    // Venue only, its bubble or the address when there is
    // no venue; the address shows on hover.
    { id: "venue", header: "Venue", accessorFn: (event) => event.venue?.name || event.address || "—",
      cell: ({ row }) => <span className="calendar-venue" title={row.original.address || undefined}>
        {row.original.venue ? venueBubble(row.original) : row.original.address || "—"}
      </span>,
      meta: { field: { source: "events", key: "venue" } } },
    // Guests keeps its width so the number is never cut.
    { id: "guests", header: "Guests", accessorFn: (event) => event.guestCount ?? "", meta: { field: { source: "events", key: "guestCount" }, width: 80, numeric: true } },
    { id: "owner", header: "Owner", accessorFn: ownerName, cell: ({ row }) => ownerBubble(row.original), meta: { field: { source: "events", key: "assignedSalespersonId" } } },
    archiveColumn,
  ];
  return (
    <>
    {statusError && <p role="alert" className="table-edit-error">{statusError}</p>}
    {moves.dialog}
    <DataTable copyKey="events.event-table"
      data={events}
      columns={columns}
      /* The calendar's rows are links to the event page (a new tab on
         Ctrl or middle-click); the events list keeps its Ctrl-click selection. */
      {...(variant === "calendar"
        ? { rowHref: (event: FlowEvent) => `/events/${event.id}` }
        : { onRow: (event: FlowEvent) => navigate(`/events/${event.id}`) })}
      label={<T id="events.event-table.events">events</T>}
      exportName={exportName}
      exportAll={exportAll}
      selection={selection}
      paging={paging}
      loading={loading}
      allRows={allRows}
      search={search}
    />
    </>
  );
}

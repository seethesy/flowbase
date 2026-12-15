import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ImageOff, Plus } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, DataTable, EmptyState, ErrorText, FilterBar, LoadingSkeleton, RecordBubble } from "../../components/shared";
import { DateFilter, MultiFilter, optionsOf, useFilterSet } from "../../components/filter-row";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { StatusPill } from "../../components/ui/status-pill";
import { marketingApi } from "../../services/marketing";
import { EventForm } from "../events/event-form";
import { date as dateLabel, time as timeLabel } from "../events/event-format";
import {
  eventStatusLabelFor,
  eventStatusLabels,
  eventStatuses,
  internalStatusLabels,
  isInternalStatus,
  type EventStatus,
} from "../../../shared/core-records";
import type { MarketingEventRow } from "../../../shared/marketing-events";
import "./marketing-lists.css";

// Marketing › Events (FLOW-790, Art's Q2/Q10 A): the events flagged "Show on
// Marketing › Events" (movie nights, pop-ups, open houses), upcoming first,
// each with its poster, menu, schedule and Canva designs. New event opens the
// shared form with Internal and the Marketing flag on; an event is a plain
// event, so its page, menu and timeline are the usual ones.

// A stored status with the internal word beside it where the two differ.
const statusLabels: Record<EventStatus, string> = Object.fromEntries(
  eventStatuses.map((status) => [status, isInternalStatus(status) ? `${eventStatusLabels[status]} · ${internalStatusLabels[status]}` : eventStatusLabels[status]]),
) as Record<EventStatus, string>;
const internalChoices = [
  { value: "shown", label: "Internal: shown" },
  { value: "hidden", label: "Internal: hidden" },
  { value: "only", label: "Internal only" },
] as const;
type InternalChoice = (typeof internalChoices)[number]["value"];

export function MarketingEventsTable() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const [past, setPast] = useState(false);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [internal, setInternal] = useState<InternalChoice>("shown");
  const [create, setCreate] = useState(false);
  const filters = useFilterSet({
    past: [past, setPast, false],
    statuses: [statuses, setStatuses, []],
    from: [from, setFrom, ""],
    to: [to, setTo, ""],
    internal: [internal, setInternal, "shown"],
  });
  const events = useResource(
    ["marketing", "events", past, statuses, from, to, internal],
    async () => (await marketingApi.events({ past, statuses: statuses as EventStatus[], from: from || undefined, to: to || undefined, internal })).rows,
    { keepPrevious: true },
  );
  const rows = events.data ?? [];
  const columns: ColumnDef<MarketingEventRow, unknown>[] = [
    {
      id: "poster",
      header: "Poster",
      accessorFn: (row) => row.poster?.fileName ?? "",
      enableSorting: false,
      cell: ({ row }) => <PosterThumb row={row.original} />,
    },
    {
      accessorKey: "title",
      header: "Event",
      cell: ({ row }) => <RecordBubble kind="event" id={row.original.id}>{row.original.title}</RecordBubble>,
    },
    { id: "date", header: "Date", accessorFn: (row) => row.date, cell: ({ row }) => dateLabel(row.original.date), meta: { csv: (row) => row.date } },
    { id: "time", header: "Time", accessorFn: timeRange },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => eventStatusLabelFor(row),
      cell: ({ row }) => <StatusPill status={row.original.status} internal={row.original.internal} />,
    },
    {
      id: "venue",
      header: "Venue",
      accessorFn: (row) => row.venue?.name ?? row.address ?? "",
      cell: ({ row }) => row.original.venue
        ? <RecordBubble kind="venue" id={row.original.venue.id}>{row.original.venue.name}</RecordBubble>
        : row.original.address || "—",
    },
    { id: "guests", header: "Guests", accessorFn: (row) => row.guestCount ?? "", cell: ({ row }) => row.original.guestCount ?? "—" },
    {
      id: "menu",
      header: "Menu",
      accessorFn: (row) => (row.menuDishes === null ? "" : `${row.menuDishes} dishes`),
      cell: ({ row }) => row.original.menuDishes === null
        ? <Link className="marketing-list__link" to={`/kitchen/events/${row.original.id}`}><T id="marketing-events.menu.add">Add menu</T></Link>
        : <Link className="marketing-list__link" to={`/kitchen/events/${row.original.id}`}>
            <T id="marketing-events.menu.dishes" values={{ count: row.original.menuDishes }}>{"{count} dishes"}</T>
          </Link>,
    },
    {
      id: "schedule",
      header: "Schedule",
      accessorFn: (row) => row.scheduleCount,
      cell: ({ row }) => (
        <Link className="marketing-list__link" to={`/events/${row.original.id}/operations?tab=timeline`}>
          {row.original.scheduleCount
            ? <T id="marketing-events.schedule.entries" values={{ count: row.original.scheduleCount }}>{"{count} entries"}</T>
            : <T id="marketing-events.schedule.add">Add schedule</T>}
        </Link>
      ),
    },
    { id: "designs", header: "Canva designs", accessorFn: (row) => row.designCount, cell: ({ row }) => row.original.designCount || "—" },
  ];
  return (
    <>
      <FilterBar table="marketing.events-table" state={filters}
        actions={can("events.write") && (
          <Button onClick={() => setCreate(true)}><Plus aria-hidden size={16} /> <T id="marketing-events.new-event">New event</T></Button>
        )}>
        <MultiFilter label="Status" options={optionsOf(statusLabels, eventStatuses)} value={statuses} onChange={setStatuses} />
        <DateFilter label={<T id="marketing-events.from">From</T>} aria-label="From" value={from} onChange={(event) => setFrom(event.target.value)} />
        <DateFilter label={<T id="marketing-events.to">To</T>} aria-label="To" value={to} onChange={(event) => setTo(event.target.value)} />
        <Dropdown aria-label="Internal events" variant="pill" value={internal}
          options={internalChoices.map((choice) => ({ value: choice.value, label: choice.label }))}
          onValueChange={(value) => setInternal(value as InternalChoice)} />
        <label className="checkbox-filter">
          <RoundCheck checked={past} onChange={(event) => setPast(event.target.checked)} />
          <T id="marketing-events.show-past">Show past events</T>
        </label>
        <span className="result-count"><T id="marketing-events.count" values={{ count: rows.length }}>{"{count} events"}</T></span>
      </FilterBar>
      {events.error ? <ErrorText message={events.error} />
        : !events.data ? <LoadingSkeleton />
        : (
          <DataTable copyKey="marketing.events-table" data={rows} columns={columns}
            rowHref={(row) => `/events/${row.id}`}
            label={<T id="marketing-events.label">marketing events</T>}
            exportName="marketing-events"
            empty={<EmptyState
              title={<T id="marketing-events.empty">No marketing events yet</T>}
              description={<T id="marketing-events.empty-hint">Turn on "Show on Marketing › Events" when you create or edit an event, and it is listed here.</T>} />} />
        )}
      {create && (
        <EventForm initial={{ internal: true, marketing: true }} onClose={() => setCreate(false)}
          onSaved={(event) => { events.reload(); navigate(`/events/${event.id}`); }} />
      )}
    </>
  );
}

// "7:00 PM – 11:00 PM", or the start alone.
export const timeRange = (row: Pick<MarketingEventRow, "startTime" | "endTime">) =>
  `${timeLabel(row.startTime)}${row.endTime ? ` – ${timeLabel(row.endTime)}` : ""}`;

// The poster's thumbnail, the file's name for a PDF, or a dash.
export function PosterThumb({ row }: { row: MarketingEventRow }) {
  const alt = useCopy("marketing-events.poster.alt", "Poster");
  if (!row.poster) return <span className="marketing-poster marketing-poster--none" aria-label="No poster"><ImageOff aria-hidden size={16} /></span>;
  if (row.poster.kind === "photo" && row.poster.url) return <img className="marketing-poster" src={row.poster.url} alt={`${alt}: ${row.poster.fileName}`} />;
  return <span className="marketing-poster marketing-poster--file" title={row.poster.fileName}>{row.poster.fileName}</span>;
}

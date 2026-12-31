import { FilterItem } from "../../app/live-edit/layout-row";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { CalendarDays, FileText, ImageOff, Plus } from "lucide-react";
import type { ColumnDef } from "../../components/shared/table-features";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { LoadMore, useWholeList } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { Button, DataTable, ErrorText, Facts, FilterBar, RecordBubble, SearchInput, type CardShows } from "../../components/shared";
import { useFilterSet } from "../../components/filter-row";
import { StatusPill } from "../../components/ui/status-pill";
import { marketingApi } from "../../services/marketing";
import { EventForm } from "../events/event-form";
import { date as dateLabel, time as timeLabel } from "../events/event-format";
import { eventStatusLabels, internalEventType } from "../../../shared/core-records";
import { marketingEventMatches, marketingEventsInOrder, posterLinksEnd, type MarketingEventRow } from "../../../shared/marketing-events";
import { counted } from "../../../shared/plural";
import "./marketing-lists.css";

// Marketing › Events: the events flagged "Show on
// Marketing › Events" (movie nights, pop-ups, open houses), each with its
// poster, menu, schedule and Canva designs. Upcoming events come first,
// soonest first, then past ones, the most recent first, in the muted text
// colour; archived events aren't listed. Above the table, one row: a search
// box and New event. New event opens the shared form with Internal and the
// Marketing flag on; an event is a plain event, so its page, menu and
// timeline are the usual ones.

// Every event from today on, the soonest first.
export const useComingEvents = () =>
  useResource(["marketing", "events", "coming"], async () => (await marketingApi.comingEvents()).rows, { expiresAt: posterLinksEnd });

export function MarketingEventsTable() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [create, setCreate] = useState(false);
  const filters = useFilterSet({ search: [search, setSearch, ""] });
  const searchPlaceholder = useCopy("marketing-events.search.placeholder", "Search events, venues or menus");
  // The table waits for the coming events and the first past ones. Later past ones
  // join at the end.
  const coming = useComingEvents();
  const past = useWholeList(["marketing", "events", "past"], marketingApi.pastEvents, { expiresAt: posterLinksEnd });
  const events = coming.data && past.data && marketingEventsInOrder(coming.data, past.data);
  const comingIds = new Set(coming.data?.map((row) => row.id));
  const error = coming.error ?? past.error;
  const rows = (events ?? []).filter((row) => marketingEventMatches(row, search));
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
      // The Event column takes the card's spare width; a long name
      // ends in "…" rather than widening the table.
      cell: ({ row }) => <RecordBubble kind="event" id={row.original.id} oneLine>{row.original.title}</RecordBubble>,
      meta: { grow: true },
    },
    { id: "date", header: "Date", accessorFn: (row) => row.date, cell: ({ row }) => dateLabel(row.original.date), meta: { csv: (row) => row.date } },
    { id: "time", header: "Time", accessorFn: timeRange },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => eventStatusLabels[row.status],
      cell: ({ row }) => <StatusPill status={row.original.status} />,
    },
    {
      id: "venue",
      header: "Venue",
      accessorFn: (row) => row.venue?.name ?? row.address ?? "",
      cell: ({ row }) => <VenueText row={row.original} />,
    },
    { id: "guests", header: "Guests", accessorFn: (row) => row.guestCount ?? "", cell: ({ row }) => row.original.guestCount ?? "—" },
    {
      id: "menu",
      header: "Menu",
      accessorFn: (row) => (row.menuDishes === null ? "" : counted(row.menuDishes, "dish", "dishes")),
      cell: ({ row }) => row.original.menuDishes === null
        ? <Link className="marketing-list__link" to={`/kitchen/events/${row.original.id}`}><T id="marketing-events.menu.add">Add Menu</T></Link>
        : <Link className="marketing-list__link" to={`/kitchen/events/${row.original.id}`}>
            <Plural id="marketing-events.menu.dishes" count={row.original.menuDishes} one="{count} dish" other="{count} dishes" />
          </Link>,
    },
    {
      id: "schedule",
      header: "Schedule",
      accessorFn: (row) => row.scheduleCount,
      cell: ({ row }) => (
        <Link className="marketing-list__link" to={`/events/${row.original.id}/operations?tab=timeline`}>
          {row.original.scheduleCount
            ? <Plural id="marketing-events.schedule.entries" count={row.original.scheduleCount} one="{count} entry" other="{count} entries" />
            : <T id="marketing-events.schedule.add">Add Schedule</T>}
        </Link>
      ),
    },
    // Not shown by default; an Admin adds it in the table's Columns,
    // and a saved column set with it keeps it.
    { id: "designs", header: "Canva Designs", accessorFn: (row) => row.designCount, cell: ({ row }) => row.original.designCount || "—", meta: { defaultHidden: true } },
  ];
  return (
    <>
      <FilterBar table="marketing.events-table" state={filters} views={false}
        actions={can("events.write") && (
          <Button onClick={() => setCreate(true)}><Plus aria-hidden size={16} /> <T id="marketing-events.new-event">New Event</T></Button>
        )}>
        <FilterItem id="search" name="Search">
          <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="marketing-events.search.placeholder" />
        </FilterItem>
      </FilterBar>
      <ErrorText message={error} />
      {(events || !error) && (
        <DataTable loading={!events} paging={{ ...past, listKey: `${past.listKey}|${search}` }} refreshing={coming.refreshing || past.refreshing}
          search={false} copyKey="marketing.events-table" data={rows} columns={columns}
          rowHref={(row) => `/events/${row.id}`}
          rowClassName={(row) => (comingIds.has(row.id) ? undefined : "marketing-events__past")}
          phoneCard={(row, shows) => <EventCard row={row} shows={shows} />}
          label={<T id="marketing-events.label">marketing events</T>} labelOne={<T id="marketing-events.label-one">marketing event</T>}
          empty={{ title: <T id="marketing-events.empty">No marketing events yet.</T>, icon: CalendarDays }} />
      )}
      {past.failed && <LoadMore list={past} />}
      {create && (
        <EventForm initial={{ eventType: internalEventType, marketing: true }} onClose={() => setCreate(false)}
          onSaved={(event) => { coming.reload(); past.reload(); navigate(`/events/${event.id}`); }} />
      )}
    </>
  );
}

// The venue's bubble, else the address, cut to one line; a dash with neither.
function VenueText({ row }: { row: MarketingEventRow }) {
  if (row.venue) return <span className="marketing-events__venue"><RecordBubble kind="venue" id={row.venue.id} oneLine>{row.venue.name}</RecordBubble></span>;
  return row.address ? <span className="marketing-events__venue" title={row.address}>{row.address}</span> : <>—</>;
}

// An event as a phone card: the poster on the left, the name with the
// status at the top right, its date and time on one line, then the venue and
// guests. The status shares the name's line, so the date and time have the
// card's full width. A tap anywhere opens the event, as the row does.
function EventCard({ row, shows }: { row: MarketingEventRow; shows: CardShows }) {
  const venue = shows("venue") && (row.venue?.name ?? row.address);
  const guests = shows("guests") ? row.guestCount : null;
  return (
    <>
      {shows("poster") && <PosterThumb row={row} />}
      <span className="phone-card-main">
        <span className="marketing-events__card-head">
          <RecordBubble kind="event" id={row.id} oneLine>{row.title}</RecordBubble>
          {shows("status") && <StatusPill status={row.status} />}
        </span>
        <Facts className="phone-card-meta">{shows("date") && dateLabel(row.date)}{shows("time") && timeRange(row)}</Facts>
        <Facts className="phone-card-meta">
          {venue && <span className="marketing-events__card-venue">{venue}</span>}
          {guests !== null && <Plural id="marketing-events.card.guests" count={guests} one="{count} guest" other="{count} guests" />}
        </Facts>
      </span>
    </>
  );
}

// "7:00 PM – 11:00 PM", or the start alone.
export const timeRange = (row: Pick<MarketingEventRow, "startTime" | "endTime">) =>
  `${timeLabel(row.startTime)}${row.endTime ? ` – ${timeLabel(row.endTime)}` : ""}`;

// The poster's 40px thumbnail; a file icon for a PDF (its name on hover), or
// a crossed-out picture with no poster.
export function PosterThumb({ row }: { row: MarketingEventRow }) {
  const alt = useCopy("marketing-events.poster.alt", "Poster");
  if (!row.poster) return <span className="marketing-poster marketing-poster--none" aria-label="No poster"><ImageOff aria-hidden size={16} /></span>;
  if (row.poster.kind === "photo" && row.poster.url) return <img className="marketing-poster" src={row.poster.url} alt={`${alt}: ${row.poster.fileName}`} />;
  return (
    <span className="marketing-poster marketing-poster--none" role="img" aria-label={`${alt}: ${row.poster.fileName}`} title={row.poster.fileName}>
      <FileText aria-hidden size={16} />
    </span>
  );
}

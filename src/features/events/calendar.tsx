import { useMemo, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import {
  calendarListStatusesFor,
  calendarStatusGroup,
  calendarGroupStatuses,
  matchesCalendarFilter,
  type CalendarFilter,
} from "../../../shared/calendar";
import { addLocalDays } from "../../../shared/time";
import { startCase } from "../../../shared/start-case";
import { utcToBusinessTime } from "../../../shared/time";
import { calendarApi, eventsApi } from "../../services/core";
import { googleCalendarApi } from "../../services/google-calendar";
import type { GoogleEvent } from "../../../shared/google-calendar";
import { GoogleReconnectNotice } from "./google-reconnect-notice";
import { leadsApi } from "../../services/leads";
import { useResource } from "../../app/useResource";
import { queryClient } from "../../app/queryClient";
import { usePagedList, usePagedSearch } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { Button, ErrorText, Section, RecordBubble } from "../../components/shared";
import type { CodeColumns } from "../../app/live-edit/layout-state";
import { LineTable } from "../../components/shared/line-table";
import { rowLinkProps } from "../../components/shared/row-link";
import { T, Plural, useCopy } from "../../app/copy";
import { EventStatusName } from "../../components/ui/status-pill";
import { calendarRange, calendarWhenParts, toCalendarEntries } from "./calendar-entries";
import { calendarViewOf } from "./calendar-days";
import { weekRange, type WeekRange } from "./calendar-week";
import { EventTable } from "./event-list";
import { EventsHeading } from "./events-heading";
import { NewEventButton } from "./new-event";
import { LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";
import { useCalendarFilters } from "./calendar-filters";
import { CalendarGrid } from "./calendar-grid";
import "./calendar.css";

// The Events screen's Overview tab (ADR-19). It shows Pending, Confirmed
// and Finished events (the API leaves out Canceled ones unless the status
// filter asks for them). Booked events (Confirmed, Finished) are filled
// chips in the status color; Pending ones are a colored dot before the time
// and name. Month,
// Week and Day on FullCalendar's free day and time grids; Schedule lists the
// month's entries by day. Below the calendar,
// the events table lists the events in the range it shows, with inline edits
// and selection. The API sends New York wall-clock times
// and the calendar runs in UTC, so they draw unchanged in any browser time zone.
//
// Filters (status, event type, owner and layers, each a
// searchable multi-select; OR within a filter, AND across), the view and the
// date are kept in the address, so a reload or a shared link keeps them. With
// no filter in the address the Admin's default for the viewer's role applies,
// else the built-in one (there are no personal saved views). The events
// table follows the same filters. Clicking an event, on the calendar or in the
// table, opens its page (Ctrl or middle-click a new tab). Hovering
// or tabbing to an entry shows its full name and time. The month
// grid shows only the weeks holding a day of the month, in 4:3 day
// cells. This week and Next week are two cards side by side above
// the events table, listing the next 0–7 and 8–14 days.
//
// The filters are in calendar-filters.tsx, the calendar in calendar-grid.tsx.

// The viewer's own Google events, outlined in blue. Clicking one
// opens it in Google Calendar.
function toGoogleEntries(events: GoogleEvent[]) {
  return events.map((event) => ({
    id: `google:${event.id}`,
    title: event.title,
    start: event.start,
    end: event.end ?? undefined,
    allDay: event.allDay,
    className: "calendar-layer calendar-google",
    extendedProps: { href: event.htmlLink, layer: "google" },
  }));
}

export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const { actor, can } = usePermissions();
  const userId = actor?.userId ?? "";
  const today = utcToBusinessTime(new Date()).date;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : today;
  const view = calendarViewOf(params.get("view"));
  // Previous, Next and the toolbar's labels move Schedule by month.
  const step = view === "schedule" ? "month" : view;
  const range = calendarRange(view, date);
  // Filters, view and date are written into the address.
  const set = (changes: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  const grid = range.fetch;
  const calendar = useResource(["calendar", grid.from, grid.to], () => calendarApi.get(grid.from, grid.to), {
    keepPrevious: true,
  });
  // Owners: whoever may hold an event (when the viewer may list them), and the
  // owners of the events in view.
  const people = useResource(["lead-owners"], leadsApi.owners, { enabled: can("leads.read"), reference: true });
  const owners = useMemo(() => {
    const byId = new Map((people.data ?? []).map((person) => [person.id, person.name]));
    // Every salesperson of each event (the single fields are the lead one).
    for (const event of calendar.data?.events ?? []) {
      for (const person of event.salespeople ?? []) if (!byId.has(person.id)) byId.set(person.id, person.name);
      if (event.salespersonId && event.salespersonName && !byId.has(event.salespersonId))
        byId.set(event.salespersonId, event.salespersonName);
    }
    return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [people.data, calendar.data]);
  const events = calendar.data?.events ?? [];
  const { filter, layers, googleShown, bar } = useCalendarFilters({ params, set, events, owners, userId });
  // The Owner filter matches any of an event's salespeople.
  const shown = events.filter((event) => matchesCalendarFilter({ ...event, salespersonIds: event.salespeople?.map((person) => person.id) }, filter, userId));
  const googleEvents = useResource(
    ["google-calendar", "events", grid.from, grid.to],
    () => googleCalendarApi.events(grid.from, grid.to),
    { enabled: googleShown, keepPrevious: true },
  );
  const entries = [
    ...(calendar.data ? toCalendarEntries({ ...calendar.data, events: shown }, layers) : []),
    ...(googleShown && googleEvents.data ? toGoogleEntries(googleEvents.data.events) : []),
  ];

  return (
    <>
      <EventsHeading tab="overview"><LayoutItem id="events-screen.calendar.new-event" name="New Event"><NewEventButton /></LayoutItem></EventsHeading>
      <PageGrid pageKey="calendar.page" columns={pageColumns}>
      {/* the filters and layers head the Calendar
          organizer, above the month toolbar; the Admin's role defaults sit on
          the right of its filter row. */}
      <Block id="calendar" name="Calendar" h={30}>
      {bar}
      <GoogleReconnectNotice />
      {googleShown && googleEvents.error && <ErrorText message={googleEvents.error} />}
      <div className="calendar-toolbar">
        {/* the date controls and the view switch swap sides in live edit. */}
        <LayoutRow rowKey="calendar.toolbar">
        <LayoutItem id="calendar.toolbar.nav" name="Date Navigation">
        <div className="calendar-toolbar-nav">
          <Button variant="outline" size="icon" aria-label={`Previous ${startCase(step)}`} onClick={() => set({ date: range.previous, day: "" })}>‹</Button>
          <Button variant="outline" onClick={() => set({ date: "", day: "" })}><T id="calendar.calendar-page.today">Today</T></Button>
          <Button variant="outline" size="icon" aria-label={`Next ${startCase(step)}`} onClick={() => set({ date: range.next, day: "" })}>›</Button>
          <h2>{range.title}</h2>
        </div>
        </LayoutItem>
        <LayoutItem id="calendar.toolbar.view-switch" name="Month/Week/Day">
        <div className="calendar-view-switch" role="group" aria-label="View" data-joined="">
          <LayoutRow rowKey="calendar.view-switch">
          <button type="button" aria-pressed={view === "month"} onClick={() => set({ view: "" })}>
            <T id="calendar.calendar-page.month">Month</T>
          </button>
          <button type="button" aria-pressed={view === "week"} onClick={() => set({ view: "week" })}>
            <T id="calendar.calendar-page.week">Week</T>
          </button>
          <button type="button" aria-pressed={view === "day"} onClick={() => set({ view: "day" })}>
            <T id="calendar.calendar-page.day">Day</T>
          </button>
          <button type="button" aria-pressed={view === "schedule"} onClick={() => set({ view: "schedule" })}>
            <T id="calendar.calendar-page.schedule">Schedule</T>
          </button>
          </LayoutRow>
        </div>
        </LayoutItem>
        </LayoutRow>
      </div>
      <ErrorText message={calendar.error} />
      <CalendarGrid view={view} date={date} today={today} range={range} dayParam={params.get("day")} data={calendar.data} entries={entries} set={set} />
      </Block>
      <Block id="this-week" name="This Week" h={10}>
        <WeekCard which="this-week" today={today} filter={filter} userId={userId} />
      </Block>
      <Block id="next-week" name="Next Week" h={10}>
        <WeekCard which="next-week" today={today} filter={filter} userId={userId} />
      </Block>
      <Block id="events" name="Events" h={20}>
      <CalendarList
        from={range.table.from}
        to={range.table.to}
        filter={filter}
        userId={userId}
        owners={owners}
      />
      </Block>
      </PageGrid>
    </>
  );
}

// The calendar full width, This week and Next week side by side in one row,
// then the events table.
const pageColumns: CodeColumns = { above: ["calendar"], columns: [["this-week"], ["next-week"]], below: ["events"] };

// This week or Next week: a card with its date range, its count
// and a Day, Time, Event, Status, Guests table of the calendar's events in it,
// following the calendar's filters. A row opens the event's page.
const weekTitles: Record<WeekRange, ReactNode> = {
  "this-week": <T id="calendar.week-card.this-week">This Week</T>,
  "next-week": <T id="calendar.week-card.next-week">Next Week</T>,
};
function WeekCard({ which, today, filter, userId }: { which: WeekRange; today: string; filter: CalendarFilter; userId: string }) {
  const navigate = useNavigate();
  const guests = useCopy("calendar.week-card.guests", "Guests");
  // Both cards read the same two weeks, fetched once.
  const to = addLocalDays(today, 14);
  const weeks = useResource(["calendar", today, to], () => calendarApi.get(today, to), { keepPrevious: true });
  const { from, to: until } = weekRange(which, today);
  const rows = (weeks.data?.events ?? [])
    .filter((event) => event.start.slice(0, 10) >= from && event.start.slice(0, 10) <= until)
    .filter((event) => matchesCalendarFilter(event, filter, userId))
    .sort((a, b) => a.start.localeCompare(b.start));
  return (
    <div className="calendar-week-card" data-testid={`calendar-${which}`}>
      <Section
        title={weekTitles[which]}
        action={
          <span className="calendar-week-meta muted">
            <T id="calendar.week-card.range" values={{ from: calendarWhenParts({ start: from }).date, to: calendarWhenParts({ start: until }).date }}>{"{from} – {to}"}</T>
            {" · "}
            <Plural id="calendar.week-card.count" count={rows.length} one="{count} event" other="{count} events" />
          </span>
        }
      >
        <ErrorText message={weeks.error} />
        {weeks.data && !rows.length ? (
          <p className="muted"><T id="calendar.week-card.none">No events.</T></p>
        ) : (
          <div className="table-scroll">
            <LineTable className="calendar-week-table">
              <thead>
                <tr>
                  <th><T id="calendar.week-card.day">Day</T></th>
                  <th><T id="calendar.week-card.time">Time</T></th>
                  <th><T id="calendar.week-card.event">Event</T></th>
                  <th><T id="calendar.week-card.status">Status</T></th>
                  <th><T id="calendar.week-card.guests">Guests</T></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((event) => {
                  const path = `/events/${event.id}`;
                  const when = calendarWhenParts(event);
                  const group = calendarStatusGroup(event.status);
                  return (
                    <tr key={event.id} className="table-row-openable" tabIndex={0} {...rowLinkProps(path, () => navigate(path))}>
                      <td>{when.date}</td>
                      <td>{when.time}</td>
                      <td data-line="name"><RecordBubble kind="event" id={event.id} to={path}>{event.title}</RecordBubble></td>
                      <td>
                        {group && (
                          <span className={`status-pill status-pill--calendar-${group}`}>
                            <EventStatusName status={calendarGroupStatuses[group][0]} />
                          </span>
                        )}
                      </td>
                      <td data-label={guests} data-line={event.guestCount == null ? "none" : undefined}>{event.guestCount ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </LineTable>
          </div>
        )}
      </Section>
    </div>
  );
}

// The events table below the calendar: the events in the range the
// calendar shows, as the old List view had them, in a fixed-height scroll with
// a sticky header. It follows the calendar's filters. A row opens the event's
// page.
function CalendarList({
  from,
  to,
  filter,
  userId,
  owners,
}: {
  from: string;
  to: string;
  filter: CalendarFilter;
  userId: string;
  owners: { id: string; name: string }[];
}) {
  // The ticked statuses, or Pending, Confirmed and Finished with none
  // ticked: a Canceled event is listed only when the filter names Canceled.
  const statuses = calendarListStatusesFor(filter.status);
  // The Search box searches every event in the range on the server.
  const { search, term } = usePagedSearch();
  const list = usePagedList(["events", "calendar-list", from, to, statuses.join(","), term], (cursor) =>
    eventsApi.list({ from, to, statuses, heading: "events", search: term }, cursor),
  );
  const rows = (list.data ?? []).filter((event) =>
    matchesCalendarFilter(
      {
        status: event.status,
        eventType: event.eventType,
        salespersonId: event.assignedSalespersonId,
        salespersonIds: event.salespeople?.map((person) => person.id),
      },
      filter,
      userId,
    ),
  );
  // The status is changed here, everything else on the event's page, which a
  // row opens.
  return (
    <div className="calendar-events-table">
      <EventTable
        variant="calendar"
        events={rows}
        error={list.error}
        owners={owners}
        exportName="events"
        paging={list}
        search={search}
        listed={statuses}
        // The month above and the week cards show the changed status too.
        onSaved={() => {
          list.reload();
          void queryClient.invalidateQueries({ queryKey: ["calendar"] });
        }}
      />
    </div>
  );
}

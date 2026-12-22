import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import type { EventClickArg, EventContentArg } from "@fullcalendar/core";
import {
  CALENDAR_ME,
  calendarFilterFromParams,
  calendarFilterToParams,
  calendarListStatusesFor,
  calendarInternalChoices,
  calendarInternalLabels,
  calendarLayerLabels,
  calendarLayerPermissions,
  calendarLayers,
  calendarStatusGroup,
  calendarStatusGroupLabels,
  calendarStatusGroups,
  emptyCalendarFilter,
  hasCalendarFilterParams,
  matchesCalendarFilter,
  type CalendarEvent,
  type CalendarFilter,
  type CalendarLayer,
} from "../../../shared/calendar";
import { roles, type Role } from "../../../shared/access";
import { addLocalDays } from "../../../shared/time";
import { utcToBusinessTime } from "../../../shared/time";
import { calendarApi, eventsApi } from "../../services/core";
import { roleLabel } from "../../services/users";
import { googleCalendarApi } from "../../services/google-calendar";
import type { GoogleEvent } from "../../../shared/google-calendar";
import { GoogleReconnectNotice } from "./google-reconnect-notice";
import { leadsApi } from "../../services/leads";
import { useResource } from "../../app/useResource";
import { usePagedList, usePagedSearch } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { Button, FilterBar, ErrorText, Section, RecordBubble } from "../../components/shared";
import type { CodeColumns } from "../../app/live-edit/layout-state";
import { openInNewTab, rowLinkProps } from "../../components/shared/row-link";
import { Dropdown } from "../../components/ui/Dropdown";
import { T, LabelT, Plural } from "../../app/copy";
import { calendarRange, calendarScrollTime, calendarWhenParts, toCalendarEntries, type CalendarView } from "./calendar-entries";
import { useMonthCells } from "./calendar-month";
import { CalendarDayPanel, CalendarSchedule } from "./calendar-day-panel";
import { DAY_CLOSED, calendarViewOf, dayOfTap, dayParamForTap, selectedCalendarDay } from "./calendar-days";
import { usePhone } from "../../components/shared/use-phone";
import { useEntryTooltip } from "./calendar-tooltip";
import { weekRange, type WeekRange } from "./calendar-week";
import { EventTable } from "./event-list";
import { InternalTag } from "./internal-event";
import { EventsHeading } from "./events-heading";
import { NewEventButton } from "./new-event";
import { FilterItem, LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";
import { filterCount, type FilterState } from "../../components/filter-row";
import "./calendar.css";

// The Events screen's Overview tab (ADR-19). It shows Pending, Preparation
// and Finished events (the API leaves out Canceled ones unless the status
// filter asks for them). Confirmed events (Preparation, Finished) are filled
// chips in the status color; Pending ones are a colored dot before the time
// and name. Month,
// Week and Day on FullCalendar's free day and time grids; Schedule lists the
// month's entries by day. Below the calendar,
// the events table lists the events in the range it shows, with inline edits
// and selection. The API sends New York wall-clock times
// and the calendar runs in UTC, so they draw unchanged in any browser time zone.
//
// Filters (status, event type, owner, staff, venue and layers, each a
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

// Schedule is the month's entries listed by day (CalendarSchedule),
// not a FullCalendar view.
const fullCalendarViews: Record<Exclude<CalendarView, "schedule">, string> = { month: "dayGridMonth", week: "timeGridWeek", day: "timeGridDay" };
const plugins = [dayGridPlugin, timeGridPlugin];
const eventTimeFormat = { hour: "numeric", minute: "2-digit", meridiem: "short" } as const;
const nowInNewYork = () => {
  const { date, time } = utcToBusinessTime(new Date());
  return `${date}T${time}:00`;
};
// The viewer's own Google events, outlined in blue. Clicking one
// opens it in Google Calendar.
function toGoogleEntries(events: GoogleEvent[]) {
  return events.map((event) => ({
    id: `google:${event.id}`,
    title: event.title,
    start: event.start,
    end: event.end ?? undefined,
    allDay: event.allDay,
    classNames: ["calendar-layer", "calendar-google"],
    extendedProps: { href: event.htmlLink, layer: "google" },
  }));
}

// An event chip: time and name, in the status color. A pending event
// has no fill and a dot in its status color first. Layer entries draw
// as FullCalendar does.
function renderEntry(arg: EventContentArg) {
  if (!arg.event.extendedProps.eventId) return true;
  return (
    <div className="calendar-chip">
      {arg.event.extendedProps.pending && <span className="calendar-dot" aria-hidden="true" />}
      {arg.timeText && <span className="fc-event-time">{arg.timeText}</span>}
      <span className="fc-event-title">{arg.event.title}</span>
      {arg.event.extendedProps.internal && <InternalTag />}
    </div>
  );
}

// A filter's options from the values in view, keeping the chosen ones (a saved
// view or a link may name one that isn't in this range).
// The month grid's class for its cells' look: chips, names on a
// phone, or dots.
const monthLooks = { chips: "", names: " calendar-month-names", dots: " calendar-month-small" } as const;

function filterOptions(values: { value: string; label: string }[], chosen: string[]) {
  const byValue = new Map(values.filter((option) => option.value).map((option) => [option.value, option.label]));
  for (const value of chosen) if (!byValue.has(value) && value !== CALENDAR_ME) byValue.set(value, value);
  return [...byValue].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { actor, can } = usePermissions();
  const userId = actor?.userId ?? "";
  const today = utcToBusinessTime(new Date()).date;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : today;
  const view = calendarViewOf(params.get("view"));
  // Previous, Next and the toolbar's labels move Schedule by month.
  const step = view === "schedule" ? "month" : view;
  const range = calendarRange(view, date);
  // On a phone's month grid a tap anywhere in a day cell selects the
  // day (kept as ?day=) and opens the day panel under the grid; the dots and
  // "+N" open nothing on their own. Changing month clears it.
  const phone = usePhone();
  const dayTaps = phone && view === "month";
  const selectedDay = selectedCalendarDay({ param: params.get("day"), date, today, grid: range.fetch });
  // Default views: with no filter in the address, the calendar shows
  // the Admin's default for the viewer's role, else the built-in one, without
  // writing it into the address. Changing any filter then writes
  // the whole set there, so the link reproduces what is shown.
  const views = useResource(["calendar-views"], calendarApi.views);
  const explicit = hasCalendarFilterParams(params);
  const filter = explicit ? calendarFilterFromParams(params) : (views.data?.view ?? emptyCalendarFilter());
  // Layers live in state, so a check shows at once; the address follows (a URL
  // update lands a moment later and would let the box flip back first).
  // Until the viewer picks some, the default view's layers show.
  const [pickedLayers, setLayers] = useState(() => (explicit ? new Set(calendarFilterFromParams(params).layers) : null));
  const defaultLayers = calendarLayers.filter((layer) => views.data?.view.layers.includes(layer));
  const layers = pickedLayers ?? new Set(defaultLayers);
  const current: CalendarFilter = { ...filter, layers: calendarLayers.filter((layer) => layers.has(layer)) };
  // My Google Calendar: on by default once connected; "?gcal=0"
  // keeps it off.
  const googleResult = params.get("google") ?? "";
  const [googleOn, setGoogleOn] = useState(() => googleResult === "connected" || params.get("gcal") !== "0");
  const google = useResource(["google-calendar"], googleCalendarApi.status);
  const googleConnected = Boolean(google.data?.connected && !google.data.needsReconnect);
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
  const setFilter = (key: Exclude<keyof CalendarFilter, "layers">, values: string[]) =>
    set({ ...calendarFilterToParams(current), [key]: values.join(",") });
  // Clear empties the filters (layers stay), written to the address
  // so the role's default view doesn't come back.
  const filterKeys = ["status", "type", "owner", "staff", "venue"] as const;
  // Internal events (shown by default) clears back to shown.
  const filters: FilterState = {
    value: { ...Object.fromEntries(filterKeys.map((key) => [key, filter[key]])), internal: filter.internal ?? "shown" },
    empty: { ...Object.fromEntries(filterKeys.map((key) => [key, []])), internal: "shown" },
    apply: (value) => set(calendarFilterToParams({
      ...current,
      ...Object.fromEntries(filterKeys.map((key) => [key, Array.isArray(value[key]) ? (value[key] as string[]) : []])),
      internal: value.internal === "hidden" ? "hidden" : "shown",
    } as CalendarFilter)),
    // Clear leaves the layers; off the bar they are the default view's.
    also: {
      value: { layers: current.layers, google: googleOn },
      empty: { layers: views.data ? defaultLayers : current.layers, google: true },
      apply: (value) => pickLayers(value.layers as CalendarLayer[], Boolean(value.google)),
    },
  };
  // The layers dropdown: the calendar layers, and My Google Calendar
  // when it is connected. Google keeps its own "?gcal=0" switch.
  const pickLayers = (next: CalendarLayer[], withGoogle: boolean) => {
    setLayers(new Set(next));
    const gcal: Record<string, string> = googleConnected || withGoogle !== googleOn ? { gcal: withGoogle ? "" : "0", google: "" } : {};
    setGoogleOn(withGoogle);
    set({ ...calendarFilterToParams({ ...current, layers: next }), ...gcal });
  };
  const chooseLayers = (chosen: string[]) =>
    pickLayers(calendarLayers.filter((layer) => chosen.includes(layer)), googleConnected ? chosen.includes("google") : googleOn);

  const [viewMessage, setViewMessage] = useState("");
  const [viewError, setViewError] = useState("");
  const saveView = async (save: () => Promise<unknown>, message: string) => {
    setViewError("");
    setViewMessage("");
    try {
      await save();
      views.reload();
      setViewMessage(message);
    } catch (cause) {
      setViewError((cause as Error).message);
    }
  };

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
  // The Owner filter matches any of an event's salespeople.
  const shown = events.filter((event) => matchesCalendarFilter({ ...event, salespersonIds: event.salespeople?.map((person) => person.id) }, filter, userId));
  const googleShown = googleOn && googleConnected;
  const googleEvents = useResource(
    ["google-calendar", "events", grid.from, grid.to],
    () => googleCalendarApi.events(grid.from, grid.to),
    { enabled: googleShown, keepPrevious: true },
  );
  const chosenLayers = [...calendarLayers.filter((layer) => layers.has(layer)), ...(googleShown ? ["google"] : [])];
  const entries = [
    ...(calendar.data ? toCalendarEntries({ ...calendar.data, events: shown }, layers) : []),
    ...(googleShown && googleEvents.data ? toGoogleEntries(googleEvents.data.events) : []),
  ];

  const meOption = { value: CALENDAR_ME, label: <T id="calendar.calendar-page.me">Me</T>, text: "Me" };
  const typeOptions = filterOptions(events.map((event) => ({ value: event.eventType, label: event.eventType })), filter.type);
  const venueOptions = filterOptions(
    events.map((event) => ({ value: event.venueId ?? "", label: event.venueName ?? "" })),
    filter.venue,
  );
  const staffOptions = filterOptions(
    (calendar.data?.staff ?? []).map((person) => ({ value: person.id, label: person.name })),
    filter.staff,
  );

  // The month grid's 4:3 day cells; Week keeps its taller cells.
  const cells = useMonthCells(view, phone);
  const tooltip = useEntryTooltip();

  // The calendar follows the address.
  const calendarRef = useRef<FullCalendar>(null);
  useEffect(() => {
    const api = calendarRef.current?.getApi();
    if (!api || view === "schedule") return;
    if (api.view.type !== fullCalendarViews[view]) api.changeView(fullCalendarViews[view], date);
    else api.gotoDate(date);
  }, [date, view]);
  // Week and Day open at the earliest event in range, else 8 AM.
  const scrollTime = calendarScrollTime(entries, range.table);
  // The time grid is 640px tall at most, and no taller than the window below
  // its top, so the hour it opens at is on screen without scrolling the page.
  const [gridHeight, setGridHeight] = useState(640);
  useLayoutEffect(() => {
    if (view === "month" || view === "schedule") return;
    const fit = () => {
      const panel = document.querySelector<HTMLElement>(".calendar-panel");
      if (!panel) return;
      const top = panel.getBoundingClientRect().top + window.scrollY;
      setGridHeight(Math.round(Math.min(640, Math.max(360, window.innerHeight - top - 16))));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [view]);
  useEffect(() => {
    if (view === "month" || view === "schedule") return;
    calendarRef.current?.getApi().scrollToTime(scrollTime);
    // FullCalendar may still be laying out the new view or entries: once it
    // has drawn, put the hour's slot at the top of the grid's own scroller.
    const frame = requestAnimationFrame(() => {
      const slot = document.querySelector<HTMLElement>(`.calendar-panel .fc-timegrid-slot-lane[data-time="${scrollTime}"]`);
      const scroller = slot?.closest<HTMLElement>(".fc-scroller");
      if (slot && scroller) scroller.scrollTop += slot.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    });
    return () => cancelAnimationFrame(frame);
  }, [date, view, scrollTime, calendar.data]);
  // An event opens its page (Ctrl/Cmd-click a new tab; a
  // middle-click follows the chip's own link).
  const open = (click: EventClickArg) => {
    click.jsEvent.preventDefault();
    const eventId = click.event.extendedProps.eventId as string | undefined;
    const href = click.event.extendedProps.href as string | null | undefined;
    if (eventId) {
      const path = `/events/${eventId}`;
      if (click.jsEvent.ctrlKey || click.jsEvent.metaKey) openInNewTab(path);
      else navigate(path);
    } else if (click.event.extendedProps.layer === "google") {
      if (href) window.open(href, "_blank", "noopener");
    } else navigate(String(click.event.extendedProps.path));
  };
  // The Admin's role defaults; there are no personal saved views.
  // They sit in a Saved views menu, one "Save as default for …" per role.
  const roleDefaults = views.data?.roles ?? null;
  const viewControls = roleDefaults && (
      <div className="calendar-views" data-testid="calendar-views">
        {(
          <Dropdown
            variant="filter"
            aria-label="Saved views"
            data-testid="calendar-role-default"
            value=""
            placeholder={<T id="calendar.calendar-page.saved-views">Saved views</T>}
            options={roles.map((role) => ({
              value: role,
              label: (
                <>
                  <T id="calendar.calendar-page.save-default-for" values={{ role: roleLabel(role) }}>{"Save as default for {role}"}</T>
                  {roleDefaults[role] && <small> <T id="calendar.calendar-page.role-has-default">(has a default)</T></small>}
                </>
              ),
              text: `Save as default for ${roleLabel(role)}`,
            }))}
            onValueChange={(role) => {
              if (!role) return;
              void saveView(() => calendarApi.saveRole(role as Role, current), `Saved as the default view for ${roleLabel(role)}.`);
            }}
          />
        )}
        {viewMessage && <span role="status" className="muted">{viewMessage}</span>}
        <ErrorText message={viewError} />
      </div>
  );

  return (
    <>
      <EventsHeading tab="overview"><LayoutItem id="events-screen.calendar.new-event" name="New event"><NewEventButton /></LayoutItem></EventsHeading>
      <PageGrid pageKey="calendar.page" columns={pageColumns}>
      {/* the filters and layers head the Calendar
          organizer, above the month toolbar; the Admin's role defaults sit on
          the right of its filter row. */}
      <Block id="calendar" name="Calendar" h={30}>
      <FilterBar table="events.event-table" actionsOf="calendar.page.calendar" state={filters} views={false} actions={viewControls}>
        <FilterItem id="status" name="Status">
          <Dropdown
            multiple
            checkboxes
            searchable
            variant="filter"
            aria-label="Status"
            data-testid="calendar-status"
            value={filter.status}
            className={filter.status.length ? "is-filtering" : undefined}
            summary={filterCount("Status", filter.status)}
            placeholder={<T id="calendar.calendar-page.all-statuses">All statuses</T>}
            options={calendarStatusGroups.map((value) => ({
              value,
              label: <LabelT id="labels.calendar-status" value={value}>{calendarStatusGroupLabels[value]}</LabelT>,
              text: calendarStatusGroupLabels[value],
            }))}
            onValueChange={(next) => setFilter("status", next)}
          />
        </FilterItem>
        <FilterItem id="type" name="Event type">
          <Dropdown
            multiple
            checkboxes
            searchable
            variant="filter"
            aria-label="Event type"
            data-testid="calendar-type"
            value={filter.type}
            className={filter.type.length ? "is-filtering" : undefined}
            summary={filterCount("Event type", filter.type)}
            placeholder={<T id="calendar.calendar-page.all-event-types">All event types</T>}
            options={typeOptions}
            onValueChange={(next) => setFilter("type", next)}
          />
        </FilterItem>
        <FilterItem id="owner" name="Owner">
          <Dropdown
            multiple
            checkboxes
            searchable
            variant="filter"
            aria-label="Owner"
            data-testid="calendar-owner"
            value={filter.owner}
            className={filter.owner.length ? "is-filtering" : undefined}
            summary={filterCount("Owner", filter.owner)}
            placeholder={<T id="calendar.calendar-page.all-owners">All owners</T>}
            options={[meOption, ...owners.filter((person) => person.id !== userId).map((person) => ({ value: person.id, label: person.name }))]}
            onValueChange={(next) => setFilter("owner", next)}
          />
        </FilterItem>
        <FilterItem id="staff" name="Staff">
          <Dropdown
            multiple
            checkboxes
            searchable
            variant="filter"
            aria-label="Staff"
            data-testid="calendar-staff"
            value={filter.staff}
            className={filter.staff.length ? "is-filtering" : undefined}
            summary={filterCount("Staff", filter.staff)}
            placeholder={<T id="calendar.calendar-page.all-staff">All staff</T>}
            options={[meOption, ...staffOptions.filter((person) => person.value !== userId)]}
            onValueChange={(next) => setFilter("staff", next)}
          />
        </FilterItem>
        <FilterItem id="venue" name="Venue">
          <Dropdown
            multiple
            checkboxes
            searchable
            variant="filter"
            aria-label="Venue"
            data-testid="calendar-venue"
            value={filter.venue}
            className={filter.venue.length ? "is-filtering" : undefined}
            summary={filterCount("Venue", filter.venue)}
            placeholder={<T id="calendar.calendar-page.all-venues">All venues</T>}
            options={venueOptions}
            onValueChange={(next) => setFilter("venue", next)}
          />
        </FilterItem>
        {/* internal events show unless hidden here. */}
        <FilterItem id="internal" name="Internal events">
          <Dropdown
            variant="filter"
            aria-label="Internal events"
            data-testid="calendar-internal"
            value={filter.internal ?? "shown"}
            className={filter.internal === "hidden" ? "is-filtering" : undefined}
            options={calendarInternalChoices.map((value) => ({
              value,
              label: <LabelT id="labels.calendar-internal" value={value}>{calendarInternalLabels[value]}</LabelT>,
              text: calendarInternalLabels[value],
            }))}
            onValueChange={(next) => set({ ...calendarFilterToParams(current), internal: next === "hidden" ? "hidden" : "" })}
          />
        </FilterItem>
        <FilterItem id="layers" name="Layers">
          <Dropdown
            multiple
            checkboxes
            searchable
            variant="filter"
            aria-label="Layers"
            data-testid="calendar-layers"
            value={chosenLayers}
            summary={
              <Plural id="calendar.calendar-page.show-layers" count={chosenLayers.length} one="Show: {count} layer" other="Show: {count} layers" />
            }
            options={[
              ...calendarLayers
                .filter((layer) => (calendarLayerPermissions[layer] ?? []).every((action) => can(action)))
                .map((layer) => ({
                  value: layer,
                  label: (
                    <span className="calendar-layer-option">
                      <span className={`calendar-swatch calendar-swatch-${layer}`} aria-hidden="true" />
                      <LabelT id="labels.calendar-layer" value={layer}>{calendarLayerLabels[layer]}</LabelT>
                    </span>
                  ),
                  text: calendarLayerLabels[layer],
                })),
              ...(googleConnected
                ? [{ value: "google", label: <T id="calendar.google.my-google-calendar">My Google Calendar</T>, text: "My Google Calendar" }]
                : []),
            ]}
            onValueChange={chooseLayers}
          />
        </FilterItem>
      </FilterBar>
      <GoogleReconnectNotice />
      {googleShown && googleEvents.error && <ErrorText message={googleEvents.error} />}
      <div className="calendar-toolbar">
        {/* the date controls and the view switch swap sides in live edit. */}
        <LayoutRow rowKey="calendar.toolbar">
        <LayoutItem id="calendar.toolbar.nav" name="Date navigation">
        <div className="calendar-toolbar-nav">
          <Button variant="outline" size="icon" aria-label={`Previous ${step}`} onClick={() => set({ date: range.previous, day: "" })}>‹</Button>
          <Button variant="outline" onClick={() => set({ date: "", day: "" })}><T id="calendar.calendar-page.today">Today</T></Button>
          <Button variant="outline" size="icon" aria-label={`Next ${step}`} onClick={() => set({ date: range.next, day: "" })}>›</Button>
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
      {view === "schedule" ? (
        <CalendarSchedule date={date} entries={entries} ready={Boolean(calendar.data)} />
      ) : (
      <div
        ref={cells.ref}
        className={view === "month" ? `calendar-panel calendar-month${monthLooks[cells.look]}` : "calendar-panel"}
        onClickCapture={
          dayTaps
            ? (tap) => {
                const day = dayOfTap(tap.target);
                if (!day) return;
                tap.preventDefault();
                tap.stopPropagation();
                set({ day: dayParamForTap(day, selectedDay) });
              }
            : undefined
        }
      >
        <FullCalendar
          ref={calendarRef}
          plugins={plugins}
          initialView={fullCalendarViews[view]}
          initialDate={date}
          timeZone="UTC"
          now={nowInNewYork}
          headerToolbar={false}
          eventTimeFormat={eventTimeFormat}
          // Week and Day scroll inside the panel, so they can open at an hour.
          height={view === "month" ? "auto" : gridHeight}
          scrollTime={scrollTime}
          fixedWeekCount={false}
          dayMaxEvents={cells.maxEvents}
          moreLinkContent={(arg: { num: number }) => (cells.look === "chips" ? `+${arg.num} more` : `+${arg.num}`)}
          events={entries}
          eventContent={renderEntry}
          eventDidMount={tooltip.didMount}
          eventWillUnmount={tooltip.willUnmount}
          eventClick={open}
          dayCellClassNames={(cell: { date: Date }) =>
            dayTaps && cell.date.toISOString().slice(0, 10) === selectedDay ? ["calendar-day-selected"] : []
          }
        />
      </div>
      )}
      {dayTaps && selectedDay && (
        <CalendarDayPanel day={selectedDay} entries={entries} onClose={() => set({ day: DAY_CLOSED })} />
      )}
      {/* The status legend under the month grid. */}
      {view === "month" && (
        <p className="calendar-legend" data-testid="calendar-legend">
          {calendarStatusGroups.filter((group) => group !== "lost").map((group) => (
            <span key={group} className={`status-pill status-pill--calendar-${group}`}>
              <LabelT id="labels.calendar-status" value={group}>{calendarStatusGroupLabels[group]}</LabelT>
            </span>
          ))}
        </p>
      )}
      {tooltip.element}
      </Block>
      <Block id="this-week" name="This week" h={10}>
        <WeekCard which="this-week" today={today} filter={filter} userId={userId} />
      </Block>
      <Block id="next-week" name="Next week" h={10}>
        <WeekCard which="next-week" today={today} filter={filter} userId={userId} />
      </Block>
      <Block id="events" name="Events" h={20}>
      <CalendarList
        from={range.table.from}
        to={range.table.to}
        filter={filter}
        userId={userId}
        staffOf={events}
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
  "this-week": <T id="calendar.week-card.this-week">This week</T>,
  "next-week": <T id="calendar.week-card.next-week">Next week</T>,
};
function WeekCard({ which, today, filter, userId }: { which: WeekRange; today: string; filter: CalendarFilter; userId: string }) {
  const navigate = useNavigate();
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
            <table className="calendar-week-table">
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
                      <td><RecordBubble kind="event" id={event.id} to={path}>{event.title}</RecordBubble></td>
                      <td>
                        {group && (
                          <span className={`status-pill status-pill--calendar-${group}`}>
                            <LabelT id="labels.calendar-status" value={group}>{calendarStatusGroupLabels[group]}</LabelT>
                          </span>
                        )}
                      </td>
                      <td>{event.guestCount ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

// The events table below the calendar: the events in the range the
// calendar shows, as the old List view had them, in a fixed-height scroll with
// a sticky header. It follows the calendar's filters; the Staff filter
// reads who works each event from the calendar's events, so it matches only
// those (never a Canceled event). A row opens the event's page.
function CalendarList({
  from,
  to,
  filter,
  userId,
  staffOf,
  owners,
}: {
  from: string;
  to: string;
  filter: CalendarFilter;
  userId: string;
  staffOf: CalendarEvent[];
  owners: { id: string; name: string }[];
}) {
  // The ticked statuses, or Pending, Preparation and Finished with none
  // ticked: a Canceled event is listed only when the filter names Canceled.
  const statuses = calendarListStatusesFor(filter.status);
  // The Search box searches every event in the range on the server.
  const { search, term } = usePagedSearch();
  const list = usePagedList(["events", "calendar-list", from, to, statuses.join(","), term], (cursor) =>
    eventsApi.list({ from, to, statuses, heading: "events", search: term }, cursor),
  );
  const staffIds = new Map(staffOf.map((event) => [event.id, event.staffIds]));
  const rows = (list.data ?? []).filter((event) =>
    matchesCalendarFilter(
      {
        status: event.status,
        eventType: event.eventType,
        salespersonId: event.assignedSalespersonId,
        salespersonIds: event.salespeople?.map((person) => person.id),
        venueId: event.venue?.id ?? null,
        staffIds: staffIds.get(event.id) ?? [],
        internal: event.internal,
      },
      filter,
      userId,
    ),
  );
  // read-only; a row opens the event's page.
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
        onSaved={() => list.reload()}
      />
    </div>
  );
}

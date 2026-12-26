import { useEffect, useLayoutEffect, useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import type { CalendarRef, DayCellInfo, DayHeaderInfo, EventClickInfo, EventDisplayInfo, MoreLinkInfo } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import classicTheme from "@fullcalendar/react/themes/classic";
import { calendarGroupStatuses, calendarStatusGroups, type Calendar } from "../../../shared/calendar";
import { utcToBusinessTime } from "../../../shared/time";
import { useNavigate } from "../../app/use-navigate";
import { openInNewTab } from "../../components/shared/row-link";
import { usePhone } from "../../components/shared/use-phone";
import { EventStatusName } from "../../components/ui/status-pill";
import { CalendarDayPanel, CalendarSchedule } from "./calendar-day-panel";
import { DAY_CLOSED, dayOfTap, dayParamForTap, selectedCalendarDay } from "./calendar-days";
import { calendarScrollTime, dayColumnHeading, entryTimeText, type calendarRange, type CalendarView, type toCalendarEntries } from "./calendar-entries";
import { useMonthCells } from "./calendar-month";
import { useEntryTooltip } from "./calendar-tooltip";
import { InternalTag } from "./internal-event";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";

// Schedule is the month's entries listed by day (CalendarSchedule),
// not a FullCalendar view.
const fullCalendarViews: Record<Exclude<CalendarView, "schedule">, string> = { month: "dayGridMonth", week: "timeGridWeek", day: "timeGridDay" };
const plugins = [dayGridPlugin, timeGridPlugin, classicTheme];
// FullCalendar's own class names are generated, so the parts calendar.css
// styles (and the page and its tests look up) carry these names.
const gridClasses = {
  className: "calendar-grid-part",
  viewClass: (info: { view: { type: string } }) => `calendar-view-${info.view.type}`,
  dayHeaderClass: (info: { inPopover: boolean }) => (info.inPopover ? "calendar-popover-title" : "calendar-day-header"),
  dayHeaderInnerClass: (info: { inPopover: boolean }) => (info.inPopover ? "calendar-popover-title-text" : "calendar-day-header-text"),
  tableHeaderClass: "calendar-header-row",
  slotHeaderInnerClass: "calendar-axis-text",
  allDayHeaderInnerClass: "calendar-axis-text calendar-all-day-text",
  dayCellInnerClass: "calendar-day-entries",
  dayCellTopInnerClass: "calendar-day-number",
  dayLaneClass: "calendar-day-lane",
  slotLaneClass: "calendar-slot",
  slotHeaderClass: "calendar-slot-label",
  eventClass: "calendar-entry",
  listItemEventBeforeClass: "calendar-entry-dot",
  eventInnerClass: "calendar-entry-main",
  eventTimeClass: "calendar-entry-time",
  eventTitleClass: "calendar-entry-title",
  moreLinkClass: "calendar-more-link",
  moreLinkInnerClass: "calendar-more-link-text",
  popoverClass: "calendar-popover calendar-grid-part",
};
// Written here at every width: FullCalendar cuts a narrow column's heading to a letter.
const columnHeading = (header: DayHeaderInfo) => (header.inPopover ? header.text : dayColumnHeading(header.view.type, header.date));
// The element that scrolls the time grid: the slot's nearest scrolling ancestor.
function scrollerOf(slot: HTMLElement | null): HTMLElement | null {
  let element = slot?.parentElement ?? null;
  while (element && !/auto|scroll/.test(getComputedStyle(element).overflowY)) element = element.parentElement;
  return element;
}
const nowInNewYork = () => {
  const { date, time } = utcToBusinessTime(new Date());
  return `${date}T${time}:00`;
};

// An event chip: time and name, in the status color. A pending event
// has no fill and a dot in its status color first. Layer entries draw
// as FullCalendar does.
function renderEntry(arg: EventDisplayInfo) {
  if (!arg.event.extendedProps.eventId) return true;
  return (
    <div className="calendar-chip">
      {arg.event.extendedProps.pending && <span className="calendar-dot" aria-hidden="true" />}
      {arg.timeText && <span className="calendar-entry-time">{arg.timeText}</span>}
      <span className="calendar-entry-title">{arg.event.title}</span>
      {arg.event.extendedProps.internal && <InternalTag />}
    </div>
  );
}

// The month grid's class for its cells' look: chips, names on a
// phone, or dots.
const monthLooks = { chips: "", names: " calendar-month-names", dots: " calendar-month-small" } as const;

// The calendar itself: the month, week or day on FullCalendar or the Schedule
// list, with a phone's day panel, the legend and the entries' tooltip.
export function CalendarGrid({ view, date, today, range, dayParam, data, entries, set }: {
  view: CalendarView;
  date: string;
  today: string;
  range: ReturnType<typeof calendarRange>;
  // The address's ?day=, a phone's selected day.
  dayParam: string | null;
  // The range as loaded; undefined until it is.
  data: Calendar | undefined;
  entries: ReturnType<typeof toCalendarEntries>;
  // Writes values into the address.
  set: (changes: Record<string, string>) => void;
}) {
  const navigate = useNavigate();
  // On a phone's month grid a tap anywhere in a day cell selects the
  // day (kept as ?day=) and opens the day panel under the grid; the dots and
  // "+N" open nothing on their own. Changing month clears it.
  const phone = usePhone();
  const dayTaps = phone && view === "month";
  const selectedDay = selectedCalendarDay({ param: dayParam, date, today, grid: range.fetch });
  // The month grid's 4:3 day cells; Week keeps its taller cells.
  const cells = useMonthCells(view, phone);
  const tooltip = useEntryTooltip();

  // The calendar follows the address.
  const calendarRef = useRef<CalendarRef>(null);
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
      const slot = document.querySelector<HTMLElement>(`.calendar-panel .calendar-slot[data-time="${scrollTime}"]`);
      const scroller = scrollerOf(slot);
      if (slot && scroller) scroller.scrollTop += slot.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    });
    return () => cancelAnimationFrame(frame);
  }, [date, view, scrollTime, data]);
  // An event opens its page (Ctrl/Cmd-click a new tab; a
  // middle-click follows the chip's own link).
  const open = (click: EventClickInfo) => {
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
  return (
    <>
      {view === "schedule" ? (
        <CalendarSchedule date={date} entries={entries} ready={Boolean(data)} />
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
          {...gridClasses}
          initialView={fullCalendarViews[view]}
          initialDate={date}
          timeZone="UTC"
          now={nowInNewYork}
          headerToolbar={false}
          eventTimeFormat={entryTimeText}
          dayHeaderContent={columnHeading}
          // Week and Day scroll inside the panel, so they can open at an hour.
          height={view === "month" ? "auto" : gridHeight}
          scrollTime={scrollTime}
          fixedWeekCount={false}
          aspectRatio={cells.aspectRatio}
          allDayText="all-day"
          borderlessBottom
          dayMaxEvents={cells.maxEvents}
          moreLinkContent={(arg: MoreLinkInfo) => (cells.look === "chips" ? `+${arg.num} more` : `+${arg.num}`)}
          events={entries}
          eventContent={renderEntry}
          eventDidMount={tooltip.didMount}
          eventWillUnmount={tooltip.willUnmount}
          eventClick={open}
          dayCellClass={(cell: DayCellInfo) => {
            if (cell.inPopover) return "calendar-popover-day";
            const selected = dayTaps && cell.date.toISOString().slice(0, 10) === selectedDay;
            return `calendar-day${cell.isToday ? " calendar-day-today" : ""}${selected ? " calendar-day-selected" : ""}`;
          }}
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
              <EventStatusName status={calendarGroupStatuses[group][0]} />
            </span>
          ))}
        </p>
      )}
      {tooltip.element}
    </>
  );
}

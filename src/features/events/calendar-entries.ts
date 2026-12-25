import type { EventInput } from "@fullcalendar/react";
import { calendarStatusGroup, type Calendar, type CalendarLayer } from "../../../shared/calendar";
import { shiftKindLabels } from "../../../shared/event-staff";
import { addLocalDays, formatBusinessDate, formatBusinessMonth, formatBusinessTime, formatBusinessWeekdayDate } from "../../../shared/time";

// The calendar API's events and task due dates as FullCalendar entries.
// Times stay New York wall-clock strings; the calendar runs in UTC so it draws
// them unchanged. Each entry carries the page it opens.

// A Pending event isn't booked yet; Confirmed and Finished ones are.
export const isPendingStatus = (status: string) => calendarStatusGroup(status) === "pending";

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

const clock = (wallClock: string) => {
  return formatBusinessTime(wallClock.slice(11, 16));
};
// "Nov 28, 2026" for a New York date.
export const weekday = (date: string) => formatBusinessDate(date);

// "Nov 28, 2026" and "4:30 PM": a table cell's date with the time beneath it
export function calendarWhenParts(event: { start: string }): { date: string; time: string } {
  return { date: weekday(event.start.slice(0, 10)), time: clock(event.start) };
}

// "Nov 28, 2026, 4:30 PM", the side panel's and list's date and time.
export function calendarWhen(event: { start: string }): string {
  return `${weekday(event.start.slice(0, 10))}, ${clock(event.start)}`;
}

// Schedule lists the month's entries by day, so it shows, fetches and
// steps like Month.
export type CalendarView = "month" | "week" | "day" | "schedule";
const monthTitle = formatBusinessMonth;
const shiftMonth = (month: string, by: number) => {
  const [year, number] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, number - 1 + by, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
};
const sundayOf = (date: string) => addLocalDays(date, -new Date(`${date}T12:00:00Z`).getUTCDay());
// The weeks the month grid shows, Sunday first: only those holding a day of the
// month, so 4 to 6 rows.
const gridOf = (month: string) => {
  const last = addLocalDays(`${shiftMonth(month, 1)}-01`, -1);
  return { from: sundayOf(`${month}-01`), to: addLocalDays(sundayOf(last), 6) };
};

// What a view shows: the days fetched for the calendar, the days the
// events table lists (the same days the calendar shows, a month view
// lists every week of its grid), its title, and the dates the previous
// and next buttons go to.
export function calendarRange(view: CalendarView, date: string) {
  if (view === "day")
    return {
      fetch: { from: date, to: date },
      table: { from: date, to: date },
      title: formatBusinessWeekdayDate(date),
      previous: addLocalDays(date, -1),
      next: addLocalDays(date, 1),
    };
  if (view === "week") {
    const from = sundayOf(date);
    const to = addLocalDays(from, 6);
    return {
      fetch: { from, to },
      table: { from, to },
      title: `${formatBusinessDate(from)} – ${formatBusinessDate(to)}`,
      previous: addLocalDays(date, -7),
      next: addLocalDays(date, 7),
    };
  }
  const month = date.slice(0, 7);
  return {
    fetch: gridOf(month),
    table: gridOf(month),
    title: monthTitle(month),
    previous: `${shiftMonth(month, -1)}-01`,
    next: `${shiftMonth(month, 1)}-01`,
  };
}

// A calendar entry's hover text: its full name, then its time ("5:00
// PM – 10:00 PM"; none for an all-day entry). The calendar runs in UTC, so an
// entry's ISO start and end hold New York's wall clock.
// An event's salespeople follow on a third line, two by name then
// "+N" (`extendedProps.salespeople`, built below).
export function entryTooltip(entry: { title: string; allDay: boolean; startStr: string; endStr: string; extendedProps?: { salespeople?: string } }): string {
  const people = entry.extendedProps?.salespeople ? `\n${entry.extendedProps.salespeople}` : "";
  if (entry.allDay || entry.startStr.length < 16) return `${entry.title}${people}`;
  const start = clock(entry.startStr);
  const end = entry.endStr.length >= 16 ? clock(entry.endStr) : "";
  return `${entry.title}\n${end && end !== start ? `${start} – ${end}` : start}${people}`;
}

// A chip's time on the grid: "5:00pm", or "5:00pm - 10:00pm" in the views that
// show an entry's end.
type ClockTime = { hour: number; minute: number };
export function entryTimeText({ start, end }: { start: ClockTime; end?: ClockTime | null }): string {
  const text = ({ hour, minute }: ClockTime) => `${hour % 12 || 12}:${String(minute).padStart(2, "0")}${hour < 12 ? "am" : "pm"}`;
  return end ? `${text(start)} - ${text(end)}` : text(start);
}

// A day column's heading in a FullCalendar view: "Sun" in Month, "Sun 9/13" in
// Week, "Sunday" in Day. The date is a UTC midnight, as the calendar runs in UTC.
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function dayColumnHeading(viewType: string, date: Date): string {
  const name = dayNames[date.getUTCDay()]!;
  if (viewType === "timeGridDay") return name;
  return viewType === "timeGridWeek" ? `${name.slice(0, 3)} ${date.getUTCMonth() + 1}/${date.getUTCDate()}` : name.slice(0, 3);
}

// "Jamie Sales, Jenna Sales +1": the tooltip's salespeople line.
export function salespeopleLine(people: readonly { name: string }[] | null | undefined, shown = 2): string {
  const list = people ?? [];
  if (!list.length) return "";
  const named = list.slice(0, shown).map((person) => person.name).join(", ");
  return list.length > shown ? `${named} +${list.length - shown}` : named;
}

// Where Week and Day open: the hour of the earliest timed entry in
// the days shown, else 8 AM. All-day entries sit above the time grid, so they
// don't count.
export function calendarScrollTime(entries: readonly EventInput[], range: { from: string; to: string }): string {
  let earliest = "";
  for (const entry of entries) {
    if (entry.allDay || typeof entry.start !== "string") continue;
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):/.exec(entry.start);
    if (!match || match[1] < range.from || match[1] > range.to) continue;
    if (!earliest || match[2] < earliest) earliest = match[2];
  }
  return `${earliest || "08"}:00:00`;
}

export function toCalendarEntries(
  calendar: Calendar,
  layers: ReadonlySet<CalendarLayer> = new Set(),
): EventInput[] {
  // The viewer's tasks are the Tasks layer. A production task already
  // on it isn't drawn twice.
  const own = new Set(layers.has("tasks") ? calendar.layers.tasks.map((task) => task.id) : []);
  return [
    ...calendar.events.map((event) => ({
      id: `event:${event.id}`,
      title: event.title,
      start: event.start,
      end: event.end ?? undefined,
      // A real link to the event page (the app's hash address), so
      // Ctrl/Cmd-click and a middle-click open it in a new tab.
      url: `#/events/${event.id}`,
      // A chip in the status color, with its time and name:
      // filled when confirmed, a dot and no fill while pending. The
      // color is the calendar status's (Pending, Confirmed,
      // Done).
      display: "block",
      className: [
        "calendar-event",
        `calendar-status-${event.status}`,
        `calendar-group-${calendarStatusGroup(event.status) ?? "pending"}`,
        isPendingStatus(event.status) ? "calendar-pending" : "calendar-confirmed",
      ].join(" "),
      extendedProps: {
        path: `/events/${event.id}`,
        eventId: event.id,
        status: event.status,
        group: calendarStatusGroup(event.status),
        pending: isPendingStatus(event.status),
        // The chip's Internal tag.
        internal: Boolean(event.internal),
        // The tooltip's salespeople line.
        salespeople: salespeopleLine(event.salespeople),
      },
    })),
    // Layers.
    ...(layers.has("tasks")
      ? calendar.layers.tasks.map((task) => ({
          id: `task:${task.id}`,
          title: `Task: ${task.title}`,
          // A due with no time is an all-day entry on its date.
          start: task.dueHasTime === false ? task.due.slice(0, 10) : task.due,
          allDay: task.dueHasTime === false,
          className: "calendar-layer calendar-task",
          extendedProps: { path: `/tasks/${task.id}`, layer: "tasks" },
        }))
      : []),
    ...(layers.has("production")
      ? calendar.layers.production
          .filter((task) => !own.has(task.id))
          .map((task) => ({
            id: `production:${task.id}`,
            title: `Production: ${task.title}`,
            start: task.dueHasTime === false ? task.due.slice(0, 10) : task.due,
            allDay: task.dueHasTime === false,
            className: "calendar-layer calendar-production",
            extendedProps: { path: `/tasks/${task.id}`, layer: "production" },
          }))
      : []),
    ...(layers.has("shifts")
      ? calendar.layers.shifts.map((shift) => ({
          id: `shift:${shift.id}`,
          title: `${shiftKindLabels[shift.kind]}: ${shift.eventTitle} · ${shift.staffed}/${shift.slots} staffed`,
          start: shift.start,
          end: shift.end,
          className: "calendar-layer calendar-shift",
          extendedProps: { path: `/events/${shift.eventId}`, layer: "shifts" },
        }))
      : []),
    // The event's kitchen menu at its food-ready time, opening the menu on the
    // event page.
    ...(layers.has("kitchen")
      ? calendar.layers.kitchen.map((menu) => ({
          id: `kitchen:${menu.id}`,
          title: `Kitchen: ${menu.eventTitle} · ${plural(menu.items, "item")}`,
          start: menu.ready,
          className: "calendar-layer calendar-kitchen",
          extendedProps: { path: `/events/${menu.eventId}?tab=kitchen-menu`, layer: "kitchen" },
        }))
      : []),
    // A truck's busy window, from departure until it is back, opening the
    // event's Operations page.
    ...(layers.has("trucks")
      ? calendar.layers.trucks.map((truck) => ({
          id: `truck:${truck.id}`,
          title: `${truck.truckName}: ${truck.eventTitle}`,
          start: truck.start,
          end: truck.end,
          className: "calendar-layer calendar-truck",
          extendedProps: { path: `/events/${truck.eventId}/operations`, layer: "trucks" },
        }))
      : []),
    // An order on its way, all day on its expected delivery date, opening its
    // order list.
    ...(layers.has("deliveries")
      ? calendar.layers.deliveries.map((delivery) => ({
          id: `delivery:${delivery.id}`,
          title: `Delivery: ${delivery.vendorName} · ${delivery.portalOrderNumber}${delivery.status === "partially_received" ? " · partly received" : ""}`,
          start: delivery.date,
          allDay: true,
          className: "calendar-layer calendar-delivery",
          extendedProps: { path: `/inventory/orders/${delivery.orderListId}`, layer: "deliveries" },
        }))
      : []),
  ];
}

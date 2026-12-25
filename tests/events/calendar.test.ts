// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calendarRange, calendarScrollTime, calendarWhen, dayColumnHeading, entryTimeText, entryTooltip, toCalendarEntries } from "../../src/features/events/calendar-entries";
import { eventStatuses } from "../../shared/core-records";
import { entriesThatFit, maxEntries, monthCellHeight } from "../../src/features/events/calendar-month";
import {
  builtInCalendarView,
  calendarEventStatuses,
  calendarFilterFromParams,
  calendarFilterSchema,
  calendarFilterToParams,
  emptyCalendarFilter,
  hasCalendarFilterParams,
  matchesCalendarFilter,
  calendarGroupStatuses,
  calendarListStatuses,
  calendarListStatusesFor,
  calendarSchema,
  calendarStatusGroup,
  calendarStatusGroupLabels,
  calendarStatusGroups,
  calendarLayerLabels,
  calendarLayerPermissions,
  calendarLayers,
  type Calendar,
  type CalendarLayer,
} from "../../shared/calendar";

// Basic calendar, overview mode, layers,
// filters and default views and the 4:3 month.

const noLayers = { production: [], shifts: [], kitchen: [], tasks: [], trucks: [], deliveries: [] };
const galaId = "e0000000-0000-4000-8000-000000000001";
const gala = {
  id: galaId,
  title: "Fall gala",
  status: "preparation" as const,
  start: "2026-09-17T17:00",
  end: "2026-09-17T22:00",
  clientName: "Juniper & Co.",
  venueName: null,
  guestCount: 120,
  salespersonName: "Sam",
  staffCount: 6,
  salespersonId: null,
  leadId: null,
  proposal: null,
  beoId: null,
  eventType: "Gala",
};

// FullCalendar's free standard package only (ADR-19). Its premium views
// (resources, timeline, scheduler, …) come in packages of their own that need a
// paid licence.
const free = new Set(["@fullcalendar/react"]);
it("uses no FullCalendar premium plugins", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as Record<
    string,
    Record<string, string> | undefined
  >;
  const fullCalendar = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
    .flatMap((group) => Object.keys(manifest[group] ?? {}))
    .filter((name) => name.startsWith("@fullcalendar/"));
  expect(fullCalendar.length).toBeGreaterThan(0);
  expect(fullCalendar.filter((name) => !free.has(name))).toEqual([]);
});

it("writes an entry's time with am or pm, and both ends when it is given an end", () => {
  const at = (hour: number, minute = 0) => ({ hour, minute });
  expect(entryTimeText({ start: at(17) })).toBe("5:00pm");
  expect(entryTimeText({ start: at(11, 30), end: at(13, 5) })).toBe("11:30am - 1:05pm");
  expect(entryTimeText({ start: at(0), end: at(12) })).toBe("12:00am - 12:00pm");
});

it("heads a day column by its view: Sun, Sun 9/13 or Sunday", () => {
  const sunday = new Date("2026-09-13T00:00:00Z");
  expect(dayColumnHeading("dayGridMonth", sunday)).toBe("Sun");
  expect(dayColumnHeading("timeGridWeek", sunday)).toBe("Sun 9/13");
  expect(dayColumnHeading("timeGridDay", sunday)).toBe("Sunday");
});

it("draws events by their New York wall-clock times and opens their pages", () => {
  const entries = toCalendarEntries({
    events: [gala],
    layers: {
      ...noLayers,
      tasks: [
        {
          id: "d0000000-0000-4000-8000-000000000001",
          title: "Polish the chafing dishes",
          status: "todo",
          priority: "high",
          due: "2026-09-16T10:00",
          dueHasTime: true,
          eventId: null,
        },
      ],
    },
  }, new Set(["tasks"]));
  expect(entries).toEqual([
    expect.objectContaining({
      title: "Fall gala",
      start: "2026-09-17T17:00",
      end: "2026-09-17T22:00",
      extendedProps: expect.objectContaining({
        path: "/events/e0000000-0000-4000-8000-000000000001",
      }),
    }),
    expect.objectContaining({
      title: "Task: Polish the chafing dishes",
      start: "2026-09-16T10:00",
      extendedProps: { path: "/tasks/d0000000-0000-4000-8000-000000000001", layer: "tasks" },
    }),
  ]);
});

describe("event chips and the side panel", () => {
  it("draws each event as a status-colored chip and reads its date and time", () => {
    const [entry] = toCalendarEntries({ events: [gala], layers: noLayers });
    expect(entry).toMatchObject({
      title: "Fall gala",
      display: "block",
      // A Confirmed event is a filled chip.
      className: "calendar-event calendar-status-preparation calendar-group-confirmed calendar-confirmed",
      extendedProps: { eventId: galaId, status: "preparation", group: "confirmed", pending: false },
    });
    expect(calendarWhen(gala)).toBe("Sep 17, 2026, 5:00 PM");
    expect(calendarWhen({ start: "2026-11-28T00:05" })).toBe("Nov 28, 2026, 12:05 AM");
    expect(calendarWhen({ start: "2026-11-28T12:30" })).toBe("Nov 28, 2026, 12:30 PM");
  });

  it("sends no contact details or pricing with an event", () => {
    const keys = Object.keys(calendarSchema.shape.events.element.shape).sort();
    expect(keys).toEqual(
      [
        "clientName",
        "end",
        "guestCount",
        "id",
        "salespeople",
        "salespersonName",
        "staffCount",
        "start",
        "status",
        "title",
        "venueName",
        "salespersonId",
        "leadId",
        "proposal",
        "beoId",
        "eventType",
        "internal",
      ].sort(),
    );
  });
});

describe("calendar layers", () => {
  const taskId = "d0000000-0000-4000-8000-000000000001";
  const menuId = "a0000000-0000-4000-8000-000000000001";
  const truckId = "b0000000-0000-4000-8000-000000000001";
  const deliveryId = "b1000000-0000-4000-8000-000000000001";
  const partlyId = "b1000000-0000-4000-8000-000000000002";
  const orderListId = "b2000000-0000-4000-8000-000000000001";
  const calendar: Calendar = {
    events: [gala],
    layers: {
      production: [
        {
          id: taskId,
          title: "Prep crudités",
          status: "todo",
          priority: "normal",
          due: "2026-09-17T09:00",
          dueHasTime: true,
          eventId: galaId,
        },
      ],
      shifts: [
        {
          id: "f0000000-0000-4000-8000-000000000001",
          eventId: galaId,
          eventTitle: "Fall gala",
          kind: "setup",
          start: "2026-09-16T14:00",
          end: "2026-09-16T18:00",
          slots: 4,
          staffed: 3,
        },
      ],
      kitchen: [{ id: menuId, eventId: galaId, eventTitle: "Fall gala", ready: "2026-09-17T16:30", items: 3 }],
      tasks: [],
      trucks: [
        {
          id: truckId,
          truckName: "Truck A",
          eventId: galaId,
          eventTitle: "Fall gala",
          start: "2026-09-17T13:00",
          end: "2026-09-17T23:30",
        },
      ],
      deliveries: [
        {
          id: deliveryId,
          orderListId,
          vendorName: "Harbor Produce",
          portalOrderNumber: "HP-1042",
          status: "ordered",
          date: "2026-09-15",
        },
        {
          id: partlyId,
          orderListId,
          vendorName: "Linen Supply",
          portalOrderNumber: "LS-77",
          status: "partially_received",
          date: "2026-09-16",
        },
      ],
    },
  };
  const on = (...layers: CalendarLayer[]) => new Set(layers);
  const ids = (layers: Set<CalendarLayer>) =>
    toCalendarEntries(calendar, layers).map((entry) => entry.id);

  it("shows only the layers that are on", () => {
    expect(ids(on())).toEqual([`event:${galaId}`]);
    expect(ids(on("production"))).toEqual([`event:${galaId}`, `production:${taskId}`]);
    expect(ids(on("shifts", "kitchen"))).toEqual([
      `event:${galaId}`,
      "shift:f0000000-0000-4000-8000-000000000001",
      `kitchen:${menuId}`,
    ]);
  });

  it("lists Production tasks, Staff shifts, Kitchen, Tasks, Truck assignments and Expected deliveries; no Tentative holds", () => {
    expect(calendarLayers.map((layer) => calendarLayerLabels[layer])).toEqual([
      "Production Tasks", "Staff Shifts", "Kitchen", "Tasks", "Truck Assignments", "Expected Deliveries",
    ]);
    // Kitchen and Expected deliveries only for those who may see them.
    expect(calendarLayerPermissions).toEqual({ kitchen: ["events.read", "recipes.read"], deliveries: ["order_lists.write"] });
  });

  it("toggles truck and delivery entries with their layers", () => {
    expect(ids(on("trucks"))).toEqual([`event:${galaId}`, `truck:${truckId}`]);
    expect(ids(on("deliveries"))).toEqual([`event:${galaId}`, `delivery:${deliveryId}`, `delivery:${partlyId}`]);
    expect(ids(on("trucks", "deliveries"))).toHaveLength(4);
    expect(ids(on("kitchen")).some((id) => id?.startsWith("truck:") || id?.startsWith("delivery:"))).toBe(false);
  });

  it("puts a truck's busy window from departure to return, at New York times, opening the event's Operations page", () => {
    expect(toCalendarEntries(calendar, on("trucks")).at(-1)).toMatchObject({
      title: "Truck A: Fall gala",
      start: "2026-09-17T13:00",
      end: "2026-09-17T23:30",
      className: "calendar-layer calendar-truck",
      extendedProps: { path: `/events/${galaId}/operations`, layer: "trucks" },
    });
  });

  it("puts an expected delivery all day on its New York date, opening its order list", () => {
    const [ordered, partly] = toCalendarEntries(calendar, on("deliveries")).slice(1);
    expect(ordered).toMatchObject({
      title: "Delivery: Harbor Produce · HP-1042",
      start: "2026-09-15",
      allDay: true,
      className: "calendar-layer calendar-delivery",
      extendedProps: { path: `/inventory/orders/${orderListId}`, layer: "deliveries" },
    });
    expect(partly).toMatchObject({ title: "Delivery: Linen Supply · LS-77 · partly received", start: "2026-09-16", allDay: true });
  });

  it("puts a kitchen menu on its event's day at the food-ready time", () => {
    expect(toCalendarEntries(calendar, on("kitchen")).at(-1)).toMatchObject({
      title: "Kitchen: Fall gala · 3 items",
      start: "2026-09-17T16:30",
      extendedProps: { path: `/events/${galaId}?tab=kitchen-menu`, layer: "kitchen" },
    });
  });

  it("hides every task entry when Tasks is off", () => {
    const withTasks = { ...calendar, layers: { ...calendar.layers, tasks: calendar.layers.production } };
    expect(ids(on()).some((id) => id?.startsWith("task:"))).toBe(false);
    expect(toCalendarEntries(withTasks, on("production")).map((entry) => entry.id)).not.toContain(`task:${taskId}`);
    expect(toCalendarEntries(withTasks, on("tasks")).map((entry) => entry.id)).toContain(`task:${taskId}`);
  });

  it("puts a day-before setup shift on its own date, at New York times", () => {
    const shift = toCalendarEntries(calendar, on("shifts")).at(-1);
    expect(shift).toMatchObject({
      title: "Setup Day: Fall gala · 3/4 staffed",
      start: "2026-09-16T14:00",
      end: "2026-09-16T18:00",
      extendedProps: { path: `/events/${galaId}` },
    });
  });

  it("doesn't repeat a production task the viewer already sees on the Tasks layer", () => {
    const own = { ...calendar, layers: { ...calendar.layers, tasks: calendar.layers.production } };
    expect(
      toCalendarEntries(own, on("production", "tasks")).map((entry) => entry.id),
    ).toEqual([`event:${galaId}`, `task:${taskId}`]);
  });
});

// The events table under the calendar lists the days the calendar
// shows. A month view shows only the weeks holding a day of the month.
describe("the range the calendar and its events table show", () => {
  it("lists the month grid's trailing days in a month view", () => {
    const range = calendarRange("month", "2026-11-15");
    // November 2026 starts on a Sunday and ends on a Monday: five weeks to Dec 5.
    expect(range.fetch).toEqual({ from: "2026-11-01", to: "2026-12-05" });
    expect(range.table).toEqual(range.fetch);
    expect(range.table.from <= "2026-12-05" && "2026-12-05" <= range.table.to).toBe(true);
  });

  it("leaves out days outside the visible weeks", () => {
    const range = calendarRange("month", "2026-11-15");
    expect("2026-12-06" > range.table.to).toBe(true);
    expect("2026-10-31" < range.table.from).toBe(true);
  });

  it("ends December 2026 with the week of Jan 2, five rows, no Jan 3–9 row", () => {
    const range = calendarRange("month", "2026-12-01");
    expect(range.table).toEqual({ from: "2026-11-29", to: "2027-01-02" });
    expect(range.fetch).toEqual(range.table);
  });

  it("shows four rows for February 2026 and six for a month that needs them", () => {
    const weeks = (date: string) => {
      const { from, to } = calendarRange("month", date).fetch;
      return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 / 7 + 1 / 7;
    };
    // Feb 2026 starts on a Sunday and has 28 days.
    expect(calendarRange("month", "2026-02-10").fetch).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(weeks("2026-02-10")).toBe(4);
    // August 2026 starts on a Saturday and has 31 days: six weeks.
    expect(calendarRange("month", "2026-08-10").fetch).toEqual({ from: "2026-07-26", to: "2026-09-05" });
    expect(weeks("2026-08-10")).toBe(6);
    // Every grid starts on a Sunday and ends on a Saturday.
    for (const month of ["2026-01", "2026-03", "2026-05", "2027-02"]) {
      const { from, to } = calendarRange("month", `${month}-15`).fetch;
      expect(new Date(`${from}T12:00:00Z`).getUTCDay()).toBe(0);
      expect(new Date(`${to}T12:00:00Z`).getUTCDay()).toBe(6);
      expect(from <= `${month}-01`).toBe(true);
    }
  });

  it("keeps Week and Day views as they were", () => {
    expect(calendarRange("week", "2026-11-18").table).toEqual({ from: "2026-11-15", to: "2026-11-21" });
    expect(calendarRange("day", "2026-11-18").table).toEqual({ from: "2026-11-18", to: "2026-11-18" });
  });
});

// The calendar's four statuses group the pipeline statuses it shows.
describe("where Week and Day open", () => {
  const week = { from: "2026-12-06", to: "2026-12-12" };
  it("opens at the hour of the earliest timed entry in the days shown", () => {
    expect(calendarScrollTime([
      { title: "Holiday party", start: "2026-12-10T18:30:00", end: "2026-12-10T22:00:00" },
      { title: "Task: Call venue", start: "2026-12-11T19:00:00" },
    ], week)).toBe("18:00:00");
  });
  it("skips all-day entries and entries outside the range", () => {
    expect(calendarScrollTime([
      { title: "All day", start: "2026-12-10", allDay: true },
      { title: "Last week", start: "2026-12-01T06:00:00" },
      { title: "Lunch", start: "2026-12-09T11:15:00" },
    ], week)).toBe("11:00:00");
  });
  it("opens at 8 AM when nothing is timed", () => {
    expect(calendarScrollTime([], week)).toBe("08:00:00");
  });
});

describe("calendar statuses", () => {
  it("are Pending, Confirmed, Finished and Canceled, in that order", () => {
    expect(calendarStatusGroups.map((group) => calendarStatusGroupLabels[group])).toEqual([
      "Pending", "Confirmed", "Finished", "Canceled",
    ]);
  });

  it("gives each event status its own group", () => {
    expect(calendarStatusGroup("pending")).toBe("pending");
    expect(calendarGroupStatuses.pending).toEqual(["pending"]);
    expect(calendarStatusGroup("preparation")).toBe("confirmed");
    // A link that names an event status filters by its group.
    expect(calendarFilterFromParams(new URLSearchParams("status=preparation,done")).status).toEqual(["confirmed", "done"]);
    expect(calendarStatusGroup("finished")).toBe("done");
    expect(calendarStatusGroup("canceled")).toBe("lost");
  });

  it("lists Confirmed events for a view saved with the status Preparation", () => {
    const { status } = calendarFilterSchema.parse({ status: ["preparation", "confirmed"] });
    expect(status).toEqual(["confirmed"]);
    expect(calendarListStatusesFor(status)).toEqual(["preparation"]);
  });

  it("leaves every lead status out of the calendar", () => {
    for (const status of ["inquiry", "pitching", "p_creation", "p_sent", "negotiation", "closing", "closed", "lost"]) {
      expect(calendarStatusGroup(status), status).toBeNull();
      expect(calendarListStatuses as readonly string[]).not.toContain(status);
    }
  });

  it("covers every event status once, and the table also lists Canceled events", () => {
    expect(Object.values(calendarGroupStatuses).flat().sort()).toEqual([...eventStatuses].sort());
    expect(calendarEventStatuses).toEqual(["pending", "preparation", "finished"]);
    expect(calendarListStatuses).toEqual([...calendarEventStatuses, "canceled"]);
  });

  it("the events table asks for Pending, Preparation and Finished, and for Canceled only when the filter names it", () => {
    expect(calendarListStatusesFor([])).toEqual(["pending", "preparation", "finished"]);
    expect(calendarListStatusesFor(["lost"])).toEqual(["canceled"]);
    expect(calendarListStatusesFor(["pending", "lost"])).toEqual(["pending", "canceled"]);
    // Canceled is the status filter's last option.
    expect(calendarStatusGroups.at(-1)).toBe("lost");
    expect(emptyCalendarFilter().status).toEqual([]);
  });

  it("draws a Pending chip as pending, and Finished as done", () => {
    const at = (status: Calendar["events"][number]["status"]) =>
      toCalendarEntries({ events: [{ ...gala, status }], layers: noLayers })[0];
    expect(String(at("pending").className).split(" ")).toEqual(expect.arrayContaining(["calendar-group-pending", "calendar-pending"]));
    expect(String(at("finished").className).split(" ")).toEqual(expect.arrayContaining(["calendar-group-done", "calendar-confirmed"]));
  });
});

// Every filter is a list; OR within a filter, AND across filters.
describe("calendar filters", () => {
  const me = "c0000000-0000-4000-8000-000000000001";
  const other = "c0000000-0000-4000-8000-000000000002";
  const at = (status: string, salespersonId: string | null) => ({
    status, eventType: "Wedding", salespersonId,
  });
  const filter = (changes: Partial<ReturnType<typeof emptyCalendarFilter>>) => ({ ...emptyCalendarFilter(), ...changes });

  it("shows Pending events for Pending, then narrows to mine with Owner = me", () => {
    const events = [at("pending", me), at("pending", other), at("preparation", me)];
    const pending = filter({ status: ["pending"] });
    expect(events.filter((event) => matchesCalendarFilter(event, pending, me)).map((event) => event.status)).toEqual(["pending", "pending"]);
    const both = filter({ status: ["pending", "confirmed"], owner: ["me"] });
    expect(events.filter((event) => matchesCalendarFilter(event, both, me)).map((event) => event.status)).toEqual(["pending", "preparation"]);
  });

  it("treats an empty filter as all, and matches the event type", () => {
    const event = at("preparation", null);
    expect(matchesCalendarFilter(event, emptyCalendarFilter(), me)).toBe(true);
    expect(matchesCalendarFilter(event, filter({ type: ["Gala", "Wedding"] }), me)).toBe(true);
    expect(matchesCalendarFilter(event, filter({ type: ["Gala"] }), me)).toBe(false);
    // An event without an owner never matches an Owner filter.
    expect(matchesCalendarFilter(event, filter({ owner: [other] }), me)).toBe(false);
  });

  it("round-trips through the address", () => {
    const chosen = filter({ status: ["pending", "done"], type: ["Wedding"], owner: ["me", other], layers: ["kitchen", "tasks"] });
    const params = new URLSearchParams(calendarFilterToParams(chosen));
    expect(hasCalendarFilterParams(params)).toBe(true);
    expect(calendarFilterFromParams(params)).toEqual(chosen);
  });

  it("keeps every layer off as 'none', and reads a single event status", () => {
    const params = new URLSearchParams(calendarFilterToParams(emptyCalendarFilter()));
    expect(params.get("layers")).toBe("none");
    expect(calendarFilterFromParams(params).layers).toEqual([]);
    expect(calendarFilterFromParams(new URLSearchParams("status=preparation&layers=holds,shifts"))).toMatchObject({
      status: ["confirmed"],
      layers: ["shifts"],
    });
    expect(hasCalendarFilterParams(new URLSearchParams("date=2026-11-01"))).toBe(false);
  });

  it("ignores staff, venue and internal in the address: they filter nothing, and alone the default view applies", () => {
    const old = new URLSearchParams(`staff=${other}&venue=b0000000-0000-4000-8000-000000000001&internal=hidden`);
    expect(calendarFilterFromParams(old)).toEqual(emptyCalendarFilter());
    expect(hasCalendarFilterParams(old)).toBe(false);
    const events = [at("preparation", me), at("pending", other)];
    const read = calendarFilterFromParams(new URLSearchParams(`status=pending&${old}`));
    expect(events.filter((event) => matchesCalendarFilter(event, read, me))).toEqual([events[1]]);
    // A role default saved with them reads as one without.
    expect(calendarFilterSchema.parse({ owner: ["me"], staff: [other], venue: ["x"], internal: "hidden", layers: ["tasks"] }))
      .toEqual(filter({ owner: ["me"], layers: ["tasks"] }));
  });

  it("starts the kitchen with its menus and everyone with their tasks", () => {
    expect(builtInCalendarView("kitchen_staff").layers).toEqual(["kitchen", "tasks"]);
    expect(builtInCalendarView("kitchen_lead").layers).toEqual(["kitchen", "tasks"]);
    expect(builtInCalendarView("salesperson").layers).toEqual(["tasks"]);
  });
});

// 4:3 month cells (square before) show what fits, then
// "+N more"; Week and Day show every entry in their time grid.
describe("the month grid's 4:3 cells", () => {
  it("fits more entries in taller cells and always at least one", () => {
    expect(entriesThatFit(40)).toBe(1);
    expect(entriesThatFit(150)).toBe(5);
    expect(entriesThatFit(260)).toBeGreaterThan(entriesThatFit(150));
  });

  it("makes a month cell three quarters as tall as it is wide", () => {
    expect(monthCellHeight(160)).toBe(120);
    expect(monthCellHeight(200)).toBe(150);
  });

  it("limits entries in Month only", () => {
    // A 1120 px grid: 160 px columns, 120 px cells.
    expect(maxEntries("month", 1120)).toBe(entriesThatFit(120));
    expect(maxEntries("month", 1120)).toBeLessThan(entriesThatFit(160));
    expect(maxEntries("month", 0)).toBe(true);
    expect(maxEntries("week", 1120)).toBe(false);
    expect(maxEntries("day", 1120)).toBe(false);
  });
});

// Hovering an entry shows its full name and time.
describe("an entry's hover text", () => {
  it("is the full name, then the start and end in New York time", () => {
    expect(
      entryTooltip({ title: "A very long anniversary dinner name", allDay: false, startStr: "2026-09-17T17:00:00Z", endStr: "2026-09-17T22:00:00Z" }),
    ).toBe("A very long anniversary dinner name\n5:00 PM – 10:00 PM");
  });

  it("is the start alone without an end, and the name alone for an all-day entry", () => {
    expect(entryTooltip({ title: "Task: Order linens", allDay: false, startStr: "2026-09-17T09:30:00Z", endStr: "" })).toBe(
      "Task: Order linens\n9:30 AM",
    );
    expect(entryTooltip({ title: "Holiday", allDay: true, startStr: "2026-09-17", endStr: "" })).toBe("Holiday");
  });
});

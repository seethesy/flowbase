import { describe, expect, it } from "vitest";
import type { Calendar } from "../../shared/calendar";
import { calendarRange, toCalendarEntries } from "../../src/features/events/calendar-entries";
import {
  calendarViewOf,
  dayOfTap,
  dayParamForTap,
  dayRows,
  monthDays,
  scheduleDays,
  selectedCalendarDay,
} from "../../src/features/events/calendar-days";
import { maxEntries, monthCellLook, monthCells } from "../../src/features/events/calendar-month";

// The phone month grid's day selection and day panel rows, the
// Schedule view and the phone's names in month cells.

const event = (id: string, title: string, start: string, status: "preparation" | "pending" | "finished" = "preparation") => ({
  id,
  title,
  status,
  start,
  end: null,
  clientName: "Juniper & Co.",
  venueName: null,
  guestCount: null,
  salespersonName: null,
  staffCount: 0,
  salespersonId: null,
  leadId: null,
  proposal: null,
  beoId: null,
  eventType: "Gala",
  venueId: null,
  staffIds: [] as string[],
});
const calendar: Calendar = {
  events: [
    event("e1", "Evening gala", "2026-09-17T17:00"),
    event("e2", "Breakfast meeting with the whole planning committee", "2026-09-17T08:30", "pending"),
    event("e3", "Wrap party", "2026-09-17T12:00", "finished"),
    event("e4", "Other day", "2026-09-18T12:00"),
  ],
  layers: {
    production: [],
    shifts: [],
    kitchen: [],
    tasks: [{ id: "t1", title: "Order linens", status: "todo", priority: "normal", due: "2026-09-17T09:00", dueHasTime: true, eventId: null }],
    trucks: [],
    deliveries: [],
  },
};
const grid = { from: "2026-08-30", to: "2026-10-03" };

describe("the selected day (?day=)", () => {
  it("keeps a day the grid shows, also one of the next month's greyed days", () => {
    expect(selectedCalendarDay({ param: "2026-09-17", date: "2026-09-01", today: "2026-12-11", grid })).toBe("2026-09-17");
    expect(selectedCalendarDay({ param: "2026-10-02", date: "2026-09-01", today: "2026-12-11", grid })).toBe("2026-10-02");
  });

  it("selects today by default when the month shown holds it, and nothing otherwise", () => {
    expect(selectedCalendarDay({ param: null, date: "2026-09-01", today: "2026-09-20", grid })).toBe("2026-09-20");
    expect(selectedCalendarDay({ param: null, date: "2026-09-01", today: "2026-12-11", grid })).toBeNull();
  });

  it("ignores a day outside the grid or a malformed one, and stays closed with none", () => {
    expect(selectedCalendarDay({ param: "2026-11-02", date: "2026-09-01", today: "2026-09-20", grid })).toBe("2026-09-20");
    expect(selectedCalendarDay({ param: "2026-09-31", date: "2026-09-01", today: "2026-12-11", grid })).toBeNull();
    expect(selectedCalendarDay({ param: "soon", date: "2026-09-01", today: "2026-12-11", grid })).toBeNull();
    expect(selectedCalendarDay({ param: "none", date: "2026-09-01", today: "2026-09-20", grid })).toBeNull();
  });

  it("moves the selection on another day and closes on the selected one", () => {
    expect(dayParamForTap("2026-09-18", "2026-09-17")).toBe("2026-09-18");
    expect(dayParamForTap("2026-09-17", "2026-09-17")).toBe("none");
    expect(dayParamForTap("2026-09-17", null)).toBe("2026-09-17");
  });

  it("reads the day cell a tap landed in", () => {
    const cell = { getAttribute: (name: string) => (name === "data-date" ? "2026-09-17" : null) };
    const dot = { closest: (selector: string) => (selector.includes("calendar-day") ? cell : null) };
    expect(dayOfTap(dot as unknown as EventTarget)).toBe("2026-09-17");
    expect(dayOfTap({ closest: () => null } as unknown as EventTarget)).toBeNull();
    expect(dayOfTap(null)).toBeNull();
  });
});

describe("a day's rows", () => {
  it("lists that day's entries in time order with time, full name and status or layer", () => {
    const rows = dayRows(toCalendarEntries(calendar, new Set(["tasks"])), "2026-09-17");
    expect(rows.map((row) => row.title)).toEqual([
      "Breakfast meeting with the whole planning committee",
      "Task: Order linens",
      "Wrap party",
      "Evening gala",
    ]);
    expect(rows.map((row) => row.when)).toEqual([
      { kind: "time", time: "08:30" },
      { kind: "time", time: "09:00" },
      { kind: "time", time: "12:00" },
      { kind: "time", time: "17:00" },
    ]);
    expect(rows.map((row) => row.group ?? row.layer)).toEqual(["pending", "tasks", "done", "confirmed"]);
    expect(rows[0].path).toBe("/events/e2");
    expect(rows[1].path).toBe("/tasks/t1");
  });

  it("follows the layers: no Tasks layer, no task rows", () => {
    const rows = dayRows(toCalendarEntries(calendar, new Set()), "2026-09-17");
    expect(rows.map((row) => row.title)).not.toContain("Task: Order linens");
    expect(rows).toHaveLength(3);
  });

  it("is empty for a day with nothing on it", () => {
    expect(dayRows(toCalendarEntries(calendar), "2026-09-19")).toEqual([]);
  });

  it("puts all-day entries first, spans them to their exclusive end, and marks a timed entry's later day", () => {
    const entries = [
      { id: "google:a", title: "Offsite", start: "2026-09-16", end: "2026-09-18", allDay: true, extendedProps: { href: "https://calendar.google.com/a", layer: "google" } },
      { id: "late", title: "Late party", start: "2026-09-16T22:00", end: "2026-09-17T02:00", extendedProps: { path: "/events/x", eventId: "x", group: "confirmed" } },
      { id: "noon", title: "Lunch", start: "2026-09-17T12:00", extendedProps: { path: "/events/y", eventId: "y", group: "confirmed" } },
    ];
    const day = dayRows(entries, "2026-09-17");
    expect(day.map((row) => [row.title, row.when.kind])).toEqual([
      ["Offsite", "all-day"],
      ["Late party", "until"],
      ["Lunch", "time"],
    ]);
    expect(day[0]).toMatchObject({ layer: "google", href: "https://calendar.google.com/a", path: null });
    expect(dayRows(entries, "2026-09-18")).toEqual([]);
  });
});

describe("the Schedule view", () => {
  it("reads view=schedule from the address and keeps the other views and older names", () => {
    expect(calendarViewOf("schedule")).toBe("schedule");
    expect(calendarViewOf("week")).toBe("week");
    expect(calendarViewOf("timeGridDay")).toBe("day");
    expect(calendarViewOf("list")).toBe("month");
    expect(calendarViewOf(null)).toBe("month");
  });

  it("shows and steps by month, like Month view", () => {
    const schedule = calendarRange("schedule", "2026-09-17");
    expect(schedule).toEqual(calendarRange("month", "2026-09-17"));
    expect(schedule.next).toBe("2026-10-01");
    expect(schedule.previous).toBe("2026-08-01");
    expect(monthDays("2026-09-17")).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(monthDays("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("groups the month's entries by day, only days that have any, in time order", () => {
    const entries = toCalendarEntries(calendar, new Set(["tasks"]));
    const days = scheduleDays(entries, "2026-09-01", "2026-09-30");
    expect(days.map((day) => day.day)).toEqual(["2026-09-17", "2026-09-18"]);
    expect(days[0].rows.map((row) => row.title)[0]).toBe("Breakfast meeting with the whole planning committee");
    expect(days[1].rows.map((row) => [row.title, row.group])).toEqual([["Other day", "confirmed"]]);
    expect(scheduleDays(entries, "2026-10-01", "2026-10-31")).toEqual([]);
  });
});

describe("a phone's month cells", () => {
  it("shows names in cells at least 48px wide on a phone, and dots below", () => {
    expect(monthCellLook(49, true)).toBe("names");
    expect(monthCellLook(48, true)).toBe("names");
    expect(monthCellLook(47.9, true)).toBe("dots");
    expect(monthCellLook(39, true)).toBe("dots");
  });

  it("keeps wider screens as they were: chips, and dots below 64px", () => {
    expect(monthCellLook(160, false)).toBe("chips");
    expect(monthCellLook(63, false)).toBe("dots");
    expect(monthCellLook(0, true)).toBe("chips");
  });

  it("shows two names, then +N, in Month only", () => {
    // A 346px grid (390px phone): 49px columns.
    expect(monthCells("month", 346, true)).toMatchObject({ look: "names", maxEvents: 2 });
    // A 276px grid (320px phone): dots, as many as fit.
    expect(monthCells("month", 276, true)).toMatchObject({ look: "dots", maxEvents: maxEntries("month", 276) });
    expect(monthCells("month", 1120, false)).toMatchObject({ look: "chips", maxEvents: maxEntries("month", 1120) });
    expect(monthCells("week", 346, true)).toMatchObject({ look: "chips", maxEvents: false });
  });

  it("asks FullCalendar for 4:3 cells, and 73px tall ones for names", () => {
    // A week is a sixth of the height the aspect ratio gives the grid.
    const weekHeight = (width: number, phone: boolean) => (width - 2) / monthCells("month", width, phone).aspectRatio / 6;
    expect(weekHeight(1122, false)).toBeCloseTo(120.5);
    expect(weekHeight(282, true)).toBeCloseTo(30.5);
    expect(weekHeight(346, true)).toBeCloseTo(73);
    // Before the width is measured the ratio is still a usable number.
    expect(monthCells("month", 0, false).aspectRatio).toBeCloseTo(14 / 9);
  });
});

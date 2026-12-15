import { describe, expect, it } from "vitest";
import {
  dayState,
  entryHours,
  freeLabel,
  groupPeople,
  isOffAllDay,
  shortTime,
  stateDuring,
  unavailableInputSchema,
  usualDayLabel,
  usualWeekInputSchema,
  weekdayOf,
  workState,
  type UsualDay,
} from "../../shared/availability";
import { roleWindow } from "../../shared/schedule";

// Availability's pure rules: who is off from their usual
// week and all-day and part-day Unavailable entries, and the picker's groups.
const ana = { id: "a1000000-0000-4000-8000-000000000001", name: "Ana Diaz" };
const bo = { id: "a1000000-0000-4000-8000-000000000002", name: "Bo Kim" };
const cy = { id: "a1000000-0000-4000-8000-000000000003", name: "Cy Lowe" };
const entry = (userId: string, from: string, to: string, startTime: string | null = null, endTime: string | null = null, note = "") =>
  ({ userId, from, to, startTime, endTime, note });
const all: UsualDay = { mode: "all", from: null, to: null };
const off: UsualDay = { mode: "off", from: null, to: null };
const hours = (from: string, to: string): UsualDay => ({ mode: "hours", from, to });
// 2026-12-14 is a Monday.
const monday = "2026-12-14";
const tuesday = "2026-12-15";
const week = { userId: bo.id, days: [off, hours("17:00", "23:00"), all, all, all, all, all] };

describe("dayState", () => {
  it("counts someone with no usual week and no entries as available every day", () => {
    for (const date of [monday, tuesday, "2026-12-19", "2026-12-20"])
      expect(dayState([], [], ana.id, date).state).toBe("available");
  });
  it("reads the usual week: Not available is off, Hours is part of the day", () => {
    expect(weekdayOf(monday)).toBe(0);
    expect(weekdayOf("2026-12-20")).toBe(6);
    expect(dayState([], [week], bo.id, monday)).toMatchObject({ state: "off", reasons: ["Usual week"] });
    const tue = dayState([], [week], bo.id, tuesday);
    expect(tue.state).toBe("part");
    expect(tue.free).toEqual([[17 * 60, 23 * 60]]);
    expect(dayState([], [week], bo.id, "2026-12-16").state).toBe("available");
    expect(isOffAllDay([], [week], bo.id, monday)).toBe(true);
    expect(isOffAllDay([], [week], bo.id, tuesday)).toBe(false);
  });
  it("covers every day of an all-day entry's range, only for its person", () => {
    const entries = [entry(ana.id, "2026-12-12", "2026-12-14", null, null, "Exam")];
    expect(dayState(entries, [], ana.id, "2026-12-11").state).toBe("available");
    expect(dayState(entries, [], ana.id, "2026-12-12")).toMatchObject({ state: "off", reasons: ["Exam"] });
    expect(dayState(entries, [], ana.id, "2026-12-14").state).toBe("off");
    expect(dayState(entries, [], ana.id, "2026-12-15").state).toBe("available");
    expect(dayState(entries, [], bo.id, "2026-12-12").state).toBe("available");
  });
  it("leaves the rest of the day free for a part-day entry", () => {
    const until4 = [entry(ana.id, "2026-12-18", "2026-12-18", null, "16:00")];
    expect(dayState(until4, [], ana.id, "2026-12-18")).toMatchObject({ state: "part", blocked: [[0, 960]], free: [[960, 1440]], reasons: ["Unavailable"] });
    const evening = [entry(ana.id, "2026-12-18", "2026-12-18", "17:00", null)];
    expect(dayState(evening, [], ana.id, "2026-12-18").free).toEqual([[0, 1020]]);
    // Two entries that together cover the day make it off.
    expect(dayState([...until4, entry(ana.id, "2026-12-18", "2026-12-18", "15:00", null)], [], ana.id, "2026-12-18").state).toBe("off");
  });
  it("adds entries to the usual week's hours", () => {
    const dinner = [entry(bo.id, tuesday, tuesday, "17:00", "19:00", "Class")];
    const state = dayState(dinner, [week], bo.id, tuesday);
    expect(state.free).toEqual([[19 * 60, 23 * 60]]);
    expect(state.reasons).toEqual(["Usual week", "Class"]);
  });
});

describe("stateDuring and the picker's groups", () => {
  const entries = [entry(ana.id, "2026-12-26", "2026-12-26", null, "16:00"), entry(cy.id, "2026-12-26", "2026-12-26")];
  const data = { unavailable: entries, usualWeeks: [] };
  it("puts someone unavailable until 4PM under Part of the day for a 3PM–12AM role", () => {
    const window = roleWindow("3PM–12AM");
    expect(stateDuring(dayState(entries, [], ana.id, "2026-12-26"), window)).toBe("part");
    expect(workState(data, ana.id, "2026-12-26", window)).toEqual({ state: "part", hint: "Free from 4PM", free: "from 4PM" });
    // A 5PM role starts after they're free again.
    expect(workState(data, ana.id, "2026-12-26", roleWindow("5PM–11PM")).state).toBe("available");
    // A morning role is entirely inside the unavailable hours.
    expect(workState(data, ana.id, "2026-12-26", roleWindow("9AM–1PM")).state).toBe("off");
    // No time on the role: the day.
    expect(workState(data, ana.id, "2026-12-26", null).state).toBe("part");
  });
  it("groups people Available, Part of the day, Unavailable, by name in each", () => {
    const grouped = groupPeople([cy, bo, ana], data, "2026-12-26", roleWindow("3PM–12AM"));
    expect(grouped.map((person) => [person.name, person.state])).toEqual([["Bo Kim", "available"], ["Ana Diaz", "part"], ["Cy Lowe", "off"]]);
    expect(grouped[2].hint).toBe("Unavailable");
  });
});

describe("labels and input checks", () => {
  it("writes times and hours briefly", () => {
    expect(shortTime("16:00")).toBe("4PM");
    expect(shortTime("09:30")).toBe("9:30AM");
    expect(shortTime("00:00")).toBe("12AM");
    expect(shortTime(1440)).toBe("12AM");
    expect(entryHours({ startTime: null, endTime: null })).toBe("All day");
    expect(entryHours({ startTime: null, endTime: "16:00" })).toBe("Until 4PM");
    expect(entryHours({ startTime: "17:00", endTime: null })).toBe("From 5PM");
    expect(entryHours({ startTime: "08:00", endTime: "16:00" })).toBe("8AM–4PM");
    expect(freeLabel([[0, 600], [960, 1440]])).toBe("until 10AM, from 4PM");
    expect(usualDayLabel(hours("17:00", "23:00"))).toBe("5PM–11PM");
    expect(usualDayLabel(off)).toBe("—");
    expect(usualDayLabel(undefined)).toBe("All day");
  });
  it("defaults an entry to all day and refuses backwards dates or times", () => {
    expect(unavailableInputSchema.parse({ from: monday, to: monday })).toMatchObject({ startTime: null, endTime: null, note: "" });
    expect(unavailableInputSchema.safeParse({ from: tuesday, to: monday }).success).toBe(false);
    expect(unavailableInputSchema.safeParse({ from: monday, to: monday, startTime: "16:00", endTime: "08:00" }).success).toBe(false);
    expect(unavailableInputSchema.safeParse({ from: monday, to: monday, startTime: "4PM" }).success).toBe(false);
  });
  it("needs seven days and both times for Hours", () => {
    expect(usualWeekInputSchema.safeParse({ days: [all, all, all, all, all, all] }).success).toBe(false);
    expect(usualWeekInputSchema.safeParse({ days: [hours("17:00", "23:00"), all, all, all, all, all, all] }).success).toBe(true);
    expect(usualWeekInputSchema.safeParse({ days: [{ mode: "hours", from: "17:00", to: null }, all, all, all, all, all, all] }).success).toBe(false);
  });
});

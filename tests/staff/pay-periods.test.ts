import { describe, expect, it } from "vitest";
import {
  inPeriod, lengthenedPeriod, nextPaycheckDates, nextPeriod, payScheduleInputSchema, periodLabel, periodLength, periodOf, previousPeriod, weekOf, weeksOf, withSchedule,
  type ScheduleVersion,
} from "../../shared/pay-periods";
import { addLocalDays } from "../../shared/time";

const schedule = { firstDay: "2026-11-02", dueDays: 2, paycheckDays: 5 };
const first: ScheduleVersion[] = [{ ...schedule, appliesFrom: null }];

describe("pay periods", () => {
  it("are two weeks from the first day, with the days hours are due and the paycheck comes", () => {
    expect(periodOf(first, "2026-11-15")).toEqual({ start: "2026-11-02", end: "2026-11-15", dueDate: "2026-11-17", paycheckDate: "2026-11-20" });
    expect(periodOf(first, "2026-11-16")?.start).toBe("2026-11-16");
  });

  it("go back before the first day too", () => {
    expect(periodOf(first, "2026-11-01")).toMatchObject({ start: "2026-10-19", end: "2026-11-01" });
  });

  it("put every day in exactly one period, through a year's end and both clock changes", () => {
    for (let day = "2026-10-01"; day < "2027-04-01"; day = addLocalDays(day, 1)) {
      const period = periodOf(first, day)!;
      expect(inPeriod(period, day)).toBe(true);
      expect(periodLength(period)).toBe(14);
      expect(nextPeriod(first, period)?.start).toBe(addLocalDays(period.end, 1));
      expect(previousPeriod(first, period)?.end).toBe(addLocalDays(period.start, -1));
    }
  });

  it("are none until a schedule is set", () => {
    expect(periodOf([], "2026-11-15")).toBeNull();
    expect(nextPaycheckDates([], 3, "2026-11-10")).toEqual([]);
  });

  it("read as one label, with both years when they differ", () => {
    expect(periodLabel({ start: "2026-11-02", end: "2026-11-15" })).toBe("Nov 2 – Nov 15, 2026");
    expect(periodLabel({ start: "2026-12-28", end: "2027-01-10" })).toBe("Dec 28, 2026 – Jan 10, 2027");
  });
});

describe("a changed schedule", () => {
  // Hours were logged up to the period of Nov 16, so a change counts from Nov 30.
  const changed = withSchedule(first, { firstDay: "2026-12-04", dueDays: 1, paycheckDays: 7 }, "2026-11-30");

  it("leaves the periods with hours as they were", () => {
    expect(periodOf(changed, "2026-11-20")).toEqual(periodOf(first, "2026-11-20"));
    expect(periodOf(changed, "2026-11-29")?.end).toBe("2026-11-29");
  });

  it("makes the first period longer so no day is left out, then counts two weeks", () => {
    const longer = periodOf(changed, "2026-11-30")!;
    expect(longer).toEqual({ start: "2026-11-30", end: "2026-12-17", dueDate: "2026-12-18", paycheckDate: "2026-12-24" });
    expect(periodOf(changed, "2026-12-10")).toEqual(longer);
    expect(nextPeriod(changed, longer)).toMatchObject({ start: "2026-12-18", end: "2026-12-31" });
    expect(lengthenedPeriod(changed, "2026-11-30")).toEqual(longer);
  });

  it("needs no longer period when the new first day falls in step", () => {
    const inStep = withSchedule(first, { ...schedule, firstDay: "2026-11-30", paycheckDays: 9 }, "2026-11-30");
    expect(periodLength(periodOf(inStep, "2026-11-30")!)).toBe(14);
    expect(lengthenedPeriod(inStep, "2026-11-30")).toBeNull();
  });

  it("replaces the whole schedule while nobody has hours, and every version it comes before", () => {
    expect(withSchedule(first, { ...schedule, firstDay: "2026-11-04" }, null)).toEqual([{ ...schedule, firstDay: "2026-11-04", appliesFrom: null }]);
    expect(withSchedule(changed, schedule, "2026-11-30").map((version) => version.appliesFrom)).toEqual([null, "2026-11-30"]);
  });

  it("shows the next paycheck dates for the values typed", () => {
    expect(nextPaycheckDates(first, 3, "2026-11-10")).toEqual(["2026-11-20", "2026-12-04", "2026-12-18"]);
    // A paycheck of an earlier period can still be on its way.
    expect(nextPaycheckDates(first, 1, "2026-11-04")).toEqual(["2026-11-06"]);
    expect(nextPaycheckDates(first, 1, "2026-11-20")).toEqual(["2026-11-20"]);
  });

  it("refuses a paycheck before hours are due", () => {
    const refused = payScheduleInputSchema.safeParse({ ...schedule, dueDays: 5, paycheckDays: 2 });
    expect(refused.error?.issues[0]).toMatchObject({ path: ["paycheckDays"] });
    expect(payScheduleInputSchema.safeParse({ ...schedule, dueDays: 5, paycheckDays: 5 }).success).toBe(true);
  });
});

it("counts weeks from the period's first day", () => {
  const period = { start: "2026-11-02", end: "2026-11-15" };
  expect(weeksOf(period).map((week) => [week.start, week.end])).toEqual([["2026-11-02", "2026-11-08"], ["2026-11-09", "2026-11-15"]]);
  expect([weekOf(period, "2026-11-08"), weekOf(period, "2026-11-09"), weekOf(period, "2026-10-30")]).toEqual([1, 2, null]);
  expect(weeksOf({ start: "2026-11-30", end: "2026-12-17" }).at(-1)).toEqual({ number: 3, start: "2026-12-14", end: "2026-12-17" });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { businessDay } from "../e2e/business-day";
import { taskRowState } from "../../shared/tasks";
import { businessTimeToUtc } from "../../shared/time";

// The task tables spec (tests/e2e/tasks/tasks.spec.ts) seeds a task due
// today at 23:30 and pins the page clock to noon today. It must hold at any time
// of day, so replay its dates and row states with the machine clock just before
// and after midnight in New York, and at noon.
describe("one business day per test", () => {
  afterEach(() => vi.useRealTimers());

  const times: [string, string, string][] = [
    ["23:55 New York", "2026-12-03", "23:55"],
    ["00:05 New York", "2026-12-04", "00:05"],
    ["noon New York", "2026-12-04", "12:00"],
    // Around midnight in UTC too: the CI machine's own zone.
    ["midnight UTC", "2026-12-03", "19:00"],
  ];

  it.each(times)("the due-today row reads as today at %s", (_label, date, time) => {
    vi.useFakeTimers();
    vi.setSystemTime(businessTimeToUtc(date, time));
    const day = businessDay();
    expect(day.today).toBe(date);
    const dueToday = day.at("23:30").toISOString();
    const inThreeDays = day.at("12:00", 3).toISOString();
    // Crossing midnight between the seed and the clock no longer changes the day.
    vi.advanceTimersByTime(10 * 60_000);
    const pageClock = day.at("12:00");
    expect(taskRowState({ status: "todo", dueAt: dueToday }, pageClock)).toBe("today");
    expect(taskRowState({ status: "todo", dueAt: inThreeDays }, pageClock)).toBeNull();
    expect(day.date(3)).toBe(day.at("12:00", 3).toISOString().slice(0, 10));
  });

  it("uses New York's date, not the machine's", () => {
    // 01:30 UTC on Dec 5 is still Dec 4 in New York.
    expect(businessDay(new Date("2026-12-05T01:30:00Z")).today).toBe("2026-12-04");
  });
});

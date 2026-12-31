import { describe, expect, it } from "vitest";
import { changeLines, endsNextDay, hoursText, hoursTotals, overallStatus, overlapMessage, rateTotals, spanOf, spansOverlap, typedHours, type HoursRow, type ShownRate, type Span } from "../../shared/work-hours";

const hours = (date: string, start: string, end: string) => {
  const typed = typedHours(date, start, end);
  return typed === null ? null : hoursText(typed);
};
const span = (date: string, start: string, end: string) => spanOf(date, start, end) as Span;

describe("the hours of a row", () => {
  it("are the time between In and Out, to two decimals", () => {
    expect(hours("2026-11-05", "08:30", "14:40")).toBe("6.17");
    expect(hours("2026-11-05", "14:00", "23:00")).toBe("9.00");
    expect(hours("2026-11-05", "14:00", "23:40")).toBe("9.67");
  });

  it("run into the next day when Out is earlier than In", () => {
    expect(hours("2026-11-05", "14:00", "02:00")).toBe("12.00");
    expect(endsNextDay("14:00", "02:00")).toBe(true);
    expect(endsNextDay("08:30", "14:40")).toBe(false);
  });

  it("count the time that passed through a clock change", () => {
    expect(hours("2026-10-31", "22:00", "06:00")).toBe("9.00");
    expect(hours("2026-03-07", "22:00", "06:00")).toBe("7.00");
  });

  it("can't be the same time, or one the clocks skip", () => {
    expect(spanOf("2026-11-05", "09:00", "09:00")).toMatchObject({ field: "end" });
    expect(spanOf("2026-03-08", "02:30", "09:00")).toMatchObject({ field: "start", error: expect.stringContaining("Mar 8, 2026") });
    expect(spanOf("2026-03-07", "22:00", "02:30")).toMatchObject({ field: "end" });
    expect(hours("2026-11-05", "09:00", "")).toBeNull();
  });
});

describe("overlapping rows", () => {
  it("share time, and rows that only touch don't", () => {
    expect(spansOverlap(span("2026-11-05", "09:00", "12:00"), span("2026-11-05", "11:59", "13:00"))).toBe(true);
    expect(spansOverlap(span("2026-11-05", "09:00", "12:00"), span("2026-11-05", "12:00", "13:00"))).toBe(false);
    expect(spansOverlap(span("2026-11-05", "20:00", "02:00"), span("2026-11-06", "01:00", "03:00"))).toBe(true);
  });
  it("name the row in the way", () => {
    expect(overlapMessage({ date: "2026-11-05", start: "14:00", end: "23:00", position: "Server" }))
      .toBe("This overlaps 2:00 PM to 11:00 PM on Nov 5, 2026 (Server).");
  });
});

const rate = (rateCents: number, color: ShownRate["color"]): ShownRate => ({ payType: "hourly", rateCents, color, scope: "company" });
const row = (date: string, amount: number, of: Partial<HoursRow> = {}) => ({ date, hours: amount, carried: false, position: "Server", rate: rate(2000, "yellow"), ...of });

describe("totals", () => {
  const period = { start: "2026-11-02", end: "2026-11-15" };
  it("add up each week from the period's first day and mark one over 40 hours", () => {
    const totals = hoursTotals(period, [row("2026-11-02", 3000), row("2026-11-08", 825), row("2026-11-09", 4000), row("2026-11-15", 350)]);
    expect(totals.hours).toBe(8175);
    expect(totals.weeks.map((week) => [week.hours, week.over])).toEqual([[3825, false], [4350, true]]);
  });
  it("don't mark a week of exactly 40 hours", () => {
    expect(hoursTotals(period, [row("2026-11-02", 4000)]).weeks[0].over).toBe(false);
  });
  it("count hours carried over from an earlier period, and in none of its weeks", () => {
    const totals = hoursTotals(period, [row("2026-10-30", 500, { carried: true }), row("2026-11-02", 100)]);
    expect([totals.hours, totals.carried, totals.weeks[0].hours]).toEqual([600, 500, 100]);
  });
  it("are split by pay rate", () => {
    const totals = rateTotals([
      row("2026-11-05", 400), row("2026-11-05", 300, { position: "Bartender", rate: rate(2700, "purple") }), row("2026-11-06", 100),
      row("2026-11-06", 50, { position: "Pilot", rate: null }),
    ]);
    expect(totals.map((total) => [total.rate?.rateCents ?? null, total.positions, total.hours]))
      .toEqual([[2700, ["Bartender"], 300], [2000, ["Server"], 500], [null, ["Pilot"], 50]]);
  });
});

it("gives a person the status furthest from approved", () => {
  expect(overallStatus(["approved", "submitted"])).toBe("submitted");
  expect(overallStatus(["approved", "not_submitted", "submitted"])).toBe("not_submitted");
  expect(overallStatus(["approved"])).toBe("approved");
  expect(overallStatus([])).toBe("not_submitted");
});

it("says what changed on a row, a line each", () => {
  const before = { date: "2026-11-05", start: "09:00", end: "17:30", position: "Server", event: null };
  expect(changeLines({ before, after: { ...before, end: "17:00", event: "Harbor Gala" } }))
    .toEqual(["Out: 5:30 PM → 5:00 PM", "Event: None → Harbor Gala"]);
});

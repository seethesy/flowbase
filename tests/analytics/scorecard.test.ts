import { describe, expect, it } from "vitest";
import { answerValue, noFacts, type Answer, type BookingFact, type EventFact, type Facts } from "../../shared/analytics";
import { noTargets, type StoredTargets } from "../../shared/analytics-targets";
import type { DateRange } from "../../shared/report-periods";
import { changeOnLastYear, lastYearOf, periodNames, scorecardOf, scorecardReach, scorecardSchema, trendRange, type Scorecard, type ScorecardFigure } from "../../shared/scorecard";

const april: DateRange = { from: "2026-04-01", to: "2026-04-30" };
const event = (date: string, revenueCents: number | null, costCents: number | null = null, values: Partial<EventFact> = {}): EventFact =>
  ({ date, eventType: "Wedding", finished: true, revenueCents, costCents, costsComplete: costCents !== null, ...values });
const booking = (date: string, valueCents: number | null, eventType = "Wedding"): BookingFact => ({ date, eventType, valueCents });
const of = (facts: Partial<Facts>, values: Partial<Parameters<typeof scorecardOf>[0]> = {}): Scorecard =>
  scorecardSchema.parse(scorecardOf({ range: april, today: "2026-12-24", types: [], targets: { years: {} }, hidden: [], ...values, facts: { ...noFacts, ...facts } }));
const number = (value: number, records = 1): Answer => (value === 0 ? { state: "zero", value: 0, records, leftOut: [] } : { state: "value", value, records, leftOut: [] });
const none: Answer = { state: "no_records", records: 0, leftOut: [] };
const move = (figure: ScorecardFigure, now: Answer, before: Answer) => {
  const { amount, percent } = changeOnLastYear(figure, now, before);
  return [answerValue(amount), answerValue(percent)];
};

describe("a move since last year", () => {
  it("is an amount and its percentage for money and counts", () => {
    expect(move("revenue", number(1_200_000), number(1_000_000))).toEqual([200_000, 20]);
    expect(move("bookings", number(3), number(4))).toEqual([-1, -25]);
  });
  it("is points for a margin, never a percentage of one", () => {
    expect(move("margin", number(25), number(20))).toEqual([5, null]);
  });
  it("keeps its amount where last year has nothing to be a percentage of", () => {
    expect(move("revenue", number(1_200_000), none)).toEqual([1_200_000, null]);
    expect(move("revenue", number(1_200_000), number(0))).toEqual([1_200_000, null]);
    expect(move("average_event_value", number(400_000), none)).toEqual([400_000, null]);
  });
  it("falls to nothing where this year has no records", () => {
    expect(move("revenue", none, number(1_000_000))).toEqual([-1_000_000, -100]);
    // No bookings have no average, and no events no margin.
    expect(move("average_event_value", none, number(400_000))).toEqual([null, null]);
    expect(move("margin", none, number(20))).toEqual([null, null]);
    expect(move("margin", number(25), none)).toEqual([null, null]);
  });
});

describe("the dates a period is compared with", () => {
  it("are as many days of last year's as the period has had", () => {
    // October 1 to November 9 is 40 days.
    expect(lastYearOf({ from: "2026-10-01", to: "2026-12-31" }, "2026-11-09")).toEqual({ range: { from: "2025-10-01", to: "2025-11-09" }, elapsed: 40 });
    expect(lastYearOf({ from: "2026-12-01", to: "2026-12-31" }, "2026-12-23")).toEqual({ range: { from: "2025-12-01", to: "2025-12-23" }, elapsed: 23 });
    // Its first day, and never past the end of last year's.
    expect(lastYearOf(april, "2026-04-01")).toEqual({ range: { from: "2025-04-01", to: "2025-04-01" }, elapsed: 1 });
    expect(lastYearOf({ from: "2028-02-01", to: "2028-02-29" }, "2028-02-28").range).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });
  it("are the whole of last year's once the period is over, or before it begins", () => {
    const whole = { from: "2025-04-01", to: "2025-04-30" };
    expect(lastYearOf(april, "2026-04-30")).toEqual({ range: whole, elapsed: null });
    expect(lastYearOf(april, "2026-07-01")).toEqual({ range: whole, elapsed: null });
    expect(lastYearOf(april, "2026-03-31")).toEqual({ range: whole, elapsed: 0 });
  });
  it("are named by their month in this year, and in full in any other", () => {
    expect(periodNames(april, "2026-12-24")).toEqual({ now: "April", before: "last April" });
    expect(periodNames(april, "2027-01-02")).toEqual({ now: "April 2026", before: "April 2025" });
    expect(periodNames({ from: "2026-01-01", to: "2026-12-31" }, "2026-12-24")).toEqual({ now: "2026", before: "2025" });
  });
});

describe("the scorecard", () => {
  it("holds the period's five figures beside last year's", () => {
    const report = of({
      events: [event("2026-04-10", 800_000, 600_000), event("2025-04-11", 500_000, 400_000), event("2026-05-01", 999_900, 1)],
      bookings: [booking("2026-04-02", 300_000), booking("2026-04-20", 500_000), booking("2025-04-20", 100_000)],
    });
    const read = (when: "now" | "before") => Object.values(report.figures).map((figure) => answerValue(figure[when]));
    expect(read("now")).toEqual([800_000, 200_000, 25, 2, 400_000]);
    expect(read("before")).toEqual([500_000, 100_000, 20, 1, 100_000]);
    expect(report.elapsed).toBeNull();
  });

  it("gives April the part of the year's target it had of last year's revenue", () => {
    const targets: StoredTargets = { years: { 2026: { ...noTargets, revenue: 12_000_000, bookings: 365 } } };
    const facts = { events: [event("2025-04-11", 1_000_000), event("2025-09-01", 9_000_000)] };
    const report = of(facts, { targets });
    expect(report.figures.revenue.target).toBe(1_200_000);
    expect(report.trend.month.rows.map(({ figures }) => figures.revenue.target)).toEqual([0, 0, 0, 1_200_000, 0, 0, 0, 0, 10_800_000, 0, 0, 0]);
    expect(report.trend.month.total.figures.revenue.target).toBe(12_000_000);
    // No booking last year: by days.
    expect(report.figures.bookings.target).toBe(30);
    expect(report.figures.profit.target).toBeNull();
    // The targets are for every event type together.
    expect(of(facts, { targets, types: ["wedding"] }).figures.revenue.target).toBeNull();
  });

  it("shares a target for next year as the last year that is over was, not the one still running", () => {
    const events = [event("2025-04-11", 1_000_000), event("2025-09-01", 3_000_000), event("2026-01-10", 9_000_000)];
    const targets: StoredTargets = { years: { 2027: { ...noTargets, revenue: 12_000_000 } } };
    const next = { range: { from: "2027-04-01", to: "2027-04-30" }, targets };
    expect(of({ events }, { ...next, today: "2026-04-10" }).figures.revenue.target).toBe(3_000_000);
    // Once 2026 is over, it is the one to follow.
    expect(of({ events }, { ...next, today: "2027-01-01" }).figures.revenue.target).toBe(0);
  });

  it("keeps a winter together across the year end, against the winter before", () => {
    const report = of({
      events: [
        event("2026-12-20", 100_000), event("2027-01-15", 200_000), event("2027-02-28", 300_000),
        event("2025-12-20", 10_000), event("2026-01-15", 20_000), event("2026-02-28", 30_000),
      ],
    }, { range: { from: "2027-02-01", to: "2027-02-28" }, today: "2027-06-01" });
    const [winter] = report.trend.season.rows;
    expect(winter).toMatchObject({ label: "Winter 2027", from: "2026-12-01", to: "2027-02-28", lastYear: { from: "2025-12-01", to: "2026-02-28" } });
    expect(answerValue(winter.figures.revenue.now)).toBe(600_000);
    expect(answerValue(winter.figures.revenue.before)).toBe(60_000);
    expect(report.trend.season.rows.map(({ label }) => label)).toEqual(["Winter 2027", "Spring 2027", "Summer 2027", "Fall 2027", "Winter 2028"]);
  });

  it("compares the running month by its days so far, in the year as in the period", () => {
    const report = of({ events: [event("2026-12-10", 100_000), event("2025-12-10", 50_000), event("2025-12-30", 70_000)] }, { range: { from: "2026-12-01", to: "2026-12-31" } });
    expect(report.elapsed).toBe(24);
    expect(answerValue(report.figures.revenue.before)).toBe(50_000);
    expect(answerValue(report.trend.month.rows[11].figures.revenue.before)).toBe(50_000);
    expect(answerValue(report.trend.month.total.figures.revenue.before)).toBe(50_000);
  });

  it("follows the event types, and lists the period by each, last year's too", () => {
    const facts = {
      events: [event("2026-04-10", 800_000), event("2026-04-12", 300_000, null, { eventType: "Corporate" }), event("2025-04-12", 100_000, null, { eventType: "Social" }), event("2026-04-13", 5_000, null, { eventType: "" })],
    };
    const report = of(facts);
    expect(report.types.map(({ key, label, figures }) => [key, label, answerValue(figures.revenue.now), answerValue(figures.revenue.before)])).toEqual([
      ["corporate", "Corporate", 300_000, null], ["social", "Social", null, 100_000], ["wedding", "Wedding", 800_000, null], ["", "", 5_000, null],
    ]);
    expect(answerValue(of(facts, { types: ["Wedding"] }).figures.revenue.now)).toBe(800_000);
    expect(of(facts, { types: ["Wedding"] })).toMatchObject({ chosen: ["Wedding"], types: [{ key: "wedding" }] });
  });

  it("hides what the person may not see, its target with it", () => {
    const report = of({ events: [event("2026-04-10", 800_000, 600_000)] }, { hidden: ["profit", "margin"], targets: { years: { 2026: { ...noTargets, profit: 100 } } } });
    for (const figures of [report.figures, report.trend.quarter.rows[1].figures, report.types[0].figures]) {
      expect(figures.profit).toEqual({ now: { state: "not_allowed", records: 0, leftOut: [] }, before: { state: "not_allowed", records: 0, leftOut: [] }, target: null });
      expect(answerValue(figures.revenue.now)).toBe(800_000);
    }
  });

  it("counts the events with incomplete costs that profit leaves out", () => {
    const report = of({ events: [event("2026-04-10", 800_000, 600_000), event("2026-04-11", 900_000), event("2026-04-12", 900_000, 100, { costsComplete: false })] });
    expect(report.figures.profit.now).toMatchObject({ value: 200_000, records: 1, leftOut: [{ reason: "costs_incomplete", count: 2 }] });
  });

  it("runs across the year the period is in, or the period itself across years", () => {
    expect(trendRange(april)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    const across = { from: "2025-07-01", to: "2026-06-30" };
    expect(trendRange(across)).toEqual(across);
    expect(of({}, { range: across }).trend.month.rows).toHaveLength(12);
    // Its records reach back over the winters and the year each target follows.
    expect(scorecardReach(april, "2026-04-30")).toEqual({ from: "2024-01-01", to: "2027-02-28" });
    // Next year's target follows the year before this one.
    expect(scorecardReach({ from: "2028-01-01", to: "2028-01-31" }, "2026-04-30")).toEqual({ from: "2025-01-01", to: "2029-02-28" });
  });
});

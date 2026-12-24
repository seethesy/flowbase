import { describe, expect, it } from "vitest";
import { describeTargets, monthShares, noTargets, targetOver, targetsInputSchema, type YearTargets } from "../../shared/analytics-targets";
import type { DateRange } from "../../shared/report-periods";

const targets = (values: Partial<YearTargets>): YearTargets => ({ ...noTargets, ...values });
const april: DateRange = { from: "2026-04-01", to: "2026-04-30" };
const year: DateRange = { from: "2026-01-01", to: "2026-12-31" };
// Last year: April brought $10,000 of $100,000, the other months the rest evenly.
const lastYear = Array.from({ length: 12 }, (_, month) => (month === 3 ? 1_000_000 : 9_000_000 / 11));
const seasonal = (each: number) => monthShares(each, lastYear);
const even = (each: number) => monthShares(each, []);

describe("a month's part of a yearly target", () => {
  it("is the part it brought last year", () => {
    expect(targetOver("revenue", april, { 2026: targets({ revenue: 12_000_000 }) }, seasonal)).toBe(1_200_000);
  });

  it("is its days' part with nothing last year to follow", () => {
    const shares = even(2026);
    expect(shares).toHaveLength(12);
    expect(shares[3]).toBeCloseTo(30 / 365);
    expect(even(2028)[1]).toBeCloseTo(29 / 366);
    expect(targetOver("revenue", april, { 2026: targets({ revenue: 36_500_000 }) }, even)).toBe(3_000_000);
  });

  it("is nothing for a month that lost money", () => {
    const shares = monthShares(2026, [-500, 1_000, 3_000, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(shares.slice(0, 3)).toEqual([0, 0.25, 0.75]);
    // A year of losses has no shape to follow.
    expect(monthShares(2026, Array.from({ length: 12 }, () => -500))[0]).toBeCloseTo(31 / 365);
  });
});

describe("a period's target", () => {
  const years = { 2026: targets({ revenue: 12_000_000, margin: 30, average_event_value: 500_000, bookings: 24 }) };
  it("is the sum of its months, and the whole year's is the year's", () => {
    expect(targetOver("revenue", year, years, seasonal)).toBe(12_000_000);
    const quarter = targetOver("revenue", { from: "2026-04-01", to: "2026-06-30" }, years, seasonal)!;
    expect(quarter).toBe(Math.round(12_000_000 * (0.1 + (2 * 0.9) / 11)));
  });

  it("counts a part of a month by its days", () => {
    expect(targetOver("revenue", { from: "2026-04-01", to: "2026-04-15" }, years, seasonal)).toBe(600_000);
    expect(targetOver("revenue", { from: "2026-04-10", to: "2026-04-10" }, years, seasonal)).toBe(40_000);
  });

  it("is the same margin and average for any part of the year", () => {
    for (const range of [april, year, { from: "2026-02-11", to: "2026-05-02" }]) {
      expect(targetOver("margin", range, years, seasonal)).toBe(30);
      expect(targetOver("average_event_value", range, years, seasonal)).toBe(500_000);
    }
  });

  it("weighs two years' targets by their days, and needs both", () => {
    const across: DateRange = { from: "2026-12-01", to: "2027-01-31" };
    expect(targetOver("margin", across, years, even)).toBeNull();
    expect(targetOver("margin", across, { ...years, 2027: targets({ margin: 40 }) }, even)).toBe(35);
    expect(targetOver("revenue", across, { 2026: targets({ revenue: 36_500_000 }), 2027: targets({ revenue: 73_000_000 }) }, even)).toBe(3_100_000 + 6_200_000);
  });

  it("keeps a decimal of a booking, so the months add up to the year", () => {
    expect(targetOver("bookings", april, { 2026: targets({ bookings: 73 }) }, even)).toBe(6);
    expect(targetOver("bookings", april, { 2026: targets({ bookings: 40 }) }, even)).toBe(3.3);
    expect(targetOver("bookings", year, { 2026: targets({ bookings: 40 }) }, even)).toBe(40);
    expect(targetOver("bookings", april, { 2026: targets({ bookings: 5 }) }, even)).toBe(0.4);
  });

  it("is none without one", () => {
    expect(targetOver("profit", april, years, seasonal)).toBeNull();
    expect(targetOver("revenue", april, {}, seasonal)).toBeNull();
  });
});

describe("what an Admin may set", () => {
  const input = (values: Partial<YearTargets>) => targetsInputSchema.safeParse({ ...targets(values), updatedAt: null });
  it("takes any of the five, or none", () => {
    expect(input({}).success).toBe(true);
    expect(input({ revenue: 12_000_000, profit: 3_000_000, margin: 32.5, bookings: 60, average_event_value: 800_000 }).success).toBe(true);
  });
  it.each<[Partial<YearTargets>, string]>([
    [{ revenue: 0 }, "A target must be more than zero."],
    [{ margin: 101 }, "A margin is at most 100%."],
    [{ bookings: 2.5 }, "Bookings must be a whole number."],
  ])("refuses %j", (values, message) => {
    expect(input(values).error?.issues[0].message).toBe(message);
  });
  it("reads in History as it reads on the form", () => {
    expect(describeTargets(2026, targets({ revenue: 12_000_000, margin: 32.5, bookings: 1_200, average_event_value: 812_550 }))).toEqual({
      "2026 Revenue": "$120,000", "2026 Profit": null, "2026 Margin": "32.5%", "2026 Bookings": "1,200", "2026 Average Event Value": "$8,125.50",
    });
  });
});

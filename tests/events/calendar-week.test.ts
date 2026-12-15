import { describe, expect, it } from "vitest";
import { weekRange } from "../../src/features/events/calendar-week";

// The This week and Next week cards .
describe("This week and Next week ranges", () => {
  it("are today to today + 7 and today + 8 to today + 14", () => {
    expect(weekRange("this-week", "2026-12-02")).toEqual({ from: "2026-12-02", to: "2026-12-09" });
    expect(weekRange("next-week", "2026-12-02")).toEqual({ from: "2026-12-10", to: "2026-12-16" });
  });

  it("run across a month and a year end", () => {
    expect(weekRange("this-week", "2026-12-28")).toEqual({ from: "2026-12-28", to: "2027-01-04" });
    expect(weekRange("next-week", "2026-12-28")).toEqual({ from: "2027-01-05", to: "2027-01-11" });
    expect(weekRange("next-week", "2027-02-25")).toEqual({ from: "2027-03-05", to: "2027-03-11" });
  });
});

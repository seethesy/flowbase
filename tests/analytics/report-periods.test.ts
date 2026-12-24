import { describe, expect, it } from "vitest";
import { choiceRange, describeRange, periodOf, periodsIn, samePeriodLastYear } from "../../shared/report-periods";

const range = (from: string, to: string) => ({ from, to });

describe("the month, quarter, season and year a date falls in", () => {
  it("covers whole calendar periods, a leap February included", () => {
    expect(periodOf("month", "2028-02-10")).toEqual({ key: "2028-02", label: "February 2028", range: range("2028-02-01", "2028-02-29") });
    expect(periodOf("quarter", "2026-05-31")).toEqual({ key: "2026-Q2", label: "Q2 2026", range: range("2026-04-01", "2026-06-30") });
    expect(periodOf("quarter", "2026-12-31").range).toEqual(range("2026-10-01", "2026-12-31"));
    expect(periodOf("year", "2026-12-31")).toEqual({ key: "2026", label: "2026", range: range("2026-01-01", "2026-12-31") });
  });

  it("runs Winter from December to February, named by the year of its January", () => {
    const winter = { key: "2027-S1", label: "Winter 2027", range: range("2026-12-01", "2027-02-28") };
    for (const date of ["2026-12-01", "2027-01-15", "2027-02-28"]) expect(periodOf("season", date)).toEqual(winter);
    expect(periodOf("season", "2026-03-01")).toMatchObject({ label: "Spring 2026", range: range("2026-03-01", "2026-05-31") });
    expect(periodOf("season", "2026-08-31")).toMatchObject({ label: "Summer 2026", range: range("2026-06-01", "2026-08-31") });
    expect(periodOf("season", "2026-11-30")).toMatchObject({ label: "Fall 2026", range: range("2026-09-01", "2026-11-30") });
  });

  it("lists every period a range touches, in order", () => {
    expect(periodsIn("month", range("2025-11-20", "2026-02-02")).map((period) => period.key)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(periodsIn("season", range("2026-01-01", "2026-12-31")).map((period) => period.label)).toEqual(["Winter 2026", "Spring 2026", "Summer 2026", "Fall 2026", "Winter 2027"]);
    expect(periodsIn("quarter", range("2026-02-01", "2026-04-01")).map((period) => period.label)).toEqual(["Q1 2026", "Q2 2026"]);
  });
});

describe("a range in words", () => {
  it("names whole months and years, and otherwise the two dates", () => {
    expect(describeRange(range("2026-04-01", "2026-04-30"))).toBe("April 2026");
    expect(describeRange(range("2026-04-01", "2026-06-30"))).toBe("April to June 2026");
    expect(describeRange(range("2026-01-01", "2026-12-31"))).toBe("2026");
    expect(describeRange(range("2026-01-01", "2026-12-23"))).toBe("Jan 1 to Dec 23, 2026");
    expect(describeRange(range("2025-05-01", "2026-04-30"))).toBe("May 2025 to April 2026");
    expect(describeRange(range("2026-01-05", "2026-03-12"))).toBe("Jan 5 to Mar 12, 2026");
    expect(describeRange(range("2025-12-30", "2026-01-02"))).toBe("Dec 30, 2025 to Jan 2, 2026");
    expect(describeRange(range("2026-01-05", "2026-01-05"))).toBe("Jan 5, 2026");
  });
});

describe("the Period choices", () => {
  it("stand for whole calendar periods around today", () => {
    const today = "2026-05-15";
    expect(choiceRange("this-month", today)).toEqual(range("2026-05-01", "2026-05-31"));
    expect(choiceRange("last-month", today)).toEqual(range("2026-04-01", "2026-04-30"));
    expect(choiceRange("last-month", "2026-01-31")).toEqual(range("2025-12-01", "2025-12-31"));
    expect(choiceRange("this-quarter", today)).toEqual(range("2026-04-01", "2026-06-30"));
    expect(choiceRange("this-year", today)).toEqual(range("2026-01-01", "2026-12-31"));
    expect(choiceRange("last-12-months", today)).toEqual(range("2025-06-01", "2026-05-31"));
    expect(choiceRange(range("2026-01-05", "2026-01-09"), today)).toEqual(range("2026-01-05", "2026-01-09"));
  });

  it("compare with the same dates a year earlier, a month's end staying a month's end", () => {
    expect(samePeriodLastYear(range("2028-02-01", "2028-02-29"))).toEqual(range("2027-02-01", "2027-02-28"));
    expect(samePeriodLastYear(range("2029-02-01", "2029-02-28"))).toEqual(range("2028-02-01", "2028-02-29"));
    expect(samePeriodLastYear(range("2026-01-05", "2026-03-12"))).toEqual(range("2025-01-05", "2025-03-12"));
    expect(samePeriodLastYear(range("2026-01-01", "2026-12-31"))).toEqual(range("2025-01-01", "2025-12-31"));
  });
});

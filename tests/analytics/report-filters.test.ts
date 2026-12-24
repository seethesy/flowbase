import { describe, expect, it } from "vitest";
import { analyticsLink } from "../../shared/analytics-tabs";
import { defaultFilters, filtersFrom, filtersTo, isDefaultFilters, type ReportFilters } from "../../shared/report-filters";
import { linkFrom, matchNavigation, navigationGroups, tabLink } from "../../src/app/navigation";

const from = (search: string) => filtersFrom(new URLSearchParams(search));
const to = (filters: ReportFilters, search = "") => filtersTo(new URLSearchParams(search), filters).toString();

describe("the filters in the address", () => {
  it("leaves the address clean for This Month and every event type", () => {
    expect(from("")).toEqual(defaultFilters);
    expect(isDefaultFilters(from(""))).toBe(true);
    expect(to(defaultFilters, "period=last-month&type=Wedding")).toBe("");
  });

  it.each<[string, ReportFilters]>([
    ["period=last-month", { period: "last-month", types: [] }],
    ["period=last-12-months&type=Wedding", { period: "last-12-months", types: ["Wedding"] }],
    ["from=2026-04-01&to=2026-04-30&type=Wedding&type=Arts+%26+Crafts", { period: { from: "2026-04-01", to: "2026-04-30" }, types: ["Wedding", "Arts & Crafts"] }],
  ])("reads and writes %s", (search, filters) => {
    expect(from(search)).toEqual(filters);
    expect(to(filters)).toBe(search);
    expect(isDefaultFilters(filters)).toBe(false);
  });

  it("keeps the address's other keys", () => {
    expect(to({ period: "this-year", types: [] }, "open=revenue&period=last-month")).toBe("open=revenue&period=this-year");
  });

  it.each([
    ["a period there is none of", "period=yesterday"],
    ["one date", "from=2026-04-01"],
    ["a day no month has", "from=2026-02-31&to=2026-03-31"],
    ["dates the wrong way round", "from=2026-04-30&to=2026-04-01"],
    ["more than ten years", "from=2001-01-01&to=2026-04-01"],
    ["years no report covers", "from=1999-01-01&to=1999-12-31"],
    ["a blank type", "type=&type=+"],
  ])("falls back to the default for %s", (_, search) => {
    expect(from(search)).toEqual(defaultFilters);
  });

  it("keeps a good part beside a bad one, and one of each type whatever its capitals", () => {
    expect(from("from=2026-04-01&period=last-month&type=Wedding&type=Gala&type=wedding")).toEqual({ period: "last-month", types: ["Wedding", "Gala"] });
  });
});

describe("the links between Analytics' tabs", () => {
  const tabs = navigationGroups.find((group) => group.copyId === "analytics")!.tabs;
  const [overview, sales] = tabs;

  it("carry the period and event types, and nothing else", () => {
    const search = "?from=2026-04-01&to=2026-04-30&type=Wedding&type=Corporate&open=revenue";
    expect(tabLink(sales, overview, search)).toBe("/analytics/sales?from=2026-04-01&to=2026-04-30&type=Wedding&type=Corporate");
    expect(tabLink(sales, overview, "")).toBe(analyticsLink("sales"));
  });

  it("carry nothing to or from another heading's page", () => {
    const pipeline = navigationGroups.find((group) => group.copyId === "sales")!.tabs[0];
    expect(tabLink(pipeline, overview, "?period=last-month")).toBe("/sales/pipeline");
    expect(tabLink(overview, pipeline, "?period=last-month")).toBe("/analytics/overview");
  });

  it("are the same from the heading and the breadcrumb", () => {
    const here = matchNavigation("/analytics/sales");
    expect(linkFrom(here, "?period=last-month&open=revenue", "/analytics/overview")).toBe("/analytics/overview?period=last-month");
    expect(linkFrom(here, "?period=last-month", "/sales/pipeline")).toBe("/sales/pipeline");
    expect(linkFrom(here, "?period=last-month", "/")).toBe("/");
    expect(linkFrom(matchNavigation("/sales/pipeline"), "?period=last-month", "/analytics/overview")).toBe("/analytics/overview");
    expect(linkFrom(null, "?period=last-month", "/analytics/overview")).toBe("/analytics/overview");
  });
});

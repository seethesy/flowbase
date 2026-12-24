import { describe, expect, it } from "vitest";
import { changeBetween, type Answer } from "../../shared/analytics";
import { describeChange, formatCell, formatChange, formatFigure, formatTick, hasCents } from "../../src/components/reports/format";
import { niceTicks, spread } from "../../src/components/reports/plot";
import { addUp, colorSeries, foldSeries, isFlat, OTHER_KEY, seriesColor, totalOf } from "../../src/components/reports/series";

const answer = (value: number): Answer => ({ state: value ? "value" : "zero", value, records: 3, leftOut: [] }) as Answer;

describe("a report's numbers", () => {
  it("writes whole dollars on charts, and cents only for an amount under a dollar", () => {
    expect([1_200_050, -80_000, 0, 40].map((cents) => formatFigure(cents, "money"))).toEqual(["$12,001", "-$800", "$0", "$0.40"]);
    // Half a dollar rounds away from zero for a loss too.
    expect([150, -150].map((cents) => formatFigure(cents, "money"))).toEqual(["$2", "-$2"]);
  });
  it("writes percentages to one place and counts whole", () => {
    expect([14, 14.25, 100 / 3, -0.01].map((value) => formatFigure(value, "percent"))).toEqual(["14%", "14.3%", "33.3%", "0%"]);
    expect(formatFigure(1234, "count")).toBe("1,234");
  });
  it("writes a unit price with its cents, and up to four places under a dollar", () => {
    expect([250, 100_000, 50, 100 / 12, -12.5, -0.001].map((cents) => formatFigure(cents, "unit_price"))).toEqual(["$2.50", "$1,000.00", "$0.50", "$0.0833", "-$0.125", "$0.00"]);
    expect(formatCell(200, "unit_price", false)).toBe("$2.00");
    expect([0, 250, 250_000].map((tick) => formatTick(tick, "unit_price"))).toEqual(["$0.00", "$2.50", "$2.5K"]);
    expect(describeChange(changeBetween("money", answer(250), answer(200)), "unit_price")).toBe("+$0.50 (+25%)");
  });
  it("gives a table cents in every row once one row has them", () => {
    expect(hasCents([100_000, null])).toBe(false);
    expect(hasCents([100_000, 100_050])).toBe(true);
    expect([formatCell(100_000, "money", true), formatCell(100_050, "money", true), formatCell(100_000, "money", false)]).toEqual(["$1,000.00", "$1,000.50", "$1,000"]);
  });
  it("shortens an axis", () => {
    expect([0, 250_000, 8_000_000, 120_000_000, -250_000].map((tick) => formatTick(tick, "money"))).toEqual(["$0", "$2.5K", "$80K", "$1.2M", "-$2.5K"]);
    expect(formatTick(1500, "count")).toBe("1.5K");
  });
  it("says a move between two percentages in points", () => {
    expect(formatChange(25 - 20, "percent")).toBe("+5 points");
    expect([1, -2.5, 0].map((value) => formatChange(value, "percent"))).toEqual(["+1 point", "-2.5 points", "0 points"]);
    expect(describeChange(changeBetween("percent", answer(25), answer(20)), "percent")).toBe("+5 points");
  });
  it("says a move in money or records with its percentage, where there is one", () => {
    expect(describeChange(changeBetween("money", answer(1_200_000), answer(1_000_000)), "money")).toBe("+$2,000 (+20%)");
    expect(describeChange(changeBetween("count", answer(3), answer(0)), "count")).toBe("+3");
    // Too small a share to write says only the amount.
    expect(describeChange(changeBetween("money", answer(1_000_200_000), answer(1_000_000_000)), "money")).toBe("+$2,000");
    expect(describeChange(changeBetween("count", answer(3), { state: "no_records", records: 0, leftOut: [] }), "count")).toBeNull();
  });
});

describe("a chart's scale", () => {
  it("runs from zero in round steps past the largest value", () => {
    expect(niceTicks([1_845_000], "money")).toEqual([0, 500_000, 1_000_000, 1_500_000, 2_000_000]);
    expect(niceTicks([3], "count")).toEqual([0, 1, 2, 3]);
    expect(niceTicks([0], "percent")).toEqual([0, 1]);
  });
  it("steps by less than a dollar for unit prices", () => {
    expect(niceTicks([250], "unit_price")).toEqual([0, 100, 200, 300]);
    expect(niceTicks([8.33], "unit_price")).toEqual([0, 2.5, 5, 7.5, 10]);
  });
  it("goes below zero for a loss", () => {
    expect(niceTicks([-150_000, 740_000], "money")).toEqual([-250_000, 0, 250_000, 500_000, 750_000]);
  });
  it("moves names apart where they would overlap, inside the plot", () => {
    const at = spread([{ key: "a", text: "A", at: 100 }, { key: "b", text: "B", at: 102 }, { key: "c", text: "C", at: 118 }], 0, 120);
    expect(at.map((label) => label.at)).toEqual([90, 105, 120]);
  });
});

describe("a report's series", () => {
  const all = [{ key: "weddings", name: "Weddings" }, { key: "corporate", name: "Corporate" }, { key: "social", name: "Social" }];

  it("take the colours in their own order, and keep them when another is filtered out", () => {
    const series = colorSeries(all);
    expect(series.map((one) => seriesColor(one.color))).toEqual(["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"]);
    const [first, third] = series.filter((one) => one.key !== "corporate");
    expect([first, third].map((one) => [one.key, seriesColor(one.color)])).toEqual([["weddings", "var(--chart-1)"], ["social", "var(--chart-3)"]]);
  });
  it("never run past three colours: the rest add up in a neutral Other", () => {
    const five = [...all, { key: "school", name: "School" }, { key: "nonprofit", name: "Nonprofit" }];
    expect(() => colorSeries(five)).toThrow("at most three");
    const data = foldSeries({
      category: "Month", unit: "count", totals: "sum", series: five,
      rows: [{ key: "1", label: "Jan", values: { weddings: 1, corporate: 2, social: 3, school: 4, nonprofit: 5 } }, { key: "2", label: "Feb", values: { weddings: 1 } }],
    }, "Other");
    expect(data.series.map((one) => [one.name, one.color])).toEqual([["Weddings", 1], ["Corporate", 2], ["Social", 3], ["Other", "other"]]);
    expect(data.rows.map((row) => row.values[OTHER_KEY])).toEqual([9, null]);
    expect(totalOf(data, { key: OTHER_KEY })).toBe(9);
  });
  it("keep a series named Other apart from the folded one", () => {
    const four = [all[0], { key: "other", name: "Other" }, all[1], all[2]];
    const data = foldSeries({ category: "Month", unit: "count", series: four, rows: [{ key: "1", label: "Jan", values: { weddings: 1, other: 50, corporate: 3, social: 4 } }] }, "Everything Else");
    expect(data.series.map((one) => data.rows[0].values[one.key])).toEqual([1, 50, 3, 4]);
  });
  it("keep an unknown value apart from zero", () => {
    expect(addUp([null, undefined])).toBeNull();
    expect(addUp([null, 0])).toBe(0);
    expect(isFlat({ category: "Month", unit: "count", series: colorSeries(all), rows: [{ key: "1", label: "Jan", values: { weddings: 0, corporate: null } }] })).toBe(true);
  });
});

import type { Unit } from "./format";

// The colours a chart may use, one to a series and always the same one: a
// report names every series it has, in its own fixed order, and colours follow
// that order. Filtering a series out never recolours the ones that stay, and
// neither does sorting them.
export type SeriesColor = 1 | 2 | 3 | "other";
export type Series = { key: string; name: string; color: SeriesColor };
export const seriesColor = (color: SeriesColor) => `var(--chart-${color})`;

export type ReportRow = {
  key: string;
  label: string;
  // By series (and column) key; null is a value the app doesn't know, never a zero.
  values: Readonly<Record<string, number | null>>;
  // What stands under the row's bar, on bars across: "of 10 decided, 2 open".
  note?: string;
  // Why its number isn't known, for the table to say: "Too few to compare".
  unknown?: string;
};

// A number the table adds beside the series, in its own unit: a row's wins and
// losses, its median time. `write`: how, where the unit's own way doesn't say it.
export type ReportColumn = { key: string; name: string; unit: Unit; write?: (value: number, row: ReportRow) => string };

// What a report draws, once: its chart and its table both read this, so they
// can't show different numbers. There is one unit, so one scale.
export type ReportData = {
  // What the rows are: "Month", "Event Type".
  category: string;
  unit: Unit;
  series: readonly Series[];
  // The table's columns after the series; the chart says them in words (a row's
  // `note`, a funnel's detail).
  columns?: readonly ReportColumn[];
  rows: readonly ReportRow[];
  // The table's total row: the sums, or the report's own figures where rows
  // don't add up (a margin). Left out where a total means nothing.
  totals?: "sum" | Readonly<Record<string, number | null>>;
  // A line to compare with, in the same unit.
  target?: { name: string; value: number };
};

const COLORS = [1, 2, 3] as const;
// A report's series in their fixed order, coloured by it. More than three can't
// be told apart by colour: fold the rest (foldSeries), split the chart or show
// the table.
export function colorSeries(all: readonly { key: string; name: string }[]): Series[] {
  if (all.length > COLORS.length) throw new Error("A chart has at most three series by colour: fold the rest with foldSeries.");
  return all.map(({ key, name }, index) => ({ key, name, color: COLORS[index] }));
}

// The sum of the values known, or null when none is.
export function addUp(values: readonly (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === "number");
  return known.length ? known.reduce((all, value) => all + value, 0) : null;
}

// Not a key a report could have: an event type or a source can be "Other".
export const OTHER_KEY = "__other";
type Foldable = Omit<ReportData, "series" | "unit"> & { unit: Exclude<Unit, "percent" | "unit_price" | "days">; series: readonly { key: string; name: string }[] };
// Series past the third, added into a neutral last one. Only amounts and counts
// add up; percentages, unit prices and days can't be folded, so they go in the table.
export function foldSeries(data: Foldable, otherName: string): ReportData {
  const kept = data.series.slice(0, COLORS.length);
  const rest = data.series.slice(COLORS.length);
  if (!rest.length) return { ...data, series: colorSeries(kept) };
  const fold = (values: ReportRow["values"]) => ({
    ...Object.fromEntries(kept.map(({ key }) => [key, values[key] ?? null])),
    [OTHER_KEY]: addUp(rest.map(({ key }) => values[key])),
  });
  return {
    ...data,
    series: [...colorSeries(kept), { key: OTHER_KEY, name: otherName, color: "other" }],
    rows: data.rows.map((row) => ({ ...row, values: fold(row.values) })),
    totals: typeof data.totals === "object" ? fold(data.totals) : data.totals,
  };
}

export const valueOf = (row: Pick<ReportRow, "values">, series: Pick<Series, "key">) => row.values[series.key] ?? null;
export const totalOf = (data: ReportData, series: Pick<Series, "key">): number | null =>
  data.totals === "sum" ? addUp(data.rows.map((row) => valueOf(row, series))) : data.totals?.[series.key] ?? null;

// Nothing to draw: every value is missing or zero.
export const isFlat = (data: ReportData) => data.rows.every((row) => [...data.series, ...(data.columns ?? [])].every((each) => !valueOf(row, each)));

import type { Unit } from "./format";

// The colours a chart may use, one to a series and always the same one: a
// report names every series it has, in its own fixed order, and colours follow
// that order. Filtering a series out never recolours the ones that stay, and
// neither does sorting them.
export type SeriesColor = 1 | 2 | 3 | "other";
// How a line is drawn, so that two lines are told apart without their colours:
// solid unless the report says otherwise.
export type LineStyle = "solid" | "dashed" | "dotted";
export type Series = { key: string; name: string; color: SeriesColor; line?: LineStyle };
export const seriesColor = (color: SeriesColor) => `var(--chart-${color})`;

export type ReportRow = {
  key: string;
  label: string;
  // Its name along the foot of a chart, where many stand side by side: "Apr".
  short?: string;
  // By series (and column) key; null is a value the app doesn't know, never a zero.
  values: Readonly<Record<string, number | null>>;
  // What stands under the row's bar, on bars across: "of 10 decided, 2 open".
  note?: string;
  // Why its number isn't known, for the table to say: "Too few to compare".
  unknown?: string;
};

// What a report draws, once: its chart and its table both read this, so they
// can't show different numbers. There is one unit, so one scale.
export type ReportData = {
  // What the rows are: "Month", "Event Type".
  category: string;
  unit: Unit;
  series: readonly Series[];
  rows: readonly ReportRow[];
  // The table's total row: the sums, or the report's own figures where rows
  // don't add up (a margin). Left out where a total means nothing.
  totals?: "sum" | Readonly<Record<string, number | null>>;
  // What a stack's total is called, where "Total" isn't its name ("Forecast").
  stackName?: string;
  // A line to compare with, in the same unit: one value across the chart, or one
  // of its own for each row (a line chart's), with a total for the table.
  target?: Target;
  // The rows the page's period covers, first and last, and what to call them:
  // a band behind a line chart, and marked rows in the table.
  marked?: { name: string; from: string; to: string };
  // Numbers only the table has, each in a unit of its own; the chart says them
  // in words (a row's `note`, a funnel's detail) or not at all.
  columns?: readonly TableColumn[];
};

type Values = Readonly<Record<string, number | null>>;
export type Target = { name: string } & ({ value: number } | { byRow: Values; total?: number | null });
export type TableColumn = {
  key: string;
  name: string;
  unit: Unit;
  // The key of the series it comes after; the end of the table without one.
  after?: string;
  // A move, written with its sign: "+$2,000", "+5 points", "+20%".
  move?: "amount" | "percent";
  // How a row's number is written, where the unit's own way doesn't say it.
  write?: (value: number, row: ReportRow) => string;
  // By row key, with its own total; null is a value the app doesn't know.
  // Without it the rows hold the number under the column's key, beside their
  // series (a row's wins and losses, its median time), and the report's totals
  // say its total.
  values?: Values;
  total?: number | null;
};
// A column whose numbers the rows hold.
const inRows = (column: TableColumn) => !column.values;
// A column's number at one row, and at the foot of the table.
export const columnValue = (row: ReportRow, column: TableColumn): number | null =>
  column.values ? column.values[row.key] ?? null : row.values[column.key] ?? null;
export const columnTotal = (data: ReportData, column: TableColumn): number | null =>
  column.values ? column.total ?? null : totalOf(data, column);

// The target at one row, null where it has none.
export const targetAt = (target: Target | undefined, rowKey: string): number | null =>
  !target ? null : "byRow" in target ? target.byRow[rowKey] ?? null : target.value;
// Whether a row is in the marked period.
export function isMarked(data: ReportData, rowKey: string): boolean {
  if (!data.marked) return false;
  const [at, from, to] = [rowKey, data.marked.from, data.marked.to].map((key) => data.rows.findIndex((row) => row.key === key));
  return at >= 0 && at >= from && at <= to;
}

const COLORS = [1, 2, 3] as const;
// A report's series in their fixed order, coloured by it. More than three can't
// be told apart by colour: fold the rest (foldSeries), split the chart or show
// the table.
type Named = { key: string; name: string; line?: LineStyle };
export function colorSeries(all: readonly Named[]): Series[] {
  if (all.length > COLORS.length) throw new Error("A chart has at most three series by colour: fold the rest with foldSeries.");
  return all.map((series, index) => ({ ...series, color: COLORS[index] }));
}

// The sum of the values known, or null when none is.
export function addUp(values: readonly (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === "number");
  return known.length ? known.reduce((all, value) => all + value, 0) : null;
}

// Not a key a report could have: an event type or a source can be "Other".
export const OTHER_KEY = "__other";
type Foldable = Omit<ReportData, "series" | "unit"> & { unit: Exclude<Unit, "percent" | "unit_price" | "days">; series: readonly Named[] };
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
export const isFlat = (data: ReportData) => data.rows.every((row) => [...data.series, ...(data.columns ?? []).filter(inRows)].every((each) => !valueOf(row, each)));

// Opening what is behind a row, the same from the chart (press its bar, or its
// total or name, which are buttons) and from the table (its total, or its name).
export type RowPick = {
  // What the button does, for a screen reader: "Open the week of December 21".
  label: (row: ReportRow) => string;
  onPick: (row: ReportRow) => void;
  // The rows with something to open; every row without it.
  can?: (row: ReportRow) => boolean;
  // The table's total row, where that opens too.
  all?: { label: string; onPick: () => void };
};
export const canPick = (pick: RowPick | undefined, row: ReportRow): pick is RowPick => Boolean(pick) && (pick!.can?.(row) ?? true);

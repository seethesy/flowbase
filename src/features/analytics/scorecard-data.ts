import { answerValue, figureKinds, type Answer } from "../../../shared/analytics";
import { yearlyTotals } from "../../../shared/analytics-targets";
import { describeRange } from "../../../shared/report-periods";
import { changeOnLastYear, scorecardFigures, type CompareUnit, type Scorecard, type ScorecardFigure, type ScorecardTrend } from "../../../shared/scorecard";
import { colorSeries, type ReportData, type ReportRow } from "../../components/reports/series";

// What the scorecard's chart shows: one figure, or Revenue and Profit together,
// beside last year or not, over time or by event type.
export type ScorecardView = {
  figure: ScorecardFigure;
  both: boolean;
  lastYear: boolean;
  unit: CompareUnit;
  byType: boolean;
};
export const firstView: ScorecardView = { figure: "revenue", both: false, lastYear: false, unit: "month", byType: false };

// What the view comes to: two figures leave no room for last year, and only a
// comparison over time has a unit of its own.
export const isCompared = (view: ScorecardView) => view.lastYear && !view.both;
export const unitOf = (view: ScorecardView): CompareUnit => (isCompared(view) && !view.byType ? view.unit : "month");

export type ScorecardWords = {
  figures: Record<ScorecardFigure, string>;
  category: string;
  target: string;
  change: string;
  percentage: string;
  // Records with no event type.
  noType: string;
  // The two lines, where the chart isn't one calendar year.
  now: string;
  before: string;
};

type Span = Pick<ScorecardTrend["total"], "elapsed" | "figures">;
// What the rows are, and all of them together.
export function scorecardSpans(report: Scorecard, view: ScorecardView): ScorecardTrend {
  if (!view.byType) return report.trend[unitOf(view)];
  const { from, to, lastYear, elapsed } = report;
  return { rows: report.types.map((type) => ({ ...type, from, to, lastYear, elapsed })), total: report };
}

// A figure's place on a chart. Nothing in a period that has begun is a zero of
// what adds up, and unknown for what doesn't. One still to come has neither.
function drawn(figure: ScorecardFigure, answer: Answer, { elapsed }: Pick<Span, "elapsed">): number | null {
  if (elapsed === 0) return null;
  return answer.state === "no_records" && yearlyTotals.includes(figure) ? 0 : answerValue(answer);
}

export function scorecardData(report: Scorecard, view: ScorecardView, words: ScorecardWords): ReportData {
  const { rows, total } = scorecardSpans(report, view);
  const figure = view.both ? "revenue" : view.figure;
  const kind = figureKinds[figure];
  const compared = isCompared(view);
  const now = (key: ScorecardFigure, span: Span) => drawn(key, span.figures[key].now, span);
  const before = (span: Span) => drawn(figure, span.figures[figure].before, span);
  const move = (span: Span, part: "amount" | "percent") =>
    (span.elapsed === 0 ? null : answerValue(changeOnLastYear(figure, span.figures[figure].now, span.figures[figure].before)[part]));

  const year = report.from.slice(0, 4);
  // A calendar year is named by its number; the seasons around one are not it.
  const oneYear = report.to.startsWith(year) && unitOf(view) !== "season";
  const years = view.byType ? [describeRange(report), describeRange(report.lastYear)]
    : oneYear ? [year, String(Number(year) - 1)] : [words.now, words.before];
  // Each line keeps its colour whichever of them are on show.
  const [revenue, profit, lastYear] = colorSeries([
    { key: "revenue", name: words.figures.revenue },
    { key: "profit", name: words.figures.profit, line: view.both ? "dashed" : "solid" },
    { key: "before", name: years[1], line: "dotted" },
  ]);
  const own = { ...(figure === "profit" ? profit : revenue), key: figure, name: compared ? years[0] : words.figures[figure] };
  const series = view.both ? [revenue, profit] : compared ? [own, lastYear] : [own];
  const values = (span: Span): ReportRow["values"] => (view.both ? { revenue: now("revenue", span), profit: now("profit", span) }
    : { [figure]: now(figure, span), ...(compared && { before: before(span) }) });

  const ordered: ReportRow[] = rows.map((row) => ({
    key: row.key, label: row.label || words.noType, values: values(row),
    ...(!view.byType && oneYear && unitOf(view) === "month" && { short: row.label.slice(0, 3) }),
  }));
  // Types stand by size, the ones with no value and no name last.
  if (view.byType) ordered.sort((a, b) => Number(a.key === "") - Number(b.key === "") || (b.values[series[0].key] ?? -Infinity) - (a.values[series[0].key] ?? -Infinity));
  const byRow = (read: (span: Span) => number | null) => Object.fromEntries(rows.map((row) => [row.key, read(row)]));

  const selected = view.byType ? [] : rows.filter((row) => row.from <= report.to && row.to >= report.from);
  const aims = !view.byType && !view.both && rows.some((row) => row.figures[figure].target !== null);
  return {
    category: words.category,
    unit: kind,
    series,
    rows: ordered,
    totals: values(total),
    ...(aims && { target: { name: words.target, byRow: byRow((row) => row.figures[figure].target), total: total.figures[figure].target } }),
    // Every row in the period is no mark at all.
    ...(selected.length > 0 && selected.length < rows.length && {
      marked: { name: describeRange(report), from: selected[0].key, to: selected[selected.length - 1].key },
    }),
    ...(compared && {
      columns: [
        { key: "change", name: words.change, unit: kind, move: "amount" as const, after: "before", values: byRow((row) => move(row, "amount")), total: move(total, "amount") },
        // A percentage moves in points only.
        ...(kind === "percent" ? [] : [{ key: "percentage", name: words.percentage, unit: "percent" as const, move: "percent" as const, after: "before", values: byRow((row) => move(row, "percent")), total: move(total, "percent") }]),
      ],
    }),
  };
}

// The figures this person may see, in their order.
export const allowedFigures = (report: Scorecard) => scorecardFigures.filter((figure) => report.figures[figure].now.state !== "not_allowed");

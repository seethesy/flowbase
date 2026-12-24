import { z } from "zod";
import {
  answerSchema, answerValue, changeBetween, eventTypeKey, figureKinds, figuresOf, groupFigures, noFacts, notAllowed, ofTypes,
  type Answer, type Facts, type FigureChange,
} from "./analytics";
import { daysIn, monthShares, targetFigures, targetOver, yearlyTotals, type StoredTargets, type TargetFigure } from "./analytics-targets";
import { describeRange, inRange, periodOf, periodsIn, samePeriodLastYear, type DateRange } from "./report-periods";
import { localDate } from "./schema-primitives";
import { addLocalDays, formatBusinessMonth } from "./time";

// Analytics › Overview's scorecard: five figures for the period, each beside its
// target and the same period last year, and the same five by month, quarter and
// season across the year the period falls in, and by event type. Every number is
// one of the shared figures (shared/analytics.ts), asked for the dates it covers.
export const scorecardFigures = targetFigures;
export type ScorecardFigure = TargetFigure;

// ---- The same period last year ------------------------------------------------

// The dates a period is compared with. One that isn't over is compared with as
// many days of last year's as it has had, today among them (`elapsed`); one that
// hasn't begun has had none. A whole period has no `elapsed`.
export function lastYearOf(range: DateRange, today: string): { range: DateRange; elapsed: number | null } {
  const before = samePeriodLastYear(range);
  if (today >= range.to) return { range: before, elapsed: null };
  if (today < range.from) return { range: before, elapsed: 0 };
  const elapsed = daysIn({ from: range.from, to: today });
  const end = addLocalDays(before.from, elapsed - 1);
  return { range: { from: before.from, to: end < before.to ? end : before.to }, elapsed };
}

// How a figure moved since last year. An amount or a count with no records
// behind it last year moved from nothing, so its amount still shows and only the
// percentage has nothing to be a percentage of. A margin with no records is
// unknown: it can't be compared.
const asZero = (answer: Answer): Answer => (answer.state === "no_records" ? { state: "zero", value: 0, records: 0, leftOut: answer.leftOut } : answer);
export function changeOnLastYear(figure: ScorecardFigure, now: Answer, before: Answer): FigureChange {
  const kind = figureKinds[figure];
  return changeBetween(kind, yearlyTotals.includes(figure) ? asZero(now) : now, kind === "percent" ? before : asZero(before));
}

// A period and the one before it as a sentence names them: "April" and "last
// April", or their dates.
export function periodNames(range: DateRange, today: string): { now: string; before: string } {
  const month = periodOf("month", range.from).range;
  if (month.to === range.to && month.from === range.from && range.from.slice(0, 4) === today.slice(0, 4)) {
    const name = formatBusinessMonth(range.from).replace(/ \d+$/, "");
    return { now: name, before: `last ${name}` };
  }
  return { now: describeRange(range), before: describeRange(samePeriodLastYear(range)) };
}

// ---- The report ---------------------------------------------------------------

const figureSchema = z.object({ now: answerSchema, before: answerSchema, target: z.number().nullable() });
export type ScorecardAnswer = z.infer<typeof figureSchema>;
const figuresSchema = z.record(z.enum(scorecardFigures), figureSchema);
export type ScorecardFigures = z.infer<typeof figuresSchema>;

const dates = { from: localDate, to: localDate };
// A period, what it is compared with and how many of its days have passed (null
// once it is over).
const spanSchema = z.object({ ...dates, lastYear: z.object(dates), elapsed: z.number().int().nonnegative().nullable(), figures: figuresSchema });
const rowSchema = spanSchema.extend({ key: z.string(), label: z.string() });
export type ScorecardRow = z.infer<typeof rowSchema>;
// By the periods across the year, and all of them together.
const trendSchema = z.object({ rows: rowSchema.array().min(1), total: spanSchema });
export type ScorecardTrend = z.infer<typeof trendSchema>;

export const compareUnits = ["month", "quarter", "season"] as const;
export type CompareUnit = (typeof compareUnits)[number];

export const scorecardSchema = spanSchema.extend({
  today: localDate,
  // The event types asked for; none is every type.
  chosen: z.string().array(),
  trend: z.record(z.enum(compareUnits), trendSchema),
  // The period by event type, last year's types among them; "" is none.
  types: z.object({ key: z.string(), label: z.string(), figures: figuresSchema }).array(),
});
export type Scorecard = z.infer<typeof scorecardSchema>;

// The dates across which a period's trend runs: the year it falls in, or its own
// when it is in more than one.
export const trendRange = (range: DateRange): DateRange =>
  range.from.slice(0, 4) === range.to.slice(0, 4) ? periodOf("year", range.from).range : range;

// The year whose months a year's target follows: the one before it, or the last
// one that is over. A year still running would ask nothing of its later months.
const shapeOf = (year: number, today: string) => Math.min(year, Number(today.slice(0, 4))) - 1;

// Every date the scorecard reads records of: the periods, the same ones last
// year, and the year each target's months follow.
export function scorecardReach(range: DateRange, today: string): DateRange {
  const rows = compareUnits.flatMap((unit) => periodsIn(unit, trendRange(range)).map((period) => period.range));
  const [first] = rows.map((row) => row.from).sort();
  return { from: `${shapeOf(Number(first.slice(0, 4)), today)}-01-01`, to: rows.map((row) => row.to).sort().at(-1)! };
}

// `facts` holds the records of `scorecardReach`. `hidden` figures are the ones
// this person may not see. Targets are the company's over every event type, so
// they are left out while only some are chosen.
export function scorecardOf({ range, today, facts: all, types: chosen, targets, hidden }: {
  range: DateRange; today: string; facts: Facts; types: readonly string[]; targets: StoredTargets; hidden: readonly ScorecardFigure[];
}): Scorecard {
  const facts = ofTypes(all, chosen);
  const during = (span: DateRange): Facts => ({
    ...noFacts,
    events: facts.events.filter((event) => inRange(event.date, span)),
    bookings: facts.bookings.filter((booking) => inRange(booking.date, span)),
  });
  const figures = (now: Facts, before: Facts, target: (figure: ScorecardFigure) => number | null) => {
    const [is, was] = [now, before].map((of) => figuresOf(of, scorecardFigures));
    return Object.fromEntries(scorecardFigures.map((figure) => [figure, hidden.includes(figure)
      ? { now: notAllowed, before: notAllowed, target: null }
      : { now: is[figure]!, before: was[figure]!, target: target(figure) }])) as ScorecardFigures;
  };
  // The parts of a year's target its months ask for, one set to a figure.
  const parts = new Map<string, number[]>();
  const sharesOf = (figure: ScorecardFigure) => (year: number) => {
    const key = `${figure} ${year}`;
    const known = parts.get(key);
    if (known) return known;
    const before = periodOf("year", `${shapeOf(year, today)}-01-01`).range;
    const shares = monthShares(year, groupFigures(during(before), [figure], "month", before).map(({ figures }) => answerValue(figures[figure]!) ?? 0));
    parts.set(key, shares);
    return shares;
  };
  const span = (over: DateRange, own = during(over)) => {
    const { range: lastYear, elapsed } = lastYearOf(over, today);
    return {
      ...over, lastYear, elapsed,
      figures: figures(own, during(lastYear), (figure) => (chosen.length ? null : targetOver(figure, over, targets.years, sharesOf(figure)))),
    };
  };
  // A whole (the period, or all the rows of a trend) counts the records with no
  // date among the ones left out, as every report on a period does.
  const overall = (over: DateRange) => span(over, { ...facts, ...during(over), undated: facts.undated, undatedBookings: facts.undatedBookings });
  const period = overall(range);
  const trend = Object.fromEntries(compareUnits.map((unit) => {
    const rows = periodsIn(unit, trendRange(range)).map(({ key, label, range: over }) => ({ key, label, ...span(over) }));
    return [unit, { rows, total: overall({ from: rows[0].from, to: rows[rows.length - 1].to }) }];
  })) as Scorecard["trend"];
  const [now, before] = [during(range), during(period.lastYear)];
  const labels = new Map([before, now].flatMap(({ events, bookings }) => [...events, ...bookings]).map(({ eventType }) => [eventTypeKey(eventType), eventType.trim()]));
  const byType = [...labels].sort(([a], [b]) => Number(a === "") - Number(b === "") || a.localeCompare(b))
    .map(([key, label]) => ({ key, label, figures: figures(ofTypes(now, [key]), ofTypes(before, [key]), () => null) }));
  return { today, chosen: [...chosen], ...period, trend, types: byType };
}

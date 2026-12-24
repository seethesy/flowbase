import { z } from "zod";
import { inRange, periodsIn, periodUnits, rangeProblem, rangeProblemText, type DateRange } from "./report-periods";
import { localDate } from "./schema-primitives";

// The figures every business report shows, each defined once here and worked out
// by one module (worker/records/analytics/): a report never totals event money
// itself, so two reports can't show different numbers for the same thing. Money
// is whole cents, dates are New York dates, and internal events never count.
export const figureKeys = [
  // The revenue of Finished events, by event date.
  "revenue",
  // The revenue of booked events (Confirmed or Finished), past or still to come,
  // by event date. It holds the finished ones too, so it is shown beside
  // `revenue` and never added to it.
  "booked_revenue",
  // The recorded costs of Finished events, complete or not. One with nothing
  // entered and not marked complete has an unknown cost.
  "cost",
  // Revenue minus cost, for Finished events whose costs are marked complete.
  "profit",
  // That profit as a percentage of the same events' revenue.
  "margin",
  // Leads that became booked, by the day they were first booked.
  "bookings",
  // What those leads are worth, and that divided by how many there are.
  "booked_value",
  "average_event_value",
] as const;
export const figureKeySchema = z.enum(figureKeys);
export type FigureKey = z.infer<typeof figureKeySchema>;

// What a salesperson reads, for their own leads. Every other figure is the
// company's, for people who read all of Analytics.
export const salesFigures: readonly FigureKey[] = ["bookings", "booked_value", "average_event_value"];
// These follow the rule for who sees an event's payments.
export const costFigures: readonly FigureKey[] = ["cost", "profit", "margin"];

export type FigureKind = "money" | "percent" | "count";
export const figureKinds: Record<FigureKey, FigureKind> = {
  revenue: "money", booked_revenue: "money", cost: "money", profit: "money", margin: "percent",
  bookings: "count", booked_value: "money", average_event_value: "money",
};
// Which date puts a record in a period.
export type DateBasis = "event_date" | "booking_date" | "received_date" | "lost_date";
export const figureDateBasis = (key: FigureKey): DateBasis => (salesFigures.includes(key) ? "booking_date" : "event_date");

// ---- Answers ----------------------------------------------------------------

// Unknown is not zero: an answer says which of these it is, and only the first
// two carry a number.
//   value            a number
//   zero             records exist and add up to nothing
//   no_records       nothing happened in the period
//   not_enough_data  records exist, but the figure can't be worked out
//   not_collected    the app doesn't record what the figure needs
//   not_allowed      this person may not see it
export const answerStates = ["value", "zero", "no_records", "not_enough_data", "not_collected", "not_allowed"] as const;
export type AnswerState = (typeof answerStates)[number];

// Records in the period the figure leaves out, and why.
export const leftOutReasons = [
  "costs_incomplete", "no_costs", "no_total", "no_date", "no_booking_date", "no_client", "unit_not_comparable",
  "past_record", "no_reply_time", "no_lost_date", "no_event_date", "after_event",
] as const;
export type LeftOutReason = (typeof leftOutReasons)[number];
export const leftOutSchema = z.object({ reason: z.enum(leftOutReasons), count: z.number().int().positive() });
export type LeftOut = z.infer<typeof leftOutSchema>;

// Why a figure can't be worked out: no event's costs are marked complete, none
// has a cost entered, no record has a total, no price is in a unit that can be
// compared, no booking has an event after it to count the days to, or it would
// be a share of (or a change from) nothing.
export const missingReasons = ["no_complete_costs", "no_costs", "no_totals", "no_comparable_units", "no_lead_times", "zero_base", "no_base"] as const;
export type MissingReason = (typeof missingReasons)[number];

const counted = { records: z.number().int().nonnegative(), leftOut: leftOutSchema.array() };
export const answerSchema = z.discriminatedUnion("state", [
  // `of` is what a percentage is a share of: cents, or a count of records.
  z.object({ state: z.literal("value"), value: z.number(), of: z.number().int().optional(), ...counted }),
  z.object({ state: z.literal("zero"), value: z.literal(0), of: z.number().int().optional(), ...counted }),
  z.object({ state: z.literal("no_records"), ...counted }),
  z.object({ state: z.literal("not_enough_data"), reason: z.enum(missingReasons), ...counted }),
  z.object({ state: z.literal("not_collected"), ...counted }),
  z.object({ state: z.literal("not_allowed"), ...counted }),
]);
export type Answer = z.infer<typeof answerSchema>;

export const notAllowed: Answer = { state: "not_allowed", records: 0, leftOut: [] };
// The number an answer carries, or null when it has none.
export const answerValue = (answer: Answer): number | null => ("value" in answer ? answer.value : null);

export const leaves = (reason: LeftOutReason, count: number): LeftOut[] => (count ? [{ reason, count }] : []);
// A total of the records counted: none of them is no answer, never a zero.
export function total(value: number, records: number, leftOut: LeftOut[] = []): Answer {
  if (!records) return { state: "no_records", records, leftOut };
  return value === 0 ? { state: "zero", value: 0, records, leftOut } : { state: "value", value, records, leftOut };
}
// The answer of a report that is about how many records there are.
export const countOf = (records: number, leftOut: LeftOut[] = []): Answer => total(records, records, leftOut);
// One number as a share of another, in percent, unrounded.
export function share(part: number, whole: number, records: number, leftOut: LeftOut[]): Answer {
  if (whole <= 0) return { state: "not_enough_data", reason: "zero_base", records, leftOut };
  return { ...(total((part * 100) / whole, records, leftOut) as Extract<Answer, { value: number }>), of: whole };
}

// A report with a row to a client or a venue: how many rows it has, over the
// records counted in it. It can have rows and none counted: bookings alone.
export const rowsAnswer = (rows: number, records: number, leftOut: LeftOut[]): Answer =>
  rows ? { state: "value", value: rows, records, leftOut } : { state: "no_records", records: 0, leftOut };

// How a figure moved from one period to another: by how much (cents, a count, or
// percentage points for a percentage), and in percent of the earlier one. A
// percent needs an earlier amount above zero to be a percent of; a percentage
// moves in points only.
export type FigureChange = { amount: Answer; percent: Answer };
export function changeBetween(kind: FigureKind, now: Answer, before: Answer): FigureChange {
  const current = answerValue(now);
  if (current === null) return { amount: now, percent: now };
  if (before.state === "not_allowed") return { amount: before, percent: before };
  // A period with nothing in it is compared by the other one's records.
  const { records, leftOut } = { ...now, records: now.records || before.records };
  const missing = (reason: MissingReason): Answer => ({ state: "not_enough_data", reason, records, leftOut });
  const base = answerValue(before);
  if (base === null) return { amount: missing("no_base"), percent: missing("no_base") };
  const amount = current - base;
  return {
    amount: total(amount, records, leftOut),
    percent: kind === "percent" ? missing("no_base") : base <= 0 ? missing("zero_base") : total((amount * 100) / base, records, leftOut),
  };
}

// ---- Working the figures out ------------------------------------------------

// A booked event as the figures read it: Confirmed or Finished, never internal.
// `revenueCents` follows the event's Financials card (typed, else its invoice's
// total, else its proposal's) and is null while none of them gives a total: an
// unknown amount, left out and counted, never a zero. So is `costCents` while no
// cost is entered, unless the costs are marked complete: then there were none.
export type EventFact = {
  date: string;
  eventType: string;
  finished: boolean;
  revenueCents: number | null;
  costCents: number | null;
  costsComplete: boolean;
};
// A booked lead, on the day it was first booked, worth what its event is.
export type BookingFact = { date: string; eventType: string; valueCents: number | null };
export type Facts = {
  events: readonly EventFact[];
  bookings: readonly BookingFact[];
  // Booked events with no date yet: they fall in no period.
  undated: readonly { eventType: string; finished: boolean }[];
  // Booked leads whose booking day isn't known (one imported already Closed).
  undatedBookings: readonly { eventType: string }[];
};
export const noFacts: Facts = { events: [], bookings: [], undated: [], undatedBookings: [] };

// Records by what a report has a row for, in the order they come.
export function groupedBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

const sum = <T>(rows: readonly T[], cents: (row: T) => number) => rows.reduce((all, row) => all + cents(row), 0);
type Priced<T, K extends keyof T> = T & { [key in K]: number };
// The records whose amount is known, and how many have none.
function priced<T, K extends keyof T>(rows: readonly T[], key: K, reason: LeftOutReason = "no_total"): { rows: Priced<T, K>[]; leftOut: LeftOut[] } {
  const known = rows.filter((row): row is Priced<T, K> => row[key] !== null);
  return { rows: known, leftOut: leaves(reason, rows.length - known.length) };
}

// The figures of the facts given; the caller has kept only a period's.
export function figuresOf(facts: Facts, keys: readonly FigureKey[]): Partial<Record<FigureKey, Answer>> {
  const finished = facts.events.filter((event) => event.finished);
  const marked = finished.filter((event) => event.costsComplete);
  const complete = priced(marked, "revenueCents");
  const incomplete = [...leaves("costs_incomplete", finished.length - marked.length), ...complete.leftOut];
  const completeRevenue = sum(complete.rows, (event) => event.revenueCents);
  const profit = completeRevenue - sum(complete.rows, (event) => event.costCents ?? 0);
  const costed = priced(finished, "costCents", "no_costs");
  // Records there are, but none the figure can use.
  const usable = (rows: readonly unknown[], used: readonly unknown[], reason: MissingReason, leftOut: LeftOut[], answer: () => Answer): Answer =>
    rows.length && !used.length ? { state: "not_enough_data", reason, records: 0, leftOut } : answer();
  const costComplete = (answer: () => Answer) => usable(finished, complete.rows, marked.length ? "no_totals" : "no_complete_costs", incomplete, answer);
  const revenueOf = (events: readonly EventFact[], undated: Facts["undated"]) => {
    const known = priced(events, "revenueCents");
    const leftOut = [...known.leftOut, ...leaves("no_date", undated.length)];
    return usable(events, known.rows, "no_totals", leftOut, () => total(sum(known.rows, (event) => event.revenueCents), known.rows.length, leftOut));
  };
  const undatedBookings = leaves("no_booking_date", facts.undatedBookings.length);
  const valued = priced(facts.bookings, "valueCents");
  const unvalued = [...valued.leftOut, ...undatedBookings];
  const bookedValue = sum(valued.rows, (booking) => booking.valueCents);
  const booked = (value: () => number) =>
    usable(facts.bookings, valued.rows, "no_totals", unvalued, () => total(valued.rows.length ? value() : 0, valued.rows.length, unvalued));

  const work: Record<FigureKey, () => Answer> = {
    revenue: () => revenueOf(finished, facts.undated.filter((event) => event.finished)),
    booked_revenue: () => revenueOf(facts.events, facts.undated),
    cost: () => usable(finished, costed.rows, "no_costs", costed.leftOut, () => total(sum(costed.rows, (event) => event.costCents), costed.rows.length, costed.leftOut)),
    profit: () => costComplete(() => total(profit, complete.rows.length, incomplete)),
    margin: () => costComplete(() => complete.rows.length ? share(profit, completeRevenue, complete.rows.length, incomplete) : total(0, 0)),
    bookings: () => total(facts.bookings.length, facts.bookings.length, undatedBookings),
    booked_value: () => booked(() => bookedValue),
    average_event_value: () => booked(() => Math.round(bookedValue / valued.rows.length)),
  };
  return Object.fromEntries(keys.map((key) => [key, work[key]()]));
}

// Event types match whatever their capitals; "" is a record with none.
export const eventTypeKey = (label: string) => label.trim().toLowerCase();
export function ofEventTypes<T extends { eventType: string }>(rows: readonly T[], types: readonly string[]): readonly T[] {
  if (!types.length) return rows;
  const wanted = new Set(types.map(eventTypeKey));
  return rows.filter((row) => wanted.has(eventTypeKey(row.eventType)));
}
export function ofTypes(facts: Facts, types: readonly string[]): Facts {
  if (!types.length) return facts;
  return {
    events: ofEventTypes(facts.events, types), bookings: ofEventTypes(facts.bookings, types),
    undated: ofEventTypes(facts.undated, types), undatedBookings: ofEventTypes(facts.undatedBookings, types),
  };
}

export const groupings = [...periodUnits, "event_type"] as const;
export type Grouping = (typeof groupings)[number];
export type FigureGroup = { key: string; label: string; figures: Partial<Record<FigureKey, Answer>> };

// The figures by month (quarter, season, year), each one in the range whether or
// not anything happened in it, or by event type, the ones with records.
export function groupFigures(facts: Facts, keys: readonly FigureKey[], by: Grouping, range: DateRange): FigureGroup[] {
  if (by !== "event_type")
    return periodsIn(by, range).map((period) => ({
      key: period.key, label: period.label,
      figures: figuresOf({
        ...noFacts,
        events: facts.events.filter((event) => inRange(event.date, period.range)),
        bookings: facts.bookings.filter((booking) => inRange(booking.date, period.range)),
      }, keys),
    }));
  const labels = new Map<string, string>();
  for (const { eventType } of [...facts.events, ...facts.bookings, ...facts.undated, ...facts.undatedBookings])
    if (!labels.has(eventTypeKey(eventType))) labels.set(eventTypeKey(eventType), eventType.trim());
  return [...labels]
    // Records with no type come last.
    .sort(([a], [b]) => Number(a === "") - Number(b === "") || a.localeCompare(b))
    .map(([key, label]) => ({ key, label, figures: figuresOf(ofTypes(facts, [key]), keys) }));
}

// ---- The API ----------------------------------------------------------------

// What every report is asked for: its period and its event types (none is every
// type, and "" is the records with no type).
export const reportQuery = { from: localDate, to: localDate, types: z.string().trim().max(200).array().default([]) };
export function checkRange(range: DateRange, context: z.RefinementCtx) {
  const problem = rangeProblem(range);
  if (problem) context.addIssue({ code: "custom", message: rangeProblemText[problem], path: ["to"] });
}
// For a report asked for nothing more.
export const reportQuerySchema = z.object(reportQuery).superRefine(checkRange);
export type ReportQuery = z.input<typeof reportQuerySchema>;
export const figuresQuerySchema = z.object({
  ...reportQuery,
  // The figures wanted.
  figures: figureKeySchema.array().min(1),
  by: z.enum(groupings).optional(),
}).superRefine(checkRange);
export type FiguresQuery = z.input<typeof figuresQuerySchema>;

export const figuresSchema = z.partialRecord(figureKeySchema, answerSchema);
// What every report answers with. `own`: a salesperson's own leads only.
export const reportAnswer = { from: localDate, to: localDate, scope: z.enum(["all", "own"]) };
export const figuresReportSchema = z.object({
  ...reportAnswer,
  figures: figuresSchema,
  // By `by`; empty without one.
  groups: z.object({ key: z.string(), label: z.string(), figures: figuresSchema }).array(),
});
export type FiguresReport = z.infer<typeof figuresReportSchema>;

import { z } from "zod";
import { checkRange, eventTypeKey, leaves, leftOutReasons, leftOutSchema, reportAnswer, reportQuery, type LeftOut, type LeftOutReason } from "./analytics";
import { journeySteps, WORKING_DAY_HOURS, type JourneyStep } from "./lead-journey";
import { periodOf } from "./report-periods";
import { id } from "./schema-primitives";
import { daysBetween } from "./sub-rentals";

// The reports of Analytics › Sales: what each one counts and how, from the leads
// worker/records/analytics/sales-reports.ts loads. A lead is one record however
// often it was reopened, and a salesperson's reports hold their own leads only.

// The middle value, or the mean of the middle two; null for none.
export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
// In percent, unrounded; null for a share of nothing.
export const shareOf = (part: number, whole: number): number | null => (whole > 0 ? (part * 100) / whole : null);

const count = z.number().int().nonnegative();
// Filters only some reports have. Sources match whatever their capitals.
const sources = z.string().trim().min(1).max(200).array().default([]);

// ---- From Inquiry to Booked ---------------------------------------------------

// A lead received in the period, as the journey reads it. `lost`: it is Lost now.
// `passed`: the furthest step its status says it is past, whatever its history
// holds. `steps`: the move that first reached each step after Inquiry; one move
// can reach several, and a record that never moved there has `moved` false.
export type JourneyFact = {
  lost: boolean;
  passed: JourneyStep;
  arrivedAt: number;
  // Working hours to its first response; null before one.
  replyHours: number | null;
  steps: Partial<Record<JourneyStep, { at: number; move: string; moved: boolean }>>;
};

// How far a lead came, and the hours it took from each step to the next: only
// between two steps it moved to one after the other. A step it skipped (one move
// went past it) counts as passed and has no time, neither to it nor from it.
function pathOf(lead: JourneyFact) {
  const moves = journeySteps.map((step) => (step === "inquiry" ? { at: lead.arrivedAt, move: "", moved: true } : lead.steps[step]));
  const own = (index: number) => {
    const move = moves[index];
    return move?.moved && move.move !== moves[index + 1]?.move ? move : null;
  };
  const reached = Math.max(journeySteps.indexOf(lead.passed), ...moves.map((move, index) => (move ? index : 0)));
  const hours = journeySteps.map((step, index) => {
    const [before, now] = [own(index - 1), own(index)];
    if (!before || !now) return null;
    return step === "first_response" ? lead.replyHours : Math.max(0, now.at - before.at) / 3_600_000;
  });
  return { reached, hours };
}

// Each step: the leads that reached it, how many of them went no further and are
// still open or were lost there, and the median time from the step before
// (working hours to First Response, hours on the clock after it). Nobody is open
// or lost at the last step: they reached it.
export function journeyStages(leads: readonly JourneyFact[]): JourneyStage[] {
  const paths = leads.map((lead) => ({ ...pathOf(lead), lost: lead.lost }));
  return journeySteps.map((step, index) => {
    const stopped = paths.filter(({ reached }) => reached === index);
    const last = index === journeySteps.length - 1;
    return {
      step,
      leads: paths.filter(({ reached }) => reached >= index).length,
      open: last ? null : stopped.filter(({ lost }) => !lost).length,
      lost: last ? null : stopped.filter(({ lost }) => lost).length,
      medianHours: median(paths.flatMap(({ hours }) => hours[index] ?? [])),
    };
  });
}
// The share of the leads at one step that reached a later one.
export function journeyRate(stages: readonly JourneyStage[], from: JourneyStep, to: JourneyStep): number | null {
  const at = (step: JourneyStep) => stages.find((stage) => stage.step === step)?.leads ?? 0;
  return shareOf(at(to), at(from));
}

export const journeyQuerySchema = z.object({ ...reportQuery, sources, salespeople: z.uuid().array().default([]) }).superRefine(checkRange);
export type JourneyQuery = z.input<typeof journeyQuerySchema>;
const journeyStageSchema = z.object({
  step: z.enum(journeySteps), leads: count, open: count.nullable(), lost: count.nullable(), medianHours: z.number().nonnegative().nullable(),
});
export type JourneyStage = z.infer<typeof journeyStageSchema>;
export const journeyReportSchema = z.object({
  ...reportAnswer,
  leads: count,
  leftOut: leftOutSchema.array(),
  // The Lead Sources of the leads received, for the filter's choices.
  sources: z.string().array(),
  stages: journeyStageSchema.array(),
});
export type JourneyReport = z.infer<typeof journeyReportSchema>;

// ---- Booked Rate by First Reply Time --------------------------------------------

// The working time from a lead arriving to its first response. A working day is
// eight hours, so two are sixteen.
export const replyGroups = ["under_1_hour", "1_to_4_hours", "4_to_8_hours", "1_to_2_days", "over_2_days", "not_answered"] as const;
export type ReplyGroup = (typeof replyGroups)[number];
export function replyGroupOf(hours: number | null): ReplyGroup {
  if (hours === null) return "not_answered";
  if (hours < 1) return "under_1_hour";
  if (hours < 4) return "1_to_4_hours";
  if (hours < WORKING_DAY_HOURS) return "4_to_8_hours";
  return hours <= 2 * WORKING_DAY_HOURS ? "1_to_2_days" : "over_2_days";
}

// A lead is decided once it is booked or lost; the rest are open, and in no rate.
export type Outcome = "booked" | "lost" | "open";
export type Outcomes = Record<Outcome, number>;
export const outcomesOf = (leads: readonly { outcome: Outcome }[]): Outcomes => {
  const of = (outcome: Outcome) => leads.filter((lead) => lead.outcome === outcome).length;
  return { booked: of("booked"), lost: of("lost"), open: of("open") };
};
// The share of the decided leads that were booked; null for too few to compare.
export const MIN_DECIDED = 5;
export const bookedRate = ({ booked, lost }: Outcomes): number | null => (booked + lost < MIN_DECIDED ? null : shareOf(booked, booked + lost));

// Every group, whether or not a lead is in it.
export const replyTimes = (leads: readonly { outcome: Outcome; replyHours: number | null }[]): ReplyTime[] =>
  replyGroups.map((group) => ({ group, ...outcomesOf(leads.filter(({ replyHours }) => replyGroupOf(replyHours) === group)) }));
export const addOutcomes = (groups: readonly Outcomes[]): Outcomes =>
  groups.reduce<Outcomes>((all, group) => ({ booked: all.booked + group.booked, lost: all.lost + group.lost, open: all.open + group.open }), { booked: 0, lost: 0, open: 0 });
// The booked rate of the leads answered within an hour, and of all the others.
export const quickAndRest = (groups: readonly ReplyTime[]) => ({
  quick: bookedRate(addOutcomes(groups.filter(({ group }) => group === "under_1_hour"))),
  rest: bookedRate(addOutcomes(groups.filter(({ group }) => group !== "under_1_hour"))),
});

export const replyTimesQuerySchema = z.object({ ...reportQuery, sources }).superRefine(checkRange);
export type ReplyTimesQuery = z.input<typeof replyTimesQuerySchema>;
const replyTimeSchema = z.object({ group: z.enum(replyGroups), booked: count, lost: count, open: count });
export type ReplyTime = z.infer<typeof replyTimeSchema>;
export const replyTimesReportSchema = z.object({
  ...reportAnswer,
  leads: count,
  leftOut: leftOutSchema.array(),
  sources: z.string().array(),
  groups: replyTimeSchema.array(),
});
export type ReplyTimesReport = z.infer<typeof replyTimesReportSchema>;

// ---- Lost Business ----------------------------------------------------------------

export const lostGroupings = ["reason", "competitor", "budget", "event_type"] as const;
export type LostGrouping = (typeof lostGroupings)[number];

// A lead lost in the period and still Lost. An empty name or a null is a value
// nobody entered. `quotedCents` is what it was last quoted before it was lost,
// null when it never was; the budget is the client's, and is no quote.
export type LostFact = {
  reason: string;
  competitor: string;
  budgetCents: number | null;
  eventType: string;
  quotedCents: number | null;
};

export const budgetRanges = ["under_2500", "2500_to_4999", "5000_to_9999", "10000_and_over"] as const;
export type BudgetRange = (typeof budgetRanges)[number];
export function budgetRangeOf(cents: number): BudgetRange {
  if (cents < 2_500_00) return "under_2500";
  if (cents < 5_000_00) return "2500_to_4999";
  return cents < 10_000_00 ? "5000_to_9999" : "10000_and_over";
}

// The leads whose group nobody entered. No name is empty, so it is no group's key.
export const UNKNOWN_GROUP = "";
const totalKnown = (values: readonly (number | null)[]): number | null => {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((all, value) => all + value, 0) : null;
};
// What a group of lost leads adds up to: a lead with no quote counts and adds
// nothing to the value.
export const lostTotals = (leads: readonly LostFact[]): LostTotals => ({
  leads: leads.length,
  quotedCents: totalKnown(leads.map((lead) => lead.quotedCents)) ?? 0,
  unquoted: leads.filter((lead) => lead.quotedCents === null).length,
  budgetCents: totalKnown(leads.map((lead) => lead.budgetCents)),
});

// Names match whatever their capitals and read as first entered. The groups
// losing the most come first; budget ranges keep their order, whether or not a
// lead is in one. The leads with nothing entered come last.
export function lostGroups(leads: readonly LostFact[], by: LostGrouping): LostGroup[] {
  const nameOf = (lead: LostFact) =>
    by === "budget" ? (lead.budgetCents === null ? UNKNOWN_GROUP : budgetRangeOf(lead.budgetCents)) : lead[by === "event_type" ? "eventType" : by].trim();
  const groups = new Map<string, { label: string; leads: LostFact[] }>(by === "budget" ? budgetRanges.map((range) => [range, { label: range, leads: [] }]) : []);
  for (const lead of leads) {
    const label = nameOf(lead);
    const key = eventTypeKey(label);
    const group = groups.get(key) ?? { label, leads: [] };
    group.leads.push(lead);
    groups.set(key, group);
  }
  return [...groups]
    .map(([key, group]) => ({ key, label: group.label, ...lostTotals(group.leads) }))
    .sort((a, b) => Number(a.key === UNKNOWN_GROUP) - Number(b.key === UNKNOWN_GROUP)
      || (by === "budget" ? 0 : b.quotedCents - a.quotedCents || b.leads - a.leads || a.label.localeCompare(b.label)));
}
// How many of the leads have nothing entered.
export const lostUnknown = (leads: readonly LostFact[]) => ({
  reason: leads.filter((lead) => !lead.reason.trim()).length,
  competitor: leads.filter((lead) => !lead.competitor.trim()).length,
  budget: leads.filter((lead) => lead.budgetCents === null).length,
});

export const lostQuerySchema = z.object({ ...reportQuery, by: z.enum(lostGroupings).default("reason") }).superRefine(checkRange);
export type LostQuery = z.input<typeof lostQuerySchema>;
const lostTotalsShape = { leads: count, quotedCents: count, unquoted: count, budgetCents: count.nullable() };
export type LostTotals = { leads: number; quotedCents: number; unquoted: number; budgetCents: number | null };
const lostGroupSchema = z.object({ key: z.string(), label: z.string(), ...lostTotalsShape });
export type LostGroup = z.infer<typeof lostGroupSchema>;
export const lostReportSchema = z.object({
  ...reportAnswer,
  leftOut: leftOutSchema.array(),
  // False for someone who reads every lead but not what their events cost and
  // earn: every budget is then null.
  budgets: z.boolean(),
  totals: z.object(lostTotalsShape),
  unknown: z.object({ reason: count, competitor: count, budget: count.nullable() }),
  groups: lostGroupSchema.array(),
});
export type LostReport = z.infer<typeof lostReportSchema>;

// ---- Lead Time: Booking to Event --------------------------------------------------

export const leadTimeGroupings = ["event_type", "season"] as const;
export type LeadTimeGrouping = (typeof leadTimeGroupings)[number];

// A lead booked in the period and still booked: the New York day it was booked
// and the day of its event, null for one that isn't known.
export type BookingTime = { eventType: string; bookedOn: string | null; eventOn: string | null };

// Whole days from the booking to the event, zero on the same day, or why there
// are none to count.
export function leadTimeOf({ bookedOn, eventOn }: BookingTime): number | LeftOutReason {
  if (!bookedOn) return "no_booking_date";
  if (!eventOn) return "no_event_date";
  const days = daysBetween(bookedOn, eventOn);
  return days < 0 ? "after_event" : days;
}

export const leadTimeBands = ["0_to_30", "31_to_60", "61_to_90", "91_to_180", "181_to_365", "over_365"] as const;
export type LeadTimeBand = (typeof leadTimeBands)[number];
const bandEnds: readonly (readonly [end: number, band: LeadTimeBand])[] = [[30, "0_to_30"], [60, "31_to_60"], [90, "61_to_90"], [180, "91_to_180"], [365, "181_to_365"]];
export const leadTimeBandOf = (days: number): LeadTimeBand => bandEnds.find(([end]) => days <= end)?.[1] ?? "over_365";

// How many bookings there are, how far ahead they were made, and the middle one
// of them: null for too few to have one.
export const MIN_BOOKINGS = 3;
export type LeadTimes = { bookings: number; medianDays: number | null; bands: Record<LeadTimeBand, number> };
const leadTimesOf = (days: readonly number[]): LeadTimes => ({
  bookings: days.length,
  medianDays: days.length < MIN_BOOKINGS ? null : median(days),
  bands: Object.fromEntries(leadTimeBands.map((band) => [band, days.filter((each) => leadTimeBandOf(each) === band).length])) as Record<LeadTimeBand, number>,
});

// All of them, and by event type (the type booked most first, the ones with no
// type last) or by the season the event is in, in time order.
export function leadTimes(bookings: readonly BookingTime[], by: LeadTimeGrouping): Pick<LeadTimesReport, "all" | "groups" | "leftOut"> {
  const all: number[] = [];
  const out: LeftOutReason[] = [];
  const groups = new Map<string, { label: string; days: number[] }>();
  for (const booking of bookings) {
    const days = leadTimeOf(booking);
    if (typeof days === "string") {
      out.push(days);
      continue;
    }
    all.push(days);
    const { key, label } = by === "season" ? periodOf("season", booking.eventOn!) : { key: eventTypeKey(booking.eventType), label: booking.eventType.trim() };
    const group = groups.get(key) ?? { label, days: [] };
    group.days.push(days);
    groups.set(key, group);
  }
  return {
    all: leadTimesOf(all),
    groups: [...groups].map(([key, { label, days }]) => ({ key, label, ...leadTimesOf(days) })).sort((a, b) =>
      by === "season" ? a.key.localeCompare(b.key)
        : Number(a.key === UNKNOWN_GROUP) - Number(b.key === UNKNOWN_GROUP) || b.bookings - a.bookings || a.label.localeCompare(b.label)),
    leftOut: leftOutReasons.flatMap((reason): LeftOut[] => leaves(reason, out.filter((each) => each === reason).length)),
  };
}

export const leadTimesQuerySchema = z.object({ ...reportQuery, by: z.enum(leadTimeGroupings).default("event_type") }).superRefine(checkRange);
export type LeadTimesQuery = z.input<typeof leadTimesQuerySchema>;
const leadTimesShape = { bookings: count, medianDays: z.number().nonnegative().nullable(), bands: z.record(z.enum(leadTimeBands), count) };
export const leadTimesReportSchema = z.object({
  ...reportAnswer,
  leftOut: leftOutSchema.array(),
  all: z.object(leadTimesShape),
  groups: z.object({ key: z.string(), label: z.string(), ...leadTimesShape }).array(),
  // The leads left out that this person may open, the first MAX_LEFT_OUT of them.
  records: z.object({ id, name: z.string(), reason: z.enum(leftOutReasons) }).array(),
});
export type LeadTimesReport = z.infer<typeof leadTimesReportSchema>;
export const MAX_LEFT_OUT = 100;

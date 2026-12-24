import { z } from "zod";
import { checkRange, leftOutSchema, reportAnswer, reportQuery } from "./analytics";
import { journeySteps, WORKING_DAY_HOURS, type JourneyStep } from "./lead-journey";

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

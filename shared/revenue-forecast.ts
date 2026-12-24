import { z } from "zod";
import { answerSchema, answerValue, eventTypeKey, figuresOf, figuresQuerySchema, groupFigures, ofTypes, type Answer, type Facts } from "./analytics";
import { openLeadStatuses, type LeadStatus } from "./leads";
import { pipelineStatusSchema, pipelineStatuses } from "./pipeline";
import { periodOf, type DateRange } from "./report-periods";
import { id, localDate } from "./schema-primitives";
import { addLocalDays } from "./time";

// The Revenue Forecast of Analytics › Overview: for each of the next twelve
// months, by event date, what is booked and what open proposals are expected to
// add. An open lead is worth its current proposal times its stage's weight: the
// share of the leads that reached the stage and have since been decided that
// went on to book. Money is whole cents, dates are New York dates.

// This month and the eleven after it.
export function forecastRange(today: string): DateRange {
  const { from } = periodOf("month", today).range;
  return { from, to: addLocalDays(`${Number(from.slice(0, 4)) + 1}${from.slice(4)}`, -1) };
}

// ---- Weights ----------------------------------------------------------------

// A stage with fewer decided leads than this has no weight: its share would say
// more about those few leads than about the next one.
export const MIN_DECIDED = 10;
const count = z.number().int().nonnegative();
// The decided leads that reached a stage, and how many of them booked.
export const stageWeightSchema = z.object({ stage: pipelineStatusSchema, decided: count, booked: count });
export type StageWeight = z.infer<typeof stageWeightSchema>;
// A stage's chance of booking, from 0 to 1, or null with too little history.
export const weightOf = ({ decided, booked }: Pick<StageWeight, "decided" | "booked">): number | null =>
  decided < MIN_DECIDED ? null : booked / decided;

// Decided leads, counted by the furthest stage they reached.
export type DecidedLeads = { reached: Exclude<LeadStatus, "lost">; booked: boolean; leads: number };
// A lead that reached a stage counts as having reached the ones before it.
export function stageWeights(decided: readonly DecidedLeads[]): StageWeight[] {
  const at = (stage: LeadStatus) => pipelineStatuses.indexOf(stage);
  return openLeadStatuses.map((stage) => {
    const reached = decided.filter((group) => at(group.reached) >= at(stage));
    return { stage, decided: sum(reached, ({ leads }) => leads), booked: sum(reached, ({ booked, leads }) => (booked ? leads : 0)) };
  });
}

// ---- The forecast -----------------------------------------------------------

// An open lead: `cents` is its current proposal's total, null without one, and
// `name` is null for someone who may not open it.
export type OpenLead = { id: string; name: string | null; status: LeadStatus; date: string | null; eventType: string; cents: number | null };

const leadListSchema = z.object({
  count,
  // The ones this person may open.
  leads: z.object({ id, name: z.string() }).array(),
});
export type LeadList = z.infer<typeof leadListSchema>;

const cents = z.number().int();
export const revenueForecastSchema = z.object({
  // The day it was worked out, weights and all.
  today: localDate,
  // The twelve months' total: booked events and weighted leads are its records,
  // and the booked events it leaves out have no total or no date.
  forecast: answerSchema,
  months: z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    // Null when none of the month's booked events has a total yet.
    confirmedCents: cents.nullable(),
    // Every open proposal, whether or not its stage has a weight.
    openCents: cents,
    weightedCents: cents,
  }).array().length(12),
  // One for each open stage, in order.
  weights: stageWeightSchema.array(),
  // The open proposals of the twelve months whose stage has no weight.
  unweighted: z.object({ stage: pipelineStatusSchema, leads: count, cents }).array(),
  // Open leads that are in no month.
  noPrice: leadListSchema,
  noDate: leadListSchema,
  passed: leadListSchema,
});
export type RevenueForecast = z.infer<typeof revenueForecastSchema>;

const sum = <T>(rows: readonly T[], number: (row: T) => number) => rows.reduce((all, row) => all + number(row), 0);
const listOf = (leads: readonly OpenLead[]): LeadList =>
  ({ count: leads.length, leads: leads.flatMap(({ id, name }) => (name === null ? [] : [{ id, name }])) });

// `booked` holds the twelve months' booked events and the ones with no date.
// Event types narrow everything but the weights, which are the company's.
export function forecastOf({ today, booked, open, decided, types }: {
  today: string; booked: Facts; open: readonly OpenLead[]; decided: readonly DecidedLeads[]; types: readonly string[];
}): RevenueForecast {
  const range = forecastRange(today);
  const facts = ofTypes(booked, types);
  const wanted = new Set(types.map(eventTypeKey));
  const leads = open.filter(({ eventType }) => !wanted.size || wanted.has(eventTypeKey(eventType)));
  const weights = stageWeights(decided);
  const weightAt = new Map(weights.map((stage) => [stage.stage, weightOf(stage)]));
  // The open proposals in the bars, rounded one by one so that the months and
  // the total add up.
  const due = leads.flatMap(({ status, date, cents }) => {
    if (date === null || cents === null || date < today || date > range.to) return [];
    const weight = weightAt.get(status) ?? null;
    return [{ status, date, cents, weighted: weight === null ? null : Math.round(cents * weight) }];
  });
  const months = groupFigures(facts, ["booked_revenue"], "month", range).map(({ key, figures }) => {
    const inMonth = due.filter(({ date }) => date.startsWith(key));
    const confirmed = figures.booked_revenue!;
    return {
      month: key,
      confirmedCents: confirmed.state === "not_enough_data" ? null : answerValue(confirmed) ?? 0,
      openCents: sum(inMonth, (lead) => lead.cents),
      weightedCents: sum(inMonth, (lead) => lead.weighted ?? 0),
    };
  });
  const confirmed = figuresOf(facts, ["booked_revenue"]).booked_revenue!;
  const value = sum(months, (month) => (month.confirmedCents ?? 0) + month.weightedCents);
  const counted = { records: confirmed.records + due.filter(({ weighted }) => weighted !== null).length, leftOut: confirmed.leftOut };
  const forecast: Answer = !counted.records ? { state: "no_records", ...counted }
    : value === 0 ? { state: "zero", value, ...counted } : { state: "value", value, ...counted };
  return {
    today, forecast, months, weights,
    unweighted: weights.filter((stage) => weightOf(stage) === null).flatMap(({ stage }) => {
      const at = due.filter(({ status }) => status === stage);
      return at.length ? [{ stage, leads: at.length, cents: sum(at, (lead) => lead.cents) }] : [];
    }),
    noPrice: listOf(leads.filter((lead) => lead.cents === null)),
    noDate: listOf(leads.filter((lead) => lead.date === null)),
    passed: listOf(leads.filter((lead) => lead.date !== null && lead.date < today)),
  };
}

export const forecastQuerySchema = z.object({ types: figuresQuerySchema.shape.types });

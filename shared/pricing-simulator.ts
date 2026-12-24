import { z } from "zod";
import type { Actor } from "./access";
import { analyticsScope, can } from "./policy";
import { id, localDate } from "./schema-primitives";
import { canSeeField, canSeePayments } from "./visibility";

// The Pricing Simulator: what an event would make at another price, guest count
// or cost. Everything here is arithmetic on four numbers; nothing is saved.
// Money is cents. An amount per guest may hold parts of a cent, so a quote's
// price per guest times its guests is the quote again.

// Price and variable cost are for one guest; the fixed cost is for the event.
export const simulatorInputs = ["price", "guests", "variable", "fixed"] as const;
export type SimulatorInput = (typeof simulatorInputs)[number];
// Null while a box is empty.
export type SimulatorInputs = Record<SimulatorInput, number | null>;

// It shows what events cost and make, so it takes all of Analytics, the right to
// see costs and the right to see payments. The API and the card ask the same.
export const maySimulatePricing = (actor: Actor) =>
  can(actor, "analytics.read") && analyticsScope(actor) === "all" && canSeeField(actor, "internal_cost") && canSeePayments(actor);

// ---- The calculation --------------------------------------------------------

export type InputProblem = "empty" | "not_above_zero" | "not_whole" | "negative" | "too_large";
const MOST_GUESTS = 1_000_000;
const MOST_CENTS = 10_000_000_000;

// Why an input can't be used, or null when it can.
export function inputProblem(input: SimulatorInput, value: number | null): InputProblem | null {
  if (value === null || Number.isNaN(value)) return "empty";
  if (input === "guests") {
    if (value <= 0) return "not_above_zero";
    if (!Number.isInteger(value)) return "not_whole";
    return value > MOST_GUESTS ? "too_large" : null;
  }
  if (value < 0) return "negative";
  return value > MOST_CENTS ? "too_large" : null;
}

export const simulatorResults = ["revenue", "variableCost", "fixedCost", "profit", "margin", "profitPerGuest"] as const;
export type SimulatorResult = (typeof simulatorResults)[number];
// A result, or the first thing it still needs: an input that is empty or can't
// be used, or, for a margin, revenue to be a percentage of.
export type Outcome = { value: number } | { value: null; needs: SimulatorInput | "revenue" };
export type SimulatorOutcomes = Record<SimulatorResult, Outcome>;

export function simulate(inputs: SimulatorInputs): SimulatorOutcomes {
  const work = (needed: readonly SimulatorInput[], result: (numbers: Record<SimulatorInput, number>) => number): Outcome => {
    const needs = needed.find((input) => inputProblem(input, inputs[input]) !== null);
    return needs ? { value: null, needs } : { value: result(inputs as Record<SimulatorInput, number>) };
  };
  const revenue = work(["price", "guests"], ({ price, guests }) => price * guests);
  const profit = work(simulatorInputs, ({ price, guests, variable, fixed }) => price * guests - variable * guests - fixed);
  return {
    revenue,
    variableCost: work(["guests", "variable"], ({ variable, guests }) => variable * guests),
    fixedCost: work(["fixed"], ({ fixed }) => fixed),
    profit,
    margin: profit.value === null ? profit : revenue.value ? { value: (profit.value * 100) / revenue.value } : { value: null, needs: "revenue" },
    profitPerGuest: profit.value === null ? profit : work(["guests"], ({ guests }) => profit.value / guests),
  };
}

// ---- What an event or proposal starts it from ---------------------------------

// An event's cost lines in these categories grow with its guests; every other
// category is a fixed cost.
const perGuestCategories = ["food", "drinks"];
export const isPerGuestCost = (category: string) => perGuestCategories.includes(category.trim().toLowerCase());

// Where a filled value comes from.
//   event_guests, lead_guests  the event's guest count, or its lead's
//   event_revenue              what Analytics counts as the event's revenue, by guest
//   proposal_total             the proposal's current total with its taxes and fees, by guest
//   recorded_costs             the event's cost lines, once its costs are marked complete
//   recipe_costs               the recipe costs of the dishes on the menu
export const baselineSources = ["event_guests", "lead_guests", "event_revenue", "proposal_total", "recorded_costs", "recipe_costs"] as const;
export type BaselineSource = (typeof baselineSources)[number];
// Why a value isn't filled in. It is never guessed and never a zero.
//   no_guests            no guest count
//   no_total             no revenue or total yet
//   costs_not_recorded   the event's costs aren't marked complete
//   no_dishes            no dishes on the menu to cost
//   menu_not_reviewed    the menu in an uploaded proposal hasn't been reviewed
//   dish_not_costed      a dish has no known cost per serving
//   servings_not_planned a dish has no planned servings
export const baselineGaps = ["no_guests", "no_total", "costs_not_recorded", "no_dishes", "menu_not_reviewed", "dish_not_costed", "servings_not_planned"] as const;
export type BaselineGap = (typeof baselineGaps)[number];

export const baselineValueSchema = z.union([
  z.object({ value: z.number().nonnegative(), from: z.enum(baselineSources) }),
  z.object({ value: z.null(), missing: z.enum(baselineGaps) }),
]);
export type BaselineValue = z.infer<typeof baselineValueSchema>;
// GET /api/analytics/pricing-simulator/baseline?event=<id> or ?proposal=<id>
export const pricingBaselineSchema = z.object({
  kind: z.enum(["event", "proposal"]),
  id,
  name: z.string(),
  date: localDate.nullable(),
  inputs: z.object({ price: baselineValueSchema, guests: baselineValueSchema, variable: baselineValueSchema, fixed: baselineValueSchema }),
});
export type PricingBaseline = z.infer<typeof pricingBaselineSchema>;
export const baselineQuerySchema = z.union([z.object({ event: id }).strict(), z.object({ proposal: id }).strict()]);
export type BaselineQuery = z.infer<typeof baselineQuerySchema>;

// GET /api/analytics/pricing-simulator/proposals?search=: the proposals to pick from.
export const simulatorProposalSchema = z.object({
  id,
  // The lead's event, or its contact with none; its contact; the proposal's own title.
  name: z.string(),
  contact: z.string(),
  title: z.string(),
  client: z.string().nullable(),
  date: localDate.nullable(),
  totalCents: z.number().int().nullable(),
});
export type SimulatorProposal = z.infer<typeof simulatorProposalSchema>;

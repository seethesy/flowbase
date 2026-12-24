import { z } from "zod";
import { MAX_PAYMENT_CENTS } from "./payments";
import { id, text } from "./schema-primitives";

// What a Finished event made and cost: the event page's Financials card. Money
// is integer cents. Revenue starts as the invoice's total (with no invoice, the
// signed or current proposal's) until someone types one; the cost is its lines
// added up; the profit is worked out, never typed.

const cents = z
  .number()
  .int("Enter an amount in dollars and cents.")
  .min(0, "Enter an amount of $0 or more.")
  .max(MAX_PAYMENT_CENTS, "That amount is too large.");

// Null goes back to the invoice's or proposal's total.
export const eventRevenueInputSchema = z.object({ revenueCents: cents.nullable() }).strict();
export type EventRevenueInput = z.infer<typeof eventRevenueInputSchema>;

// Someone saying every cost of the event is in. Its profit counts in reports
// only then.
export const costsCompleteInputSchema = z.object({ costsComplete: z.boolean() }).strict();
export type CostsCompleteInput = z.infer<typeof costsCompleteInputSchema>;

const costLineFields = z
  .object({
    category: text(100).default(""),
    note: text(300).default(""),
    amountCents: cents.default(0),
    // The category isn't in the list yet: add it with this save.
    newCategory: z.boolean().default(false),
  })
  .strict();
const named = (line: { category: string; newCategory: boolean }) => !line.newCategory || line.category !== "";
const unnamed = { message: "Enter a category.", path: ["category"] };
export const costLineInputSchema = costLineFields.refine(named, unnamed);
export type CostLineInput = z.input<typeof costLineInputSchema>;
// The screen names a new line's id, so sending the same line again adds nothing.
export const newCostLineInputSchema = costLineFields.extend({ id }).refine(named, unnamed);
export type NewCostLineInput = z.input<typeof newCostLineInputSchema>;

export const costLineSchema = z.object({
  id,
  category: z.string(),
  note: z.string(),
  amountCents: z.number().int(),
});
export type CostLine = z.infer<typeof costLineSchema>;

export const eventFinancialsSchema = z.object({
  eventId: id,
  // The revenue someone typed; null while it follows `prefill`.
  revenueCents: z.number().int().nullable(),
  // The total it starts from, and where that comes from.
  prefill: z.object({ source: z.enum(["invoice", "proposal"]), cents: z.number().int() }).nullable(),
  costs: z.array(costLineSchema),
  costsComplete: z.boolean(),
  canEdit: z.boolean(),
});
export type EventFinancials = z.infer<typeof eventFinancialsSchema>;

export function financialTotals({ revenueCents, prefill, costs }: Pick<EventFinancials, "revenueCents" | "prefill" | "costs">) {
  const revenue = revenueCents ?? prefill?.cents ?? 0;
  const cost = costs.reduce((sum, line) => sum + line.amountCents, 0);
  const profit = revenue - cost;
  return {
    revenueCents: revenue,
    // Where a revenue nobody typed comes from.
    revenueFrom: revenueCents === null ? (prefill?.source ?? null) : null,
    costCents: cost,
    profitCents: profit,
    // The share of the revenue that is profit, in percent; none without revenue.
    marginPercent: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : null,
  };
}
export const formatMargin = (percent: number) => `${percent.toFixed(1)}%`;

// A cost line in one string, for the event's History.
export const describeCostLine = (line: Pick<CostLine, "category" | "note">, amount: string) =>
  [line.category, line.note, amount].filter(Boolean).join(" · ");

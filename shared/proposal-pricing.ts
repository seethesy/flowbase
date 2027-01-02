import { z } from "zod";
import { proposalLineKinds } from "./proposal-mapping";

// The priced line items and totals a proposal's version is stored with, and how
// typed prices, percentages and quantities are read. Money is integer cents.

export const pricedLineSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(proposalLineKinds),
  section: z.string().max(100).default(""),
  name: z.string().trim().min(1, "Every line needs a name.").max(200),
  notes: z.string().max(2000).default(""),
  quantity: z.number().nonnegative().max(1_000_000).nullable().default(null),
  // Null: no price yet.
  unitPriceCents: z.number().int().nonnegative().max(100_000_000_00).nullable().default(null),
});
export type PricedLine = z.infer<typeof pricedLineSchema>;

// A percentage row on the subtotal, e.g. "Sales tax" 8.875.
export const percentRowSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().trim().min(1, "Every percentage row needs a name.").max(100),
  percent: z.number().nonnegative().max(100),
});

// What a version stores with it (proposal_versions.pricing).
export const proposalPricingSchema = z.object({
  lines: z.array(pricedLineSchema).max(500),
  percentRows: z.array(percentRowSchema).max(10).default([]),
  subtotalCents: z.number().int().nonnegative(),
  totalCents: z.number().int().nonnegative(),
});
export type ProposalPricing = z.infer<typeof proposalPricingSchema>;

// A percentage as typed ("8.875", "8.875%", "") → number, null when empty,
// undefined when it isn't one (0–100).
export function parsePercent(text: string): number | null | undefined {
  const cleaned = text.replace(/[%\s]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+(\.\d{0,4})?$/.test(cleaned) && !/^\.\d{1,4}$/.test(cleaned)) return undefined;
  const value = Number(cleaned);
  return value <= 100 ? value : undefined;
}

// "$1,234.50" from cents.
export const formatCents = (cents: number) =>
  (cents < 0 ? "-$" : "$") + (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The house format's money: whole dollars without cents ("$2,025"), anything else
// to the cent ("$12.50").
export const money = (cents: number) => (Number.isInteger(cents / 100) ? formatCents(cents).replace(/\.00$/, "") : formatCents(cents));

// What a person typed as a price ("25", "$1,250.5", "") → cents, null when
// empty, undefined when it isn't a price.
export function parseDollars(text: string): number | null | undefined {
  const cleaned = text.replace(/[$,\s]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned) && !/^\.\d{1,2}$/.test(cleaned)) return undefined;
  return Math.round(Number(cleaned) * 100);
}

// A quantity as typed: "" → null, otherwise a non-negative number.
export function parseQuantity(text: string): number | null | undefined {
  const cleaned = text.trim();
  if (cleaned === "") return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

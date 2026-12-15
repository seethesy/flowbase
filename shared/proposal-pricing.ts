import { z } from "zod";
import { proposalLineKinds, type ProposalLine } from "./proposal-mapping";

// A proposal's priced line items, edited on the proposal page. Prices
// are typed by hand (no Sales › Pricing lookup); totals are always calculated:
// line total = quantity × unit price, subtotal = the sum of line totals.
// Optional percentage rows (tax, service fee, gratuity) are
// each worked out on the subtotal, and the total is the subtotal plus them.
// Money is integer cents.

export const pricedLineSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(proposalLineKinds),
  section: z.string().max(100).default(""),
  name: z.string().trim().min(1, "Every line needs a name.").max(200),
  notes: z.string().max(2000).default(""),
  quantity: z.number().nonnegative().max(1_000_000).nullable().default(null),
  // Null: no price yet. It counts as $0 and is flagged.
  unitPriceCents: z.number().int().nonnegative().max(100_000_000_00).nullable().default(null),
});
export type PricedLine = z.infer<typeof pricedLineSchema>;
export type PricedLineInput = z.input<typeof pricedLineSchema>;

// A percentage row on the subtotal, e.g. "Sales tax" 8.875.
export const percentRowSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().trim().min(1, "Every percentage row needs a name.").max(100),
  percent: z.number().nonnegative().max(100),
});
export type PercentRow = z.infer<typeof percentRowSchema>;

// What a generated version stores with it (proposal_versions.pricing).
export const proposalPricingSchema = z.object({
  lines: z.array(pricedLineSchema).max(500),
  percentRows: z.array(percentRowSchema).max(10).default([]),
  subtotalCents: z.number().int().nonnegative(),
  totalCents: z.number().int().nonnegative(),
});
export type ProposalPricing = z.infer<typeof proposalPricingSchema>;

// POST /api/proposals/<id>/generate: the lines; totals are worked out again on
// the server. confirmReplace: the person saw the warning that the current
// version's own wording is replaced.
export const proposalGenerateSchema = z.object({
  lines: z.array(pricedLineSchema).max(500),
  percentRows: z.array(percentRowSchema).max(10).default([]),
  confirmReplace: z.boolean().default(false),
}).strict();
export type ProposalGenerateInput = z.input<typeof proposalGenerateSchema>;

// A line's total in cents: quantity (none counts as 1) × unit price, rounded to
// the cent. A missing price is $0.
export function lineTotalCents(line: { quantity: number | null; unitPriceCents: number | null }) {
  const quantity = line.quantity ?? 1;
  return Math.round(quantity * (line.unitPriceCents ?? 0));
}

export function pricingTotals(
  lines: readonly { id: string; quantity: number | null; unitPriceCents: number | null }[],
  percentRows: readonly { id: string; percent: number | null }[] = [],
) {
  const lineTotals = new Map(lines.map((line) => [line.id, lineTotalCents(line)]));
  const subtotalCents = [...lineTotals.values()].reduce((sum, cents) => sum + cents, 0);
  // Each row on the subtotal, rounded to the cent.
  const percentTotals = new Map(percentRows.map((row) => [row.id, Math.round((subtotalCents * (row.percent ?? 0)) / 100)]));
  return {
    lineTotals,
    subtotalCents,
    percentTotals,
    totalCents: subtotalCents + [...percentTotals.values()].reduce((sum, cents) => sum + cents, 0),
    unpriced: lines.filter((line) => line.unitPriceCents === null).map((line) => line.id),
  };
}

export function pricingOf(lines: PricedLine[], percentRows: PercentRow[] = []): ProposalPricing {
  const { subtotalCents, totalCents } = pricingTotals(lines, percentRows);
  return { lines, percentRows, subtotalCents, totalCents };
}

// A percentage as typed ("8.875", "8.875%", "") → number, null when empty,
// undefined when it isn't one (0–100).
export function parsePercent(text: string): number | null | undefined {
  const cleaned = text.replace(/[%\s]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+(\.\d{0,4})?$/.test(cleaned) && !/^\.\d{1,4}$/.test(cleaned)) return undefined;
  const value = Number(cleaned);
  return value <= 100 ? value : undefined;
}

// The mapped lines of a reviewed version, as priced lines with no
// price yet, for a proposal that has none of its own.
export const pricedFromMapping = (lines: readonly ProposalLine[]): PricedLine[] =>
  lines.map((line) => ({
    id: line.id,
    kind: line.kind,
    section: line.section,
    name: line.name,
    notes: line.notes,
    quantity: line.quantity,
    unitPriceCents: null,
  }));

// "$1,234.50" from cents.
export const formatCents = (cents: number) =>
  (cents < 0 ? "-$" : "$") + (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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

// The event's drink packages on its Active proposal. One priced line
// per package on the Drinks card, in a "Drinks" section: the package name, its
// client description, quantity = guest count and the package's price per guest
// (blank to type when it has none). The client sees no items, brands or bottles.
export const DRINKS_SECTION = "Drinks";
export const drinkLineId = (packageId: string) => `drink:${packageId}`;
export const isDrinkPackageLine = (line: { id: string }) => line.id.startsWith("drink:");
export function drinkPackageLines(
  packages: readonly {
    packageId: string;
    name: string;
    clientDescription: string;
    // Per guest prints guests × the per-guest price; any other mode one
    // line at the package's price on the event.
    pricing: { mode: string; priceCents: number | null };
    priceCents: number | null;
  }[],
  guestCount: number | null,
): PricedLine[] {
  return packages.map((pack) => ({
    id: drinkLineId(pack.packageId),
    kind: "drink",
    section: DRINKS_SECTION,
    name: pack.name,
    notes: pack.clientDescription,
    ...(pack.pricing.mode === "per_guest"
      ? { quantity: guestCount, unitPriceCents: pack.pricing.priceCents }
      : { quantity: 1, unitPriceCents: pack.priceCents }),
  }));
}
// The lines with their Drinks lines brought in line with the card: a package's
// line updates in place, a removed package's line goes, a new one is added at
// the end. A price already on a Drinks line (typed by hand, or taken from the
// package earlier) is kept.
export function syncDrinkLines(lines: readonly PricedLine[], wanted: readonly PricedLine[]): PricedLine[] {
  const byId = new Map(wanted.map((line) => [line.id, line]));
  const kept = lines.flatMap((line): PricedLine[] => {
    if (!isDrinkPackageLine(line)) return [line];
    const next = byId.get(line.id);
    if (!next) return [];
    byId.delete(line.id);
    return [{ ...next, unitPriceCents: line.unitPriceCents ?? next.unitPriceCents }];
  });
  return [...kept, ...byId.values()];
}

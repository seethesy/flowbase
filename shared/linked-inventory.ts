import { z } from "zod";
import {
  associatedRawQuantity,
  combineAssociatedNeeds,
  type AssociatedItem,
} from "./associated-items.ts";
import { id, text } from "./schema-primitives.ts";

// An event's linked inventory items. Every event (leads included)
// keeps a list of Master Inventory rental items with a quantity, an optional
// own unit price and a client-facing note. The proposal's Rentals section is
// generated from it, so the event, its proposal and later its holds and pull
// list read one source. The list is a hidden event field: no card or column
// shows it by default; an Admin can add it to a layout through live edit.

export const linkedInventorySources = ["manual", "associated", "import"] as const;
export const linkedInventorySourceSchema = z.enum(linkedInventorySources);
export type LinkedInventorySource = z.infer<typeof linkedInventorySourceSchema>;

const quantity = z.number().finite().positive("Enter more than 0.").max(1_000_000);
export const linkedInventoryLineInputSchema = z.object({
  itemId: id,
  quantity,
  // Whole cents; null uses the item's rental price.
  unitPriceCents: z.number().int("Whole cents.").min(0, "Enter 0 or more.").max(100_000_00).nullable().default(null),
  note: text(500).default(""),
  // Only kept for a line the list already had; new lines are manual.
  source: linkedInventorySourceSchema.optional(),
});
export const MAX_LINKED_ITEMS = 300;
export const linkedInventoryInputSchema = z
  .object({ lines: z.array(linkedInventoryLineInputSchema).max(MAX_LINKED_ITEMS).default([]) })
  .strict()
  .superRefine((input, ctx) => {
    const seen = new Set<string>();
    input.lines.forEach((line, index) => {
      if (seen.has(line.itemId))
        ctx.addIssue({ code: "custom", path: ["lines", index, "itemId"], message: "List each item once." });
      seen.add(line.itemId);
    });
  });
export type LinkedInventoryInput = z.input<typeof linkedInventoryInputSchema>;

export const linkedInventoryLineSchema = z.object({
  itemId: id,
  name: z.string(),
  quantity: z.number(),
  // The line's own price (cents), or null.
  unitPriceCents: z.number().int().nullable(),
  // The item's rental price (cents), or null when it has none.
  rentalPriceCents: z.number().int().nullable(),
  // What the line charges for one: its own price, else the rental price.
  effectivePriceCents: z.number().int().nullable(),
  // The item's internal cost: null (with costHidden) for roles that can't see rental costs.
  internalCostCents: z.number().int().nullable(),
  costHidden: z.boolean(),
  note: z.string(),
  sortOrder: z.number().int(),
  source: linkedInventorySourceSchema,
  // An associated line whose quantity was changed by hand: it stays when its
  // menu item is removed.
  handChanged: z.boolean(),
  archived: z.boolean(),
});
export type LinkedInventoryLine = z.infer<typeof linkedInventoryLineSchema>;
export const linkedInventorySchema = z.object({
  eventId: id,
  lines: z.array(linkedInventoryLineSchema),
  canEdit: z.boolean(),
});
export type LinkedInventory = z.infer<typeof linkedInventorySchema>;

export const effectiveUnitPrice = (line: { unitPriceCents: number | null }, rentalPriceCents: number | null) =>
  line.unitPriceCents ?? rentalPriceCents ?? null;

// The proposal's Rentals lines from the list: name, quantity, unit price and the
// line total (rounded to the cent; null while unpriced).
export type ProposalRentalLine = {
  itemId: string;
  name: string;
  note: string;
  quantity: number;
  unitPriceCents: number | null;
  totalCents: number | null;
};
export function proposalRentalLines(
  lines: readonly Pick<LinkedInventoryLine, "itemId" | "name" | "note" | "quantity" | "effectivePriceCents" | "sortOrder">[],
): ProposalRentalLine[] {
  return [...lines]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((line) => ({
      itemId: line.itemId,
      name: line.name,
      note: line.note,
      quantity: line.quantity,
      unitPriceCents: line.effectivePriceCents,
      totalCents: line.effectivePriceCents === null ? null : Math.round(line.effectivePriceCents * line.quantity),
    }));
}

// --- Associated items ----------------------------------------------------

// A stored line, as the sync sees it.
export type StoredLinkedLine = {
  itemId: string;
  quantity: number;
  unitPriceCents: number | null;
  note: string;
  source: LinkedInventorySource;
  // Associated lines: what the sync last set, and the sources that brought it.
  generatedQuantity: number | null;
  associatedFrom: string[];
};
// A menu item or drink on the proposal, with the units it brings its items for.
export type AssociatedSource = { key: string; name: string; units: number; items: readonly AssociatedItem[] };
// The rental Master Inventory row an associated Item (and Subitem) names, or null
// to leave it out (not a rental, archived, or a Subitem each event picks).
export type ResolveRental = (item: string, subitem: string | null) => string | null;

export const isHandChanged = (line: StoredLinkedLine) =>
  line.source === "associated" && line.generatedQuantity !== null && line.quantity !== line.generatedQuantity;

// The list with its associated lines brought in line with the proposal's menu
// items and drinks: each associated rental's quantity from its formula (no
// buffer; Count once takes the largest; rounded up), added at the end when new.
// A line no source brings any more is removed unless its quantity was changed
// by hand. Manual and imported lines are never touched; an item already on
// the list by hand isn't added again.
export function syncAssociatedLines(
  lines: readonly StoredLinkedLine[],
  sources: readonly AssociatedSource[],
  guests: number,
  resolve: ResolveRental,
): StoredLinkedLine[] {
  const needs = sources.flatMap((source) =>
    source.items.map((row) => ({
      item: row.item,
      subitem: row.subitem,
      raw: associatedRawQuantity(row, { guests, sourceUnits: source.units }),
      countOnce: row.countOnce,
      bufferPercent: 0,
      source: source.key,
    })));
  const wanted = new Map<string, { quantity: number; from: string[] }>();
  for (const need of combineAssociatedNeeds(needs)) {
    const itemId = resolve(need.item, need.subitem);
    if (!itemId) continue;
    const before = wanted.get(itemId);
    wanted.set(itemId, before
      ? { quantity: before.quantity + need.quantity, from: [...new Set([...before.from, ...need.sources])] }
      : { quantity: need.quantity, from: need.sources });
  }
  const kept = lines.flatMap((line): StoredLinkedLine[] => {
    if (line.source !== "associated") return [line];
    const want = wanted.get(line.itemId);
    wanted.delete(line.itemId);
    if (!want) return isHandChanged(line) ? [{ ...line, associatedFrom: [] }] : [];
    if (isHandChanged(line)) return [{ ...line, associatedFrom: want.from }];
    return [{ ...line, quantity: want.quantity, generatedQuantity: want.quantity, associatedFrom: want.from }];
  });
  const onList = new Set(kept.map((line) => line.itemId));
  const added = [...wanted]
    .filter(([itemId]) => !onList.has(itemId))
    .map(([itemId, want]): StoredLinkedLine => ({
      itemId, quantity: want.quantity, unitPriceCents: null, note: "", source: "associated",
      generatedQuantity: want.quantity, associatedFrom: want.from,
    }));
  return [...kept, ...added];
}

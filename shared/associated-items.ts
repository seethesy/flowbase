import { z } from "zod";

export const associatedItemSchema = z.object({
  item: z.string().trim().min(1).max(200),
  subitem: z.string().trim().max(200).nullable(),
  quantity: z.number().finite().positive().max(100000),
  basis: z.enum(["event", "guest", "guests", "source_unit"]),
  perGuests: z.number().int().positive().max(100000).nullable(),
  countOnce: z.boolean(),
  buffer: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("default") }),
    z.object({ mode: z.literal("none") }),
    z.object({ mode: z.literal("custom"), percent: z.number().finite().min(0).max(1000) }),
  ]),
}).superRefine((row, ctx) => {
  if ((row.basis === "guests") !== (row.perGuests !== null))
    ctx.addIssue({ code: "custom", path: ["perGuests"], message: "Set the guest interval only for per X guests." });
});

export const associatedItemsInputSchema = z.array(associatedItemSchema).max(100)
  .refine((rows) => new Set(rows.map((row) => row.item.toLocaleLowerCase())).size === rows.length, "Each Item can appear only once.");
export type AssociatedItem = z.infer<typeof associatedItemSchema>;

export const masterItemLookupSchema = z.array(z.object({
  item: z.string(),
  hasSubitems: z.boolean(),
  subitems: z.array(z.string()),
}));
export const associatedItemViewSchema = associatedItemSchema.extend({ archived: z.boolean() });

export function associatedQuantity(row: AssociatedItem, context: { guests: number; sourceUnits: number; defaultBufferPercent: number }) {
  const raw = row.basis === "event" ? row.quantity
    : row.basis === "guest" ? row.quantity * context.guests
      : row.basis === "guests" ? row.quantity * context.guests / row.perGuests!
        : row.quantity * context.sourceUnits;
  const percent = row.buffer.mode === "custom" ? row.buffer.percent
    : row.buffer.mode === "none" ? 0 : context.defaultBufferPercent;
  return Math.ceil(raw * (1 + percent / 100));
}

export function combineAssociatedQuantities(rows: { item: string; quantity: number; countOnce: boolean }[]) {
  const totals = new Map<string, { sum: number; once: number }>();
  for (const row of rows) {
    const key = row.item.toLocaleLowerCase();
    const current = totals.get(key) ?? { sum: 0, once: 0 };
    if (row.countOnce) current.once = Math.max(current.once, row.quantity);
    else current.sum += row.quantity;
    totals.set(key, current);
  }
  return new Map([...totals].map(([key, value]) => [key, value.sum + value.once]));
}

// Pull list generation. One row's need before its buffer: per event N;
// per guest N × guests; per X guests N × guests ÷ X; per unit of the source N ×
// the source's quantity (a menu line's planned servings, a drink's quantity).
export function associatedRawQuantity(row: AssociatedItem, context: { guests: number; sourceUnits: number }) {
  return row.basis === "event" ? row.quantity
    : row.basis === "guest" ? row.quantity * context.guests
      : row.basis === "guests" ? row.quantity * context.guests / row.perGuests!
        : row.quantity * context.sourceUnits;
}
export const associatedBufferPercent = (row: AssociatedItem, defaultBufferPercent: number) =>
  row.buffer.mode === "custom" ? row.buffer.percent : row.buffer.mode === "none" ? 0 : defaultBufferPercent;

export type AssociatedNeed = {
  item: string;
  // null: Each event picks.
  subitem: string | null;
  raw: number;
  countOnce: boolean;
  bufferPercent: number;
  // The menu item or drink it comes from.
  source: string;
};
export type CombinedAssociatedNeed = { item: string; subitem: string | null; quantity: number; sources: string[] };

// Needs for the same Item and Subitem added up across sources (Count once rows
// take the largest instead), then the buffer applied (the largest of the rows'
// buffers) and rounded up to whole units. Zero needs are left out.
export function combineAssociatedNeeds(needs: AssociatedNeed[]): CombinedAssociatedNeed[] {
  const groups = new Map<string, { item: string; subitem: string | null; sum: number; once: number; buffer: number; sources: string[] }>();
  for (const need of needs) {
    const key = `${need.item.toLocaleLowerCase()}\u0000${need.subitem?.toLocaleLowerCase() ?? ""}\u0000${need.subitem === null ? "*" : ""}`;
    const group = groups.get(key) ?? { item: need.item, subitem: need.subitem, sum: 0, once: 0, buffer: 0, sources: [] };
    if (need.countOnce) group.once = Math.max(group.once, need.raw);
    else group.sum += need.raw;
    group.buffer = Math.max(group.buffer, need.bufferPercent);
    if (!group.sources.includes(need.source)) group.sources.push(need.source);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((group) => {
    const buffered = (group.sum + group.once) * (1 + group.buffer / 100);
    // Round off floating dust (90 × 1.2 = 108.00000000000001) before rounding up.
    const quantity = Math.ceil(Math.round(buffered * 1_000_000) / 1_000_000);
    return quantity > 0 ? [{ item: group.item, subitem: group.subitem, quantity, sources: group.sources }] : [];
  });
}

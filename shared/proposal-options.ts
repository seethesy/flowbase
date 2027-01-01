import { z } from "zod";
import { adjustmentSchema, pricedSectionLabels } from "./document-template";
import { drinkPackagePriceCents } from "./drinks";
import { packageCents } from "./food-packages";
import { counted } from "./plural";
import { money } from "./proposal-pricing";
import { proposalPath } from "./proposals";
import { id, text, timestamp } from "./schema-primitives";
import {
  estimatedBreakdown,
  rentalLineCents,
  staffingLineCents,
  structuredContextSchema,
  structuredDocumentSchema,
  type Adjustment,
  type StructuredDocument,
} from "./structured-document";

// Options: what-if copies of a lead's proposal. An option keeps only what has a
// price, in the shape a version's document has it, so both are priced by the same
// functions. The rest of a proposal (its details, team, photos, wording and
// template) is always the current version's.

export const MAX_OPTIONS = 20;

export const optionLinesSchema = structuredDocumentSchema
  .pick({ catering: true, drinks: true, eventDrinks: true, staffing: true, rentals: true, fees: true, customSections: true })
  .extend({ adjustments: z.array(adjustmentSchema).max(20).default([]) });
export type OptionLines = z.infer<typeof optionLinesSchema>;

// The Compare Options page and the editor of one of its options.
export const proposalOptionsPath = (proposalId: string, optionId?: string) =>
  `${proposalPath(proposalId)}/options${optionId ? `?option=${encodeURIComponent(optionId)}` : ""}`;
export const optionEditorPath = (proposalId: string, optionId: string) =>
  `${proposalPath(proposalId)}/options/${encodeURIComponent(optionId)}/edit`;

// The part of a document an option copies.
export const optionLinesOf = (document: StructuredDocument, templateAdjustments: readonly Adjustment[]): OptionLines => ({
  catering: document.catering,
  drinks: document.drinks,
  eventDrinks: document.eventDrinks,
  staffing: document.staffing,
  rentals: document.rentals,
  fees: document.fees,
  customSections: document.customSections,
  adjustments: document.adjustments ?? [...templateAdjustments],
});

// The current version's document with an option's lines in it. A custom section
// both have keeps the version's text. One that is only the version's stays when
// it has no lines: an option says nothing about it.
export function documentWithOption(document: StructuredDocument, { customSections, ...lines }: OptionLines): StructuredDocument {
  const own = new Map(customSections.map((section) => [section.id, section]));
  const shared = new Set(document.customSections.map((section) => section.id));
  return {
    ...document,
    ...lines,
    customSections: [
      ...document.customSections.flatMap((section) => {
        const mine = own.get(section.id);
        return mine ? [{ ...section, title: mine.title, lines: mine.lines }] : section.lines.length ? [] : [section];
      }),
      ...customSections.filter((section) => section.lines.length && !shared.has(section.id)),
    ],
    pdfTotalCents: null,
  };
}

// The document for another number of guests: what its drinks cost depends on it.
export const documentForGuests = (document: StructuredDocument, guestCount: number): StructuredDocument => ({
  ...document,
  values: { ...document.values, guestCount: String(guestCount) },
  drinks: document.drinks.map((pack) =>
    (pack.pricing ? { ...pack, priceCents: drinkPackagePriceCents(pack.pricing, { guests: guestCount, barHours: pack.barHours }) ?? 0 } : pack)),
});

// --- Totals --------------------------------------------------------------------

const breakdownOf = (lines: OptionLines, guestCount: number | null) => estimatedBreakdown(lines, lines.adjustments, pricedSectionLabels, guestCount);
export function optionTotals(lines: OptionLines, guestCount: number | null) {
  const { totalCents } = breakdownOf(lines, guestCount);
  return { totalCents, perGuestCents: perGuest(totalCents, guestCount) };
}
const perGuest = (cents: number, guestCount: number | null) => (guestCount ? Math.round(cents / guestCount) : null);

// --- The comparison ---------------------------------------------------------------

const cents = z.number().int();
// One side of a row: what it says, and its amount (null: it has none of its own,
// as a dish of the menu hasn't).
const sideSchema = z.object({ text: z.string(), cents: cents.nullable() });
const rowSchema = z.object({
  id: z.string(),
  label: z.string(),
  // Null: the side doesn't have the line.
  current: sideSchema.nullable(),
  option: sideSchema.nullable(),
  changeCents: cents,
  // The sides differ, whether or not the amount does.
  changed: z.boolean(),
});
export type ComparisonRow = z.infer<typeof rowSchema>;
const amountsSchema = z.object({ current: cents, option: cents, changeCents: cents });
export const proposalComparisonSchema = z.object({
  optionId: id,
  sections: z.array(z.object({ id: z.string(), label: z.string(), rows: z.array(rowSchema) })),
  subtotal: amountsSchema,
  // The fees, discounts and taxes that come to something on either side.
  charges: z.array(rowSchema),
  total: amountsSchema,
  // Null on a side with no guest count.
  perGuest: z.object({ current: cents.nullable(), option: cents.nullable(), changeCents: cents.nullable() }),
});
export type ProposalComparison = z.infer<typeof proposalComparisonSchema>;

// A line as it is compared. `is`: what it is, which finds it on the other side
// wherever it stands there. `choice`: what it is the one of, so that another dish
// for dessert is one changed line.
type Line = { id: string; is: string; choice?: string; name: string; detail?: string; contents?: string[]; cents: number | null };
type Matched = { id: string; is: string; choice?: string };

const named = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const is = (key: string | null, name: string) => key ?? `name:${named(name)}`;

// Both sides' items, each beside the same one on the other side: the one of the
// same id that is the same thing, else the same thing, else the one of the same id
// (its name was changed), else the other pick of a choice that each side has made once.
function paired<Item extends Matched>(current: readonly Item[], option: readonly Item[]): [Item | null, Item | null][] {
  const found = new Map<Item, Item>();
  const taken = new Set<Item>();
  const match = (same: (a: Item, b: Item) => boolean) => {
    for (const a of current) {
      const b = found.has(a) ? undefined : option.find((one) => !taken.has(one) && same(a, one));
      if (!b) continue;
      found.set(a, b);
      taken.add(b);
    }
  };
  const once = (side: readonly Item[], choice: string) => side.filter((one) => one.choice === choice).length === 1;
  match((a, b) => a.id === b.id && a.is === b.is);
  match((a, b) => a.is === b.is);
  match((a, b) => a.id === b.id);
  match((a, b) => a.choice !== undefined && a.choice === b.choice && once(current, a.choice) && once(option, a.choice));
  return [
    ...current.map((a): [Item, Item | null] => [a, found.get(a) ?? null]),
    ...option.filter((b) => !taken.has(b)).map((b): [null, Item] => [null, b]),
  ];
}

const said = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
function compareLine(current: Line | null, option: Line | null): ComparisonRow {
  const [line, other] = current ? [current, option] : [option!, null];
  const renamed = other !== null && line.name !== other.name;
  const differs = other !== null && (line.contents ?? []).join("\n") !== (other.contents ?? []).join("\n");
  const side = (one: Line | null) => one && {
    text: said(renamed ? one.name : undefined, one.detail, differs && !renamed ? one.contents?.join(", ") : undefined),
    cents: one.cents,
  };
  return {
    id: line.id,
    label: (renamed && line.is !== other.is && line.choice === other.choice && line.choice) || line.name,
    current: side(current),
    option: side(option),
    changeCents: (option?.cents ?? 0) - (current?.cents ?? 0),
    changed: !other || renamed || differs || line.cents !== other.cents || line.detail !== other.detail,
  };
}

// What has a price in a document, by section, and the menu's dishes, which are in
// the price of the food.
function linesOf(lines: OptionLines, guests: number | null): (Matched & { label: string; lines: Line[] })[] {
  const { catering } = lines;
  const perGuestText = (price: number) => `${money(price)} × ${counted(guests ?? 0, "guest")}`;
  const section = (key: string, label: string, own: Line[]) => ({ id: key, is: key, label, lines: own });
  return [
    section("menu", "Menu", [
      ...(catering.perGuestCents === null ? [] : [{
        id: "per-guest", is: "per-guest", name: "Price Per Guest", detail: perGuestText(catering.perGuestCents), cents: catering.perGuestCents * (guests ?? 0),
      }]),
      ...(catering.packages ?? []).map((pack) => ({
        id: `food:${pack.id}`, is: `food:${pack.id}`, choice: "Food Package", name: pack.name, detail: pack.mode === "flat" ? undefined : perGuestText(pack.priceCents),
        contents: pack.menuItems.map((dish) => dish.name), cents: packageCents(pack, guests),
      })),
      ...catering.customItems.map((item) => ({ id: item.id, is: is(null, item.name), name: item.name, detail: item.details.trim(), cents: item.priceCents })),
      ...catering.menuItems.map((dish) => ({ id: dish.id, is: is(dish.recipeId, dish.name), choice: dish.group.trim() || undefined, name: dish.name, cents: null })),
    ]),
    section("drinks", pricedSectionLabels.drinks, lines.drinks.map((pack) => ({
      id: pack.id, is: is(pack.packageId, pack.name), choice: pack.alcoholic ? "Alcohol Package" : "Non-Alcoholic Package", name: pack.name, contents: pack.lines, cents: pack.priceCents,
    }))),
    section("staffing", pricedSectionLabels.staffing, lines.staffing.map((line) => ({
      id: line.id, is: is(null, line.position), name: line.position,
      detail: `${line.count} × ${counted(line.hours, "hour")} at ${money(line.hourlyRateCents)}`, cents: staffingLineCents(line),
    }))),
    section("rentals", pricedSectionLabels.rentals, lines.rentals.map((line) => ({
      id: line.id, is: is(line.itemId, line.item), name: line.item, detail: said(line.details.trim(), `${line.quantity} × ${money(line.unitPriceCents)}`), cents: rentalLineCents(line),
    }))),
    section("fees", pricedSectionLabels.fees, lines.fees.map((line) => ({ id: line.id, is: is(null, line.name), name: line.name, cents: line.amountCents }))),
    ...lines.customSections.map((custom) => ({
      id: `custom:${custom.id}`, is: is(null, custom.title), label: custom.title,
      lines: custom.lines.map((line) => ({ id: line.id, is: is(null, line.name), name: line.name, cents: line.amountCents })),
    })),
  ];
}

type Side = { lines: OptionLines; guestCount: number | null };
const amounts = (current: number, option: number) => ({ current, option, changeCents: option - current });

// The current version beside one option: every line either of them has, then the
// subtotal, each charge, the total and the price per guest.
export function compareOption(optionId: string, current: Side, option: Side): ProposalComparison {
  const [before, after] = [current, option].map((side) => breakdownOf(side.lines, side.guestCount));
  const charges = (side: Side, rows: typeof before.adjustments): Line[] => rows.map((row) => {
    const { mode, amount } = side.lines.adjustments.find((one) => one.id === row.id)!;
    return { id: row.id, is: `${row.type}:${named(row.label)}`, name: row.label, detail: mode === "percent" ? `${amount}%` : undefined, cents: row.cents };
  });
  const perGuestNow = perGuest(before.totalCents, current.guestCount);
  const perGuestThen = perGuest(after.totalCents, option.guestCount);
  return {
    optionId,
    sections: paired(linesOf(current.lines, current.guestCount), linesOf(option.lines, option.guestCount))
      .map(([a, b]) => ({ id: (a ?? b)!.id, label: (a ?? b)!.label, rows: paired(a?.lines ?? [], b?.lines ?? []).map(([line, other]) => compareLine(line, other)) }))
      .filter((section) => section.rows.length),
    subtotal: amounts(before.beforeFeesCents, after.beforeFeesCents),
    charges: paired(charges(current, before.adjustments), charges(option, after.adjustments))
      .filter(([a, b]) => a?.cents || b?.cents)
      .map(([a, b]) => compareLine(a, b)),
    total: amounts(before.totalCents, after.totalCents),
    perGuest: {
      current: perGuestNow,
      option: perGuestThen,
      changeCents: perGuestNow === null || perGuestThen === null ? null : perGuestThen - perGuestNow,
    },
  };
}

// --- The API ---------------------------------------------------------------------

const optionName = text(80).min(1, "Give the option a name.");
const guestCount = z.number().int().min(0).max(100_000).nullable();

// A new option copies the current version, or another option (`from`).
export const proposalOptionCreateSchema = z.object({ name: optionName, from: id.optional() });
export const proposalOptionNameSchema = z.object({ name: optionName });
// A save carries the revision the editor loaded.
export const proposalOptionSaveSchema = z.object({ lines: optionLinesSchema, guestCount, revision: z.number().int().positive() });
export type ProposalOptionSave = z.output<typeof proposalOptionSaveSchema>;
// Applying names what was confirmed: the option's revision and the version it was
// compared with.
export const proposalOptionApplySchema = z.object({ revision: z.number().int().positive(), versionId: id });
export type ProposalOptionApply = z.output<typeof proposalOptionApplySchema>;

export const proposalOptionSchema = z.object({
  id,
  name: z.string(),
  guestCount: z.number().int().nullable(),
  revision: z.number().int(),
  totalCents: cents,
  perGuestCents: cents.nullable(),
  // From the current version's total; null while there is none to compare with.
  changeCents: cents.nullable(),
  // The version it was made into, and whether it is still as it was then.
  applied: z.object({ versionId: id, number: z.number().int(), unchanged: z.boolean() }).nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type ProposalOption = z.infer<typeof proposalOptionSchema>;

// GET /api/proposals/:id/options?option=: every option with its total, and the
// comparison of the one asked for (else the first). A save answers the same.
export const proposalOptionsSchema = z.object({
  proposalId: id,
  title: z.string(),
  lead: z.object({ id, name: z.string(), guestCount: z.number().int().nullable() }),
  // Why it has no options, or none that can be changed now; null while it has.
  closed: z.string().nullable(),
  // Why no option can become a version now; null while one can.
  applyRefusal: z.string().nullable(),
  // The version every option is compared with; null while it has no priced lines.
  current: z.object({
    versionId: id, number: z.number().int(), guestCount: z.number().int().nullable(), totalCents: cents, perGuestCents: cents.nullable(),
  }).nullable(),
  // The number the version made from an option will take.
  nextVersion: z.number().int(),
  options: z.array(proposalOptionSchema),
  comparison: proposalComparisonSchema.nullable(),
});
export type ProposalOptions = z.infer<typeof proposalOptionsSchema>;

// GET …/options/:optionId: the structured editor's context with the option's lines
// in the current version's document.
export const proposalOptionEditorSchema = structuredContextSchema.extend({
  optionId: id, name: z.string(), revision: z.number().int(), closed: z.string().nullable(),
});
export type ProposalOptionEditor = z.infer<typeof proposalOptionEditorSchema>;

// POST …/apply: the version the option is now. `created` false: it already was.
export const appliedOptionSchema = z.object({ versionId: id, number: z.number().int(), created: z.boolean() });
export type AppliedOption = z.infer<typeof appliedOptionSchema>;

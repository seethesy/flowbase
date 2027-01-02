import { foodPackageCopySchema, packageCents, packageLabel } from "./food-packages";
import { z } from "zod";
import { beoContentSchema } from "./beo";
import { adjustmentSchema, pricedSectionLabels, publishedTemplateSchema, richDocSchema, type PricedSection } from "./document-template";
import { drinkPricingSchema, drinkTypeSchema, eventDrinksInputSchema } from "./drinks";
import { guestRestrictionsSchema } from "./guest-restrictions";
import type { InvoiceContent } from "./invoices";
import type { PricedLine, ProposalPricing } from "./proposal-pricing";
import { recipeKindSchema } from "./recipes";
import { id } from "./schema-primitives";
import { counted } from "./plural";
import { documentLayoutSchema } from "./section-layout";

// A proposal (or BEO) version made in the structured editor stores
// its document as JSON on the version (proposal_versions.document): the
// template version it was made from, and per block what was filled in. The
// event's own details are not copied here except as the values at save time
// (`values`), so a sent version re-renders exactly as sent.
// Priced sections, Drinks and The Team are filled by their own tickets;
// their parts default to empty.

const text = (max: number) => z.string().max(max).default("");
const lineId = z.string().trim().min(1).max(100);
const cents = z.number().int().min(-100_000_000_00).max(100_000_000_00);

export const scheduleRowSchema = z.object({ id: lineId, time: text(60), description: text(500) });
export type ScheduleRow = z.infer<typeof scheduleRowSchema>;

// The amount is optional (null: no amount). A line with no amount
// adds nothing to totals, prints with an empty amount cell and isn't copied
// to an invoice; $0.00 typed on purpose stays $0.00.
export const customLineSchema = z.object({
  id: lineId,
  name: z.string().trim().min(1, "Every priced line needs a name.").max(200),
  amountCents: cents.nullable(),
});
export const customSectionSchema = z.object({
  id: lineId,
  title: z.string().trim().min(1, "Every custom section needs a title.").max(200),
  content: richDocSchema,
  lines: z.array(customLineSchema).max(50).default([]),
});
export type CustomSection = z.infer<typeof customSectionSchema>;
export type CustomLine = z.infer<typeof customLineSchema>;
// A custom section's lines that carry an amount, and their total.
export const pricedCustomLines = (section: Pick<CustomSection, "lines">) =>
  section.lines.filter((line): line is CustomLine & { amountCents: number } => line.amountCents !== null);
export const customSectionCents = (section: Pick<CustomSection, "lines">) =>
  pricedCustomLines(section).reduce((sum, line) => sum + line.amountCents, 0);
// Lines left with no name and no amount are dropped when the document is saved.
export const withoutBlankCustomLines = <Doc extends { customSections: CustomSection[] }>(doc: Doc): Doc => ({
  ...doc,
  customSections: doc.customSections.map((section) => ({ ...section, lines: section.lines.filter((line) => line.name.trim() || line.amountCents !== null) })),
});

export const documentPhotoSchema = z.object({
  id: lineId,
  // The Photo document on the event (shared/photos.ts).
  attachmentId: id,
  caption: text(300),
});
export type DocumentPhoto = z.infer<typeof documentPhotoSchema>;

// Catering quote: the per-guest line, menu items (no prices) and
// custom items with a price and optional details.
export const cateringSchema = z.object({
  packages: z.array(foodPackageCopySchema).max(50)
    .refine((packs) => new Set(packs.map((pack) => pack.id)).size === packs.length, "Add each food package once.").optional(),
  perGuestCents: cents.nullable().default(null),
  // A menu item is a Recipe Book recipe (recipeId), which brings its
  // associated rentals into Rentals, never into the quote.
  menuItems: z.array(z.object({ id: lineId, recipeId: id.nullable().default(null), name: z.string().max(200), group: text(100) })).max(300).default([]),
  customItems: z.array(z.object({ id: lineId, name: z.string().max(200), priceCents: cents.nullable(), details: text(1000) })).max(100).default([]),
});
// Drinks: the version's own copy of the event's drink packages as
// the editor showed them, each non-alcoholic or alcohol. The editor reads and
// writes the event's drinks (`eventDrinks` below); this copy is what prints.
export const drinkPackageLineSchema = z.object({
  id: lineId,
  name: z.string().max(200),
  alcoholic: z.boolean().default(false),
  lines: z.array(z.string().max(200)).max(100).default([]),
  priceCents: cents,
  // The catalog package (or the custom package's own id), its
  // pricing on this event and the bar hours, for the editor's formula.
  packageId: id.nullable().default(null),
  custom: z.boolean().default(false),
  pricing: drinkPricingSchema.nullable().default(null),
  barHours: z.number().nonnegative().max(48).default(0),
  // What each line is, in order with `lines`: "bar:<item id>",
  // "menu:<recipe id>" or "custom:<index>", so a line can be removed.
  lineRefs: z.array(z.string().max(200)).max(100).default([]),
});
export type DrinkPackageCopy = z.infer<typeof drinkPackageLineSchema>;
export const staffingLineSchema = z.object({
  id: lineId,
  position: z.string().max(200),
  hourlyRateCents: cents,
  hours: z.number().nonnegative().max(1000),
  count: z.number().int().nonnegative().max(1000),
});
// A Rentals line is one of the event's linked inventory items:
// the Master Inventory item, its source and, for an associated
// line, what the sync last set and which menu items brought it. Saving the
// version writes the event's linked inventory list from these lines.
export const rentalLineSchema = z.object({
  id: lineId,
  itemId: id.nullable().default(null),
  item: z.string().max(200),
  details: text(500),
  category: text(100),
  unitPriceCents: cents,
  quantity: z.number().nonnegative().max(1_000_000),
  source: z.enum(["manual", "associated", "import"]).default("manual"),
  generatedQuantity: z.number().nullable().default(null),
  associatedFrom: z.array(z.string().max(200)).max(300).default([]),
});
export type RentalLine = z.infer<typeof rentalLineSchema>;
export const feeLineSchema = z.object({ id: lineId, name: z.string().max(200), amountCents: cents });
// The Team: a staff member (userId) with the proposal title and
// bio from their profile as shown when the version was saved.
export const teamMemberSchema = z.object({ id: lineId, userId: id.nullable().default(null), name: z.string().max(200), title: text(200), bio: text(4000) });
export type TeamMember = z.infer<typeof teamMemberSchema>;

// A structured BEO's own parts. Menu, Drinks, Staff and Setup come
// from the proposal (catering, drinks, staffing, rentals above, never with a
// price) until overridden; the timeline, kitchen notes, components and
// transportation are the BEO's.
export const beoProposalParts = ["menu", "drinks", "staff", "setup"] as const;
export type BeoProposalPart = (typeof beoProposalParts)[number];
export const beoTimelineRowSchema = z.object({ id: lineId, time: text(100), what: text(500), who: text(2000) });
export type BeoTimelineRow = z.infer<typeof beoTimelineRowSchema>;
// A picture of one of the BEO's setup or layout areas (an attachment on the area).
export const beoAreaPhotoSchema = z.object({ id: lineId, areaId: id, group: text(100), attachmentId: id, caption: text(1000) });
export type BeoAreaPhoto = z.infer<typeof beoAreaPhotoSchema>;
export const beoPartsSchema = z.object({
  // The proposal version it was built from (the banner's "Built from Proposal vN").
  builtFrom: z.object({ proposalId: id, versionId: id, versionNumber: z.number().int().positive() }).nullable().default(null),
  overridden: z.array(z.enum(beoProposalParts)).max(beoProposalParts.length).default([]),
  timeline: z.array(beoTimelineRowSchema).max(100).default([]),
  // Free text per menu section (the menu item's group), by group name.
  kitchenNotes: z.record(z.string().max(100), z.string().max(2000)).default({}),
  // One optional note per line of Menu, Drinks, Staff and Setup (an
  // instruction for the team), by the line's key (beoLines in
  // shared/structured-beo.ts). The BEO's own: never on the proposal.
  lineNotes: z.record(z.string().max(300), z.string().max(1000)).default({}),
  // The servings typed over what the menu or a drink package comes to, by the
  // line's key (beoServingLines in shared/beo-servings.ts). They belong to the BEO:
  // no menu, package, price or pull list changes with them.
  servings: z.record(z.string().max(300), z.string().max(100)).default({}),
  // The schedule's key moments, by the row's id, and the line under it.
  keyMoments: z.array(lineId).max(100).default([]),
  postEvent: text(2000),
  components: text(500),
  transportation: text(5500),
  // The BEO shows its event's own records and the parts only a BEO has: contacts
  // and times, run of show, areas, checklist, pull lists and notes. Every BEO
  // but one that began as a proposal's.
  fromEvent: z.boolean().default(false),
  // Those records as they are now, and the areas' pictures. Filled in whenever
  // the BEO is read (shared/beo-document.ts), never stored with the document.
  content: beoContentSchema.nullable().default(null),
  areaPhotos: z.array(beoAreaPhotoSchema).default([]),
  // The same records for a BEO that doesn't show them as its own: for the summary's
  // times and what its servings are worked out from. Filled in like them.
  facts: beoContentSchema.nullable().default(null),
  // The sections whose tab was removed from the event's Menu card: they are on
  // nothing the BEO is read from, whatever it was built from. Its own copy of
  // them is kept for when the tab is back. Filled in like the records above.
  leftOut: z.array(z.enum(["menu", "drinks"])).default([]),
  // The event's guest restrictions, on every BEO, one built from a proposal too.
  // Filled in with the records above; null on a copy saved before BEOs had them.
  restrictions: guestRestrictionsSchema.nullable().default(null),
});
export type BeoParts = z.infer<typeof beoPartsSchema>;

// The parts of a proposal that its event has too.
const documentParts = ["rentals", "drinks"] as const;
export type DocumentPart = (typeof documentParts)[number];

export const structuredDocumentSchema = z.object({
  documentType: z.enum(["proposal", "beo"]).default("proposal"),
  templateId: id,
  templateVersionId: id,
  templateVersion: z.number().int().positive(),
  // The event's values when this version was saved (for re-rendering).
  values: z.record(z.string(), z.string().max(2000)).default({}),
  schedule: z.array(scheduleRowSchema).max(50).default([]),
  customSections: z.array(customSectionSchema).max(30).default([]),
  photos: z.array(documentPhotoSchema).max(60).default([]),
  team: z.array(teamMemberSchema).max(30).default([]),
  catering: cateringSchema.default({ perGuestCents: null, menuItems: [], customItems: [] }),
  drinks: z.array(drinkPackageLineSchema).max(50).default([]),
  // The event's drinks as edited here; saving the version writes them
  // to the event. Null: the version leaves the event's drinks alone.
  eventDrinks: eventDrinksInputSchema.nullable().default(null),
  // A copied proposal's Rentals or Drinks that are its alone, because its event
  // has its own or takes them from another proposal: the editor shows them as
  // they are here, and saving leaves the event's as they are until someone
  // changes that part. The server keeps this list.
  ownParts: z.array(z.enum(documentParts)).default([]),
  staffing: z.array(staffingLineSchema).max(100).default([]),
  rentals: z.array(rentalLineSchema).max(300).default([]),
  fees: z.array(feeLineSchema).max(50).default([]),
  // The breakdown's fees, discounts and taxes as edited for this proposal;
  // null: the template's defaults.
  adjustments: z.array(adjustmentSchema).max(20).nullable().default(null),
  // The total printed on the PDF this proposal was read from, while it differs
  // from the document's own; null once someone changes a price or dismisses
  // the notice that says so.
  pdfTotalCents: cents.nullable().default(null),
  // Where its sections stand and how single lines look, once someone changed that
  // here; null: as its template has it.
  layout: documentLayoutSchema.nullable().default(null),
  // A BEO's own parts; null on a proposal.
  beo: beoPartsSchema.nullable().default(null),
});
export type StructuredDocument = z.infer<typeof structuredDocumentSchema>;
export type StructuredDocumentInput = z.input<typeof structuredDocumentSchema>;
// The guest count a version was saved with; `otherwise` while it names none.
export const documentGuests = (document: Pick<StructuredDocument, "values">, otherwise: number | null) =>
  (/^\d+$/.test(document.values.guestCount ?? "") ? Number(document.values.guestCount) : otherwise);

// --- Totals (the estimated breakdown) --------------------------------------------

type PricedParts = Pick<StructuredDocument, "catering" | "drinks" | "staffing" | "rentals" | "fees">;
export const staffingLineCents = (line: { hourlyRateCents: number; hours: number; count: number }) =>
  Math.round(line.hourlyRateCents * line.hours * line.count);
export const rentalLineCents = (line: { unitPriceCents: number; quantity: number }) => Math.round(line.unitPriceCents * line.quantity);
// Food = price per guest × guests + packages + custom items; a
// custom item with no price counts as $0.
export const cateringCents = (catering: StructuredDocument["catering"], guestCount: number | null) =>
  (catering.perGuestCents ?? 0) * (guestCount ?? 0)
  + (catering.packages ?? []).reduce((sum, pack) => sum + packageCents(pack, guestCount), 0)
  + catering.customItems.reduce((sum, item) => sum + (item.priceCents ?? 0), 0);

export function sectionTotals(doc: PricedParts, guestCount: number | null) {
  const totals: Record<PricedSection, number> = {
    catering_quote: cateringCents(doc.catering, guestCount),
    drinks: drinksTotalCents(doc.drinks),
    staffing: doc.staffing.reduce((sum, line) => sum + staffingLineCents(line), 0),
    rentals: doc.rentals.reduce((sum, line) => sum + rentalLineCents(line), 0),
    fees: doc.fees.reduce((sum, line) => sum + line.amountCents, 0),
  };
  return totals;
}

export type Adjustment = z.infer<typeof adjustmentSchema>;
export type EstimatedBreakdown = {
  // One row per section with a total, then each custom section with priced lines.
  sections: { key: string; section: PricedSection | null; label: string; cents: number }[];
  beforeFeesCents: number;
  // Fees, then discounts (negative), then taxes, each on the sections it applies to.
  adjustments: { id: string; label: string; type: Adjustment["type"]; cents: number }[];
  totalCents: number;
};

// The automatic estimated breakdown. A percent row is worked out on
// the sum of the sections it applies to ("all": every section and custom
// section), rounded to the cent; a fixed row is its amount in cents.
export function estimatedBreakdown(
  doc: Pick<StructuredDocument, "catering" | "drinks" | "staffing" | "rentals" | "fees" | "customSections">,
  adjustments: readonly Adjustment[],
  sectionLabels: Record<PricedSection, string>,
  guestCount: number | null,
): EstimatedBreakdown {
  const totals = sectionTotals(doc, guestCount);
  const sections: EstimatedBreakdown["sections"] = [];
  for (const [section, cents] of Object.entries(totals) as [PricedSection, number][]) {
    // Itemise packages once, keeping the whole food base for taxes and discounts.
    const packages = section === "catering_quote" ? doc.catering.packages ?? [] : [];
    const rest = cents - packages.reduce((sum, pack) => sum + packageCents(pack, guestCount), 0);
    if (rest) sections.push({ key: section, section, label: sectionLabels[section], cents: rest });
    for (const pack of packages)
      sections.push({ key: `food:${pack.id}`, section, label: packageLabel(pack), cents: packageCents(pack, guestCount) });
  }
  // A custom section with no line amounts isn't in the breakdown.
  for (const custom of doc.customSections)
    if (pricedCustomLines(custom).length)
      sections.push({ key: `custom:${custom.id}`, section: null, label: custom.title, cents: customSectionCents(custom) });
  const beforeFeesCents = sections.reduce((sum, row) => sum + row.cents, 0);
  const base = (applies: Adjustment["appliesTo"]) =>
    applies === "all" ? beforeFeesCents : applies.reduce((sum, section) => sum + totals[section], 0);
  const order = { fee: 0, discount: 1, tax: 2 } as const;
  const rows = [...adjustments].sort((a, b) => order[a.type] - order[b.type]).map((adjustment) => {
    const amount = adjustment.mode === "percent" ? Math.round((base(adjustment.appliesTo) * adjustment.amount) / 100) : Math.round(adjustment.amount);
    return { id: adjustment.id, label: adjustment.label, type: adjustment.type, cents: adjustment.type === "discount" ? -amount : amount };
  });
  return { sections, beforeFeesCents, adjustments: rows, totalCents: beforeFeesCents + rows.reduce((sum, row) => sum + row.cents, 0) };
}

export type BreakdownRow = { label: string; cents: number; kind: "section" | "custom" | "fee" | "discount" | "tax" | "total" };

// The printed breakdown: category rows (one per section with a
// total, then each custom section's priced lines as its own row), then fees,
// discounts (negative) and taxes that come to something, then the Total Cost.
export function breakdownRows(
  doc: StructuredDocument,
  adjustments: Adjustment[],
  sectionLabels: Record<PricedSection, string>,
  guestCount: number | null,
): BreakdownRow[] {
  const breakdown = estimatedBreakdown(doc, adjustments, sectionLabels, guestCount);
  return [
    ...breakdown.sections.map((row): BreakdownRow => ({ label: row.label, cents: row.cents, kind: row.section ? "section" : "custom" })),
    ...breakdown.adjustments.filter((row) => row.cents).map((row): BreakdownRow => ({ label: row.label, cents: row.cents, kind: row.type })),
    { label: "Total Cost", cents: breakdown.totalCents, kind: "total" },
  ];
}

// The version keeps proposal_versions.pricing filled for its existing
// readers: each priced line as a priced line (in its section), the totals as
// worked out here (subtotal: total before fees; total: Total Cost). Fees,
// discounts and taxes apply to sets of sections, so they live only in the
// totals; a line with a negative amount is counted in the totals only.
export function structuredPricing(doc: StructuredDocument, adjustments: readonly Adjustment[], guestCount: number | null): ProposalPricing {
  const lines: PricedLine[] = [];
  const add = (line: Omit<PricedLine, "notes"> & { notes?: string }) => {
    if ((line.unitPriceCents ?? 0) >= 0 && line.name.trim()) lines.push({ notes: "", ...line, name: line.name.trim().slice(0, 200) });
  };
  if (doc.catering.perGuestCents !== null)
    add({ id: "catering:per-guest", kind: "menu", section: "Catering quote", name: "Price per guest", quantity: guestCount ?? 0, unitPriceCents: doc.catering.perGuestCents });
  for (const pack of doc.catering.packages ?? [])
    add({ id: `food:${pack.id}`, kind: "menu", section: "Catering quote", name: pack.name,
      notes: pack.menuItems.map((item) => item.name).join(", ").slice(0, 2000),
      quantity: pack.mode === "flat" ? 1 : guestCount ?? 0, unitPriceCents: pack.priceCents });
  for (const item of doc.catering.customItems)
    add({ id: `catering:${item.id}`, kind: "menu", section: "Catering quote", name: item.name, notes: item.details, quantity: 1, unitPriceCents: item.priceCents ?? 0 });
  for (const pack of doc.drinks)
    add({ id: `drinks:${pack.id}`, kind: "drink", section: "Drinks", name: pack.name, quantity: 1, unitPriceCents: pack.priceCents });
  for (const line of doc.staffing)
    add({ id: `staffing:${line.id}`, kind: "service", section: "Staffing", name: line.position, quantity: line.hours * line.count, unitPriceCents: line.hourlyRateCents });
  for (const line of doc.rentals)
    add({ id: `rentals:${line.id}`, kind: "rental", section: "Rentals", name: line.item, notes: line.details, quantity: line.quantity, unitPriceCents: line.unitPriceCents });
  for (const line of doc.fees)
    add({ id: `fees:${line.id}`, kind: "service", section: "Fees", name: line.name, quantity: 1, unitPriceCents: line.amountCents });
  for (const custom of doc.customSections)
    for (const line of pricedCustomLines(custom))
      add({ id: `custom:${custom.id}:${line.id}`, kind: "service", section: custom.title.slice(0, 100), name: line.name, quantity: 1, unitPriceCents: line.amountCents });
  const breakdown = estimatedBreakdown(doc, adjustments, pricedSectionLabels, guestCount);
  return { lines, percentRows: [], subtotalCents: Math.max(0, breakdown.beforeFeesCents), totalCents: Math.max(0, breakdown.totalCents) };
}

// An invoice's lines and adjustments from a proposal's structured document
// (worker/records/sales/invoices.ts). Section totals are kept, including
// negative custom lines and discounts. Each fee is its own line (the
// PDF prints one row per fee); a negative fee is a discount. A custom
// section line with no amount isn't copied (a section with none isn't a line).
export function structuredInvoiceContent(doc: StructuredDocument, breakdown: EstimatedBreakdown): Pick<InvoiceContent, "lines" | "adjustments"> {
  const feeLines = doc.fees.filter((line) => line.amountCents > 0)
    .map((line) => ({ id: `fees:${line.id}`, section: pricedSectionLabels.fees, description: line.name.trim() || "Fee", amountCents: line.amountCents }));
  const sectionLine = (section: EstimatedBreakdown["sections"][number]) => ({
    id: section.key,
    section: section.key.startsWith("food:") ? pricedSectionLabels.catering_quote : section.label,
    description: section.label,
    amountCents: Math.max(0, section.cents),
  });
  const describe: Record<string, string[]> = {
    catering_quote: [...doc.catering.menuItems.map((item) => item.name), ...doc.catering.customItems.map((item) => [item.name, item.details].filter(Boolean).join(" — "))],
    drinks: doc.drinks.flatMap((pack) => [pack.name, ...pack.lines]),
    staffing: doc.staffing.map((line) => `${line.position}: ${line.count} × ${counted(line.hours, "hour")}`),
    rentals: doc.rentals.map((line) => `${line.item} × ${line.quantity}`),
    ...Object.fromEntries(doc.customSections.map((section) => [`custom:${section.id}`, pricedCustomLines(section).map((line) => line.name)])),
  };
  const lines = [
    ...breakdown.sections.filter((section) => section.section && section.key !== "fees").map(sectionLine),
    ...feeLines,
    ...breakdown.sections.filter((section) => !section.section).map(sectionLine),
  ].map((line) => ({ ...line, description: (describe[line.id]?.join("\n") || line.description).slice(0, 2000) }));
  const adjustments: InvoiceContent["adjustments"] = breakdown.adjustments.map((line) => ({ label: line.label, amountCents: line.cents, type: line.type }));
  for (const section of breakdown.sections.filter((section) => section.cents < 0 && section.key !== "fees")) adjustments.push({ label: section.label, amountCents: section.cents, type: "discount" });
  for (const line of doc.fees.filter((line) => line.amountCents < 0)) adjustments.push({ label: line.name.trim().slice(0, 100) || "Fee", amountCents: line.amountCents, type: "discount" });
  return { lines, adjustments };
}

// --- The editor's catalog and associated rentals ------------------------

// GET /api/proposals/:id/structured/catalog: what the Add item and Add rental
// searches offer. Menu items are the live rows of the recipe book, recipes and
// menu items both, each with its type; rentals are live rental Master
// Inventory items with their rental price.
export const structuredCatalogSchema = z.object({
  menuItems: z.array(z.object({ id, kind: recipeKindSchema.default("recipe"), name: z.string(), category: z.string() })),
  rentals: z.array(z.object({ id, name: z.string(), category: z.string(), rentalPriceCents: z.number().int().nullable() })),
  // Live drink packages (Kitchen), Bar Inventory items and drink menu items.
  drinkPackages: z.array(z.object({ id, name: z.string(), type: drinkTypeSchema, pricing: drinkPricingSchema })).default([]),
  barItems: z.array(z.object({ id, name: z.string() })).default([]),
  drinkMenuItems: z.array(z.object({ id, name: z.string() })).default([]),
  // Active staff with their live (approved) proposal title and bio.
  staff: z.array(z.object({ id, name: z.string(), positions: z.array(z.string()), title: z.string(), bio: z.string() })).default([]),
});
export type StructuredCatalog = z.infer<typeof structuredCatalogSchema>;

// The guests a section is worked out for when they aren't the lead's: an option of
// the proposal has its own.
const otherGuests = z.number().int().min(0).max(100_000).nullable().optional();

// POST /api/proposals/:id/structured/rentals: the Rentals lines brought in line
// with the menu items' associated rentals, as the event's linked
// inventory sync does it (no buffer, rounded up, hand changes kept).
export const structuredRentalsInputSchema = z.object({
  rentals: z.array(rentalLineSchema).max(300),
  recipeIds: z.array(id).max(300),
  guestCount: otherGuests,
}).strict();
export const structuredRentalsSchema = z.object({ rentals: z.array(rentalLineSchema) });

// POST /api/proposals/:id/structured/drinks: the Drinks section as
// the event's Drinks tab works it out for these drinks (nothing is written
// until the version is saved).
export const structuredDrinksInputSchema = z.object({ eventDrinks: eventDrinksInputSchema, guestCount: otherGuests }).strict();
export const structuredDrinksSchema = z.object({ drinks: z.array(drinkPackageLineSchema) });

// The Drinks section total (the breakdown's Drinks row) and the
// client grouping: Non-alcoholic drinks, then Alcohol package; empty groups
// are left out.
export const drinksTotalCents = (drinks: readonly { priceCents: number }[]) => drinks.reduce((sum, pack) => sum + pack.priceCents, 0);
export function drinkGroups<Pack extends { alcoholic: boolean }>(drinks: readonly Pack[]): { label: string; packages: Pack[] }[] {
  return ([["Non-alcoholic drinks", false], ["Alcohol package", true]] as const)
    .map(([label, alcoholic]) => ({ label, packages: drinks.filter((pack) => pack.alcoholic === alcoholic) }))
    .filter((group) => group.packages.length > 0);
}

// GET /api/proposals/:id/structured and POST …/structured/new: what
// the editor and the renderer need: the template version, the document, the
// event's values now and the salesperson for the page header.
export const structuredContextSchema = z.object({
  proposalId: id,
  proposalTitle: z.string(),
  // The proposal's lead; for a BEO, the lead its event was made from (null for
  // an event made without one).
  leadId: id.nullable(),
  // The lead's event, while it has one that isn't Canceled; the BEO's event.
  eventId: id.nullable(),
  eventTitle: z.string(),
  // Null for a fresh document not saved yet (New from template).
  versionId: id.nullable(),
  versionNumber: z.number().int().nullable(),
  template: publishedTemplateSchema,
  document: structuredDocumentSchema,
  values: z.record(z.string(), z.string()),
  guestCount: z.number().int().nullable(),
  salesperson: z.object({ name: z.string(), title: z.string(), email: z.string(), phone: z.string() }).nullable(),
  // The signed-in person, who generates the version: the Your fields.
  you: z.object({ name: z.string(), title: z.string(), email: z.string(), phone: z.string() }).nullable(),
  // The company's name, for a BEO's band.
  company: z.string().default(""),
  // Short-lived links by attachment id: the template's logo and watermark, the
  // document's photos and the pictures of its layout.
  pictures: z.record(z.string(), z.string()).default({}),
});
export type StructuredContext = z.infer<typeof structuredContextSchema>;

// POST /api/proposals/:id/structured/new: the template to start from (a
// published company proposal template or the person's own); the default
// proposal template when left out.
export const structuredNewSchema = z.object({ templateId: id.optional() });

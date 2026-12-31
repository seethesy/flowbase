import { z } from "zod";
import { richText, type PublishedTemplate } from "./document-template";
import type { BeoSection } from "./beo";
import {
  beoPartsSchema,
  beoProposalParts,
  structuredContextSchema,
  structuredDocumentSchema,
  type BeoProposalPart,
  type DrinkPackageCopy,
  type RentalLine,
  type StructuredDocument,
} from "./structured-document";
import { id } from "./schema-primitives";

// A BEO on the structured model. It is built from the event and the
// proposal's current structured version with the default BEO template: Menu
// from the Catering quote's menu items and custom items, Drinks from the
// event's drinks, Staff from Staffing, Setup from the event's linked inventory
// items, Photos and the timeline from the proposal. A BEO carries no price,
// so every price is dropped here. Each of those four parts
// stays "from the proposal" until it is overridden; a re-sync from a newer
// version replaces only the parts not overridden and keeps the timeline,
// kitchen notes, custom sections and photos.

export const beoPartLabels: Record<BeoProposalPart, string> = { menu: "Food", drinks: "Drinks", staff: "Staff", setup: "Setup and Decor List" };

type ProposalVersion = { proposalId: string; versionId: string; versionNumber: number; document: StructuredDocument };
export type BeoBuildInput = {
  template: PublishedTemplate;
  version: ProposalVersion;
  // The event's values now (guests, date, address…).
  values: Record<string, string>;
  // The event's drinks and linked inventory items.
  drinks: DrinkPackageCopy[];
  rentals: RentalLine[];
  transportation: string;
  components: string;
  // The BEO note of each recipe on these lines, by recipe id: a line first
  // added to the BEO starts with a copy of it.
  recipeNotes?: Record<string, string>;
};

// --- Line notes ---------------------------------------------------------------------

// Every Menu, Drinks, Staff and Setup line can carry one note (beo.lineNotes),
// kept by the line's key: its part and id, so it moves with the line and
// survives a re-sync while the line is still there. A drink is its package
// and what the line is (lineRefs); a drink with no ref, or the same ref twice
// in a package, is told apart by its place.
export const BEO_LINE_NOTE_MAX = 1000;
export const beoLineKey = {
  menu: (item: { id: string }) => `menu:${item.id}`,
  custom: (item: { id: string }) => `custom:${item.id}`,
  staff: (line: { id: string }) => `staff:${line.id}`,
  setup: (line: { id: string }) => `setup:${line.id}`,
};
export function drinkLineKeys(pack: Pick<DrinkPackageCopy, "id" | "lines" | "lineRefs">): string[] {
  const seen = new Map<string, number>();
  return pack.lines.map((_, index) => {
    const ref = pack.lineRefs[index] ?? "";
    if (!ref) return `drink:${pack.id}:#${index}`;
    const count = seen.get(ref) ?? 0;
    seen.set(ref, count + 1);
    return `drink:${pack.id}:${ref}${count ? `~${count}` : ""}`;
  });
}
const recipeOfRef = (ref: string | undefined) => (ref?.startsWith("menu:") ? ref.slice("menu:".length) || null : null);

export type BeoLine = { key: string; part: BeoProposalPart; name: string; recipeId: string | null };
type LineParts = Pick<StructuredDocument, "catering" | "drinks" | "staffing" | "rentals">;
// The lines of Menu (dishes, then custom items), Drinks, Staff and Setup, in order.
export function beoLines(doc: LineParts): BeoLine[] {
  return [
    ...doc.catering.menuItems.map((item): BeoLine => ({ key: beoLineKey.menu(item), part: "menu", name: item.name, recipeId: item.recipeId })),
    ...doc.catering.customItems.map((item): BeoLine => ({ key: beoLineKey.custom(item), part: "menu", name: item.name, recipeId: null })),
    ...doc.drinks.flatMap((pack) => {
      const keys = drinkLineKeys(pack);
      return pack.lines.map((line, index): BeoLine => ({ key: keys[index], part: "drinks", name: line, recipeId: recipeOfRef(pack.lineRefs[index]) }));
    }),
    ...doc.staffing.map((line): BeoLine => ({ key: beoLineKey.staff(line), part: "staff", name: line.position, recipeId: null })),
    ...doc.rentals.map((line): BeoLine => ({ key: beoLineKey.setup(line), part: "setup", name: line.item, recipeId: null })),
  ];
}
// The recipes on these lines: dishes, and drinks from the recipe book.
export const beoRecipeIds = (doc: LineParts) => [...new Set(beoLines(doc).flatMap((line) => (line.recipeId ? [line.recipeId] : [])))];

// The notes of the lines the document still has.
function keptNotes(notes: Record<string, string>, lines: readonly BeoLine[]) {
  const keys = new Set(lines.map((line) => line.key));
  return Object.fromEntries(Object.entries(notes).filter(([key, note]) => keys.has(key) && note.trim()));
}
// A line that is a recipe with a BEO note starts with a copy of it.
function startingNotes(lines: readonly BeoLine[], recipeNotes: Record<string, string> = {}) {
  return Object.fromEntries(lines.flatMap((line) => {
    const note = (line.recipeId && recipeNotes[line.recipeId]?.trim()) || "";
    return note ? [[line.key, note.slice(0, BEO_LINE_NOTE_MAX)]] : [];
  }));
}
// A removed line takes its note with it.
export function pruneLineNotes(doc: StructuredDocument): StructuredDocument {
  if (!doc.beo) return doc;
  const lineNotes = keptNotes(doc.beo.lineNotes, beoLines(doc));
  return Object.keys(lineNotes).length === Object.keys(doc.beo.lineNotes).length ? doc : { ...doc, beo: { ...doc.beo, lineNotes } };
}
// The notes a re-sync drops: notes on lines the re-synced document no longer has.
export function droppedLineNotes(before: StructuredDocument, after: StructuredDocument): { key: string; name: string; note: string }[] {
  const notes = before.beo?.lineNotes ?? {};
  const kept = new Set(beoLines(after).map((line) => line.key));
  return beoLines(before).flatMap((line) => {
    const note = notes[line.key]?.trim();
    return note && !kept.has(line.key) ? [{ key: line.key, name: line.name, note }] : [];
  });
}

// The parts that come from the proposal, without prices.
function proposalParts(input: Pick<BeoBuildInput, "version" | "drinks" | "rentals">): Pick<StructuredDocument, "catering" | "drinks" | "staffing" | "rentals"> {
  const doc = input.version.document;
  return {
    catering: {
      perGuestCents: null,
      menuItems: [...doc.catering.menuItems, ...(doc.catering.packages ?? []).flatMap((pack) =>
        pack.menuItems.map((dish) => ({ ...dish, id: `${pack.id}:${dish.recipeId}`, group: pack.name.slice(0, 100) })))],
      customItems: doc.catering.customItems.map((item) => ({ ...item, priceCents: 0 })),
    },
    drinks: input.drinks.map((pack) => ({ ...pack, priceCents: 0, pricing: null })),
    staffing: doc.staffing.map((line) => ({ ...line, hourlyRateCents: 0 })),
    rentals: input.rentals.map((line) => ({ ...line, unitPriceCents: 0 })),
  };
}

// A new structured BEO.
export function buildBeoDocument(input: BeoBuildInput): StructuredDocument {
  const doc = input.version.document;
  const parts = proposalParts(input);
  return structuredDocumentSchema.parse({
    documentType: "beo",
    templateId: input.template.templateId,
    templateVersionId: input.template.id,
    templateVersion: input.template.number,
    values: input.values,
    photos: doc.photos,
    ...parts,
    beo: beoPartsSchema.parse({
      builtFrom: { proposalId: input.version.proposalId, versionId: input.version.versionId, versionNumber: input.version.versionNumber },
      // The proposal's schedule starts the timeline.
      timeline: doc.schedule.map((row) => ({ id: row.id, time: row.time, what: row.description, who: "" })),
      components: input.components,
      transportation: input.transportation,
      lineNotes: startingNotes(beoLines(parts), input.recipeNotes),
    }),
  });
}

const partKeys: Record<BeoProposalPart, keyof Pick<StructuredDocument, "catering" | "drinks" | "staffing" | "rentals">> = {
  menu: "catering",
  drinks: "drinks",
  staff: "staffing",
  setup: "rentals",
};

// The BEO brought up to the proposal's newer version. Parts not
// overridden take the new values; overridden parts, the timeline, kitchen
// notes, custom sections, photos and components stay as they are. A line
// still there keeps its note (or none, when it was cleared); a line gone takes
// its note with it; a line new to the BEO starts with its recipe's note.
export function resyncBeoDocument(current: StructuredDocument, input: Omit<BeoBuildInput, "template" | "components">): StructuredDocument {
  const fresh = proposalParts(input);
  const parts = current.beo ?? beoPartsSchema.parse({});
  const next: StructuredDocument = { ...current, values: input.values };
  for (const part of beoProposalParts)
    if (!parts.overridden.includes(part)) Object.assign(next, { [partKeys[part]]: fresh[partKeys[part]] });
  const had = new Set(beoLines(current).map((line) => line.key));
  const lines = beoLines(next);
  next.beo = {
    ...parts,
    builtFrom: { proposalId: input.version.proposalId, versionId: input.version.versionId, versionNumber: input.version.versionNumber },
    transportation: input.transportation,
    lineNotes: { ...startingNotes(lines.filter((line) => !had.has(line.key)), input.recipeNotes), ...keptNotes(parts.lineNotes, lines) },
  };
  return next;
}

// --- What changed --------------------------------------------------------------------

const join = (values: readonly string[]) => values.filter(Boolean).join(", ");
const menuText = (doc: StructuredDocument) => join([...doc.catering.menuItems.map((item) => item.name), ...doc.catering.customItems.map((item) => item.name)]);
const drinksText = (doc: StructuredDocument) => doc.drinks.map((pack) => `${pack.name}${pack.lines.length ? ` (${join(pack.lines)})` : ""}`).join("; ");
const staffText = (doc: StructuredDocument) => doc.staffing.map((line) => `${line.count} × ${line.position} · ${line.hours} h`).join("; ");
const setupText = (doc: StructuredDocument) => doc.rentals.filter((line) => line.quantity > 0).map((line) => `${line.quantity} × ${line.item}`).join("; ");

export type BeoProposalChange = { key: "guests" | BeoProposalPart; label: string; from: string; to: string };

// The "Proposal changed" note: what differs between the version the BEO was
// built from and the proposal's newer one (guests, menu, drinks, staff,
// rentals).
export function proposalChanges(built: StructuredDocument, latest: StructuredDocument): BeoProposalChange[] {
  const compare: [BeoProposalChange["key"], string, (doc: StructuredDocument) => string][] = [
    ["guests", "Guests", (doc) => doc.values.guestCount ?? ""],
    ["menu", "Menu", menuText],
    ["drinks", "Drinks", drinksText],
    ["staff", "Staff", staffText],
    ["setup", "Rentals", setupText],
  ];
  return compare.flatMap(([key, label, text]) => {
    const from = text(built);
    const to = text(latest);
    return from === to ? [] : [{ key, label, from, to }];
  });
}

export type BeoSectionChange = { key: string; label: string; section: BeoSection; from: string; to: string };
const clip = (value: string) => (value.length > 1000 ? `${value.slice(0, 999)}…` : value);

// The parts of a saved BEO's own document that differ from what they were
// before, as the change log's rows (beo_changes): one row per part. What the BEO
// takes from its event, its timeline too, is logged as the event changes.
export function beoSectionChanges(before: StructuredDocument, after: StructuredDocument): BeoSectionChange[] {
  const parts = (doc: StructuredDocument) => doc.beo ?? beoPartsSchema.parse({});
  const kitchen = (doc: StructuredDocument) => Object.entries(parts(doc).kitchenNotes).filter(([, note]) => note.trim()).map(([group, note]) => `${group}: ${note.trim()}`).join("; ");
  const lineNotes = (doc: StructuredDocument) => beoLines(doc).flatMap((line) => { const note = parts(doc).lineNotes[line.key]?.trim(); return note ? [`${line.name}: ${note}`] : []; }).join("; ");
  const compare: [string, string, BeoSection, (doc: StructuredDocument) => string, ((doc: StructuredDocument) => string)?][] = [
    ["structured.menu", "Menu", "food_setup", menuText],
    ["structured.line-notes", "Notes on lines", "food_setup", lineNotes],
    ["structured.kitchen-notes", "Kitchen notes", "food_setup", kitchen],
    ["structured.drinks", "Drinks", "food_setup", drinksText],
    ["structured.staff", "Staff", "staff", staffText],
    ["structured.setup", "Setup / decor", "equipment", setupText],
    ["structured.post-event", "Post Event", "timeline", (doc) => parts(doc).postEvent.trim()],
    ["structured.components", "Components", "summary", (doc) => parts(doc).components],
    ["structured.custom", "Custom sections", "notes", (doc) => doc.customSections.map((section) => [section.title, richText(section.content).trim()].filter(Boolean).join(": ")).join("; ")],
    // A photo put in another's place reads the same, but is a change.
    ["structured.photos", "Photos", "layout", (doc) => doc.photos.map((photo) => photo.caption || "Photo").join("; "), (doc) => doc.photos.map((photo) => photo.attachmentId).join()],
  ];
  return compare.flatMap(([key, label, section, text, identity = text]) => {
    const from = text(before);
    const to = text(after);
    return from === to && identity(before) === identity(after) ? [] : [{ key, label, section, from: clip(from), to: clip(to) }];
  });
}

// --- API shapes --------------------------------------------------------------------

// GET /api/events/:id/beo/structured: the editor's data, as the proposal editor's
// context.
export const structuredBeoSchema = z.object({
  beoId: id,
  // Names what the BEO itself held when this was read; Save sends it back, so
  // nobody saves over a newer BEO.
  revision: z.string(),
  context: structuredContextSchema,
  // A newer structured version of the proposal than the one it was built from.
  // Who saved that version and when, for the notice.
  proposalChanged: z.object({
    versionNumber: z.number().int(),
    changes: z.array(z.object({ key: z.string(), label: z.string(), from: z.string(), to: z.string() })),
    savedBy: z.string(),
    savedAt: z.string(),
  }).nullable(),
  canEdit: z.boolean(),
  // The BEO note of each recipe on the BEO's lines, by recipe id,
  // for a line with no note ("Use recipe note").
  recipeNotes: z.record(z.string(), z.string()).default({}),
});
export type StructuredBeo = z.infer<typeof structuredBeoSchema>;

// POST …/beo/structured/save: the document, with the revision it was opened at.
export const structuredBeoSaveSchema = z.object({ revision: z.string().max(100), document: structuredDocumentSchema }).strict();
export type StructuredBeoSave = z.infer<typeof structuredBeoSaveSchema>;

import { z } from "zod";
import { id } from "./schema-primitives";

// How a document's sections are placed on its pages: their order, which stand side
// by side, their columns and page breaks, and the look of single lines of text. A
// template has one for the documents made from it; a document someone changed has
// its own. Sections and lines are named by ids that outlive their words, so a line
// that follows the event keeps its style when its text changes.

const sectionId = z.string().trim().min(1).max(140);
// A line of text on the page: "menu:<line id>", "staff:<slot id>:note".
const lineKey = z.string().min(1).max(300);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "A colour is #rrggbb.");

export const sectionShares = ["even", "left", "right"] as const;
export type SectionShare = (typeof sectionShares)[number];
export const sectionFits = ["tight", "fit", "roomy"] as const;
export type SectionFit = (typeof sectionFits)[number];
export const sectionPlaceSchema = z.object({
  width: z.enum(["full", "half"]).default("full"),
  // Of two side by side, which one is wider; read from the first of them.
  share: z.enum(sectionShares).default("even"),
  columns: z.union([z.literal(1), z.literal(2)]).default(1),
  fit: z.enum(sectionFits).default("fit"),
  // on: always at the top of a page. soft: that, or under the sections a full page
  // has just moved there (what a template asks for).
  newPage: z.enum(["off", "soft", "on"]).default("off"),
  // Off: whole on one page when it fits on one.
  split: z.boolean().default(true),
  hideHeading: z.boolean().default(false),
});
export type SectionPlace = z.infer<typeof sectionPlaceSchema>;
const defaultPlace: SectionPlace = sectionPlaceSchema.parse({});

export const textLooks = ["body", "heading", "subheading", "small"] as const;
export type TextLook = (typeof textLooks)[number];
export const textAligns = ["left", "center", "right", "justify"] as const;
export const MAX_INDENT = 8;
// The look of one line of text; what isn't set is the template's.
export const lineStyleSchema = z.object({
  look: z.enum(textLooks),
  size: z.number().min(5).max(72),
  bold: z.boolean(),
  italic: z.boolean(),
  underline: z.boolean(),
  strike: z.boolean(),
  color: hex,
  highlight: hex,
  align: z.enum(textAligns),
  indent: z.number().int().min(0).max(MAX_INDENT),
  list: z.enum(["bullet", "number"]),
}).partial();
export type LineStyle = z.infer<typeof lineStyleSchema>;

// The page ends before a line. `then`: the lines after it when it was set, so a
// break stays in its place when its line goes away.
export const sectionBreakSchema = z.object({ id: sectionId, before: lineKey, then: z.array(lineKey).max(80).default([]) });
export type SectionBreak = z.infer<typeof sectionBreakSchema>;
// A divider line or a picture after a line that comes from the event.
export const sectionInsertSchema = z.object({
  id: sectionId, after: lineKey, then: z.array(lineKey).max(80).default([]),
  kind: z.enum(["divider", "image"]),
  attachmentId: id.nullable().default(null),
  width: z.number().int().min(20).max(1200).default(300),
});
export type SectionInsert = z.infer<typeof sectionInsertSchema>;

const MAX_KEPT = 1500;
export const documentLayoutSchema = z.object({
  // The sections in the order they print; one it doesn't name prints after the one
  // it follows in the template. Empty: the template's order.
  order: z.array(sectionId).max(200).default([]),
  sections: z.record(sectionId, sectionPlaceSchema).refine((all) => Object.keys(all).length <= 200, "Too many sections.").default({}),
  // The sections that leave a page that is too full, in this order.
  leaving: z.array(sectionId).max(10).default([]),
  // A section repeats its name, with "Continued", on each page it goes on to.
  continued: z.boolean().default(false),
  breaks: z.array(sectionBreakSchema).max(100).default([]),
  inserts: z.array(sectionInsertSchema).max(100).default([]),
  lines: z.record(lineKey, lineStyleSchema).refine((all) => Object.keys(all).length <= MAX_KEPT, "Too many styled lines.").default({}),
});
export type DocumentLayout = z.infer<typeof documentLayoutSchema>;
export type DocumentLayoutInput = z.input<typeof documentLayoutSchema>;
export const emptyLayout = (): DocumentLayout => documentLayoutSchema.parse({});

// The pictures a layout puts between lines, by their attachment.
export const insertPictures = (layout: DocumentLayout | null | undefined) => (layout?.inserts ?? []).flatMap((one) => one.attachmentId ?? []);

export const placeOf = (layout: DocumentLayout | null | undefined, section: string): SectionPlace => layout?.sections[section] ?? defaultPlace;
// Whether a layout moves, sizes or splits anything; styles of text alone don't.
export const placesSections = (layout: DocumentLayout | null | undefined) =>
  Boolean(layout && (layout.order.length || layout.continued || layout.breaks.length || Object.values(layout.sections).some((place) => !samePlace(place, defaultPlace))));
const samePlace = (a: SectionPlace, b: SectionPlace) => (Object.keys(b) as (keyof SectionPlace)[]).every((key) => a[key] === b[key]);

// How much of the width the first of two sections takes.
export const shareOf = (share: SectionShare) => (share === "left" ? 0.58 : share === "right" ? 0.42 : 0.5);
// The space more or less around a section, in points.
export const fitSpace: Record<SectionFit, number> = { tight: -4, fit: 0, roomy: 12 };

// --- In order, and in pairs ------------------------------------------------------

// Sections in a layout's order. One the layout doesn't know comes after the one
// before it in the document.
export function inOrder<S extends { id: string }>(sections: readonly S[], order: readonly string[]): S[] {
  if (!order.length) return [...sections];
  const byId = new Map(sections.map((one) => [one.id, one]));
  const list = order.flatMap((one) => byId.get(one) ?? []);
  sections.forEach((one, index) => {
    if (list.includes(one)) return;
    const before = sections.slice(0, index).reverse().find((other) => list.includes(other));
    list.splice(before ? list.indexOf(before) + 1 : 0, 0, one);
  });
  return list;
}

export type Pair<S> = { left: S; right: S | null };
// Two half-width sections in a row stand side by side.
export function inPairsOf<S extends { id: string }>(sections: readonly S[], layout: DocumentLayout | null | undefined): Pair<S>[] {
  const pairs: Pair<S>[] = [];
  for (let at = 0; at < sections.length; at += 1) {
    const left = sections[at];
    const next = sections[at + 1];
    const beside = next && placeOf(layout, left.id).width === "half" && placeOf(layout, next.id).width === "half";
    pairs.push({ left, right: beside ? next : null });
    if (beside) at += 1;
  }
  return pairs;
}
// The section one prints beside, if any.
export function besideOf<S extends { id: string }>(sections: readonly S[], layout: DocumentLayout | null | undefined, section: string): S | null {
  const pair = inPairsOf(sections, layout).find(({ left, right }) => left.id === section || right?.id === section);
  return !pair?.right ? null : pair.left.id === section ? pair.right : pair.left;
}

// --- Changes -----------------------------------------------------------------------

export const withPlace = (layout: DocumentLayout, section: string, change: Partial<SectionPlace>): DocumentLayout => ({
  ...layout, sections: { ...layout.sections, [section]: { ...placeOf(layout, section), ...change } },
});

// A list with one of its sections moved a place up or down. A section moves with
// the one it prints beside, past the whole row next to it.
export function moveRow<S extends { id: string }>(sections: readonly S[], layout: DocumentLayout | null | undefined, section: string, by: -1 | 1): S[] {
  const rows = inPairsOf(sections, layout);
  const to = rows[rowOf(rows, section) + by];
  return to ? moveRowTo(sections, layout, section, to.left.id) : [...sections];
}
// The same to where another section is.
export function moveRowTo<S extends { id: string }>(sections: readonly S[], layout: DocumentLayout | null | undefined, section: string, target: string): S[] {
  const rows = inPairsOf(sections, layout);
  const from = rowOf(rows, section);
  const to = rowOf(rows, target);
  if (from < 0 || to < 0) return [...sections];
  rows.splice(to, 0, ...rows.splice(from, 1));
  return rows.flatMap(({ left, right }) => (right ? [left, right] : [left]));
}
const rowOf = <S extends { id: string }>(rows: readonly Pair<S>[], section: string) => rows.findIndex(({ left, right }) => left.id === section || right?.id === section);

// A layout without a section that was removed: the one beside it has the full width.
export function withoutSection(sections: readonly { id: string }[], layout: DocumentLayout, section: string): DocumentLayout {
  const beside = besideOf(sections, layout, section);
  const sectionsLeft = Object.fromEntries(Object.entries(layout.sections).filter(([key]) => key !== section));
  const next = { ...layout, sections: sectionsLeft, order: layout.order.filter((one) => one !== section), leaving: layout.leaving.filter((one) => one !== section) };
  return beside ? withPlace(next, beside.id, { width: "full", share: "even" }) : next;
}

// Where a break or a picture stands among the lines there are now: its own line,
// else the first one after it that is still there. Null when none is.
export function lineNow(one: { then: readonly string[] } & ({ before: string } | { after: string }), lines: ReadonlySet<string>): string | null {
  const own = "before" in one ? one.before : one.after;
  return lines.has(own) ? own : one.then.find((key) => lines.has(key)) ?? null;
}

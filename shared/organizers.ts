import { fieldRegistry, isSourceKey } from "./fields";
import type { BlockStyle, CardConfig, LayoutBlock, LayoutBox, LayoutDoc } from "./layout";

// The four organizers every page is built from: Card (Heading,
// Text, Button and List content), Note (one notes doc, plus
// content), Fields (record fields) and Table (a list's rows). All four are
// saved as custom cards (`kind: "card"` blocks): Card and Note carry
// `card.organizer`, which tells them apart from Fields (a boxes display) and
// Table (a table display). Card and Note fetch no rows; their `source` is
// unused and stays the main Events list, so the card schema keeps one shape.
// Content can't sit loose on the page; only a Divider may.

export const organizerKinds = ["card", "note", "fields", "table"] as const;
export type OrganizerKind = (typeof organizerKinds)[number];
export const contentOrganizerKinds = ["card", "note"] as const;
export type ContentOrganizerKind = (typeof contentOrganizerKinds)[number];
// The unused source of a Card or Note organizer.
export const CONTENT_ORGANIZER_SOURCE = { type: "list", list: "events" } as const;

// Default titles: "Card", then "Card 2", "Card 3"… a Note
// is "Note", its one name.
export const organizerTitleBase: Record<OrganizerKind, string> = { card: "Card", note: "Note", fields: "Fields", table: "Table" };

// The kind of organizer a page block is, or null (a built-in block, a Divider).
export function organizerKindOf(block: LayoutBlock): OrganizerKind | null {
  if (block.kind !== "card") return null;
  return cardOrganizerKind(block.card);
}
export const cardOrganizerKind = (card: { organizer?: ContentOrganizerKind; display: { type: "table" | "boxes" } }): OrganizerKind =>
  card.organizer ?? (card.display.type === "boxes" ? "fields" : "table");
export const isContentOrganizer = (card: Pick<CardConfig, "organizer">) => Boolean(card.organizer);

const gone = (item: { deleted?: unknown; removed?: unknown }) => Boolean(item.deleted || item.removed);
const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The titles of the page's organizers, deleted ones left out.
export const organizerTitles = (blocks: readonly LayoutBlock[], except?: string): string[] =>
  blocks.flatMap((block) => (block.kind === "card" && !gone(block) && block.id !== except ? [block.card.title.trim()] : []));

// The next free title from a base: the base itself, else "Base 2", "Base 3"…
export function nextTitle(base: string, taken: readonly string[]): string {
  if (!taken.some((title) => sameTitle(title, base))) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`;
    if (!taken.some((title) => sameTitle(title, candidate))) return candidate;
  }
}
// Whether another organizer on the page already has this title.
export const titleTaken = (blocks: readonly LayoutBlock[], id: string, title: string) =>
  organizerTitles(blocks, id).some((other) => sameTitle(other, title));

// An organizer saved before titles were required gets one from its
// kind and content: a Fields organizer from its source ("Event details"), a
// Table from its list ("Events"), a Note from its doc's title.
export function legacyTitleBase(card: CardConfig): string {
  const kind = cardOrganizerKind(card);
  if (kind === "note") {
    const note = card.display.type === "boxes" ? card.display.boxes.find((box) => box.kind === "note") : undefined;
    return note?.noteTitle?.trim() || organizerTitleBase.note;
  }
  if (kind === "card") return organizerTitleBase.card;
  const source = card.source;
  if (source.type === "list" && isSourceKey(source.list)) {
    const label = fieldRegistry[source.list].label;
    return kind === "fields" ? `${label.replace(/(?<!s)s$/, "")} details` : label;
  }
  if (source.type === "related") {
    const words = source.relation.replace(/[-_]+/g, " ").trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return kind === "fields" ? "Details" : organizerTitleBase.table;
}

// A Card or Note organizer holding one box, in place of a loose text block
// or a Note element. The block keeps its id,
// place and options; the box takes the text, its look and, for a Note, the
// block's id, which names its notes doc, so the doc is unchanged.
export function wrapContent(block: Extract<LayoutBlock, { kind: "text" }>, title: string, grid: NonNullable<Extract<CardConfig["display"], { type: "boxes" }>["grid"]>): LayoutBlock {
  const { variant, text, noteTitle, editRoles, link, listStyle, style, ...rest } = block;
  const kind: ContentOrganizerKind = variant === "note" ? "note" : "card";
  const box: LayoutBox = {
    id: block.id,
    kind: variant,
    text,
    ...(noteTitle !== undefined && { noteTitle }),
    ...(editRoles !== undefined && { editRoles }),
    ...(link && { link }),
    ...(listStyle && { listStyle }),
    ...(style && { style: withoutKeys(style, ["margin"]) }),
    x: 0, y: 0, w: 1, h: 1,
  };
  const blockStyle: BlockStyle = { titleHidden: true, ...(style?.margin && { margin: style.margin }) };
  return {
    ...rest,
    kind: "card",
    style: blockStyle,
    card: {
      title,
      organizer: kind,
      source: { ...CONTENT_ORGANIZER_SOURCE },
      filters: [],
      limit: 1,
      display: { type: "boxes", grid, boxes: [box] },
    },
  } as LayoutBlock;
}
function withoutKeys<T extends object>(value: T, keys: readonly (keyof T)[]): T | undefined {
  const next = { ...value };
  for (const key of keys) delete next[key];
  return Object.keys(next).length ? next : undefined;
}

// Version 6 to version 7: every loose content block other
// than a Divider becomes a Card or Note organizer in place, and every custom
// card gets a title (hidden when it showed none). "Rows" was a Table all
// along (a table display), so it needs no change. `grid` is a one-cell card
// grid for the wrapped content.
export function organizeV6<D extends Pick<LayoutDoc, "blocks" | "headers">>(doc: D, grid: () => NonNullable<Extract<CardConfig["display"], { type: "boxes" }>["grid"]>): D {
  const taken: string[] = [];
  // Titles already chosen keep their names; the others are numbered after them.
  for (const block of doc.blocks)
    if (block.kind === "card" && !gone(block) && block.card.title.trim() && block.card.title.trim() !== LEGACY_TITLE) taken.push(block.card.title.trim());
  const blocks = doc.blocks.map((block): LayoutBlock => {
    if (block.kind === "text") {
      if (block.variant === "divider") return block;
      const base = block.variant === "note" ? block.noteTitle?.trim() || organizerTitleBase.note : organizerTitleBase.card;
      const title = nextTitle(base, taken);
      taken.push(title);
      return wrapContent(block, title, grid());
    }
    if (block.kind !== "card") return block;
    // A heading deleted earlier (before every organizer had a title) is now a hidden title.
    const header = doc.headers?.[`${block.id}.title`];
    const headingDeleted = Boolean(header && gone(header));
    const own = block.card.title.trim();
    if (own && own !== LEGACY_TITLE) return headingDeleted ? { ...block, style: { ...block.style, titleHidden: true } } : block;
    const title = nextTitle(legacyTitleBase(block.card), taken);
    taken.push(title);
    return { ...block, card: { ...block.card, title }, style: { ...block.style, titleHidden: true } };
  });
  const cardIds = new Set(blocks.flatMap((block) => (block.kind === "card" ? [`${block.id}.title`] : [])));
  const headers = doc.headers && Object.fromEntries(Object.entries(doc.headers).filter(([key, header]) => !(cardIds.has(key) && gone(header))));
  return { ...doc, blocks, ...(doc.headers && { headers }) };
}
// The old placeholder title, shown as no heading.
const LEGACY_TITLE = "Heading";

import { z } from "zod";
import { blockIdSchema, type LayoutBlock, type LayoutDoc } from "./layout";
import { blockShown, inStack, SHARE_TOTAL, slotOf, slotOrder, spanEdges, stackAt, type PageGridSpec } from "./page-grid";

// Each person's own arrangement of the home Dashboard: 1 to 3 columns,
// the cards in each column top to bottom, and the cards they hid. Cards are
// named by their block ids on the Admin's Dashboard layout (built-in cards
// and the Admin's own cards), and a card added from another page by its page
// key and block id (libraryCardId). Saved on the server per person, so it
// follows them to every device; a person with none sees the Admin's layout.
export const DASHBOARD_MAX_COLUMNS = 3;
export const DASHBOARD_MAX_CARDS = 200;
export const dashboardColumnCounts = [1, 2, 3] as const;
export type DashboardColumnCount = (typeof dashboardColumnCounts)[number];

// A card that sits on another page: "<page key>/<block id>"
// ("marketing.overview/open-orders"). Block ids have no slash, so the slash
// tells the two apart.
export const libraryCardId = (pageKey: string, blockId: string) => `${pageKey}/${blockId}`;
export const isLibraryCard = (id: string) => id.includes("/");
const cardIdSchema = z.union([
  blockIdSchema,
  z.string().max(200).regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/, "Not a card."),
]);

const columnsMessage = `A dashboard has 1 to ${DASHBOARD_MAX_COLUMNS} columns.`;
const cardsMessage = `A dashboard holds at most ${DASHBOARD_MAX_CARDS} cards.`;
export const dashboardLayoutSchema = z
  .object({
    columns: z.array(z.array(cardIdSchema).max(DASHBOARD_MAX_CARDS, cardsMessage))
      .min(1, columnsMessage).max(DASHBOARD_MAX_COLUMNS, columnsMessage),
    hidden: z.array(cardIdSchema).max(DASHBOARD_MAX_CARDS, cardsMessage),
  })
  .strict()
  .superRefine((layout, context) => {
    const cards = [...layout.columns.flat(), ...layout.hidden];
    if (cards.length > DASHBOARD_MAX_CARDS) context.addIssue({ code: "custom", message: cardsMessage, path: ["columns"] });
    const seen = new Set<string>();
    for (const id of cards) {
      if (seen.has(id)) {
        context.addIssue({ code: "custom", message: `The card "${id}" can be in only one place.`, path: ["columns"] });
        return;
      }
      seen.add(id);
    }
  });
export type DashboardLayout = z.infer<typeof dashboardLayoutSchema>;
// GET /api/home/dashboard-layout: the saved layout, or null with none.
export const savedDashboardLayoutSchema = dashboardLayoutSchema.nullable();

const readingOrder = (blocks: LayoutBlock[]) => [...blocks].sort((a, b) => slotOrder(slotOf(a), slotOf(b)));

// The cards on the Admin's Dashboard layout, in reading order: every
// block it shows (a block the Admin hid or deleted is not on it), then the
// built-in cards the code has that the saved layout doesn't name yet. With no
// saved layout, the code's built-in cards.
export function adminDashboardCards(doc: LayoutDoc | null, codeIds: readonly string[]): string[] {
  if (!doc) return [...codeIds];
  const named = new Set(doc.blocks.map((block) => block.id));
  return [...readingOrder(doc.blocks.filter(blockShown)).map((block) => block.id), ...codeIds.filter((id) => !named.has(id))];
}

// A saved layout against the Admin's cards now: cards no longer on
// the Admin's layout drop out, and cards added since the person saved (in
// neither a column nor the hidden list) join the bottom of the first column.
// A card from another page stays while `library` (the ids of the other pages'
// cards this person may use) holds it, and never joins by itself.
export function cleanDashboardLayout(layout: DashboardLayout, cards: readonly string[], library: ReadonlySet<string> = new Set()): DashboardLayout {
  const known = new Set([...cards, ...library]);
  const columns = layout.columns.map((column) => column.filter((id) => known.has(id)));
  const hidden = layout.hidden.filter((id) => known.has(id));
  const placed = new Set([...columns.flat(), ...hidden]);
  const fresh = cards.filter((id) => !placed.has(id));
  return { columns: columns.map((column, index) => (index === 0 ? [...column, ...fresh] : column)), hidden };
}

// Where a block sits across the page: its left edge and width in shares
// of the content width (a block in a stack's sub-row, inside its stack).
function across(grid: PageGridSpec, block: LayoutBlock): { left: number; width: number } {
  const row = grid.rows[block.y];
  if (!row) return { left: 0, width: SHARE_TOTAL };
  if (!inStack(block)) {
    const [left, right] = spanEdges(row.cols, block);
    return { left, width: right - left };
  }
  const stack = stackAt(grid, block.y, block.at!);
  const line = stack?.rows[block.sub!];
  if (!stack || !line) return { left: 0, width: SHARE_TOTAL };
  const [stackLeft, stackRight] = spanEdges(row.cols, stack);
  const [left, right] = spanEdges(line.cols, block);
  const scale = (stackRight - stackLeft) / SHARE_TOTAL;
  return { left: stackLeft + left * scale, width: (right - left) * scale };
}

// The Admin's layout as columns, where Customize starts: as many columns
// as the most cards side by side in one row (at most 3), each card in the
// column it sits in, top to bottom. A card as wide as several columns goes
// in the first of them. Cards the layout doesn't place join the first column.
export function dashboardColumnsOf(doc: LayoutDoc, cards: readonly string[]): string[][] {
  const blocks = readingOrder(doc.blocks.filter((block) => cards.includes(block.id)));
  const spans = new Map<number, Set<number>>();
  for (const block of blocks) {
    const side = inStack(block) ? block.at! : block.x;
    spans.set(block.y, (spans.get(block.y) ?? new Set()).add(side));
  }
  const count = Math.min(DASHBOARD_MAX_COLUMNS, Math.max(1, ...[...spans.values()].map((sides) => sides.size)));
  const columns: string[][] = Array.from({ length: count }, () => []);
  for (const block of blocks) {
    const { left, width } = across(doc.grid, block);
    // The middle of the card's first column's worth of width.
    const point = left + Math.min(width, SHARE_TOTAL / count) / 2;
    columns[Math.min(count - 1, Math.max(0, Math.floor((point * count) / SHARE_TOTAL)))].push(block.id);
  }
  const placed = new Set(blocks.map((block) => block.id));
  columns[0].push(...cards.filter((id) => !placed.has(id)));
  return columns;
}

// ---- Customize --------------------------------------------------------------

// Another column count. Fewer columns: the removed columns' cards
// move to the bottom of the last remaining column, in order.
export function withColumnCount(layout: DashboardLayout, count: number): DashboardLayout {
  const columns = layout.columns.slice(0, count).map((column) => [...column]);
  while (columns.length < count) columns.push([]);
  columns[count - 1].push(...layout.columns.slice(count).flat());
  return { ...layout, columns };
}

const without = (layout: DashboardLayout, id: string): DashboardLayout => ({
  columns: layout.columns.map((column) => column.filter((each) => each !== id)),
  hidden: layout.hidden.filter((each) => each !== id),
});

// A card from another page taken off the Dashboard altogether: only the
// Dashboard's own cards go to the hidden list.
export const removeCard = without;

export function hideCard(layout: DashboardLayout, id: string): DashboardLayout {
  const rest = without(layout, id);
  return { ...rest, hidden: [...rest.hidden, id] };
}
// Show puts a hidden card back at the bottom of the first column.
export function showCard(layout: DashboardLayout, id: string): DashboardLayout {
  const rest = without(layout, id);
  return { ...rest, columns: rest.columns.map((column, index) => (index === 0 ? [...column, id] : column)) };
}

export type CardPlace = { column: number; index: number };
// Where a card is: its column, its place in it and how many cards the column holds.
export function placeOf(layout: DashboardLayout, id: string): (CardPlace & { count: number }) | null {
  for (const [column, ids] of layout.columns.entries()) {
    const index = ids.indexOf(id);
    if (index >= 0) return { column, index, count: ids.length };
  }
  return null;
}

// A card moved to a place (its index clamped to the column).
export function moveCard(layout: DashboardLayout, id: string, to: CardPlace): DashboardLayout {
  const rest = without(layout, id);
  const column = Math.min(Math.max(0, to.column), rest.columns.length - 1);
  return {
    ...rest,
    columns: rest.columns.map((ids, index) => {
      if (index !== column) return ids;
      const at = Math.min(Math.max(0, to.index), ids.length);
      return [...ids.slice(0, at), id, ...ids.slice(at)];
    }),
  };
}

// Dragging over another card: the card goes just before it, or just after.
export function moveNear(layout: DashboardLayout, id: string, overId: string, after: boolean): DashboardLayout {
  const place = id === overId ? null : placeOf(without(layout, id), overId);
  return place ? moveCard(layout, id, { column: place.column, index: place.index + (after ? 1 : 0) }) : layout;
}

export type Step = "up" | "down" | "left" | "right";
// The keyboard moves: up and down within a column, left and right
// into the next column at the same place (or its bottom).
export function stepCard(layout: DashboardLayout, id: string, step: Step): DashboardLayout {
  const place = placeOf(layout, id);
  if (!place) return layout;
  if (step === "up" || step === "down") {
    const index = place.index + (step === "up" ? -1 : 1);
    return index < 0 || index >= place.count ? layout : moveCard(layout, id, { column: place.column, index });
  }
  const column = place.column + (step === "left" ? -1 : 1);
  return column < 0 || column >= layout.columns.length ? layout : moveCard(layout, id, { column, index: place.index });
}

// On a phone the columns stack in order, so up and down move a card
// through that one list: past the top of a column into the bottom of the one
// before it, past the bottom into the top of the next.
export function stepInOrder(layout: DashboardLayout, id: string, step: "up" | "down"): DashboardLayout {
  const place = placeOf(layout, id);
  if (!place) return layout;
  if (step === "up" && place.index > 0) return moveCard(layout, id, { column: place.column, index: place.index - 1 });
  if (step === "down" && place.index < place.count - 1) return moveCard(layout, id, { column: place.column, index: place.index + 1 });
  if (step === "up" && place.column > 0) return moveCard(layout, id, { column: place.column - 1, index: layout.columns[place.column - 1].length });
  if (step === "down" && place.column < layout.columns.length - 1) return moveCard(layout, id, { column: place.column + 1, index: 0 });
  return layout;
}

// Every card a layout names, hidden ones too.
export const layoutCards = (layout: DashboardLayout): string[] => [...layout.columns.flat(), ...layout.hidden];

// The part of a layout a person is offered: the cards they can see.
export const offeredPart = (layout: DashboardLayout, offered: (id: string) => boolean): DashboardLayout => ({
  columns: layout.columns.map((column) => column.filter(offered)),
  hidden: layout.hidden.filter(offered),
});
// An edited offered part saved with the cards it left out (their role
// can't see them now, or they have nothing to show): each goes back just
// after the card it followed, wherever that card went, or at the top of its
// column (the last one left) when it led it or that card is hidden.
export function withUnoffered(edited: DashboardLayout, original: DashboardLayout, offered: (id: string) => boolean): DashboardLayout {
  let next: DashboardLayout = { columns: edited.columns.map((column) => [...column]), hidden: [...edited.hidden] };
  original.columns.forEach((column, index) => {
    let after: string | null = null;
    for (const id of column) {
      if (!offered(id)) {
        const place = after ? placeOf(next, after) : null;
        next = moveCard(next, id, place ? { column: place.column, index: place.index + 1 } : { column: Math.min(index, next.columns.length - 1), index: 0 });
      }
      after = id;
    }
  });
  return { ...next, hidden: [...next.hidden, ...original.hidden.filter((id) => !offered(id))] };
}

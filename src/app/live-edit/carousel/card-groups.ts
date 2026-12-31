import { rowSpans, slotOf, slotOrder, spanEdges, type GridItem, type PageGridSpec } from "../../../../shared/page-grid";

// How a page's cards are grouped on a phone: what stays plain on the page and
// which cards share a carousel, in reading order. A carousel of one card is
// drawn plainly.
export type CardGroup = { kind: "plain"; id: string } | { kind: "cards"; ids: string[] };

type Placed = GridItem & { id: string };
type Column = Placed[];
// Consecutive rows with the same columns, or a run of full-width rows.
type Part = { columns: Column[]; edges: string | null };

// A row's columns as the edges they share with the row under them; null for a
// row across the page. A stack is a column, also when it is the only one. A row
// of single cards under stacked columns doesn't go on with them, however wide
// its cards: which of them show changes from record to record.
const columnEdges = (row: PageGridSpec["rows"][number]) => {
  const spans = rowSpans(row);
  const stacked = row.stacks.length > 0;
  return spans.length > 1 || stacked ? `${stacked ? "stacks" : "cards"} ${spans.map((span) => spanEdges(row.cols, span).join("-")).join(" ")}` : null;
};

function partsOf<I extends Placed>(grid: PageGridSpec, items: readonly I[]): Part[] {
  const parts: Part[] = [];
  grid.rows.forEach((row, y) => {
    const here = items.filter((item) => item.y === y).sort((a, b) => slotOrder(slotOf(a), slotOf(b)));
    if (!here.length) return;
    const edges = columnEdges(row);
    const columns = rowSpans(row).map((span) => here.filter((item) => (item.at ?? item.x) >= span.x && (item.at ?? item.x) < span.x + span.w));
    const last = parts.at(-1);
    if (last && last.edges === edges) columns.forEach((column, index) => last.columns[index].push(...column));
    else parts.push({ columns, edges });
  });
  return parts;
}

// `byColumn` (a record page): a carousel for each column, in the columns'
// order, and one for the full-width cards that follow each other. A row of
// single cards beside a page's real columns (an event's marketing cards) counts
// as full-width cards, not as columns of one. Every other page has one carousel
// for all its cards, row by row.
// `isCard` is false for what is never swiped away (At a glance, headings, a
// toolbar): it keeps its place, and the cards after it start a new carousel.
export function cardGroups<I extends Placed>(grid: PageGridSpec, items: readonly I[], { byColumn, isCard }: { byColumn: boolean; isCard: (item: I) => boolean }): CardGroup[] {
  const cards = new Set<Placed>(items.filter(isCard));
  const groups: CardGroup[] = [];
  let open: Extract<CardGroup, { kind: "cards" }> | null = null;
  const add = (item: Placed) => {
    if (!cards.has(item)) {
      groups.push({ kind: "plain", id: item.id });
      open = null;
    } else if (open) open.ids.push(item.id);
    else groups.push((open = { kind: "cards", ids: [item.id] }));
  };
  if (!byColumn) {
    [...items].sort((a, b) => slotOrder(slotOf(a), slotOf(b))).forEach(add);
    return groups;
  }
  const parts = partsOf(grid, items);
  const columnParts = parts.filter((part) => part.edges !== null);
  for (const part of parts) {
    const columns = part.columns.filter((column) => column.length);
    const real = part.edges !== null
      && (columnParts.length === 1 || part.edges.startsWith("stacks") || columns.some((column) => column.filter((item) => cards.has(item)).length > 1));
    for (const column of columns) {
      if (real) open = null;
      column.forEach(add);
    }
    if (real) open = null;
  }
  return groups;
}

// The place `steps` cards from the one at `index`, going round past either end.
export const wrap = (index: number, steps: number, count: number) => (((index + steps) % count) + count) % count;

// The card to open once the page's cards changed: the open one, or when it has
// gone the nearest one after it that is still there.
export function openAfterChange(before: readonly string[], now: readonly string[], open: string): string | undefined {
  if (now.includes(open)) return open;
  const at = before.indexOf(open);
  for (let step = 1; at >= 0 && step < before.length; step++) {
    const next = before[wrap(at, step, before.length)];
    if (now.includes(next)) return next;
  }
  return now[0];
}

// The dots of a carousel. Up to eight cards have a dot each; with more, eight
// show around the open one and the last two shrink at an end that has more.
export const MOST_DOTS = 8;
export type Dot = { index: number; size: "full" | "small" | "tiny" };
export function shownDots(count: number, open: number): Dot[] {
  if (count <= MOST_DOTS) return Array.from({ length: count }, (_, index) => ({ index, size: "full" }));
  const first = Math.min(Math.max(0, open - MOST_DOTS / 2), count - MOST_DOTS);
  const size = (place: number): Dot["size"] => {
    const left = first > 0 ? place : MOST_DOTS;
    const right = first + MOST_DOTS < count ? MOST_DOTS - 1 - place : MOST_DOTS;
    const edge = Math.min(left, right);
    return edge === 0 ? "tiny" : edge === 1 ? "small" : "full";
  };
  return Array.from({ length: MOST_DOTS }, (_, place) => ({ index: first + place, size: size(place) }));
}

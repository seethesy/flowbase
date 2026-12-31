import type { Metrics } from "./doc-lines";
import type { ImageItem, Layout, LineItem, TextItem } from "./doc-layout";

// Where the text of a document is on its laid out pages, and back: what someone
// presses, where the cursor stands and what a selection covers. A place is the name
// of a text and how far into it.

export type Place = { src: string; at: number };
export type Spot = { page: number; x: number; y: number };
export type PlaceBox = Spot & { w: number; h: number };
type Named<Item> = Item & { src: string };
type Found = { page: number; item: Named<TextItem> };

const ASCENT = 0.92;
const DESCENT = 0.28;
const top = (item: TextItem) => item.y - item.size * ASCENT;
const height = (item: TextItem) => item.size * (ASCENT + DESCENT);
const isNamed = (item: Layout["pages"][number]["items"][number]): item is Named<TextItem> => item.kind === "text" && item.src !== undefined;

const texts = (layout: Layout, src?: string): Found[] =>
  layout.pages.flatMap((page, index) => page.items.flatMap((item) => (isNamed(item) && (src === undefined || item.src === src) ? [{ page: index, item }] : [])));

const startOf = (item: TextItem) => item.at ?? 0;
const endOf = (item: TextItem) => startOf(item) + (item.chars ?? item.text.length);
// How far right a place of a text's piece is. A field's value has no places inside it.
function across(item: TextItem, at: number, metrics: Metrics) {
  if (at <= startOf(item)) return item.x;
  if (at >= endOf(item) || item.field) return item.x + item.width;
  const whole = metrics.width(item.text, item.face, item.size);
  return item.x + metrics.width(item.text.slice(0, at - startOf(item)), item.face, item.size) * (whole ? item.width / whole : 1);
}
function placeAt(item: TextItem, x: number, metrics: Metrics) {
  if (item.field) return x < item.x + item.width / 2 ? startOf(item) : endOf(item);
  let at = startOf(item);
  while (at < endOf(item) && (across(item, at, metrics) + across(item, at + 1, metrics)) / 2 < x) at += 1;
  return at;
}

const away = (value: number, from: number, to: number) => (value < from ? from - value : value > to ? value - to : 0);

// The place nearest to a point of a page. `within`: only in the texts it says.
export function placeNear(layout: Layout, metrics: Metrics, { page, x, y }: Spot, within: (src: string) => boolean = () => true): Place | null {
  let best: { item: Named<TextItem>; far: number } | null = null;
  for (const found of texts(layout)) {
    if (found.page !== page || !within(found.item.src)) continue;
    const { item } = found;
    // The line first, then the nearest word on it.
    const far = away(y, top(item), top(item) + height(item)) * 1000 + away(x, item.x, item.x + item.width);
    if (!best || far < best.far) best = { item, far };
  }
  return best && { src: best.item.src, at: placeAt(best.item, x, metrics) };
}

// The picture or divider at a point, or beside it.
export function objectAt(layout: Layout, { page, x, y }: Spot): Place | null {
  const near = 5;
  const found = layout.pages[page]?.items.find((item): item is Named<ImageItem> | Named<LineItem> =>
    (item.kind === "image" && item.src !== undefined && !away(x, item.x, item.x + item.w) && !away(y, item.y, item.y + item.h))
    || (item.kind === "line" && item.src !== undefined && !away(x, item.x1, item.x2) && away(y, item.y1, item.y2) <= near));
  return found ? { src: found.src, at: found.at ?? 0 } : null;
}
// Where a picture or a divider is.
export function objectBox(layout: Layout, { src, at }: Place): PlaceBox | null {
  for (const [page, { items }] of layout.pages.entries())
    for (const item of items) {
      if ((item.kind !== "image" && item.kind !== "line") || item.src !== src || (item.at ?? 0) !== at) continue;
      return item.kind === "image" ? { page, x: item.x, y: item.y, w: item.w, h: item.h } : { page, x: item.x1, y: item.y1 - 3, w: item.x2 - item.x1, h: 6 };
    }
  return null;
}

// Where the cursor stands at a place of a text: beside its words, or after the
// spaces that end a line, which take no room on the page.
export function cursorAt(layout: Layout, metrics: Metrics, { src, at }: Place): PlaceBox | null {
  const all = texts(layout, src);
  const has = all.filter(({ item }) => startOf(item) <= at && at <= endOf(item));
  // At the end of one line and the start of the next, the next.
  const on = has.find(({ item }) => at < endOf(item)) ?? has.at(-1);
  if (on) return { page: on.page, x: across(on.item, at, metrics), y: top(on.item), w: 0, h: height(on.item) };
  const before = all.filter(({ item }) => endOf(item) < at).sort((a, b) => endOf(a.item) - endOf(b.item)).at(-1);
  if (before) {
    const { item, page } = before;
    return { page, x: item.x + item.width + Math.min(3, at - endOf(item)) * metrics.width(" ", item.face, item.size), y: top(item), w: 0, h: height(item) };
  }
  const first = all[0];
  return first ? { page: first.page, x: first.item.x, y: top(first.item), w: 0, h: height(first.item) } : null;
}

// What a selection covers.
export const selectionBoxes = (layout: Layout, metrics: Metrics, src: string, from: number, to: number): PlaceBox[] =>
  texts(layout, src).flatMap(({ page, item }) => {
    if (endOf(item) <= from || startOf(item) >= to) return [];
    const x = item.field ? item.x : across(item, Math.max(from, startOf(item)), metrics);
    const right = item.field ? item.x + item.width : across(item, Math.min(to, endOf(item)), metrics);
    return [{ page, x, y: top(item), w: right - x, h: height(item) }];
  });
export const lineBoxes = (layout: Layout, keys: ReadonlySet<string>): PlaceBox[] =>
  texts(layout).filter(({ item }) => keys.has(item.src) && item.text).map(({ page, item }) => ({ page, x: item.x, y: top(item), w: item.width, h: height(item) }));

// Every line in reading order, once.
export const linesInOrder = (layout: Layout): string[] => [...new Set(texts(layout).filter(({ item }) => item.text.trim()).map(({ item }) => item.src))];
// The words of a line.
export const wordsOfLine = (layout: Layout, key: string) => texts(layout, key).map(({ item }) => item.text).join("").trim();

type Row = { page: number; y: number; from: number; to: number; items: Found[] };
// The pieces on one line of the page with a piece: next to each other, at one height.
function rowOf(all: readonly Found[], one: Found): Row {
  const level = all.filter(({ page, item }) => page === one.page && Math.abs(item.y - one.item.y) < 0.6).sort((a, b) => a.item.x - b.item.x);
  const at = level.indexOf(one);
  let [from, to] = [at, at];
  // Two columns, or two cells, are further apart than words.
  while (from > 0 && level[from].item.x - (level[from - 1].item.x + level[from - 1].item.width) < 7) from -= 1;
  while (to < level.length - 1 && level[to + 1].item.x - (level[to].item.x + level[to].item.width) < 7) to += 1;
  const items = level.slice(from, to + 1);
  return { page: one.page, y: one.item.y, from: items[0].item.x, to: items.at(-1)!.item.x + items.at(-1)!.item.width, items };
}
const rowAt = (layout: Layout, metrics: Metrics, place: Place): { row: Row; x: number } | null => {
  const all = texts(layout, place.src);
  const cursor = cursorAt(layout, metrics, place);
  if (!cursor) return null;
  const one = all.filter(({ page, item }) => page === cursor.page && Math.abs(top(item) - cursor.y) < 0.6)
    .sort((a, b) => away(cursor.x, a.item.x, a.item.x + a.item.width) - away(cursor.x, b.item.x, b.item.x + b.item.width))[0];
  return one ? { row: rowOf(all, one), x: cursor.x } : null;
};

// The place a line up or down, as far right as `x` (where the cursor was) or as this one.
export function placeBeside(layout: Layout, metrics: Metrics, place: Place, by: -1 | 1, x?: number): Place | null {
  const here = rowAt(layout, metrics, place);
  if (!here) return null;
  const PAGE = 10_000;
  const far = x ?? here.x;
  let best: { found: Found; score: number } | null = null;
  for (const found of texts(layout, place.src)) {
    const down = ((found.page - here.row.page) * PAGE + found.item.y - here.row.y) * by;
    if (down <= 0.6) continue;
    const { from, to } = rowOf(texts(layout, place.src), found);
    // Under this line first, not in the next column.
    const score = down * 1000 + (from <= here.row.to + 4 && to >= here.row.from - 4 ? 0 : PAGE * PAGE) + away(far, found.item.x, found.item.x + found.item.width);
    if (!best || score < best.score) best = { found, score };
  }
  return best && { src: place.src, at: placeAt(best.found.item, far, metrics) };
}
// The start or the end of the line on the page.
export function lineEdge(layout: Layout, metrics: Metrics, place: Place, edge: "start" | "end"): Place | null {
  const items = rowAt(layout, metrics, place)?.row.items;
  if (!items) return null;
  return { src: place.src, at: edge === "start" ? startOf(items[0].item) : endOf(items.at(-1)!.item) };
}

import type { BoxGridV4, LayoutBlockV4 as LayoutBlock, LayoutBox, LayoutDocV1, LayoutDocV2, LayoutDocV3, LayoutDocV4 } from "./layout";
import { apportion, clampRowV5 as clampRow, MAX_GRID_ROWS, SHARE_TOTAL, MIN_ROW_V5 as MIN_ROW, MAX_ROW_V5 as MAX_ROW, withMinimum } from "./grid-tracks";

// Saved layouts before version 5, read only: the version 1 to 4
// page grid (one set of columns for every row, merged rectangular regions that
// may span rows) and its conversions. shared/page-grid.ts turns a version 4
// grid into version 5 (convertV4); nothing here edits a grid any more.
//
// Only type imports from ./layout, which imports page-grid.ts.

const V1_COLUMNS = 12;

export type Rect = { x: number; y: number; w: number; h: number };
export type PageGridSpecV4 = { cols: number[]; rows: number[]; regions: Rect[] };
type GridItem = Rect & { id: string; kind: string; hidden?: boolean; deleted?: unknown; removed?: true };

// ---- Rectangles ---------------------------------------------------------------

export const rectOf = ({ x, y, w, h }: Rect): Rect => ({ x, y, w, h });
export const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
export const containsCell = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const within = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const insideGrid = (grid: PageGridSpecV4, r: Rect) =>
  r.x >= 0 && r.y >= 0 && r.w >= 1 && r.h >= 1 && r.x + r.w <= grid.cols.length && r.y + r.h <= grid.rows.length;

// ---- Blocks -------------------------------------------------------------------

const gone = (block: GridItem) => Boolean(block.deleted || block.removed);
// Shown on the grid: not deleted, removed or hidden. Hidden and deleted blocks
// keep their last placement only as a restore hint.
const blockShown = (block: GridItem) => !gone(block) && !(block.kind === "builtin" && block.hidden);
const place = <B extends GridItem>(block: B, r: Rect): B => ({ ...block, ...rectOf(r) });

// ---- Slots: cells and merged regions ----------------------------------------------

// The slot holding cell (x, y): its merged region, or the cell itself.
export function slotAt(grid: PageGridSpecV4, x: number, y: number): Rect {
  return grid.regions.find((region) => containsCell(region, x, y)) ?? { x, y, w: 1, h: 1 };
}
// Whether a rectangle is exactly one slot: a merged region, or a cell outside every region.
export function isSlot(grid: PageGridSpecV4, r: Rect) {
  if (!insideGrid(grid, r)) return false;
  if (grid.regions.some((region) => sameRect(region, r))) return true;
  return r.w === 1 && r.h === 1 && !grid.regions.some((region) => containsCell(region, r.x, r.y));
}
// Every slot, top to bottom then left to right.
export function allSlots(grid: PageGridSpecV4): Rect[] {
  const result: Rect[] = [];
  for (let y = 0; y < grid.rows.length; y++)
    for (let x = 0; x < grid.cols.length; x++) {
      const slot = slotAt(grid, x, y);
      if (slot.x === x && slot.y === y) result.push(rectOf(slot));
    }
  return result;
}

// Saved v1 (12 columns of 24px rows) to v2: column edges at the shown blocks'
// left and right edges, row edges at their tops and bottoms; each block fills
// the cell or region covering its old rectangle, gaps become empty cells. A
// block overlapping an earlier one moves into a new row at the bottom.
// Deterministic. Rows come out as shares (version 2); convertV2 makes them
// heights.
export function convertV1(doc: LayoutDocV1): LayoutDocV2 {
  const shown = doc.blocks.filter(blockShown);
  const rects = new Map<string, Rect>();
  const deferred: LayoutBlock[] = [];
  for (const block of shown) {
    if ([...rects.values()].some((r) => intersects(r, block))) deferred.push(block);
    else rects.set(block.id, rectOf(block));
  }
  let bottom = Math.max(0, ...[...rects.values()].map((r) => r.y + r.h));
  for (const block of deferred) {
    rects.set(block.id, { x: block.x, y: bottom, w: block.w, h: block.h });
    bottom += block.h;
  }
  const placed = [...rects.values()];
  const colEdges = [...new Set([0, V1_COLUMNS, ...placed.flatMap((r) => [r.x, r.x + r.w])])].sort((a, b) => a - b);
  let rowEdges = [...new Set([0, ...placed.flatMap((r) => [r.y, r.y + r.h])])].sort((a, b) => a - b);
  if (rowEdges.length === 1) rowEdges = [0, 1];
  // At most 40 rows: drop interior edges where no block starts (a block ending
  // there just reaches the next edge), from the bottom up.
  const starts = new Set(placed.map((r) => r.y));
  for (let k = rowEdges.length - 2; rowEdges.length - 1 > MAX_GRID_ROWS && k > 0; k--)
    if (!starts.has(rowEdges[k])) rowEdges.splice(k, 1);
  const diffs = (edges: number[]) => edges.slice(1).map((edge, k) => edge - edges[k]);
  const floorIndex = (edges: number[], value: number) => Math.max(0, edges.filter((edge) => edge <= value).length - 1);
  const ceilIndex = (edges: number[], value: number) => {
    const found = edges.findIndex((edge) => edge >= value);
    return found === -1 ? edges.length - 1 : found;
  };
  const toTracks = (r: Rect): Rect => {
    const x = Math.min(floorIndex(colEdges, r.x), colEdges.length - 2);
    const y = Math.min(floorIndex(rowEdges, r.y), rowEdges.length - 2);
    return { x, y, w: Math.max(1, ceilIndex(colEdges, r.x + r.w) - x), h: Math.max(1, ceilIndex(rowEdges, r.y + r.h) - y) };
  };
  const regions: Rect[] = [];
  const blocks = doc.blocks.map((block): LayoutBlock => {
    const kept = { ...block };
    delete kept.fit;
    if (block.removed) return { ...kept, x: 0, y: 0, w: 1, h: 1 };
    const r = rects.get(block.id);
    const tracks = toTracks(r ?? block);
    if (r && tracks.w * tracks.h > 1) regions.push(tracks);
    return place(kept, tracks);
  });
  return {
    version: 2,
    grid: {
      cols: withMinimum(apportion(diffs(colEdges), SHARE_TOTAL)),
      rows: withMinimum(apportion(diffs(rowEdges), SHARE_TOTAL)),
      regions,
    },
    blocks,
    tables: doc.tables,
    fieldBoxes: doc.fieldBoxes,
    ...(doc.headers && { headers: doc.headers }),
  };
}

// Saved version 2 (rows as shares adding up to 100%; card boxes on rows of 28px
// with 8px gaps) to version 3: a row share s becomes s% of the screen
// height, kept between 5% and 200%, which is today's look on a typical screen;
// card boxes keep their pixel place and height, now counted in pixels.
export const BOX_ROW_PX = 28;
export const BOX_GAP_PX = 8;
export const boxRowsToPx = <B extends { y: number; h: number }>(box: B): B => ({
  ...box,
  y: box.y * (BOX_ROW_PX + BOX_GAP_PX),
  h: box.h * BOX_ROW_PX + (box.h - 1) * BOX_GAP_PX,
});
const boxesToPx = (boxes: LayoutBox[]) => boxes.map(boxRowsToPx);
const blockBoxesToPx = (block: LayoutBlock): LayoutBlock => {
  if (block.kind === "card" && block.card.display.type === "boxes")
    return { ...block, card: { ...block.card, display: { type: "boxes", boxes: boxesToPx(block.card.display.boxes) } } };
  if (block.kind === "builtin" && block.data?.display.type === "boxes")
    return { ...block, data: { ...block.data, display: { type: "boxes", boxes: boxesToPx(block.data.display.boxes) } } };
  return block;
};
export function convertV2(doc: LayoutDocV2): LayoutDocV3 {
  return {
    ...doc,
    version: 3,
    grid: { ...doc.grid, rows: doc.grid.rows.map((share) => Math.min(MAX_ROW, Math.max(MIN_ROW, share))) },
    blocks: doc.blocks.map(blockBoxesToPx),
    fieldBoxes: Object.fromEntries(Object.entries(doc.fieldBoxes).map(([key, value]) => [key, { ...value, boxes: boxesToPx(value.boxes) }])),
  };
}

// ---- Card grids -----------------------------------------------------------

// A card's boxes sit on their own grid with the page grid's rules: columns as
// shares of the card's width, each row a percentage of the screen height that
// grows to fit its boxes, merged areas, one box per cell or
// merged area. The page grid's operations work on it as { grid, blocks }.

// A new card row: 6% of the screen height (about one field box); rows grow to
// fit their boxes anyway.
export const BOX_ROW = 600;
// The screen height a version 3 card's pixel rows are measured against when
// they convert (a typical laptop screen less the app header).
export const CONVERT_SCREEN_PX = 800;
// Version 3 box edges closer than this many pixels are one grid line.
const SNAP_PX = 12;
const V3_BOX_COLUMNS = 12;

// Version 3 boxes (12 columns, pixel tops and heights) on a card grid, keeping
// their arrangement: column lines at the boxes' left and right
// edges, row lines at their tops and bottoms (lines closer than 12px are one),
// each box in the cell or merged area covering its old rectangle, gaps as empty
// cells. A box that would share cells with an earlier one in reading order
// goes into a new row at the bottom, so every box stays and none overlap. Row
// heights are their pixels' share of an 800px screen, kept between 5% and
// 200%. Deleted boxes keep a place only as a restore hint.
export function convertBoxes(boxes: LayoutBox[]): BoxGridV4 {
  const shown = boxes.filter((box) => !gone(box)).sort((a, b) => a.y - b.y || a.x - b.x);
  if (!shown.length)
    return { grid: { cols: [SHARE_TOTAL], rows: [BOX_ROW], regions: [] }, boxes: boxes.map((box) => ({ ...box, x: 0, y: 0, w: 1, h: 1 })) };
  const clampX = (box: LayoutBox) => {
    const x = Math.min(Math.max(0, box.x), V3_BOX_COLUMNS - 1);
    return { x, w: Math.max(1, Math.min(V3_BOX_COLUMNS - x, box.w)) };
  };
  const colEdges = [...new Set([0, V3_BOX_COLUMNS, ...shown.flatMap((box) => { const c = clampX(box); return [c.x, c.x + c.w]; })])].sort((a, b) => a - b);
  const raw = [...new Set([0, ...shown.flatMap((box) => [box.y, box.y + box.h])])].sort((a, b) => a - b);
  const rowEdges: number[] = [];
  for (const edge of raw) if (!rowEdges.length || edge - rowEdges[rowEdges.length - 1] >= SNAP_PX) rowEdges.push(edge);
  if (rowEdges.length === 1) rowEdges.push(rowEdges[0] + BOX_ROW);
  const nearest = (edges: number[], value: number) =>
    edges.reduce((best, edge, index) => (Math.abs(edge - value) < Math.abs(edges[best] - value) ? index : best), 0);
  const cols = colEdges.slice(1).map((edge, k) => edge - colEdges[k]);
  const heights = rowEdges.slice(1).map((edge, k) => edge - rowEdges[k]);
  const toTracks = (box: LayoutBox): Rect => {
    const c = clampX(box);
    const x = colEdges.indexOf(c.x);
    const y = Math.min(nearest(rowEdges, box.y), heights.length - 1);
    const bottom = Math.max(y + 1, Math.min(nearest(rowEdges, box.y + box.h), heights.length));
    return { x, y, w: colEdges.indexOf(c.x + c.w) - x, h: bottom - y };
  };
  const placed = new Map<string, Rect>();
  for (const box of shown) {
    let r = toTracks(box);
    if ([...placed.values()].some((other) => intersects(other, r))) {
      r = { x: r.x, y: heights.length, w: r.w, h: 1 };
      heights.push(box.h);
    }
    placed.set(box.id, r);
  }
  // At most 40 rows: the extra boxes share the last row's cells, in order.
  const rows = heights.slice(0, MAX_GRID_ROWS).map((px) => clampRow((px * SHARE_TOTAL) / CONVERT_SCREEN_PX));
  const grid: PageGridSpecV4 = { cols: withMinimum(apportion(cols, SHARE_TOTAL)), rows, regions: [] };
  for (const [id, r] of placed) {
    if (r.y + r.h <= rows.length) continue;
    const free = allSlots(grid).find((slot) => ![...placed.values()].some((other) => other !== r && intersects(other, slot)));
    placed.set(id, free ?? { x: 0, y: rows.length - 1, w: 1, h: 1 });
  }
  grid.regions = [...placed.values()].filter((r) => r.w * r.h > 1);
  return {
    grid,
    boxes: boxes.map((box) => {
      const r = placed.get(box.id);
      if (r) return { ...box, ...r };
      if (box.removed) return { ...box, x: 0, y: 0, w: 1, h: 1 };
      const hint = toTracks(box);
      return { ...box, ...rectOf({ ...hint, y: Math.min(hint.y, rows.length - 1), h: 1, w: Math.min(hint.w, grid.cols.length - hint.x) }) };
    }),
  };
}

// A card's boxes on their grid: as saved (version 4), or converted from
// version 3 pixel boxes.
export const boxGridOfV4 = (container: { grid?: BoxGridV4["grid"]; boxes: LayoutBox[] }): BoxGridV4 =>
  container.grid ? { grid: container.grid, boxes: container.boxes } : convertBoxes(container.boxes);
type BoxesDisplay = Extract<NonNullable<Extract<LayoutBlock, { kind: "builtin" }>["data"]>["display"], { type: "boxes" }>;
const gridded = (display: BoxesDisplay): BoxesDisplay => ({ type: "boxes", ...boxGridOfV4(display) });

const blockBoxGridV4s = (block: LayoutBlock): LayoutBlock => {
  if (block.kind === "card" && block.card.display.type === "boxes")
    return { ...block, card: { ...block.card, display: gridded(block.card.display) } };
  if (block.kind === "builtin" && block.data?.display.type === "boxes")
    return { ...block, data: { ...block.data, display: gridded(block.data.display) } };
  return block;
};
// Every card's boxes on a grid: version 3 to version 4. Idempotent.
export function withBoxGrids(doc: LayoutDocV4 | LayoutDocV3): LayoutDocV4 {
  const displays = doc.blocks.flatMap((block) =>
    block.kind === "card" ? [block.card.display] : block.kind === "builtin" && block.data ? [block.data.display] : []);
  const gridded = [...displays, ...Object.values(doc.fieldBoxes)].every((container) => !("boxes" in container) || container.grid);
  if (doc.version === 4 && gridded) return doc;
  return {
    ...doc,
    version: 4,
    blocks: doc.blocks.map(blockBoxGridV4s),
    fieldBoxes: Object.fromEntries(Object.entries(doc.fieldBoxes).map(([key, value]) => [key, boxGridOfV4(value)])),
  };
}

// Any saved version before 5 as version 4. Idempotent.
export const asV4 = (doc: LayoutDocV4 | LayoutDocV3 | LayoutDocV2 | LayoutDocV1): LayoutDocV4 =>
  withBoxGrids(doc.version === 4 || doc.version === 3 ? doc : convertV2(doc.version === 2 ? doc : convertV1(doc)));

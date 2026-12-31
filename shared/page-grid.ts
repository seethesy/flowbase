import type { BoxGrid, BoxGridV4, LayoutBlock, LayoutBox, LayoutDoc, LayoutDocV4, LayoutDocV5, LayoutDocV6, LayoutDocV7, StoredLayoutDoc } from "./layout";
import {
  apportion,
  clampRow,
  clampRowV5,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  MAX_ROW,
  MIN_ROW,
  MIN_SHARE,
  NEW_ROW,
  REFERENCE_SCREEN_PX,
  rowPx,
  SHARE_TOTAL,
  sum,
  withMinimum,
} from "./grid-tracks";
import { asV4, BOX_ROW, boxGridOfV4, type PageGridSpecV4, type Rect } from "./page-grid-v4";
import { organizeV6 } from "./organizers";

export * from "./grid-tracks";
export { BOX_ROW, BOX_GAP_PX, BOX_ROW_PX, boxRowsToPx, CONVERT_SCREEN_PX, convertBoxes, convertV1, convertV2 } from "./page-grid-v4";
export type { PageGridSpecV4, Rect } from "./page-grid-v4";

// The page grid, version 5 ("Workspace Builder"; version 6 changes
// only row heights). A page is a stack of rows. Each row is its own
// minimum height in px (40 to 2000, no total, so changing one row never
// resizes another; it still grows to fit its content), and has its own columns: shares of the content width in basis points
// (1% = 100) totalling exactly 10000. Cells next to each other in a row can be
// merged; a cell (or merged area) can instead be split into a stack of
// sub-rows, each with its own height and its own columns like a row, which
// lets one tall element sit beside two short ones. Merging across rows is
// gone: a version 4 region spanning rows converts into stacks (convertV4).
//
// One element sits in each cell or merged area; empty cells keep their space.
// An element's place is its line (row `y`, or sub-row `sub` of the stack at
// column `at` of row y) and its columns in that line (`x`, `w`); `h` is
// always 1. Card grids (field boxes inside a field card or a Boxes
// card) use the same model and the same operations, as { grid, blocks }.
//
// Pure functions only. Only type imports from ./layout, which imports this
// file's functions. What only the editors need (slots, names, edits) is in
// ./page-grid-edit.

export type Span = { x: number; w: number };
// A row or a stack's sub-row: its height, its columns, its merged cells.
export type GridLine = { height: number; cols: number[]; merges: Span[] };
// A cell or merged area of a row split into sub-rows.
export type GridStack = Span & { rows: GridLine[] };
// A cell (or merged area) of a row merged down into the rows below:
// its columns in that row, and how many rows it spans (2 or more, its own
// included). Each row it covers has a cell or merged area with exactly the
// same left and right edges there, which it hides.
export type Down = Span & { h: number };
// `fixed`: the row is exactly its height instead of at least that tall, and
// what doesn't fit scrolls inside its cells. Set when an Admin makes a row of
// a page shorter than its content (page-grid-edit.ts); a row that holds a
// stack always grows (rowFixed).
export type GridRow = GridLine & { stacks: GridStack[]; downs?: Down[]; fixed?: true };
export type PageGridSpec = { rows: GridRow[] };
// A line: row y, or sub-row `sub` of the stack at column `at` of row y.
export type LineRef = { y: number; at?: number; sub?: number };
// A cell or merged area: its line and its columns there.
export type Slot = LineRef & Span;
// One cell, by its line and column.
export type CellRef = LineRef & { x: number };
export type Refusal = { ok: false; reason: string; highlight?: Slot[]; needsPlace?: boolean };
export type Move = { id: string; from: Slot | null; to: Slot };
export type Outcome = { message: string; moves: Move[]; highlight: Slot[] };
// Anything placed on a grid: page blocks, and boxes on a card's grid.
export type GridItem = Rect & {
  id: string;
  kind: string;
  at?: number;
  sub?: number;
  hidden?: boolean;
  deleted?: unknown;
  removed?: true;
  locked?: boolean;
  fill?: boolean;
  // Read from older documents only: a place of its own inside the cell, `z`
  // its order among the cell's pieces. Every read snaps it to the grid
  // (snapPieces), so no current document has one.
  free?: { x: number; y: number; w: number; h: number; z: number };
};
export type GridDoc<I extends GridItem = GridItem> = { grid: PageGridSpec; blocks: I[] };
export type GridResult<D = LayoutDoc> = { ok: true; doc: D; outcome: Outcome } | Refusal;
// A block's name in outcome messages.
export type Names = (id: string) => string;
export type Target = CellRef | "bottom";

// ---- Lines and slots ---------------------------------------------------------------

export const newLine = (cols: number[] = [SHARE_TOTAL], height = NEW_ROW): GridLine => ({ height, cols: [...cols], merges: [] });
export const newRow = (cols: number[] = [SHARE_TOTAL], height = NEW_ROW): GridRow => ({ ...newLine(cols, height), stacks: [] });
export const inStack = (ref: LineRef) => ref.at !== undefined && ref.sub !== undefined;
// A line reference with nothing else in it.
export const lineOf = (ref: LineRef): LineRef => (inStack(ref) ? { y: ref.y, at: ref.at, sub: ref.sub } : { y: ref.y });
export const sameLine = (a: LineRef, b: LineRef) =>
  a.y === b.y && (inStack(a) ? inStack(b) && a.at === b.at && a.sub === b.sub : !inStack(b));
export const slotOf = (item: LineRef & Span): Slot => ({ ...lineOf(item), x: item.x, w: item.w });
export const sameSlot = (a: Slot, b: Slot) => sameLine(a, b) && a.x === b.x && a.w === b.w;
export const lineKey = (ref: LineRef) => (inStack(ref) ? `${ref.y}.${ref.at}.${ref.sub}` : `${ref.y}`);
export const slotKey = (slot: Slot) => `${lineKey(slot)}:${slot.x}`;
export const overlaps = (a: Span, b: Span) => a.x < b.x + b.w && b.x < a.x + a.w;
export const covers = (span: Span, x: number) => x >= span.x && x < span.x + span.w;

export function stackAt(grid: PageGridSpec, y: number, at: number): GridStack | undefined {
  return grid.rows[y]?.stacks.find((stack) => stack.x === at);
}
// A line, or undefined when the reference names none.
export function getLine(grid: PageGridSpec, ref: LineRef): GridLine | undefined {
  if (!inStack(ref)) return grid.rows[ref.y];
  return stackAt(grid, ref.y, ref.at!)?.rows[ref.sub!];
}
// Whether a line keeps exactly its height: a row marked `fixed` that holds no
// stack. Every other line's height is a minimum.
export const rowFixed = (row: GridRow | undefined) => Boolean(row?.fixed) && !row!.stacks.length;
export const lineFixed = (grid: PageGridSpec, ref: LineRef) => !inStack(ref) && rowFixed(grid.rows[ref.y]);
// The slot holding a cell; undefined outside the grid or on a stack's
// host cell (its sub-rows hold the slots).
export function slotAt(grid: PageGridSpec, cell: CellRef): Slot | undefined {
  const line = getLine(grid, cell);
  if (!line || cell.x < 0 || cell.x >= line.cols.length) return undefined;
  if (!inStack(cell) && grid.rows[cell.y].stacks.some((stack) => covers(stack, cell.x))) return undefined;
  // A cell a merged-down cell above covers is part of that cell.
  if (!inStack(cell) && coveredSpans(grid, cell.y).some((span) => covers(span, cell.x))) return undefined;
  const merge = line.merges.find((m) => covers(m, cell.x));
  return { ...lineOf(cell), x: merge?.x ?? cell.x, w: merge?.w ?? 1 };
}
// ---- Merging down across rows -----------------------------------------

// A span's left and right edges in shares of the width.
export const spanEdges = (cols: number[], span: Span): [number, number] => {
  const left = sum(cols.slice(0, span.x));
  return [left, left + sum(cols.slice(span.x, span.x + span.w))];
};
// The cell or merged area of a row (not a stack) whose edges are exactly these, if any.
export function spanWithEdges(row: GridRow, edges: [number, number]): Span | undefined {
  for (let x = 0, left = 0; x < row.cols.length; ) {
    const merge = row.merges.find((m) => covers(m, x));
    const span = merge ?? { x, w: 1 };
    const width = sum(row.cols.slice(span.x, span.x + span.w));
    if (left === edges[0] && left + width === edges[1])
      return row.stacks.some((stack) => overlaps(stack, span)) ? undefined : { x: span.x, w: span.w };
    if (left > edges[0]) return undefined;
    left += width;
    x = span.x + span.w;
  }
  return undefined;
}
// The merged-down cells covering a row (each from a row above), as spans of
// that row's own columns.
export function coveredSpans(grid: PageGridSpec, y: number): Span[] {
  const result: Span[] = [];
  for (let top = Math.max(0, y - MAX_GRID_ROWS); top < y; top++) {
    const row = grid.rows[top];
    for (const down of row?.downs ?? []) {
      if (top + down.h <= y) continue;
      const span = spanWithEdges(grid.rows[y], spanEdges(row.cols, down));
      if (span) result.push(span);
    }
  }
  return result;
}
// The merged-down cell a slot is the top of, if any.
export const downAt = (grid: PageGridSpec, slot: Slot): Down | undefined =>
  inStack(slot) ? undefined : grid.rows[slot.y]?.downs?.find((down) => down.x === slot.x && down.w === slot.w);
// How many rows a slot spans: 1, or its merged-down cell's rows.
export const slotRows = (grid: PageGridSpec, slot: Slot) => downAt(grid, slot)?.h ?? 1;
// Every merged-down cell kept only as far as the rows below still line up with
// it (a column change or a new row inside it ends it there); one spanning a
// single row is no longer merged. Rows that no longer have any lose the key,
// so a grid without merged-down cells is stored exactly as before.
export function fixDowns(grid: PageGridSpec): PageGridSpec {
  if (!grid.rows.some((row) => row.downs)) return grid;
  const taken = new Map<number, Span[]>();
  const rows = grid.rows.map((row, y) => {
    if (!row.downs) return row;
    const kept: Down[] = [];
    for (const down of row.downs) {
      const top = slotAt({ rows: grid.rows.map((r) => ({ ...r, downs: undefined })) }, { y, x: down.x });
      if (!top || top.x !== down.x || top.w !== down.w || (taken.get(y) ?? []).some((span) => overlaps(span, down))) continue;
      const edges = spanEdges(row.cols, down);
      let h = 1;
      const below: [number, Span][] = [];
      while (h < down.h && y + h < grid.rows.length) {
        const span = spanWithEdges(grid.rows[y + h], edges);
        if (!span || (taken.get(y + h) ?? []).some((other) => overlaps(other, span))) break;
        below.push([y + h, span]);
        h++;
      }
      if (h < 2) continue;
      for (const [k, span] of below) taken.set(k, [...(taken.get(k) ?? []), span]);
      kept.push({ x: down.x, w: down.w, h });
    }
    const next = { ...row };
    if (kept.length) next.downs = kept;
    else delete next.downs;
    return next;
  });
  return { rows };
}

// Reading order for anything placed on a grid (render order, tab order).
export const slotOrder = (a: Slot, b: Slot) =>
  a.y - b.y || (a.at ?? a.x) - (b.at ?? b.x) || (a.sub ?? -1) - (b.sub ?? -1) || a.x - b.x;

// ---- Names, for messages, labels and the breadcrumb -------------------------------

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---- Blocks -------------------------------------------------------------------

const gone = (block: GridItem) => Boolean(block.deleted || block.removed);
// Shown on the grid: not deleted, removed or hidden. Hidden and deleted blocks
// keep their last placement only as a restore hint.
export const blockShown = (block: GridItem) => !gone(block) && !(block.kind === "builtin" && block.hidden);
// A page's cards are its own and the Admin's organizers; a loose Divider is none.
export const isPageCard = (block: LayoutBlock) => !(block.kind === "text" && block.variant === "divider");
// The layout hides or deleted every card, though the code has something to show
// here (`rendered`, the built-ins it drew this time). A shown card the code
// didn't draw (still loading, another tab), or the viewer may not see, is no
// layout fault, so such a page isn't one with every card hidden.
export const allCardsHidden = (blocks: readonly LayoutBlock[], rendered: { has: (id: string) => boolean }) =>
  !blocks.some((block) => isPageCard(block) && blockShown(block)) && blocks.some((block) => block.kind === "builtin" && rendered.has(block.id));

// ---- Validation (schema and server) ---------------------------------------------

export type GridProblem = { path: string; message: string };

function lineProblems(line: GridLine, path: string, name: string, problems: GridProblem[]) {
  if (!Number.isInteger(line.height) || line.height < MIN_ROW)
    problems.push({ path: `${path}.height`, message: `${capital(name)} is under ${MIN_ROW} px tall.` });
  else if (line.height > MAX_ROW)
    problems.push({ path: `${path}.height`, message: `${capital(name)} is over ${MAX_ROW} px tall.` });
  if (line.cols.length < 1 || line.cols.length > MAX_GRID_COLUMNS)
    problems.push({ path: `${path}.cols`, message: `A row has 1 to ${MAX_GRID_COLUMNS} columns.` });
  line.cols.forEach((share, index) => {
    if (!Number.isInteger(share) || share < MIN_SHARE)
      problems.push({ path: `${path}.cols.${index}`, message: `Column ${index + 1} of ${name} is under 1%.` });
  });
  if (sum(line.cols) !== SHARE_TOTAL) problems.push({ path: `${path}.cols`, message: `The columns of ${name} must total 100%.` });
  line.merges.forEach((merge, index) => {
    const at = `${path}.merges.${index}`;
    if (merge.x < 0 || merge.w < 2 || merge.x + merge.w > line.cols.length)
      problems.push({ path: at, message: `A merged area in ${name} spans two or more of its columns.` });
    if (line.merges.some((other, k) => k < index && overlaps(other, merge)))
      problems.push({ path: at, message: `Merged areas in ${name} can't overlap.` });
  });
}

export function gridProblems(doc: GridDoc): GridProblem[] {
  const problems: GridProblem[] = [];
  const { rows } = doc.grid;
  if (rows.length < 1 || rows.length > MAX_GRID_ROWS)
    problems.push({ path: "grid.rows", message: `A grid has 1 to ${MAX_GRID_ROWS} rows.` });
  rows.forEach((row, y) => {
    const path = `grid.rows.${y}`;
    lineProblems(row, path, `row ${y + 1}`, problems);
    row.stacks.forEach((stack, index) => {
      const at = `${path}.stacks.${index}`;
      const host = slotAt({ rows: [{ ...row, stacks: [] }] }, { y: 0, x: stack.x });
      if (!host || host.x !== stack.x || host.w !== stack.w)
        problems.push({ path: at, message: `A stack in row ${y + 1} fills exactly one cell or merged area.` });
      if (row.stacks.some((other, k) => k < index && overlaps(other, stack)))
        problems.push({ path: at, message: `Stacks in row ${y + 1} can't overlap.` });
      if (stack.rows.length < 2 || stack.rows.length > MAX_GRID_ROWS)
        problems.push({ path: `${at}.rows`, message: `A stack has 2 to ${MAX_GRID_ROWS} rows.` });
      stack.rows.forEach((line, sub) => lineProblems(line, `${at}.rows.${sub}`, `stack row ${sub + 1} in row ${y + 1}`, problems));
    });
  });
  // merged-down cells line up with the rows they cover and don't overlap.
  const fixed = fixDowns(doc.grid);
  rows.forEach((row, y) => {
    (row.downs ?? []).forEach((down, index) => {
      const kept = fixed.rows[y].downs?.find((each) => each.x === down.x && each.w === down.w);
      if (!kept || kept.h !== down.h)
        problems.push({ path: `grid.rows.${y}.downs.${index}`, message: `A cell of row ${y + 1} merged down must line up with the ${down.h - 1 === 1 ? "row" : "rows"} below it.` });
    });
  });
  const taken = new Map<string, string>();
  doc.blocks.forEach((block, index) => {
    if (!blockShown(block)) return;
    const path = `blocks.${index}`;
    if ((block.at === undefined) !== (block.sub === undefined)) {
      problems.push({ path, message: `"${block.id}" names a stack but not its row.` });
      return;
    }
    const line = getLine(doc.grid, block);
    if (!line) {
      problems.push({ path, message: `"${block.id}" sits outside the grid.` });
      return;
    }
    const slot = slotAt(doc.grid, block);
    if (block.h !== 1) problems.push({ path, message: `"${block.id}" spans one row.` });
    else if (!slot) problems.push({ path, message: `"${block.id}" sits outside the grid, or on a cell that is split into a stack.` });
    else if (slot.x !== block.x || slot.w !== block.w)
      problems.push({ path, message: `"${block.id}" must fill exactly one cell or merged area.` });
    const key = slotKey(slotOf(block));
    const other = taken.get(key);
    if (other) problems.push({ path, message: `"${block.id}" and "${other}" share a cell.` });
    taken.set(key, block.id);
  });
  return problems;
}

// ---- Editing operations --------------------------------------------------------------

// An item moved to a slot: its line and columns, and h 1.
export const place = <B extends GridItem>(block: B, slot: Slot): B => {
  const next = { ...block, y: slot.y, x: slot.x, w: slot.w, h: 1 };
  if (inStack(slot)) return { ...next, at: slot.at, sub: slot.sub };
  delete next.at;
  delete next.sub;
  return next;
};
// ---- Code default and new built-ins --------------------------------------------------------

// `titleHidden`: the block starts with its title off, until the Admin shows it.
// `ownRow`: it joins a layout that never placed it in a full-width row at the
// bottom, whatever columns the page has.
export type CodeBlock = { id: string; h: number; titleHidden?: boolean; ownRow?: boolean };

// A built-in as the code places it, before anyone styles it.
const codeBlock = ({ id, titleHidden }: CodeBlock, { x, y, ...stacked }: Pick<LayoutBlock, "x" | "y" | "at" | "sub">): Extract<LayoutBlock, { kind: "builtin" }> =>
  ({ kind: "builtin", id, x, y, w: 1, h: 1, ...stacked, ...(titleHidden && { style: { titleHidden } }) });

// A built-in's code height (a <Block>'s h, 8 by default) as a row height:
// 22.5 px per unit (2.5% of the reference screen), so the default is 180 px.
export const codeRow = (h: number) => clampRow((h * REFERENCE_SCREEN_PX) / 40);

// A page with no saved layout, in edit mode: one row per built-in block in
// code order, each one column wide and as tall as the block's code height.
export function codeDefaultGrid(builtins: CodeBlock[]): Pick<LayoutDoc, "grid" | "blocks"> {
  const rows = builtins.slice(0, MAX_GRID_ROWS);
  return {
    grid: { rows: rows.length ? rows.map((b) => newRow([SHARE_TOTAL], codeRow(b.h))) : [newRow([SHARE_TOTAL], REFERENCE_SCREEN_PX)] },
    blocks: builtins.map((block, index): LayoutBlock =>
      index < MAX_GRID_ROWS
        ? codeBlock(block, { x: 0, y: index })
        : { ...codeBlock(block, { x: 0, y: MAX_GRID_ROWS - 1 }), hidden: true },
    ),
  };
}

// A code default in columns (the Settings Records tab): one row whose
// cells are the columns, equal widths, a column of several blocks a stack with a
// sub-row each, then a row per entry in `below`: a block across the page, or a
// list of blocks sharing the row equally. Blocks the spec doesn't name, or the
// code didn't render, follow in the one-column default.
export type CodeColumns = { above?: string[]; columns: string[][]; below?: (string | string[])[]; weights?: number[] };
// Every block a columns default names, in reading order.
export const codeColumnIds = ({ above = [], columns, below = [] }: CodeColumns): string[] => [...above, ...columns.flat(), ...below.flat()];
export function codeColumnsGrid(builtins: CodeBlock[], spec: CodeColumns): Pick<LayoutDoc, "grid" | "blocks"> {
  const has = (id: string) => builtins.some((block) => block.id === id);
  const above = (spec.above ?? []).filter(has);
  const columns = spec.columns.map((ids) => ids.filter(has)).filter((ids) => ids.length);
  const below = (spec.below ?? []).map((row) => [row].flat().filter(has)).filter((row) => row.length);
  const named = new Set([...above, ...columns.flat(), ...below.flat()]);
  const rest = codeDefaultGrid(builtins.filter((block) => !named.has(block.id)));
  if (!columns.length) return codeDefaultGrid(builtins);
  const blockOf = (id: string) => builtins.find((block) => block.id === id)!;
  const heightOf = (id: string) => codeRow(blockOf(id).h);
  const cols = apportion(spec.columns.flatMap((ids, index) => ids.some(has) ? [spec.weights?.[index] ?? 1] : []), SHARE_TOTAL);
  // A column of one block is a plain cell, the row's height its minimum; a
  // stacked column sizes itself from its sub-rows. So a lone block
  // isn't held to a stacked column's total, the row is the tallest lone
  // block's code height; with none, the tallest column's total.
  const lone = columns.filter((ids) => ids.length === 1).map((ids) => heightOf(ids[0]));
  const height = clampRow(lone.length ? Math.max(...lone) : Math.max(...columns.map((ids) => sum(ids.map(heightOf)))));
  // Full-width rows above the columns, then the columns' row.
  const rows: GridRow[] = above.map((id) => newRow([SHARE_TOTAL], heightOf(id)));
  const blocks: LayoutBlock[] = above.map((id, y) => codeBlock(blockOf(id), { x: 0, y }));
  const top = rows.length;
  rows.push({
    ...newRow(cols, height),
    stacks: columns.flatMap((ids, x) => (ids.length > 1 ? [{ x, w: 1, rows: ids.map((id) => newLine([SHARE_TOTAL], heightOf(id))) }] : [])),
  });
  columns.forEach((ids, x) =>
    ids.forEach((id, sub) => blocks.push(codeBlock(blockOf(id), ids.length > 1 ? { x: 0, y: top, at: x, sub } : { x, y: top }))),
  );
  below.forEach((ids) => {
    ids.forEach((id, x) => blocks.push(codeBlock(blockOf(id), { x, y: rows.length })));
    rows.push(newRow(apportion(ids.map(() => 1), SHARE_TOTAL), Math.max(...ids.map(heightOf))));
  });
  if (rest.blocks.length) {
    rest.blocks.forEach((block) => blocks.push({ ...block, y: block.y + rows.length }));
    rows.push(...rest.grid.rows);
  }
  return { grid: { rows }, blocks };
}

const trivialGrid = (grid: PageGridSpec) =>
  grid.rows.length === 1 && grid.rows[0].cols.length === 1 && !grid.rows[0].merges.length && !grid.rows[0].stacks.length;

// The cells and merged areas of a row, left to right; a stack fills one.
export function rowSpans(row: GridRow): Span[] {
  const spans: Span[] = [];
  for (let x = 0; x < row.cols.length; ) {
    const merge = row.merges.find((m) => covers(m, x));
    spans.push(merge ? { x: merge.x, w: merge.w } : { x, w: 1 });
    x = merge ? merge.x + merge.w : x + 1;
  }
  return spans;
}

// An element on this line sits in a column: in a stack's sub-row,
// or in a row of two or more cells or merged areas.
export const inColumn = (grid: PageGridSpec, ref: LineRef) =>
  inStack(ref) || (grid.rows[ref.y] ? rowSpans(grid.rows[ref.y]).length > 1 : false);

const replaceRow = (doc: LayoutDoc, y: number, row: GridRow, blocks: LayoutBlock[]): LayoutDoc =>
  ({ ...doc, grid: { rows: doc.grid.rows.map((each, k) => (k === y ? row : each)) }, blocks });

// A new built-in at the foot of the right-most column of the main row
// of columns, the lowest row with two or more (cells or merged areas). A stack
// there gets a sub-row as tall as the block's code height; an empty cell takes
// the block; a cell holding one element becomes a stack of that element, at
// the cell's height, and the new block under it. Null when there is no such
// column (no row of columns, its right-most cell merged across rows, or a stack
// with no room for another sub-row), so the block takes a full-width row.
function joinRightColumn(doc: LayoutDoc, fresh: LayoutBlock, height: number): LayoutDoc | null {
  let y = doc.grid.rows.length - 1;
  while (y >= 0 && rowSpans(doc.grid.rows[y]).length < 2) y--;
  if (y < 0) return null;
  const row = doc.grid.rows[y];
  const right = rowSpans(row).at(-1)!;
  const stack = row.stacks.find((each) => each.x === right.x);
  if (stack) {
    if (stack.rows.length >= MAX_GRID_ROWS) return null;
    const stacks = row.stacks.map((each) => (each === stack ? { ...each, rows: [...each.rows, newLine([SHARE_TOTAL], height)] } : each));
    return replaceRow(doc, y, { ...row, stacks }, [...doc.blocks, { ...fresh, y, x: 0, w: 1, at: stack.x, sub: stack.rows.length }]);
  }
  const slot: Slot = { y, x: right.x, w: right.w };
  if (downAt(doc.grid, slot) || coveredSpans(doc.grid, y).some((span) => overlaps(span, right))) return null;
  const inCell = (block: LayoutBlock) => !inStack(block) && block.y === y && block.x === right.x;
  const here = doc.blocks.filter((block) => inCell(block) && blockShown(block));
  if (!here.length) return { ...doc, blocks: [...doc.blocks, place(fresh, slot)] };
  const stacked: GridStack = { x: right.x, w: right.w, rows: [newLine([SHARE_TOTAL], row.height), newLine([SHARE_TOTAL], height)] };
  // The cell's element (and any hidden one's last place there) moves into the stack's first sub-row.
  const blocks = doc.blocks.map((block) => (inCell(block) && !block.removed ? place(block, { y, at: right.x, sub: 0, x: 0, w: 1 }) : block));
  return replaceRow(doc, y, { ...row, stacks: [...row.stacks, stacked].sort((a, b) => a.x - b.x) }, [...blocks, place(fresh, { y, at: right.x, sub: 1, x: 0, w: 1 })]);
}

// A new built-in in a full-width row of its own: a new one at the bottom, or,
// at the row limit, the first row that holds nothing. Hidden only when every one
// of those rows holds a card, so the page is never left empty by it.
function joinOwnRow(doc: LayoutDoc, fresh: LayoutBlock, height: number): LayoutDoc {
  const { rows } = doc.grid;
  const own = newRow([SHARE_TOTAL], height);
  if (rows.length < MAX_GRID_ROWS) return { ...doc, grid: { rows: [...rows, own] }, blocks: [...doc.blocks, { ...fresh, y: rows.length }] };
  const empty = emptyRows(doc.grid, doc.blocks);
  const y = rows.findIndex((row, index) => empty.has(index) && !row.downs?.length && !coveredSpans(doc.grid, index).length);
  if (y < 0) return { ...doc, blocks: [...doc.blocks, { ...fresh, y: rows.length - 1, hidden: true } as LayoutBlock] };
  return replaceRow(doc, y, own, [...doc.blocks, { ...fresh, y }]);
}

// A saved document against the built-ins the code has now. A
// built-in the document lacks (added since the save, or rendered only after edit
// mode started) joins at the foot of the right-most column of the main row of
// columns (joinRightColumn), as tall as its code height, or in a full-width row
// of its own (joinOwnRow), as one marked `ownRow` always does, and every one
// when the document shows nothing yet, whatever columns it was left with;
// several join in code order. Nothing placed moves or changes size. With
// `codeIds`, built-ins the code dropped leave their cell empty; without it
// they stay (absent blocks).
export function withCodeBlocks(doc: LayoutDoc, builtins: CodeBlock[], codeIds?: readonly string[]): LayoutDoc {
  // Nothing placed yet (a document holding only header or table edits): the code default.
  if (!doc.blocks.length && trivialGrid(doc.grid)) return { ...doc, ...codeDefaultGrid(builtins) };
  let next: LayoutDoc = codeIds
    ? { ...doc, blocks: doc.blocks.filter((block) => block.kind !== "builtin" || codeIds.includes(block.id)) }
    : doc;
  const bare = !next.blocks.some(blockShown);
  for (const block of builtins) {
    if (next.blocks.some((b) => b.kind === "builtin" && b.id === block.id)) continue;
    const fresh = codeBlock(block, { x: 0, y: 0 });
    next = (bare || block.ownRow ? null : joinRightColumn(next, fresh, codeRow(block.h))) ?? joinOwnRow(next, fresh, codeRow(block.h));
  }
  return next;
}

// A built-in that opens a page, on a layout saved before the page had it: a
// full-width row of its own at the top, every other row and block as saved
// (withCodeBlocks puts any other new built-in at the foot).
export function withLeadingBlock(doc: LayoutDoc, block: CodeBlock): LayoutDoc {
  if (!doc.blocks.length || doc.blocks.some((each) => each.kind === "builtin" && each.id === block.id) || doc.grid.rows.length >= MAX_GRID_ROWS) return doc;
  return {
    ...doc,
    grid: { rows: [newRow([SHARE_TOTAL], codeRow(block.h)), ...doc.grid.rows] },
    blocks: [codeBlock(block, { x: 0, y: 0 }), ...doc.blocks.map((each) => ({ ...each, y: each.y + 1 }))],
  };
}

// ---- Version 4 to version 5 -------------------------------------------------------

// Shares of a run of version 4 columns, as a line of their own.
const lineCols = (cols: number[]) => withMinimum(apportion(cols, SHARE_TOTAL));

// A version 4 grid (one set of columns for every row, merged regions that may
// span rows) and what sits on it, as version 5 (rows still basis points of the
// screen; convertV5 makes them px), keeping every element in its
// place and reading order:
// - rows no region crosses keep their heights; each takes the version 4
//   columns and its one-row merged areas;
// - rows joined by a region spanning rows become one row, as tall as they were
//   together (at most 200% of the screen height). Its columns split where no
//   region crosses: a run fully covered by one region is one cell holding
//   that region's element; any other run becomes a stack with one sub-row per
//   version 4 row, keeping their heights, columns and merges. An element of a
//   region spanning some but not all of those rows keeps its columns in its
//   first row (a stack can't be split again).
// Hidden and deleted items keep a hint in the same place; removed ones stay
// where they were.
export function convertGridV4<I extends GridItem>(grid: PageGridSpecV4, items: I[]): { grid: PageGridSpec; items: I[] } {
  const regions = grid.regions;
  const bands: [number, number][] = [];
  for (let y = 0; y < grid.rows.length; ) {
    let end = y + 1;
    for (let grew = true; grew; ) {
      grew = false;
      for (const r of regions)
        if (r.y >= y && r.y < end && r.y + r.h > end) {
          end = r.y + r.h;
          grew = true;
        }
    }
    bands.push([y, Math.min(end, grid.rows.length)]);
    y = Math.min(end, grid.rows.length);
  }
  const rows: GridRow[] = [];
  // Where each version 4 rectangle goes: a function per band.
  const mappers: ((r: Rect) => Slot)[] = [];
  bands.forEach(([a, b], band) => {
    const inBand = regions.filter((r) => r.y >= a && r.y < b);
    if (b - a === 1) {
      rows.push({ height: grid.rows[a], cols: [...grid.cols], merges: inBand.map((r) => ({ x: r.x, w: r.w })), stacks: [] });
      mappers.push((r) => {
        const x = Math.min(Math.max(0, r.x), grid.cols.length - 1);
        return { y: band, x, w: Math.max(1, Math.min(r.w, grid.cols.length - x)) };
      });
      return;
    }
    // Column edges no region in the band crosses split the band into runs.
    const edges = [0];
    for (let e = 1; e < grid.cols.length; e++) if (!inBand.some((r) => r.x < e && e < r.x + r.w)) edges.push(e);
    edges.push(grid.cols.length);
    const runs = edges.slice(1).map((end, k) => ({ x: edges[k], w: end - edges[k] }));
    const row: GridRow = {
      height: clampRowV5(sum(grid.rows.slice(a, b))),
      cols: lineCols(runs.map((run) => sum(grid.cols.slice(run.x, run.x + run.w)))),
      merges: [],
      stacks: [],
    };
    runs.forEach((run, k) => {
      const whole = inBand.some((r) => r.x === run.x && r.w === run.w && r.y === a && r.h === b - a);
      if (whole) return;
      row.stacks.push({
        x: k,
        w: 1,
        rows: grid.rows.slice(a, b).map((height, sub) => ({
          height,
          cols: lineCols(grid.cols.slice(run.x, run.x + run.w)),
          merges: inBand
            .filter((r) => r.y === a + sub && r.x >= run.x && r.x + r.w <= run.x + run.w && r.w >= 2)
            .map((r) => ({ x: r.x - run.x, w: r.w })),
        })),
      });
    });
    rows.push(row);
    mappers.push((r) => {
      const k = Math.max(0, runs.findIndex((run) => covers(run, Math.min(Math.max(0, r.x), grid.cols.length - 1))));
      const run = runs[k];
      if (!row.stacks.some((stack) => stack.x === k)) return { y: band, x: k, w: 1 };
      const x = Math.min(Math.max(0, r.x - run.x), run.w - 1);
      const sub = Math.min(Math.max(0, r.y - a), b - a - 1);
      const w = Math.max(1, Math.min(r.w, run.w - x));
      // Only a merge of the sub-row keeps a width over one column.
      const merged = row.stacks.find((stack) => stack.x === k)!.rows[sub].merges.some((m) => m.x === x && m.w === w);
      return { y: band, at: k, sub, x, w: merged ? w : 1 };
    });
  });
  if (!rows.length) rows.push(newRow());
  const bandOf = (y: number) => Math.max(0, bands.findIndex(([a, b]) => y >= a && y < b));
  const converted = items.map((item) => {
    const clean = { ...item };
    delete clean.at;
    delete clean.sub;
    if (item.removed) return { ...clean, x: 0, y: 0, w: 1, h: 1 };
    const band = bandOf(Math.min(Math.max(0, item.y), Math.max(0, grid.rows.length - 1)));
    return place(clean, mappers[band]?.({ x: item.x, y: item.y, w: item.w, h: item.h }) ?? { y: 0, x: 0, w: 1 });
  });
  return { grid: { rows }, items: converted };
}

// ---- Card grids -----------------------------------------------------------

// A new card grid row: version 4's 6% of the screen, as px (54).
export const NEW_BOX_ROW = rowPx(BOX_ROW);

// The code's default field card: two equal columns, the fields two
// to a row in order.
export function defaultBoxGrid(fields: string[]): BoxGrid {
  const count = Math.max(1, Math.min(Math.ceil(fields.length / 2), MAX_GRID_ROWS));
  return {
    grid: { rows: Array.from({ length: count }, () => newRow([SHARE_TOTAL / 2, SHARE_TOTAL / 2], NEW_BOX_ROW)) },
    boxes: fields.slice(0, MAX_GRID_ROWS * 2).map((field, index): LayoutBox => ({
      id: `field-${index + 1}`, kind: "field", field, x: index % 2, y: Math.floor(index / 2), w: 1, h: 1,
    })),
  };
}

const isV4Grid = (grid: unknown): grid is PageGridSpecV4 => Boolean(grid && typeof grid === "object" && "cols" in grid);
// A card's boxes on a version 5 grid (rows in basis points of the screen): as
// saved, or converted from a version 4 grid or version 3 pixel boxes.
function boxGridOfV5(container: { grid?: PageGridSpec | PageGridSpecV4; boxes: LayoutBox[] }): BoxGrid {
  if (container.grid && !isV4Grid(container.grid)) return { grid: container.grid, boxes: container.boxes };
  const v4: BoxGridV4 = boxGridOfV4(container as BoxGridV4);
  const { grid, items } = convertGridV4(v4.grid, v4.boxes);
  return { grid, boxes: items };
}

// ---- Version 5 to version 6 -------------------------------------------------------

// Every line of a version 5 grid with its height as px: round(% × 900 / 100).
export function gridToPx(grid: PageGridSpec): PageGridSpec {
  const line = <L extends GridLine>(l: L): L => ({ ...l, height: rowPx(l.height) });
  return { rows: grid.rows.map((row) => ({ ...line(row), stacks: row.stacks.map((stack) => ({ ...stack, rows: stack.rows.map(line) })) })) };
}

// A card's boxes on their current grid: as saved (version 6), or converted
// from an older one (version 4 grid, version 3 pixel boxes), rows in px.
export function boxGridOf(container: { grid?: PageGridSpec | PageGridSpecV4; boxes: LayoutBox[]; gap?: BoxGrid["gap"] }): BoxGrid {
  // The organizer's gap travels with its grid.
  const gap = container.gap ? { gap: container.gap } : {};
  if (container.grid && !isV4Grid(container.grid)) return { grid: container.grid, boxes: container.boxes, ...gap };
  const v5 = boxGridOfV5(container);
  return { grid: gridToPx(v5.grid), boxes: v5.boxes, ...gap };
}

type V4Block = LayoutDocV4["blocks"][number];
type Grids = (container: { grid?: PageGridSpec | PageGridSpecV4; boxes: LayoutBox[] }) => BoxGrid;
const blockGrids = (block: V4Block | LayoutBlock, grids: Grids): LayoutBlock => {
  if (block.kind === "card" && block.card.display.type === "boxes")
    return { ...block, card: { ...block.card, display: { type: "boxes", ...grids(block.card.display) } } } as LayoutBlock;
  if (block.kind === "builtin" && block.data?.display.type === "boxes")
    return { ...block, data: { ...block.data, display: { type: "boxes", ...grids(block.data.display) } } } as LayoutBlock;
  return block as LayoutBlock;
};

// A version 4 document as version 5: the page grid and every card grid.
export function convertV4(doc: LayoutDocV4): LayoutDocV5 {
  const { grid, items } = convertGridV4(doc.grid, doc.blocks);
  return {
    ...doc,
    version: 5,
    grid,
    blocks: items.map((block) => blockGrids(block, boxGridOfV5)),
    fieldBoxes: Object.fromEntries(Object.entries(doc.fieldBoxes).map(([key, value]) => [key, boxGridOfV5(value)])),
  } as LayoutDocV5;
}

// A version 5 or 6 document whose cards all have a grid of that version is
// returned as it is; a card without one (or with a version 4 one) gets it.
function withBoxGrids<D extends LayoutDoc | LayoutDocV7 | LayoutDocV6 | LayoutDocV5>(doc: D, grids: Grids): D {
  const gridded = (container: { grid?: unknown }) => Boolean(container.grid && !isV4Grid(container.grid));
  const displays = doc.blocks.flatMap((block) =>
    block.kind === "card" ? [block.card.display] : block.kind === "builtin" && block.data ? [block.data.display] : []);
  if ([...displays, ...Object.values(doc.fieldBoxes)].every((container) => !("boxes" in container) || gridded(container))) return doc;
  return {
    ...doc,
    blocks: doc.blocks.map((block) => blockGrids(block, grids)),
    fieldBoxes: Object.fromEntries(Object.entries(doc.fieldBoxes).map(([key, value]) => [key, gridded(value) ? value : grids(value)])),
  };
}

// A version 5 document (every card on a version 5 grid) as version 6: every
// row and stack row of the page grid and of every card grid in px.
export function convertV5(doc: LayoutDocV5): LayoutDocV6 {
  const cardPx = (boxes: BoxGrid): BoxGrid => ({ ...boxes, grid: gridToPx(boxes.grid) });
  const grids = withBoxGrids(doc, boxGridOfV5);
  return {
    ...grids,
    version: 6,
    grid: gridToPx(grids.grid),
    blocks: grids.blocks.map((block) => blockGrids(block, (container) => cardPx(container as BoxGrid))),
    fieldBoxes: Object.fromEntries(Object.entries(grids.fieldBoxes).map(([key, value]) => [key, cardPx(value as BoxGrid)])),
  } as LayoutDocV6;
}

// A version 6 document as version 7: loose content and
// Note elements become organizers, untitled organizers get a hidden title.
export function convertV6(doc: LayoutDocV6): LayoutDocV7 {
  const organized = organizeV6(doc, () => ({ rows: [newRow([SHARE_TOTAL], NEW_BOX_ROW)] }));
  return { ...organized, version: 7 } as LayoutDocV7;
}

// A version 7 document as version 8: the same, with no cell merged
// down and no Page defaults of its own.
export const convertV7 = (doc: LayoutDocV7): LayoutDoc => ({ ...doc, version: 8 }) as LayoutDoc;

// A stored document with the parts every version has: a row written by SQL may
// lack its tables or field boxes, which the save schema would have filled in.
const withParts = <D extends StoredLayoutDoc>(doc: D): D =>
  (doc.tables && doc.fieldBoxes ? doc : { ...doc, tables: doc.tables ?? {}, fieldBoxes: doc.fieldBoxes ?? {} });

// ---- Pieces placed freely in older documents ------------------------------------------

// Every piece sits in its cell. One that an older document placed freely
// inside its cell takes the cell; where a cell held several, the cell becomes
// a stack with a row for each, back to front (a stack's own cell: each next
// piece takes a new stack row under it, with the same columns). Past a
// stack's row limit the pieces go into new rows at the bottom. A document with
// none is returned as it is.
export function snapPieces<D extends GridDoc>(doc: D): D {
  if (!doc.blocks.some((block) => block.free)) return doc;
  const cells = new Map<string, GridItem[]>();
  for (const block of doc.blocks) {
    if (!blockShown(block)) continue;
    const key = slotKey(slotOf(block));
    cells.set(key, [...(cells.get(key) ?? []), block]);
  }
  // A cell's pieces in order; the sort keeps the document's order for equals.
  const held = [...cells.values()].map((here) => here.sort((a, b) => (a.free?.z ?? 0) - (b.free?.z ?? 0)));
  const places = new Map<string, Slot>();
  // Where each stack row went, for the hidden pieces that keep a last place there.
  const moved = new Map<string, number>();
  const bottom: GridRow[] = [];
  // The sub-row a piece takes, or a new row at the bottom when the stack is full.
  const put = (piece: GridItem, slot: Slot) => {
    if (slot.sub! < MAX_GRID_ROWS) places.set(piece.id, slot);
    else places.set(piece.id, { y: doc.grid.rows.length + bottom.push(newRow()) - 1, x: 0, w: 1 });
  };
  const rows = doc.grid.rows.map((row, y): GridRow => {
    const split = held.filter((here) => here.length > 1 && here[0].y === y && !inStack(here[0]));
    const grown = row.stacks.map((stack): GridStack => {
      const lines: GridLine[] = [];
      stack.rows.forEach((line, sub) => {
        const here = held.filter((each) => each[0].y === y && each[0].at === stack.x && each[0].sub === sub);
        const count = Math.max(1, ...here.map((each) => each.length));
        const top = lines.length;
        moved.set(lineKey({ y, at: stack.x, sub }), Math.min(top, MAX_GRID_ROWS - 1));
        here.forEach((pieces) => pieces.forEach((piece, k) => put(piece, { ...slotOf(piece), sub: top + k })));
        for (let k = 0; k < count && lines.length < MAX_GRID_ROWS; k++) lines.push({ ...line, height: clampRow(line.height / count) });
      });
      return { ...stack, rows: lines };
    });
    const made = split.map((pieces): GridStack => {
      const { x, w } = pieces[0];
      pieces.forEach((piece, sub) => put(piece, { y, at: x, sub, x: 0, w: 1 }));
      const count = Math.min(pieces.length, MAX_GRID_ROWS);
      return { x, w, rows: Array.from({ length: count }, () => newLine([SHARE_TOTAL], clampRow(row.height / count))) };
    });
    if (!made.length) return { ...row, stacks: grown };
    // A cell that becomes a stack no longer reaches down over the rows below.
    const downs = row.downs?.filter((down) => !made.some((stack) => stack.x === down.x));
    return { ...row, stacks: [...grown, ...made].sort((a, b) => a.x - b.x), ...(downs && { downs }) };
  });
  const blocks = doc.blocks.map((block) => {
    const next = { ...block };
    delete next.free;
    const to = places.get(block.id);
    if (to && blockShown(block)) return place(next, to);
    return inStack(block) ? { ...next, sub: moved.get(lineKey(block)) ?? block.sub } : next;
  });
  return { ...doc, grid: fixDowns({ rows: [...rows, ...bottom] }), blocks };
}
const snapBoxes = (container: BoxGrid): BoxGrid => {
  const next = snapPieces({ grid: container.grid, blocks: container.boxes });
  return next.blocks === container.boxes ? container : { ...container, grid: next.grid, boxes: next.blocks };
};
// The page's own grid and every card's, or the same document with nothing to snap.
function snapped(doc: LayoutDoc): LayoutDoc {
  const free = (items: GridItem[]) => items.some((item) => item.free);
  const inCard = (block: LayoutBlock) => {
    const display = block.kind === "card" ? block.card.display : block.kind === "builtin" ? block.data?.display : undefined;
    return display?.type === "boxes" && free(display.boxes);
  };
  if (!free(doc.blocks) && !doc.blocks.some(inCard) && !Object.values(doc.fieldBoxes).some((container) => free(container.boxes))) return doc;
  const page = snapPieces(doc);
  return {
    ...page,
    blocks: page.blocks.map((block) => blockGrids(block, (container) => snapBoxes(container as BoxGrid))),
    fieldBoxes: Object.fromEntries(Object.entries(doc.fieldBoxes).map(([key, value]) => [key, snapBoxes(value as BoxGrid)])),
  };
}

// Any saved version as the current one. Idempotent: a version 8 document with
// all its parts and every card on a grid is returned as it is.
export function asLatest(stored: StoredLayoutDoc): LayoutDoc {
  const doc = withParts(stored);
  return snapped(doc.version === 8 ? withBoxGrids(doc, boxGridOf)
    : convertV7(doc.version === 7 ? withBoxGrids(doc, boxGridOf)
    : convertV6(doc.version === 6 ? withBoxGrids(doc, boxGridOf) : convertV5(doc.version === 5 ? doc : convertV4(asV4(doc))))));
}

// ---- Rendering --------------------------------------------------------------------

// Blocks hidden on this record (an event's Cards choice). A row whose
// present blocks are all hidden here closes up (they count as absent); in a row
// that still shows a block they leave an empty cell, so its neighbours stay put.
export function hideHere<I extends GridItem>(shown: I[], present: I[], hidden: ReadonlySet<string>): { shown: I[]; present: I[] } {
  if (!hidden.size) return { shown, present };
  const closes = (y: number) => present.filter((item) => item.y === y).every((item) => hidden.has(item.id));
  return {
    shown: shown.filter((item) => !hidden.has(item.id) || closes(item.y)),
    present: present.filter((item) => !hidden.has(item.id)),
  };
}

// The rows of a page that hold nothing: no block on the grid sits in them. A
// row under a cell merged down holds that cell's element.
const noRows: ReadonlySet<number> = new Set();
export function emptyRows(grid: PageGridSpec, blocks: GridItem[]): ReadonlySet<number> {
  const held = new Set(blocks.filter(blockShown).map((block) => block.y));
  return new Set(grid.rows.map((_, y) => y).filter((y) => !held.has(y)));
}

// The grid view mode draws: a column of a line, a row or a
// stack's sub-row whose only occupants are absent (not rendered by the code,
// or hidden from the role) collapses; tracks authored empty never do, except
// the rows named in `closed` (a page's rows that hold nothing, emptyRows).
// Returns the pruned grid and the present items placed on it. Column shares
// stay as they were (fr units), so the kept ones keep their ratios.
export function viewGrid<I extends GridItem>(grid: PageGridSpec, shown: I[], present: I[], closed: ReadonlySet<number> = noRows): { grid: PageGridSpec; items: I[] } {
  const presentIds = new Set(present.map((item) => item.id));
  const keepIndex = (count: number, keep: (index: number) => boolean) => Array.from({ length: count }, (_, k) => k).filter(keep);
  const covering = (items: I[], x: number) => items.filter((item) => covers(item, x));
  const decide = (items: I[]) => !items.length || items.some((item) => presentIds.has(item.id));
  const remapSpan = <S extends Span>(span: S, kept: number[]): S | null => {
    const inside = kept.filter((k) => covers(span, k));
    return inside.length ? { ...span, x: kept.indexOf(inside[0]), w: inside.length } : null;
  };
  const pruneLine = (line: GridLine, kept: number[]): GridLine => ({
    height: line.height,
    cols: kept.map((k) => line.cols[k]),
    merges: line.merges.map((m) => remapSpan(m, kept)).filter((m): m is Span => Boolean(m && m.w >= 2)),
  });
  const rows: GridRow[] = [];
  const placed: I[] = [];
  // Rows a merged-down cell spans stay whole, so it keeps its rows.
  const spanned = new Set(grid.rows.flatMap((row, y) => (row.downs ?? []).flatMap((down) => Array.from({ length: down.h }, (_, k) => y + k))));
  grid.rows.forEach((row, y) => {
    const inRow = shown.filter((item) => item.y === y);
    if (spanned.has(y)) {
      const newY = rows.length;
      rows.push(row);
      for (const item of inRow.filter((i) => presentIds.has(i.id))) placed.push({ ...item, y: newY });
      return;
    }
    if (closed.has(y) || !decide(inRow)) return;
    const newY = rows.length;
    const rowLevel = inRow.filter((item) => !inStack(item));
    const keptCols = keepIndex(row.cols.length, (x) => {
      const stack = row.stacks.find((s) => covers(s, x));
      return decide(stack ? inRow.filter((item) => inStack(item) && item.at === stack.x) : covering(rowLevel, x));
    });
    const stacks: GridStack[] = [];
    for (const stack of row.stacks) {
      const host = remapSpan(stack, keptCols);
      if (!host) continue;
      const inStackItems = inRow.filter((item) => inStack(item) && item.at === stack.x);
      const subs: GridLine[] = [];
      stack.rows.forEach((line, sub) => {
        const inLine = inStackItems.filter((item) => item.sub === sub);
        if (!decide(inLine)) return;
        const keptSub = keepIndex(line.cols.length, (x) => decide(covering(inLine, x)));
        const newSub = subs.length;
        subs.push(pruneLine(line, keptSub));
        for (const item of inLine.filter((i) => presentIds.has(i.id))) {
          const span = remapSpan(item, keptSub);
          if (span) placed.push({ ...item, ...span, y: newY, at: host.x, sub: newSub });
        }
      });
      if (subs.length) stacks.push({ ...host, rows: subs });
    }
    rows.push({ ...pruneLine(row, keptCols), stacks, ...(row.fixed && { fixed: true as const }) });
    for (const item of rowLevel.filter((i) => presentIds.has(i.id))) {
      const span = remapSpan(item, keptCols);
      if (span) placed.push({ ...item, ...span, y: newY });
    }
  });
  return { grid: { rows }, items: placed.sort((a, b) => slotOrder(slotOf(a), slotOf(b))) };
}

// Built-ins the code took out for good close up on a saved layout,
// as absent blocks do in view mode (viewGrid), so they leave no gap in view or
// edit mode and the next Save keeps it closed. A row, column or stack row only
// they held goes; the columns left in a line share 100% again; every other
// block keeps its cell and its order. A stack left with one line is no stack any
// more: the line's cells take its place in the row. A hidden or deleted block's
// restore hint moves with its row, or to the next row left when its row goes.
export function closeUp(doc: LayoutDoc, ids: ReadonlySet<string>): LayoutDoc {
  const closing = (block: LayoutBlock) => block.kind === "builtin" && ids.has(block.id);
  if (!doc.blocks.some(closing)) return doc;
  const shown = doc.blocks.filter(blockShown);
  const view = viewGrid(doc.grid, shown, shown.filter((block) => !closing(block)));
  const shares = <L extends GridLine>(line: L): L => (sum(line.cols) === SHARE_TOTAL ? line : { ...line, cols: lineCols(line.cols) });
  const rows = view.grid.rows.map((row) => ({ ...shares(row), stacks: row.stacks.map((stack) => ({ ...stack, rows: stack.rows.map(shares) })) }));
  // The rows viewGrid drops: not under a cell merged down, and every block
  // shown on them closing.
  const spanned = new Set(doc.grid.rows.flatMap((row, y) => (row.downs ?? []).flatMap((down) => Array.from({ length: down.h }, (_, k) => y + k))));
  const closes = (y: number) => {
    const inRow = shown.filter((block) => block.y === y);
    return !spanned.has(y) && inRow.length > 0 && inRow.every(closing);
  };
  let next = 0;
  const rowAt = doc.grid.rows.map((_, y) => (closes(y) ? next : next++));
  const last = Math.max(0, rows.length - 1);
  const placed = new Map(view.items.map((block) => [block.id, block]));
  const blocks = doc.blocks
    .filter((block) => !closing(block))
    .map((block) => placed.get(block.id) ?? { ...block, y: Math.min(rowAt[block.y] ?? last, last) });
  return { ...doc, ...withoutLoneLines(rows.length ? rows : [newRow()], blocks) };
}

// Puts the only line of a stack into the stack's row, its columns sharing the
// width the stack had.
function withoutLoneLines(rows: GridRow[], blocks: LayoutBlock[]): Pick<LayoutDoc, "grid" | "blocks"> {
  let placed = blocks;
  const spanned = new Set(rows.flatMap((row, y) => (row.downs ?? []).flatMap((down) => Array.from({ length: down.h }, (_, k) => y + k))));
  const next = rows.map((given, y) => {
    let row = given;
    for (const lone of given.stacks.filter((stack) => stack.rows.length === 1).reverse()) {
      const [line] = lone.rows;
      const cols = apportion(line.cols, sum(row.cols.slice(lone.x, lone.x + lone.w)));
      // A row that a merged-down cell spans stays whole.
      if (spanned.has(y) || cols.some((share) => share < MIN_SHARE)) continue;
      const by = cols.length - lone.w;
      const after = <S extends { x: number }>(span: S): S => (span.x > lone.x ? { ...span, x: span.x + by } : span);
      row = {
        height: Math.max(row.height, line.height),
        cols: [...row.cols.slice(0, lone.x), ...cols, ...row.cols.slice(lone.x + lone.w)],
        merges: [...row.merges.filter((merge) => merge.x !== lone.x).map(after), ...line.merges.map((merge) => ({ ...merge, x: merge.x + lone.x }))],
        stacks: row.stacks.filter((stack) => stack.x !== lone.x).map(after),
      };
      placed = placed.map((block) => {
        if (block.y !== y) return block;
        if (block.at === undefined) return after(block);
        if (block.at !== lone.x) return { ...block, at: after({ x: block.at }).x };
        const cell = { ...block, x: block.x + lone.x };
        delete cell.at;
        delete cell.sub;
        return cell;
      });
    }
    return row;
  });
  return { grid: { rows: next }, blocks: placed };
}

// A line's minimum height on screen: its px.
export const linePixels = (line: GridLine) => line.height;
// The height set for an element: its line's, or its merged-down cell's rows'.
export function setHeight(grid: PageGridSpec, item: GridItem): number | undefined {
  const slot = slotOf(item);
  const rows = slotRows(grid, slot);
  if (rows > 1) return grid.rows.slice(slot.y, slot.y + rows).reduce((total, row) => total + linePixels(row), 0);
  const line = getLine(grid, slot);
  return line && linePixels(line);
}
// View mode: a line collapses when every element in it, and every
// element of its stacks, is folded. A line with nothing in it keeps its space.
export function lineFolded(items: (GridItem & { id: string })[], ref: LineRef, folded: ReadonlySet<string>): boolean {
  const inside = inStack(ref) ? items.filter((item) => sameLine(item, ref)) : items.filter((item) => item.y === ref.y);
  return inside.length > 0 && inside.every((item) => folded.has(item.id));
}
// CSS grid columns for shares: fr units with a zero minimum, so content never
// stretches a column.
export const gridTemplate = (shares: number[]) => shares.map((share) => `minmax(0, ${share}fr)`).join(" ");

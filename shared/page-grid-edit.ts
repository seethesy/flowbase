// Editing operations on a version 5 page grid: move,
// merge, add and remove columns and rows, resize, stack. Only the editors use
// them, so they load with the editors and stay out of the app's first chunk;
// viewing, converting and validating stay in ./page-grid.

import {
  blockShown,
  capital,
  clampRow,
  covers,
  getLine,
  inStack,
  lineFixed,
  lineOf,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  MAX_ROW,
  MIN_ROW,
  newLine,
  NEW_ROW,
  newRow,
  overlaps,
  place,
  sameLine,
  sameSlot,
  SHARE_TOTAL,
  slotAt,
  slotOf,
  stackAt,
  type CellRef,
  type GridDoc,
  type GridItem,
  type GridResult,
  type GridStack,
  type GridRow,
  apportion,
  type LineRef,
  type Move,
  type Names,
  type PageGridSpec,
  type Slot,
  type Span,
  type Target,
  type GridLine,
  sum,
  NEW_BOX_ROW,
  type Refusal,
  downAt,
  fixDowns,
  slotRows,
  spanEdges,
  spanWithEdges,
  type Down,
  coveredSpans,
  isPageCard,
  withCodeBlocks,
  type CodeBlock,
} from "./page-grid";
import type { BoxGrid, LayoutBlock, LayoutBox, LayoutDoc } from "./layout";
import { dragDivider, insertShare, removeShare, setShare } from "./grid-tracks-edit";

export * from "./grid-tracks-edit";
import { counted } from "./plural";

// ---- Lines, slots and names (editors only) ----------------------------------------
// Kept out of ./page-grid so that viewing a page doesn't load them.

export const refuse = (reason: string, extra: Partial<Refusal> = {}): Refusal => ({ ok: false, reason, ...extra });

export const plainName: Names = (id) => id;

export const listNames = (names: string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const range = (noun: string, from: number, length: number) =>
  length === 1 ? `${noun} ${from + 1}` : `${noun}s ${from + 1}–${from + length}`;

// The grid with one line changed.
export function withLine(grid: PageGridSpec, ref: LineRef, change: (line: GridLine) => GridLine): PageGridSpec {
  return {
    rows: grid.rows.map((row, y) => {
      if (y !== ref.y) return row;
      if (!inStack(ref)) return { ...row, ...change(row), stacks: row.stacks };
      return {
        ...row,
        stacks: row.stacks.map((stack) =>
          stack.x === ref.at ? { ...stack, rows: stack.rows.map((line, k) => (k === ref.sub ? change(line) : line)) } : stack),
      };
    }),
  };
}

// A row without its `fixed` mark: its height is a minimum again.
export function growingRow(row: GridRow): GridRow {
  if (!row.fixed) return row;
  const next = { ...row };
  delete next.fixed;
  return next;
}
// A line's height set by hand. `content`, the height its content needs
// (measured on screen), is given for a page's rows: a row set shorter than
// that is `fixed`, exactly that tall with its cards scrolling inside, and one
// set at least that tall grows with its content again. A row that holds a
// stack, and a stack's row, always grow. Without `content` (a card's own
// grid) the row keeps the rule it had.
function withHeight(grid: PageGridSpec, ref: LineRef, height: number, content?: number): PageGridSpec {
  const next = withLine(grid, ref, (l) => ({ ...l, height }));
  if (content === undefined || inStack(ref)) return next;
  return {
    rows: next.rows.map((row, y) => {
      if (y !== ref.y) return row;
      const growing = growingRow(row);
      return height < content && !row.stacks.length ? { ...growing, fixed: true as const } : growing;
    }),
  };
}
// What the editor says after a line's height is set by hand.
const heightMessage = (grid: PageGridSpec, ref: LineRef) => {
  const line = getLine(grid, ref)!;
  return lineFixed(grid, ref)
    ? `${capital(lineName(ref))} is ${line.height} px tall, shorter than its content, which scrolls inside it; the other rows keep theirs.`
    : `${capital(lineName(ref))} is ${line.height} px tall; the other rows keep theirs.`;
};

// The cells and merged areas of a line, left to right. A row's stacks are
// not slots of the row: their sub-rows' slots are.
function lineSlots(line: GridLine, ref: LineRef, hosts: Span[] = []): Slot[] {
  const result: Slot[] = [];
  for (let x = 0; x < line.cols.length; ) {
    const host = hosts.find((h) => covers(h, x));
    const merge = line.merges.find((m) => covers(m, x));
    const span = host ?? merge ?? { x, w: 1 };
    if (!host) result.push({ ...lineOf(ref), x: span.x, w: span.w });
    x = span.x + span.w;
  }
  return result;
}

export const isSlot = (grid: PageGridSpec, slot: Slot) => {
  const found = slotAt(grid, slot);
  return Boolean(found && sameSlot(found, slot));
};

// Every line, in reading order: each row, then its stacks' sub-rows.
export function allLines(grid: PageGridSpec): LineRef[] {
  return grid.rows.flatMap((row, y) => [
    { y },
    ...[...row.stacks].sort((a, b) => a.x - b.x).flatMap((stack) => stack.rows.map((_, sub) => ({ y, at: stack.x, sub }))),
  ]);
}

// Every slot in reading order: row by row; in a row left to right, a stack's
// slots where the stack sits, its sub-rows top to bottom.
export function allSlots(grid: PageGridSpec): Slot[] {
  return grid.rows.flatMap((row, y) => {
    const result: Slot[] = [];
    // Cells a merged-down cell above covers aren't slots.
    const covered = coveredSpans(grid, y);
    for (let x = 0; x < row.cols.length; ) {
      const hidden = covered.find((span) => covers(span, x));
      if (hidden) {
        x = hidden.x + hidden.w;
        continue;
      }
      const stack = row.stacks.find((s) => covers(s, x));
      if (stack) {
        stack.rows.forEach((line, sub) => result.push(...lineSlots(line, { y, at: stack.x, sub })));
        x = stack.x + stack.w;
        continue;
      }
      const merge = row.merges.find((m) => covers(m, x));
      result.push({ y, x: merge?.x ?? x, w: merge?.w ?? 1 });
      x = (merge?.x ?? x) + (merge?.w ?? 1);
    }
    return result;
  });
}

export const rowLabel = (y: number) => `Row ${y + 1}`;

export function placeName(slot: Slot) {
  const cols = range("column", slot.x, slot.w);
  return inStack(slot) ? `row ${slot.y + 1}, stack row ${slot.sub! + 1}, ${cols}` : `row ${slot.y + 1}, ${cols}`;
}

export function lineName(ref: LineRef) {
  return inStack(ref) ? `stack row ${ref.sub! + 1} in row ${ref.y + 1}` : `row ${ref.y + 1}`;
}

// A block's place on the grid; null for a permanently removed one.
export const placementOf = (block: LayoutBlock): Slot | null => (block.removed ? null : slotOf(block));

export const occupant = <D extends GridDoc>(doc: D, slot: Slot): D["blocks"][number] | undefined =>
  doc.blocks.find((block) => blockShown(block) && sameSlot(slotOf(block), slot));

// Everything shown in a cell: one element, or none.
export const occupants = <D extends GridDoc>(doc: D, slot: Slot): D["blocks"][number][] =>
  doc.blocks.filter((block) => blockShown(block) && sameSlot(slotOf(block), slot));

export const emptySlots = (doc: GridDoc) => allSlots(doc.grid).filter((slot) => !occupant(doc, slot));

// The shown items of a line.
export const itemsIn = <I extends GridItem>(items: I[], ref: LineRef) => items.filter((item) => blockShown(item) && sameLine(item, ref));

// The shown items of a row, its stacks' included.
export const itemsInRow = <I extends GridItem>(items: I[], y: number) => items.filter((item) => blockShown(item) && item.y === y);

export const itemsInStack = <I extends GridItem>(items: I[], y: number, at: number) =>
  items.filter((item) => blockShown(item) && item.y === y && inStack(item) && item.at === at);

// A merged-down cell is kept only as far as the rows below still line up with it.
export const withBlocks = <D extends GridDoc>(doc: D, blocks: D["blocks"][number][], grid = doc.grid): D => ({ ...doc, grid: fixDowns(grid), blocks });

// A card's boxes as a grid document; the organizer's gap rides
// along, and every operation keeps it (withBlocks spreads the document).
export type BoxGridDoc = GridDoc<LayoutBox> & { gap?: BoxGrid["gap"] };
export const boxGridDoc = (boxes: BoxGrid): BoxGridDoc => ({ grid: boxes.grid, blocks: boxes.boxes, ...(boxes.gap && { gap: boxes.gap }) });

export const fromBoxGridDoc = (doc: BoxGridDoc): BoxGrid => ({ grid: doc.grid, boxes: doc.blocks, ...(doc.gap && { gap: doc.gap }) });

export const emptyBoxGrid = (): BoxGrid => ({ grid: { rows: [newRow([SHARE_TOTAL], NEW_BOX_ROW)] }, boxes: [] });

// Each column's pixel size: (usable width − gaps) × share.
export function trackPixels(size: number, shares: number[], gap: number): number[] {
  const free = Math.max(0, size - gap * (shares.length - 1));
  const total = sum(shares) || 1;
  return shares.map((share) => (free * share) / total);
}

// Where a column starts inside its line, as CSS (a fraction of the line's
// width less its gaps, plus the gaps before it): guides and dividers sit
// there without measuring anything.
export function columnEdge(shares: number[], index: number, gap: number) {
  const total = sum(shares) || 1;
  const before = sum(shares.slice(0, index)) / total;
  return `calc((100% - ${gap * (shares.length - 1)}px) * ${before} + ${gap * index}px)`;
}



const findShown = <D extends GridDoc>(doc: D, id: string): D["blocks"][number] | undefined =>
  doc.blocks.find((block) => block.id === id && blockShown(block));

const lockedReason = (names: Names, block: GridItem) => `${names(block.id)} is locked. Unlock it first.`;

// Place or move a block into a cell or merged area; an occupied one swaps.
// A locked block neither moves nor is swapped away.
export function moveBlock<D extends GridDoc>(
  doc: D,
  id: string,
  to: CellRef,
  names: Names = plainName,
): GridResult<D> {
  const block = findShown(doc, id);
  if (!block) return refuse("That block isn't on the grid.");
  const target = slotAt(doc.grid, to);
  if (!target) return refuse("That place isn't a cell of the grid.");
  const from = slotOf(block);
  if (sameSlot(target, from)) return refuse(`${names(id)} is already there.`, { highlight: [target] });
  if (block.locked) return refuse(lockedReason(names, block), { highlight: [from] });
  const other = occupant(doc, target);
  if (other?.locked) return refuse(lockedReason(names, other), { highlight: [target] });
  const blocks = doc.blocks.map((b) => (b === block ? place(b, target) : b === other ? place(b, from) : b));
  const moves: Move[] = [{ id, from, to: target }, ...(other ? [{ id: other.id, from: target, to: from }] : [])];
  const message = other
    ? `Swap ${names(id)} with ${names(other.id)}: ${names(id)} goes to ${placeName(target)}, ${names(other.id)} to ${placeName(from)}.`
    : `Move ${names(id)} to ${placeName(target)}.`;
  return { ok: true, doc: withBlocks(doc, blocks), outcome: { message, moves, highlight: [target, ...(other ? [from] : [])] } };
}

// Merge cells of one line, absorbing any merged area the span touches. A
// merged area holds one block: with several inside, the merge is refused and
// the blocks to move out are named. A row's stack can't be merged into.
export function mergeCells<D extends GridDoc>(doc: D, area: Slot, names: Names = plainName): GridResult<D> {
  const line = getLine(doc.grid, area);
  if (!line || area.x < 0 || area.w < 1 || area.x + area.w > line.cols.length) return refuse("Pick cells inside the grid.");
  let merged: Span = { x: area.x, w: area.w };
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of line.merges)
      if (overlaps(m, merged) && !(m.x >= merged.x && m.x + m.w <= merged.x + merged.w)) {
        const x = Math.min(m.x, merged.x);
        merged = { x, w: Math.max(m.x + m.w, merged.x + merged.w) - x };
        changed = true;
      }
  }
  const slot: Slot = { ...lineOf(area), ...merged };
  if (merged.w < 2) return refuse("Pick two or more cells next to each other in one row to merge.", { highlight: [slot] });
  if (!inStack(area) && doc.grid.rows[area.y].stacks.some((stack) => overlaps(stack, merged)))
    return refuse("A cell split into a stack can't be merged. Unstack it first.", { highlight: [slot] });
  if (line.merges.some((m) => m.x === merged.x && m.w === merged.w)) return refuse("Those cells are already merged.", { highlight: [slot] });
  const inside = itemsIn(doc.blocks, area).filter((block) => overlaps(block, merged));
  if (inside.length > 1)
    return refuse(`Move ${listNames(inside.map((block) => names(block.id)))} out first: a merged area holds one element.`, {
      highlight: inside.map(slotOf),
    });
  if (inside[0]?.locked) return refuse(lockedReason(names, inside[0]), { highlight: [slotOf(inside[0])] });
  const grid = withLine(doc.grid, area, (l) => ({
    ...l,
    merges: [...l.merges.filter((m) => !(m.x >= merged.x && m.x + m.w <= merged.x + merged.w)), merged].sort((a, b) => a.x - b.x),
  }));
  const blocks = doc.blocks.map((block) => (block === inside[0] ? place(block, slot) : block));
  const message = inside[0] ? `Merge ${placeName(slot)}; ${names(inside[0].id)} fills it.` : `Merge ${placeName(slot)} into one area.`;
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: { message, moves: inside[0] ? [{ id: inside[0].id, from: slotOf(inside[0]), to: slot }] : [], highlight: [slot] },
  };
}

// Split the merged area holding a cell back into cells; its block moves to the
// area's first cell.
export function unmergeRegion<D extends GridDoc>(doc: D, cell: CellRef, names: Names = plainName): GridResult<D> {
  const line = getLine(doc.grid, cell);
  const merge = line?.merges.find((m) => covers(m, cell.x));
  if (!line || !merge) return refuse("That cell isn't merged.");
  const area: Slot = { ...lineOf(cell), ...merge };
  if (!inStack(cell) && doc.grid.rows[cell.y].stacks.some((stack) => overlaps(stack, merge)))
    return refuse("That area is split into a stack. Unstack it first.", { highlight: [area] });
  const first: Slot = { ...lineOf(cell), x: merge.x, w: 1 };
  const all = occupants(doc, area);
  const inside = all[0];
  const locked = all.find((block) => block.locked);
  if (locked) return refuse(lockedReason(names, locked), { highlight: [area] });
  const blocks = doc.blocks.map((block) => (all.includes(block) ? place(block, first) : block));
  const grid = withLine(doc.grid, cell, (l) => ({ ...l, merges: l.merges.filter((m) => m !== merge) }));
  const message = inside ? `Unmerge ${placeName(area)}; ${names(inside.id)} moves to ${placeName(first)}.` : `Unmerge ${placeName(area)}.`;
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: { message, moves: inside ? [{ id: inside.id, from: area, to: first }] : [], highlight: [area] },
  };
}

// A span after a column is inserted at `at`: one spanning the insert point
// grows to include the new column.
const shiftSpan = <S extends Span>(span: S, at: number): S =>
  span.x >= at ? { ...span, x: span.x + 1 } : at < span.x + span.w ? { ...span, w: span.w + 1 } : span;
// A span after column `index` is removed; null when nothing is left of it.
const shrinkSpan = <S extends Span>(span: S, index: number): S | null => {
  if (span.x > index) return { ...span, x: span.x - 1 };
  if (covers(span, index)) return span.w > 1 ? { ...span, w: span.w - 1 } : null;
  return span;
};

// Add a column to one line at position `at` (0 = first, n = after the last):
// it gets 1/(n+1) and the line's other columns shrink proportionally. Other
// rows keep their columns.
export function addColumn<D extends GridDoc>(doc: D, ref: LineRef, at: number): GridResult<D> {
  const line = getLine(doc.grid, ref);
  if (!line) return refuse("That row isn't on the grid.");
  const shares = insertShare(line.cols, at, "cols");
  if (!shares.ok) return refuse(shares.reason.replace("A page grid holds", "A row holds"));
  const top = !inStack(ref);
  let grid = withLine(doc.grid, ref, (l) => ({ ...l, cols: shares.shares, merges: l.merges.map((m) => shiftSpan(m, at)) }));
  if (top)
    grid = {
      rows: grid.rows.map((row, y) =>
        y === ref.y ? { ...row, stacks: row.stacks.map((s) => shiftSpan(s, at)), ...(row.downs && { downs: row.downs.map((d) => shiftSpan(d, at)) }) } : row),
    };
  const blocks = doc.blocks.map((block) => {
    if (block.removed) return block;
    if (sameLine(block, ref)) return shiftSpan(block, at);
    // A row's new column moves its stacks' contents with the stack.
    if (top && inStack(block) && block.y === ref.y && block.at! >= at) return { ...block, at: block.at! + 1 };
    return block;
  });
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: {
      message: `Add column ${at + 1} to ${lineName(ref)}; its other columns shrink to make room. Other rows keep theirs.`,
      moves: [],
      highlight: [{ ...lineOf(ref), x: at, w: 1 }],
    },
  };
}

// Remove a column from one line; its share goes to the line's others. Merged
// areas and stacks crossing it shrink. A block sitting only in it, or a stack
// that is only it, must go first.
export function removeColumn<D extends GridDoc>(doc: D, ref: LineRef, index: number, names: Names = plainName): GridResult<D> {
  const line = getLine(doc.grid, ref);
  if (!line || index < 0 || index >= line.cols.length) return refuse("That column isn't on the grid.");
  const column: Slot = { ...lineOf(ref), x: index, w: 1 };
  if (line.cols.length === 1) return refuse(`${capital(lineName(ref))} keeps at least one column.`, { highlight: [column] });
  const inside = itemsIn(doc.blocks, ref).filter((block) => block.x === index && block.w === 1);
  if (inside.length)
    return refuse(`Move ${listNames(inside.map((block) => names(block.id)))} out of column ${index + 1} first.`, { highlight: inside.map(slotOf) });
  const top = !inStack(ref);
  const row = doc.grid.rows[ref.y];
  if (top && row.stacks.some((stack) => stack.x === index && stack.w === 1))
    return refuse(`Column ${index + 1} is split into a stack. Unstack it first.`, { highlight: [column] });
  const shares = removeShare(line.cols, index, "cols");
  if (!shares.ok) return refuse(shares.reason);
  let grid = withLine(doc.grid, ref, (l) => ({
    ...l,
    cols: shares.shares,
    merges: l.merges.map((m) => shrinkSpan(m, index)).filter((m): m is Span => Boolean(m && m.w >= 2)),
  }));
  if (top)
    grid = {
      rows: grid.rows.map((r, y) =>
        y === ref.y
          ? {
              ...r,
              stacks: r.stacks.map((s) => shrinkSpan(s, index)).filter((s): s is GridStack => Boolean(s)),
              ...(r.downs && { downs: r.downs.map((d) => shrinkSpan(d, index)).filter((d): d is Down => Boolean(d)) }),
            }
          : r),
    };
  const crossing = itemsIn(doc.blocks, ref).filter((block) => covers(block, index));
  const blocks = doc.blocks.map((block) => {
    if (block.removed) return block;
    if (sameLine(block, ref)) return shrinkSpan(block, index) ?? { ...block, x: Math.max(0, Math.min(block.x, shares.shares.length - 1)), w: 1 };
    if (top && inStack(block) && block.y === ref.y && block.at! > index) return { ...block, at: block.at! - 1 };
    return block;
  });
  const message = crossing.length
    ? `Remove column ${index + 1} of ${lineName(ref)}; ${listNames(crossing.map((block) => names(block.id)))} ${crossing.length > 1 ? "shrink" : "shrinks"}.`
    : `Remove column ${index + 1} of ${lineName(ref)}.`;
  return { ok: true, doc: withBlocks(doc, blocks, grid), outcome: { message, moves: [], highlight: [column] } };
}

// Rows about to get a new row at `at`: a merged-down cell that
// spans across `at` grows to include it (and ends there if the new row
// doesn't line up with it, fixDowns).
function growDowns(rows: GridRow[], at: number): GridRow[] {
  return rows.map((row, y) =>
    y < at && row.downs?.some((d) => y + d.h > at) ? { ...row, downs: row.downs.map((d) => (y + d.h > at ? { ...d, h: d.h + 1 } : d)) } : row);
}

// ---- Merge down across rows ------------------------------------------------

// Why a cell can't merge down now, or the cell below it that it would take in.
function mergeDownTarget(doc: GridDoc, slot: Slot, names: Names): { ok: true; y: number; below: Span; h: number } | Refusal {
  if (inStack(slot)) return refuse("A stack's cells can't merge down.", { highlight: [slot] });
  const row = doc.grid.rows[slot.y];
  if (row?.stacks.some((stack) => overlaps(stack, slot))) return refuse("A cell split into a stack can't merge down. Unstack it first.", { highlight: [slot] });
  if (!row || !isSlot(doc.grid, slot)) return refuse("Pick one cell or merged area to merge down.");
  const h = slotRows(doc.grid, slot);
  const y = slot.y + h;
  const next = doc.grid.rows[y];
  if (!next) return refuse(`${capital(placeName(slot))} is in the last row: add a row below it first.`, { highlight: [slot] });
  const edges = spanEdges(row.cols, slot);
  const stacked = next.stacks.find((stack) => {
    const [left, right] = spanEdges(next.cols, stack);
    return left < edges[1] && edges[0] < right;
  });
  if (stacked) return refuse(`The cell below in row ${y + 1} is split into a stack. Unstack it first.`, { highlight: [slot] });
  const below = spanWithEdges(next, edges);
  if (!below || !isSlot(doc.grid, { y, ...below }))
    return refuse(`Row ${y + 1} has no cell lined up with ${placeName(slot)}: give it the same column edges first.`, { highlight: [slot] });
  const inside = occupants(doc, { y, ...below });
  if (inside.length)
    return refuse(`Move ${listNames(inside.map((block) => names(block.id)))} out of the cell below first.`, { highlight: [{ y, ...below }] });
  return { ok: true, y, below, h };
}
export const mergeDownProblem = (doc: GridDoc, slot: Slot, names: Names = plainName) => {
  const target = mergeDownTarget(doc, slot, names);
  return target.ok ? undefined : target.reason;
};

// Merge a cell (or merged area) down into the cell below it, which has the
// same edges: one cell spanning the rows, its element stretched across them.
// A cell merged down already takes in one more row.
export function mergeDown<D extends GridDoc>(doc: D, slot: Slot, names: Names = plainName): GridResult<D> {
  const target = mergeDownTarget(doc, slot, names);
  if (!target.ok) return target;
  const h = target.h + 1;
  const grid: PageGridSpec = {
    rows: doc.grid.rows.map((row, y) =>
      y === slot.y ? { ...row, downs: [...(row.downs ?? []).filter((d) => !(d.x === slot.x && d.w === slot.w)), { x: slot.x, w: slot.w, h }].sort((a, b) => a.x - b.x) } : row),
  };
  const inside = occupants(doc, slot)[0];
  const span = `rows ${slot.y + 1}–${slot.y + h}`;
  const message = inside ? `Merge ${placeName(slot)} down: ${names(inside.id)} spans ${span}.` : `Merge ${placeName(slot)} down: it spans ${span}.`;
  return { ok: true, doc: withBlocks(doc, doc.blocks, grid), outcome: { message, moves: [], highlight: [slot] } };
}

// Unmerge a cell merged down: each row gets its own cell back, and its
// element stays in the top one.
export function unmergeDown<D extends GridDoc>(doc: D, slot: Slot, names: Names = plainName): GridResult<D> {
  const down = downAt(doc.grid, slot);
  if (!down) return refuse("That cell isn't merged down.", { highlight: [slot] });
  const grid: PageGridSpec = {
    rows: doc.grid.rows.map((row, y) => {
      if (y !== slot.y) return row;
      const next = { ...row, downs: (row.downs ?? []).filter((d) => d !== down) };
      if (!next.downs.length) delete (next as GridRow).downs;
      return next;
    }),
  };
  const inside = occupants(doc, slot)[0];
  const message = inside ? `Unmerge ${placeName(slot)}: ${names(inside.id)} stays in row ${slot.y + 1}.` : `Unmerge ${placeName(slot)}.`;
  return { ok: true, doc: withBlocks(doc, doc.blocks, grid), outcome: { message, moves: [], highlight: [slot] } };
}

// ---- A block of cells --------------------------------------------------------

// A cell's place by its edges: rows (a stack's own rows inside one stack) and
// shares of the width, so cells of rows with different columns compare.
type Box = { top: number; bottom: number; left: number; right: number };
const withinStack = (grid: PageGridSpec, slot: Slot): Box => {
  const [left, right] = spanEdges(getLine(grid, slot)!.cols, slot);
  return { top: slot.sub!, bottom: slot.sub! + 1, left, right };
};
const onRows = (grid: PageGridSpec, slot: Slot): Box => {
  const span = inStack(slot) ? stackAt(grid, slot.y, slot.at!)! : slot;
  const [left, right] = spanEdges(grid.rows[slot.y].cols, span);
  return { top: slot.y, bottom: slot.y + (inStack(slot) ? 1 : slotRows(grid, slot)), left, right };
};
const around = (boxes: Box[]): Box => ({
  top: Math.min(...boxes.map((box) => box.top)),
  bottom: Math.max(...boxes.map((box) => box.bottom)),
  left: Math.min(...boxes.map((box) => box.left)),
  right: Math.max(...boxes.map((box) => box.right)),
});
// Edges this close (in shares) count as the same when picking cells.
const EDGE_SLACK = 50;

// The cell at a place: its own, or the merged-down cell above that covers it.
export function cellAt(grid: PageGridSpec, cell: CellRef): Slot | undefined {
  const own = slotAt(grid, cell);
  if (own || inStack(cell) || !grid.rows[cell.y] || cell.x < 0 || cell.x >= grid.rows[cell.y].cols.length) return own;
  const [left, right] = spanEdges(grid.rows[cell.y].cols, { x: cell.x, w: 1 });
  return allSlots(grid).find((slot) => {
    if (inStack(slot) || slot.y >= cell.y || slot.y + slotRows(grid, slot) <= cell.y) return false;
    const box = onRows(grid, slot);
    return box.left < right && left < box.right;
  });
}

// The cells of the block between two cells, in reading order: a drag from one
// to the other, or a click and a Shift-click. Inside one stack the block is
// made of the stack's own rows; otherwise of whole rows, a stack counting with
// all its cells. A merged cell on the edge pulls the block out to its own
// edges. Empty when either cell isn't on the grid.
export function areaCells(grid: PageGridSpec, from: CellRef, to: CellRef = from): Slot[] {
  const a = cellAt(grid, from);
  const b = cellAt(grid, to);
  if (!a || !b) return [];
  if (sameSlot(a, b)) return [a];
  const oneStack = inStack(a) && inStack(b) && a.y === b.y && a.at === b.at;
  const boxOf = (slot: Slot) => (oneStack ? withinStack(grid, slot) : onRows(grid, slot));
  const all = allSlots(grid).filter((slot) => !oneStack || (slot.y === a.y && slot.at === a.at));
  let area = around([boxOf(a), boxOf(b)]);
  for (;;) {
    const cells = all.filter((slot) => {
      const box = boxOf(slot);
      return box.top < area.bottom && area.top < box.bottom && box.left < area.right - EDGE_SLACK && area.left + EDGE_SLACK < box.right;
    });
    const merged = cells.filter((slot) => slot.w > 1 || (!oneStack && slotRows(grid, slot) > 1)).map(boxOf);
    const next = around([area, ...merged]);
    if (JSON.stringify(next) === JSON.stringify(area)) return cells;
    area = next;
  }
}

// The picked cells of one line as one span: what the row actions act on.
export function cellsRun(cells: Slot[], anchor: Slot): Slot {
  const line = cells.filter((slot) => sameLine(slot, anchor));
  if (!line.length) return anchor;
  const x = Math.min(...line.map((slot) => slot.x));
  return { ...lineOf(anchor), x, w: Math.max(...line.map((slot) => slot.x + slot.w)) - x };
}

// What a block of cells spans, if it can be one cell: whole cells side by side
// with the same outer edges in every row.
function mergeTarget(doc: GridDoc, cells: Slot[], names: Names): { ok: true; area: Box; inside?: GridItem } | Refusal {
  const highlight = cells;
  if (cells.length < 2) return refuse("Select two or more cells first.", { highlight });
  if (cells.some(inStack))
    return refuse(
      cells.every((slot) => inStack(slot) && slot.y === cells[0].y && slot.at === cells[0].at)
        ? "A stack's cells merge along one of its rows, not down."
        : "A cell split into a stack can't be merged. Unstack it first.",
      { highlight },
    );
  const boxes = cells.map((slot) => onRows(doc.grid, slot));
  const area = around(boxes);
  for (let y = area.top; y < area.bottom; y++) {
    const across = boxes.filter((box) => box.top <= y && y < box.bottom).sort((a, b) => a.left - b.left);
    const whole = across.length > 0 && across[0].left === area.left && across[across.length - 1].right === area.right
      && across.every((box, index) => index === 0 || box.left === across[index - 1].right);
    if (!whole) return refuse("Those cells don't line up into one block: their rows need the same column edges first.", { highlight });
  }
  const inside = cells.flatMap((slot) => occupants(doc, slot));
  if (inside.length > 1)
    return refuse(`Move ${listNames(inside.map((block) => names(block.id)))} out first: a merged cell holds one element.`, { highlight: inside.map(slotOf) });
  if (inside[0]?.locked) return refuse(lockedReason(names, inside[0]), { highlight });
  return { ok: true, area, inside: inside[0] };
}
const oneLine = (doc: GridDoc, cells: Slot[]) =>
  cells.length > 1 && cells.every((slot) => sameLine(slot, cells[0]) && slotRows(doc.grid, slot) === 1);

// Why the picked cells can't become one cell, or undefined when they can.
export function mergeAreaProblem(doc: GridDoc, cells: Slot[], names: Names = plainName): string | undefined {
  const result = mergeArea(doc, cells, names);
  return result.ok ? undefined : result.reason;
}

// Merge a block of cells into one cell, across columns and rows. It holds one
// element, which fills it; with several inside, the merge is refused.
export function mergeArea<D extends GridDoc>(doc: D, cells: Slot[], names: Names = plainName): GridResult<D> {
  if (oneLine(doc, cells)) return mergeCells(doc, cellsRun(cells, cells[0]), names);
  const target = mergeTarget(doc, cells, names);
  if (!target.ok) return target;
  const { area, inside } = target;
  const spanIn = (row: GridRow): Span => {
    const starts = row.cols.map((_, x) => sum(row.cols.slice(0, x)));
    const x = starts.indexOf(area.left);
    const w = starts.filter((start) => start >= area.left && start < area.right).length;
    return { x, w };
  };
  const h = area.bottom - area.top;
  const grid: PageGridSpec = {
    rows: doc.grid.rows.map((row, y) => {
      if (y < area.top || y >= area.bottom) return row;
      const span = spanIn(row);
      const merges = [...row.merges.filter((m) => !overlaps(m, span)), ...(span.w > 1 ? [span] : [])].sort((a, b) => a.x - b.x);
      const downs = [...(row.downs ?? []).filter((d) => !overlaps(d, span)), ...(y === area.top && h > 1 ? [{ ...span, h }] : [])].sort((a, b) => a.x - b.x);
      const next: GridRow = { ...row, merges, downs };
      if (!downs.length) delete next.downs;
      return next;
    }),
  };
  const top: Slot = { y: area.top, ...spanIn(doc.grid.rows[area.top]) };
  const blocks = doc.blocks.map((block) => (block === inside ? place(block, top) : block));
  const where = `${range("row", area.top, h)}, ${range("column", top.x, top.w)}`;
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: {
      message: inside ? `Merge ${where}; ${names(inside.id)} fills it.` : `Merge ${where} into one cell.`,
      moves: inside && !sameSlot(slotOf(inside), top) ? [{ id: inside.id, from: slotOf(inside), to: top }] : [],
      highlight: [top],
    },
  };
}

// Whether a cell is merged, across columns or rows.
export const isMerged = (grid: PageGridSpec, cell: CellRef) => {
  const slot = slotAt(grid, cell);
  return Boolean(slot && (slot.w > 1 || slotRows(grid, slot) > 1));
};

// Split a merged cell back into all the cells it was made of, across columns
// and rows; its element goes to the first.
export function splitMerged<D extends GridDoc>(doc: D, cell: CellRef, names: Names = plainName): GridResult<D> {
  const slot = slotAt(doc.grid, cell);
  const down = slot && downAt(doc.grid, slot);
  if (!slot || !down) return unmergeRegion(doc, cell, names);
  const inside = occupants(doc, slot)[0];
  if (inside?.locked) return refuse(lockedReason(names, inside), { highlight: [slot] });
  const edges = spanEdges(doc.grid.rows[slot.y].cols, slot);
  const grid: PageGridSpec = {
    rows: doc.grid.rows.map((row, y) => {
      if (y < slot.y || y >= slot.y + down.h) return row;
      const span = spanWithEdges(row, edges);
      const next: GridRow = { ...row, merges: row.merges.filter((m) => !span || !overlaps(m, span)), downs: row.downs?.filter((d) => d !== down) };
      if (!next.downs?.length) delete next.downs;
      return next;
    }),
  };
  const first: Slot = { y: slot.y, x: slot.x, w: 1 };
  const blocks = doc.blocks.map((block) => (block === inside ? place(block, first) : block));
  const message = inside ? `Split ${placeName(slot)} back into its cells; ${names(inside.id)} goes to ${placeName(first)}.` : `Split ${placeName(slot)} back into its cells.`;
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: { message, moves: inside && slot.w > 1 ? [{ id: inside.id, from: slot, to: first }] : [], highlight: [slot] },
  };
}

// ---- Drop rules ------------------------------------------------------------

// Where a dragged element is dropped: a cell (or merged area), or the space
// between rows (`between` is the new row's index; the row count is under the
// last row).
export type DropTarget = CellRef | { between: number };

// Drop a block, on the page and in the Grid tab's map:
// - onto an empty cell: it goes in;
// - onto a filled cell: a new row is added below that cell's row (below the
//   bottom of a merged-down cell's rows; a stack's cell: a new stack row
//   below), with the same columns, the occupant moves down into it in the
//   same columns, and the dropped block takes the cell;
// - onto the space under the last row or between rows: a new row there holds it.
// One result, so one undo step.
export function dropBlock<D extends GridDoc>(
  doc: D,
  id: string,
  target: DropTarget,
  names: Names = plainName,
): GridResult<D> {
  const block = findShown(doc, id);
  if (!block) return refuse("That block isn't on the grid.");
  if ("between" in target) {
    if (block.locked) return refuse(lockedReason(names, block), { highlight: [slotOf(block)] });
    if (doc.grid.rows.length >= MAX_GRID_ROWS) return refuse(`A grid holds at most ${MAX_GRID_ROWS} rows.`);
    const at = Math.max(0, Math.min(target.between, doc.grid.rows.length));
    const rows = growDowns(doc.grid.rows, at);
    rows.splice(at, 0, newRow());
    const slot: Slot = { y: at, x: 0, w: 1 };
    const shifted = doc.blocks.map((b) => (!b.removed && b.y >= at ? { ...b, y: b.y + 1 } : b));
    const blocks = shifted.map((b) => (b.id === id && blockShown(b) ? place(b, slot) : b));
    const where = at === 0 ? "a new row at the top" : at === doc.grid.rows.length ? "a new row at the bottom" : `a new row between rows ${at} and ${at + 1}`;
    return {
      ok: true,
      doc: withBlocks(doc, blocks, { rows }),
      outcome: { message: `Move ${names(id)} to ${where}.`, moves: [{ id, from: slotOf(block), to: slot }], highlight: [slot] },
    };
  }
  const slot = slotAt(doc.grid, target);
  if (!slot) return refuse("That place isn't a cell of the grid.");
  const other = occupant(doc, slot);
  if (!other || other === block) return moveBlock(doc, id, target, names);
  if (block.locked) return refuse(lockedReason(names, block), { highlight: [slotOf(block)] });
  if (other.locked) return refuse(lockedReason(names, other), { highlight: [slot] });
  const from = slotOf(block);
  if (inStack(slot)) {
    const stack = stackAt(doc.grid, slot.y, slot.at!);
    const line = stack?.rows[slot.sub!];
    if (!stack || !line) return refuse("That stack row isn't on the grid.");
    if (stack.rows.length >= MAX_GRID_ROWS) return refuse(`A stack holds at most ${MAX_GRID_ROWS} rows.`);
    const sub = slot.sub! + 1;
    const lines = [...stack.rows];
    lines.splice(sub, 0, { height: line.height, cols: [...line.cols], merges: line.merges.map((m) => ({ ...m })) });
    const grid: PageGridSpec = {
      rows: doc.grid.rows.map((row, y) => (y === slot.y ? { ...row, stacks: row.stacks.map((s) => (s === stack ? { ...s, rows: lines } : s)) } : row)),
    };
    const down: Slot = { ...slot, sub };
    const blocks = doc.blocks.map((b) => {
      if (b === other) return place(b, down);
      if (b === block) return place(b, slot);
      return !b.removed && b.y === slot.y && inStack(b) && b.at === slot.at && b.sub! >= sub ? { ...b, sub: b.sub! + 1 } : b;
    });
    return {
      ok: true,
      doc: withBlocks(doc, blocks, grid),
      outcome: {
        message: `Move ${names(id)} to ${placeName(slot)}; ${names(other.id)} moves down to a new stack row below it.`,
        moves: [{ id, from, to: slot }, { id: other.id, from: slot, to: down }],
        highlight: [slot, down],
      },
    };
  }
  if (doc.grid.rows.length >= MAX_GRID_ROWS) return refuse(`A grid holds at most ${MAX_GRID_ROWS} rows.`);
  const top = doc.grid.rows[slot.y];
  const at = slot.y + slotRows(doc.grid, slot);
  const rows = growDowns(doc.grid.rows, at);
  rows.splice(at, 0, { height: top.height, cols: [...top.cols], merges: top.merges.map((m) => ({ ...m })), stacks: [] });
  const down: Slot = { y: at, x: slot.x, w: slot.w };
  const blocks = doc.blocks.map((b) => {
    if (b === other) return place(b, down);
    if (b === block) return place(b, slot);
    return !b.removed && b.y >= at ? { ...b, y: b.y + 1 } : b;
  });
  return {
    ok: true,
    doc: withBlocks(doc, blocks, { rows }),
    outcome: {
      message: `Move ${names(id)} to ${placeName(slot)}; ${names(other.id)} moves down to new row ${at + 1}.`,
      moves: [{ id, from, to: slot }, { id: other.id, from: slot, to: down }],
      highlight: [slot, down],
    },
  };
}

// ---- The whole grid at once ------------------------------------------------

// Equal columns: every row (and stack row) splits its width evenly between
// its cells; a merged area's columns share its part evenly.
export function equalAllColumns<D extends GridDoc>(doc: D): GridResult<D> {
  const even = (line: GridLine, hosts: Span[]): number[] => {
    const cells: Span[] = [];
    for (let x = 0; x < line.cols.length; ) {
      const span = hosts.find((h) => covers(h, x)) ?? line.merges.find((m) => covers(m, x)) ?? { x, w: 1 };
      cells.push(span);
      x = span.x + span.w;
    }
    const parts = apportion(cells.map(() => 1), SHARE_TOTAL);
    return cells.flatMap((cell, k) => apportion(Array.from({ length: cell.w }, () => 1), parts[k]));
  };
  const rows = doc.grid.rows.map((row) => ({
    ...row,
    cols: even(row, row.stacks),
    stacks: row.stacks.map((stack) => ({ ...stack, rows: stack.rows.map((line) => ({ ...line, cols: even(line, []) })) })),
  }));
  const next = withBlocks(doc, doc.blocks, { rows });
  const lost = doc.grid.rows.reduce((n, row, y) => n + (row.downs?.length ?? 0) - (next.grid.rows[y].downs?.length ?? 0), 0);
  const message = `Every row splits its width evenly between its cells.${lost ? ` ${lost} merged-down ${lost === 1 ? "cell no longer lines up and is" : "cells no longer line up and are"} unmerged.` : ""}`;
  return { ok: true, doc: next, outcome: { message, moves: [], highlight: [] } };
}

// Fit content: every row (and stack row) as tall as its tallest element,
// measured on screen (`content` by line), within 40–2000 px. A cell merged
// down counts its span: when its element is taller than its rows
// and the gaps between them, its last row grows by the difference.
export function fitAllRows<D extends GridDoc>(
  doc: D,
  content: (ref: LineRef) => number,
  spanning: (slot: Slot) => number,
  gap: number,
): GridResult<D> {
  const heights = doc.grid.rows.map((_, y) => clampRow(content({ y })));
  doc.grid.rows.forEach((row, y) =>
    (row.downs ?? []).forEach((down) => {
      const need = spanning({ y, x: down.x, w: down.w });
      const have = sum(heights.slice(y, y + down.h)) + gap * (down.h - 1);
      const last = y + down.h - 1;
      if (need > have && heights[last] !== undefined) heights[last] = clampRow(heights[last] + need - have);
    }));
  const rows = doc.grid.rows.map((row, y) => ({
    ...growingRow(row),
    height: heights[y],
    stacks: row.stacks.map((stack) => ({ ...stack, rows: stack.rows.map((line, sub) => ({ ...line, height: clampRow(content({ y, at: stack.x, sub })) })) })),
  }));
  return {
    ok: true,
    doc: withBlocks(doc, doc.blocks, { rows }),
    outcome: { message: "Every row fits its content: as tall as its tallest element.", moves: [], highlight: [] },
  };
}

// Where rows are added and removed: the page's rows, or one stack's sub-rows.
// The most columns a row of a page's own grid can be given; a grid inside a card
// or an organizer takes MAX_GRID_COLUMNS. A wider row saved before keeps its columns.
export const MAX_PAGE_COLUMNS = 3;
// A new row's columns: the row's it copies, or as many equal ones as it may have.
const columnsLike = (cols: number[], max: number) => (cols.length > max ? apportion(Array<number>(max).fill(1), SHARE_TOTAL) : cols);
export type RowScope = { y?: undefined } | { y: number; at: number };
const scopeStack = (grid: PageGridSpec, scope: RowScope) => (scope.y === undefined ? undefined : stackAt(grid, scope.y, scope.at));
const scopeLine = (scope: RowScope, index: number): LineRef => (scope.y === undefined ? { y: index } : { y: scope.y, at: scope.at, sub: index });

// Add a row at position `at`: 180 px tall (a stack's sub-row: its
// neighbour's height), with its neighbour's columns, or row `like`'s (+ Row
// above). The other rows keep their heights and columns.
export function addRow<D extends GridDoc>(doc: D, scope: RowScope, at: number, like?: number, maxColumns: number = MAX_GRID_COLUMNS): GridResult<D> {
  if (scope.y === undefined) {
    const count = doc.grid.rows.length;
    if (count >= MAX_GRID_ROWS) return refuse(`A grid holds at most ${MAX_GRID_ROWS} rows.`);
    const neighbour = doc.grid.rows[like ?? Math.max(0, Math.min(at - 1, count - 1))];
    const rows = growDowns(doc.grid.rows, at);
    rows.splice(at, 0, newRow(columnsLike(neighbour?.cols ?? [SHARE_TOTAL], maxColumns)));
    const blocks = doc.blocks.map((block) => (!block.removed && block.y >= at ? { ...block, y: block.y + 1 } : block));
    const slot: Slot = { y: at, x: 0, w: rows[at].cols.length };
    return {
      ok: true,
      doc: withBlocks(doc, blocks, { rows }),
      outcome: { message: `Add row ${at + 1}, ${NEW_ROW} px tall; the other rows keep theirs.`, moves: [], highlight: [slot] },
    };
  }
  const stack = scopeStack(doc.grid, scope);
  if (!stack) return refuse("That stack isn't on the grid.");
  if (stack.rows.length >= MAX_GRID_ROWS) return refuse(`A stack holds at most ${MAX_GRID_ROWS} rows.`);
  const neighbour = stack.rows[Math.max(0, Math.min(at - 1, stack.rows.length - 1))];
  const lines = [...stack.rows];
  lines.splice(at, 0, newLine(columnsLike(neighbour.cols, maxColumns), neighbour.height));
  const grid: PageGridSpec = {
    rows: doc.grid.rows.map((row, y) => (y === scope.y ? { ...row, stacks: row.stacks.map((s) => (s === stack ? { ...s, rows: lines } : s)) } : row)),
  };
  const blocks = doc.blocks.map((block) =>
    !block.removed && block.y === scope.y && inStack(block) && block.at === scope.at && block.sub! >= at ? { ...block, sub: block.sub! + 1 } : block);
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: { message: `Add stack row ${at + 1} in row ${scope.y + 1}.`, moves: [], highlight: [{ ...scopeLine(scope, at), x: 0, w: neighbour.cols.length }] },
  };
}

// Remove a row (or a stack's sub-row) holding no element. The others keep
// their heights. A stack keeps at least two rows: Unstack instead.
export function removeRow<D extends GridDoc>(doc: D, scope: RowScope, index: number, names: Names = plainName): GridResult<D> {
  if (scope.y === undefined) {
    const row = doc.grid.rows[index];
    if (!row) return refuse("That row isn't on the grid.");
    const whole: Slot = { y: index, x: 0, w: row.cols.length };
    if (doc.grid.rows.length === 1) return refuse("A grid keeps at least one row.", { highlight: [whole] });
    const inside = itemsInRow(doc.blocks, index);
    if (inside.length)
      return refuse(`Move ${listNames(inside.map((block) => names(block.id)))} out of row ${index + 1} first.`, { highlight: inside.map(slotOf) });
    // A merged-down cell spanning the row spans one row less.
    const rows = doc.grid.rows
      .map((r, y) => (y < index && r.downs ? { ...r, downs: r.downs.map((d) => (y + d.h > index ? { ...d, h: d.h - 1 } : d)) } : r))
      .filter((_, y) => y !== index);
    // Hidden and deleted blocks keep a restore hint inside the grid.
    const blocks = doc.blocks.map((block) => {
      if (block.removed || block.y < index) return block;
      if (block.y > index) return { ...block, y: block.y - 1 };
      return place(block, { y: Math.min(index, rows.length - 1), x: 0, w: 1 });
    });
    return { ok: true, doc: withBlocks(doc, blocks, { rows }), outcome: { message: `Remove row ${index + 1}.`, moves: [], highlight: [whole] } };
  }
  const stack = scopeStack(doc.grid, scope);
  const line = stack?.rows[index];
  if (!stack || !line) return refuse("That stack row isn't on the grid.");
  const ref = scopeLine(scope, index);
  const whole: Slot = { ...ref, x: 0, w: line.cols.length };
  if (stack.rows.length <= 2) return refuse("A stack keeps at least two rows. Unstack it instead.", { highlight: [whole] });
  const inside = itemsIn(doc.blocks, ref);
  if (inside.length)
    return refuse(`Move ${listNames(inside.map((block) => names(block.id)))} out of ${lineName(ref)} first.`, { highlight: inside.map(slotOf) });
  const grid: PageGridSpec = {
    rows: doc.grid.rows.map((row, y) =>
      y === scope.y ? { ...row, stacks: row.stacks.map((s) => (s === stack ? { ...s, rows: s.rows.filter((_, k) => k !== index) } : s)) } : row),
  };
  const blocks = doc.blocks.map((block) => {
    if (block.removed || block.y !== scope.y || !inStack(block) || block.at !== scope.at || block.sub! < index) return block;
    if (block.sub! > index) return { ...block, sub: block.sub! - 1 };
    return place(block, { ...scopeLine(scope, Math.min(index, stack.rows.length - 2)), x: 0, w: 1 });
  });
  return { ok: true, doc: withBlocks(doc, blocks, grid), outcome: { message: `Remove ${lineName(ref)}.`, moves: [], highlight: [whole] } };
}

// A line's height in px, exactly (refused outside 40–2000 px), or
// clamped to the range (dragging an edge).
export function setLineHeight<D extends GridDoc>(doc: D, ref: LineRef, value: number, content?: number): GridResult<D> {
  const line = getLine(doc.grid, ref);
  if (!line) return refuse("That row isn't on the grid.");
  const target = Math.round(value);
  if (target < MIN_ROW) return refuse(`${capital(lineName(ref))} can't be under ${MIN_ROW} px.`);
  if (target > MAX_ROW) return refuse(`${capital(lineName(ref))} can't be over ${MAX_ROW} px.`);
  const grid = withHeight(doc.grid, ref, target, content);
  return {
    ok: true,
    doc: withBlocks(doc, doc.blocks, grid),
    outcome: { message: heightMessage(grid, ref), moves: [], highlight: [] },
  };
}
// quick actions on a row.
// Equal columns: each of the line's columns 100/n %.
export function equalColumns<D extends GridDoc>(doc: D, ref: LineRef): GridResult<D> {
  const line = getLine(doc.grid, ref);
  if (!line) return refuse("That row isn't on the grid.");
  const cols = apportion(line.cols.map(() => 1), SHARE_TOTAL);
  const message = cols.length === 1
    ? `${capital(lineName(ref))} has one column, already 100%.`
    : `${capital(lineName(ref))}'s ${cols.length} columns are each ${cols[cols.length - 1] / 100}%.`;
  return { ok: true, doc: withBlocks(doc, doc.blocks, withLine(doc.grid, ref, (l) => ({ ...l, cols }))), outcome: { message, moves: [], highlight: [] } };
}
// Fit content: the line as tall as its content (measured on screen), within
// 40–2000 px.
export function fitLineHeight<D extends GridDoc>(doc: D, ref: LineRef, content: number): GridResult<D> {
  const line = getLine(doc.grid, ref);
  if (!line) return refuse("That row isn't on the grid.");
  const height = clampRow(content);
  return {
    ok: true,
    // As tall as its content, so it grows with it again.
    doc: withBlocks(doc, doc.blocks, withHeight(doc.grid, ref, height, height)),
    outcome: { message: `${capital(lineName(ref))} fits its content: ${height} px tall.`, moves: [], highlight: [] },
  };
}
// Duplicate row: a copy of row y's height, columns, merges and stacks, with
// empty cells, directly below it.
export function duplicateRow<D extends GridDoc>(doc: D, y: number): GridResult<D> {
  const row = doc.grid.rows[y];
  if (!row) return refuse("That row isn't on the grid.");
  if (doc.grid.rows.length >= MAX_GRID_ROWS) return refuse(`A grid holds at most ${MAX_GRID_ROWS} rows.`);
  const copy: GridRow = {
    height: row.height,
    cols: [...row.cols],
    merges: row.merges.map((m) => ({ ...m })),
    stacks: row.stacks.map((stack) => ({ ...stack, rows: stack.rows.map((line) => ({ ...line, cols: [...line.cols], merges: line.merges.map((m) => ({ ...m })) })) })),
  };
  const rows = growDowns(doc.grid.rows, y + 1);
  rows.splice(y + 1, 0, copy);
  const blocks = doc.blocks.map((block) => (!block.removed && block.y > y ? { ...block, y: block.y + 1 } : block));
  return {
    ok: true,
    doc: withBlocks(doc, blocks, { rows }),
    outcome: { message: `Row ${y + 2} copies row ${y + 1}'s height and columns, with empty cells.`, moves: [], highlight: [{ y: y + 1, x: 0, w: copy.cols.length }] },
  };
}
export const resizeLine = <D extends GridDoc>(doc: D, ref: LineRef, value: number, content?: number): D =>
  withBlocks(doc, doc.blocks, withHeight(doc.grid, ref, clampRow(value), content));
// What the editor says about a line's height after an edge is dragged.
export const resizedMessage = (doc: GridDoc, ref: LineRef) => heightMessage(doc.grid, ref);
// One column of a line to an exact share; the line's others scale to fit.
export function setColumnShare<D extends GridDoc>(doc: D, ref: LineRef, index: number, value: number): GridResult<D> {
  const line = getLine(doc.grid, ref);
  if (!line) return refuse("That row isn't on the grid.");
  const result = setShare(line.cols, index, value, "cols");
  if (!result.ok) return refuse(result.reason);
  return {
    ok: true,
    doc: withBlocks(doc, doc.blocks, withLine(doc.grid, ref, (l) => ({ ...l, cols: result.shares }))),
    outcome: { message: `Column ${index + 1} of ${lineName(ref)} is ${value / 100}%; its other columns scale to fit.`, moves: [], highlight: [] },
  };
}
// The divider after column `index` of one line, dragged: only it and the next
// column of that line change.
export const dragLineDivider = <D extends GridDoc>(doc: D, ref: LineRef, index: number, first: number): D =>
  withBlocks(doc, doc.blocks, withLine(doc.grid, ref, (l) => ({ ...l, cols: dragDivider(l.cols, index, first) })));

// Split a row's cell or merged area into a stack of `count` sub-rows, each
// one column wide and the row's height shared between them; its element goes
// to the first sub-row. A stack's own cells aren't split again.
export function splitIntoStack<D extends GridDoc>(doc: D, slot: Slot, count = 2, names: Names = plainName): GridResult<D> {
  if (inStack(slot)) return refuse("A stack's cells can't be split again.", { highlight: [slot] });
  const row = doc.grid.rows[slot.y];
  if (row?.stacks.some((stack) => overlaps(stack, slot))) return refuse("That cell is already a stack.", { highlight: [slot] });
  if (!row || !isSlot(doc.grid, slot)) return refuse("Pick one cell or merged area to split.");
  if (downAt(doc.grid, slot)) return refuse("A cell merged down can't be split into a stack. Unmerge it first.", { highlight: [slot] });
  if (count < 2 || count > MAX_GRID_ROWS) return refuse(`A stack has 2 to ${MAX_GRID_ROWS} rows.`);
  const all = occupants(doc, slot);
  const inside = all[0];
  const locked = all.find((block) => block.locked);
  if (locked) return refuse(lockedReason(names, locked), { highlight: [slot] });
  const height = clampRow(row.height / count);
  const stack: GridStack = { x: slot.x, w: slot.w, rows: Array.from({ length: count }, () => newLine([SHARE_TOTAL], height)) };
  const grid: PageGridSpec = {
    rows: doc.grid.rows.map((r, y) => (y === slot.y ? { ...growingRow(r), stacks: [...r.stacks, stack].sort((a, b) => a.x - b.x) } : r)),
  };
  const first: Slot = { y: slot.y, at: slot.x, sub: 0, x: 0, w: 1 };
  const blocks = doc.blocks.map((block) => (all.includes(block) ? place(block, first) : block));
  const message = `Split ${placeName(slot)} into a stack of ${counted(count, "row")}${inside ? `; ${names(inside.id)} goes to its first row` : ""}.`;
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: { message, moves: inside ? [{ id: inside.id, from: slot, to: first }] : [], highlight: [slot] },
  };
}

// Turn a stack back into one cell (or merged area). It holds one element at
// most, which fills the cell.
export function unstack<D extends GridDoc>(doc: D, y: number, at: number, names: Names = plainName): GridResult<D> {
  const stack = stackAt(doc.grid, y, at);
  if (!stack) return refuse("That cell isn't a stack.");
  const host: Slot = { y, x: stack.x, w: stack.w };
  const inside = itemsInStack(doc.blocks, y, at);
  if (inside.length > 1)
    return refuse(`Move ${listNames(inside.map((block) => names(block.id)))} out first: a cell holds one element.`, { highlight: inside.map(slotOf) });
  if (inside[0]?.locked) return refuse(lockedReason(names, inside[0]), { highlight: [host] });
  const grid: PageGridSpec = { rows: doc.grid.rows.map((row, k) => (k === y ? { ...row, stacks: row.stacks.filter((s) => s !== stack) } : row)) };
  const blocks = doc.blocks.map((block) => {
    if (block === inside[0]) return place(block, host);
    // Hidden and deleted blocks of the stack keep a hint in the cell.
    if (!block.removed && block.y === y && inStack(block) && block.at === at) return place(block, host);
    return block;
  });
  const message = inside[0] ? `Unstack ${placeName(host)}; ${names(inside[0].id)} fills it.` : `Unstack ${placeName(host)}.`;
  return {
    ok: true,
    doc: withBlocks(doc, blocks, grid),
    outcome: { message, moves: inside[0] ? [{ id: inside[0].id, from: slotOf(inside[0]), to: host }] : [], highlight: [host] },
  };
}

// Puts a block (new, or restored) into an empty slot, or into a new
// one-column row at the bottom. Replaces a block of the same id in place.
function putBlock<D extends GridDoc>(doc: D, block: D["blocks"][number], target: Target, names: Names, verb: string): GridResult<D> {
  let base: D = doc;
  let slot: Slot;
  if (target === "bottom") {
    if (doc.grid.rows.length >= MAX_GRID_ROWS) return refuse(`A grid holds at most ${MAX_GRID_ROWS} rows.`);
    base = withBlocks(doc, doc.blocks, { rows: [...doc.grid.rows, newRow()] });
    slot = { y: doc.grid.rows.length, x: 0, w: 1 };
  } else {
    const found = slotAt(doc.grid, target);
    if (!found) return refuse("That place isn't a cell of the grid.");
    slot = found;
    const other = occupant(doc, slot);
    if (other && other.id !== block.id) return refuse(`That cell holds ${names(other.id)}. Pick an empty one.`, { highlight: [slot] });
  }
  const placed = place(block, slot);
  const exists = base.blocks.some((b) => b.id === block.id);
  const blocks = exists ? base.blocks.map((b) => (b.id === block.id ? placed : b)) : [...base.blocks, placed];
  return {
    ok: true,
    doc: withBlocks(base, blocks),
    outcome: {
      message: `${names(block.id)} ${verb} ${target === "bottom" ? "a new row at the bottom" : placeName(slot)}.`,
      moves: [{ id: block.id, from: null, to: slot }],
      highlight: [slot],
    },
  };
}

// Add a new block (Add card, Add text) into a chosen empty slot, or a new row
// at the bottom.
export function addBlock<D extends GridDoc>(doc: D, block: D["blocks"][number], target: Target, names: Names = plainName): GridResult<D> {
  return putBlock(doc, block, target, names, "goes into");
}

// A new block dropped between two rows (or above the first) goes
// into a new one-column row there, 20% of the screen high; the rows below move
// down one.
export function addBlockInNewRow<D extends GridDoc>(doc: D, block: D["blocks"][number], at: number, names: Names = plainName): GridResult<D> {
  if (doc.grid.rows.length >= MAX_GRID_ROWS) return refuse(`A grid holds at most ${MAX_GRID_ROWS} rows.`);
  const y = Math.max(0, Math.min(at, doc.grid.rows.length));
  const rows = [...doc.grid.rows];
  rows.splice(y, 0, newRow());
  const moved = doc.blocks.map((b) => (!b.removed && b.y >= y ? { ...b, y: b.y + 1 } : b));
  const slot: Slot = { y, x: 0, w: 1 };
  const blocks = [...moved, place(block, slot)];
  const where = y === 0 ? "a new row at the top" : y === doc.grid.rows.length ? "a new row at the bottom" : `a new row between rows ${y} and ${y + 1}`;
  return {
    ok: true,
    doc: withBlocks(doc, blocks, { rows }),
    outcome: { message: `${capital(names(block.id))} goes into ${where}, ${NEW_ROW} px tall.`, moves: [{ id: block.id, from: null, to: slot }], highlight: [slot] },
  };
}

// Show a hidden block or restore a deleted one: to its last place when that
// is still one empty slot, else to the place the Admin picks.
export function restoreBlock<D extends GridDoc>(doc: D, id: string, target?: Target, names: Names = plainName): GridResult<D> {
  const block = doc.blocks.find((b) => b.id === id);
  if (!block || block.removed) return refuse("That block can't be restored.");
  const restored = { ...block } as D["blocks"][number];
  delete restored.hidden;
  delete restored.deleted;
  if (target) return putBlock(doc, restored, target, names, "returns to");
  const hint = slotOf(block);
  if (isSlot(doc.grid, hint) && !occupant(doc, hint)) return putBlock(doc, restored, hint, names, "returns to");
  return refuse(`${names(id)}'s last place is taken or gone. Pick an empty cell, or a new row at the bottom.`, { needsPlace: true });
}

// ---- The page's last card --------------------------------------------------------------

// Why these blocks can't be hidden or deleted: together they are every card
// showing on the page (`rendered`, the built-ins drawn here), which always keeps one.
export const LAST_CARD = "A page always shows at least one card, so its last one can't be hidden or deleted.";
export function lastCardProblem(blocks: readonly LayoutBlock[], rendered: { has: (id: string) => boolean }, ids: readonly string[]): string | undefined {
  const shown = blocks.filter((block) => isPageCard(block) && blockShown(block) && (block.kind !== "builtin" || rendered.has(block.id)));
  return shown.length && shown.every((block) => ids.includes(block.id)) ? LAST_CARD : undefined;
}

// Back to its last place, else the first empty cell, else a new row at the bottom.
function showBlock(doc: LayoutDoc, id: string): LayoutDoc {
  const back = restoreBlock(doc, id);
  if (back.ok) return back.doc;
  const placed = restoreBlock(doc, id, emptySlots(doc)[0] ?? "bottom");
  return placed.ok ? placed.doc : doc;
}
// Show All Cards, on a page whose cards are all hidden: every hidden card shows
// again. Deleted cards stay deleted, unless the page would still show none:
// then the page's own cards drawn here come back too, whether they wait in
// Deleted or were deleted for good.
export function showAllCards(doc: LayoutDoc, builtins: CodeBlock[]): LayoutDoc {
  const rendered = new Set(builtins.map((block) => block.id));
  let next = doc;
  for (const block of doc.blocks) if (block.kind === "builtin" && block.hidden && !block.deleted && !block.removed) next = showBlock(next, block.id);
  if (next.blocks.some((block) => isPageCard(block) && blockShown(block) && (block.kind !== "builtin" || rendered.has(block.id)))) return next;
  for (const { id } of builtins) next = showBlock(next, id);
  const removed = (block: LayoutBlock) => block.kind === "builtin" && block.removed && rendered.has(block.id);
  return next.blocks.some(removed) ? withCodeBlocks({ ...next, blocks: next.blocks.filter((block) => !removed(block)) }, builtins) : next;
}

// A restored box: back to its last cell when that is still one free
// cell or merged area, else the first empty cell, else a new row at the bottom.
export function placeRestoredBox(container: BoxGrid, id: string): BoxGrid {
  const doc = boxGridDoc(container);
  const box = doc.blocks.find((b) => b.id === id);
  if (!box) return container;
  const others = { ...doc, blocks: doc.blocks.filter((b) => b.id !== id) };
  if (isSlot(doc.grid, slotOf(box)) && !occupant(others, slotOf(box))) return container;
  const empty = emptySlots(others)[0];
  const result = addBlock(others, { ...box, x: 0, y: 0, w: 1, h: 1 }, empty ?? "bottom");
  return result.ok ? fromBoxGridDoc(result.doc) : container;
}

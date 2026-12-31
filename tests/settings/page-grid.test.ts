import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSaveSchema, layoutDocSchema, layoutProblems, savedLayoutSchema, type LayoutBlock, type LayoutDoc, type LayoutDocV1, type LayoutDocV4 } from "../../shared/layout";
import { renameLayoutDoc } from "../../shared/live-edit-renames";
import {
  allCardsHidden,
  apportion,
  asLatest,
  blockShown,
  closeUp,
  boxRowsToPx,
  convertV4,
  codeDefaultGrid,
  codeRow,
  convertV1,
  convertV2,
  emptyRows,
  gridProblems,
  lineFolded,
  MAX_GRID_ROWS,
  MAX_ROW,
  MIN_ROW,
  MIN_SHARE,
  newLine,
  newRow,
  NEW_ROW,
  SHARE_TOTAL,
  viewGrid,
  withCodeBlocks,
  type GridResult,
  type GridRow,
} from "../../shared/page-grid";
import {
  addBlock,
  addColumn,
  addRow,
  allSlots,
  columnEdge,
  dragDivider,
  dragLineDivider,
  duplicateRow,
  emptySlots,
  equalColumns,
  fitLineHeight,
  insertShare,
  LAST_CARD,
  lastCardProblem,
  mergeCells,
  moveBlock,
  placementOf,
  removeColumn,
  removeRow,
  removeShare,
  resizeLine,
  resizeRow,
  restoreBlock,
  setColumnShare,
  setLineHeight,
  setShare,
  showAllCards,
  splitIntoStack,
  trackPixels,
  unmergeRegion,
  unstack,
} from "../../shared/page-grid-edit";

// The page grid model, version 5 and 6: each row has
// its own height (px; version 5 stored a % of the screen) and its
// own columns; cells split into
// stacks instead of merging across rows. Track math, editing operations,
// conversion of saved layouts, the schema's invariants and view-mode pruning.

const builtin = (id: string, x: number, y: number, w = 1, h = 1, extra: Partial<LayoutBlock> = {}): LayoutBlock =>
  ({ kind: "builtin", id, x, y, w, h, ...extra }) as LayoutBlock;
const row = (cols: number[], height: number, extra: Partial<GridRow> = {}): GridRow => ({ ...newRow(cols, height), ...extra });
// Every row with the same columns.
const grid = (cols: number[], heights: number[], blocks: LayoutBlock[]): LayoutDoc => ({
  ...emptyLayout(),
  grid: { rows: heights.map((height) => row(cols, height)) },
  blocks,
});
const rowsDoc = (rows: GridRow[], blocks: LayoutBlock[]): LayoutDoc => ({ ...emptyLayout(), grid: { rows }, blocks });
const ok = <D,>(result: GridResult<D>) => {
  if (!result.ok) throw new Error(`Refused: ${result.reason}`);
  return result;
};
const total = (shares: number[]) => shares.reduce((a, b) => a + b, 0);
const v4 = (cols: number[], rows: number[], blocks: LayoutBlock[], regions: { x: number; y: number; w: number; h: number }[] = []): LayoutDocV4 =>
  ({ version: 4, grid: { cols, rows, regions }, blocks, tables: {}, fieldBoxes: {} }) as LayoutDocV4;

describe("row math (px)", () => {
  it("resizing a row changes only that row, to whole px, between 40 and 2000 px", () => {
    expect(resizeRow([200, 300, 250], 0, 350)).toEqual([350, 300, 250]);
    expect(resizeRow([200, 300], 1, 333.4)).toEqual([200, 333]);
    expect(resizeRow([200, 300], 0, 10)).toEqual([MIN_ROW, 300]);
    expect(resizeRow([200, 300], 0, 99999)).toEqual([MAX_ROW, 300]);
  });

  it("an exact height changes only that row; under 40 px or over 2000 px is refused with a reason", () => {
    expect(setShare([200, 300, 250], 1, 250)).toEqual({ ok: true, shares: [200, 250, 250] });
    expect(setShare([900], 0, 400)).toEqual({ ok: true, shares: [400] });
    expect(setShare([200, 300], 0, 39)).toMatchObject({ ok: false, reason: "Row 1 can't be under 40 px." });
    expect(setShare([200, 300], 1, 2001)).toMatchObject({ ok: false, reason: "Row 2 can't be over 2000 px." });
  });

  it("adding a row inserts a 180 px row and removing one leaves the others alone", () => {
    expect(insertShare([5000, 5000], 1)).toEqual({ ok: true, shares: [5000, NEW_ROW, 5000] });
    expect(insertShare([3000], 0)).toEqual({ ok: true, shares: [NEW_ROW, 3000] });
    expect(removeShare([2000, 3000, 5000], 0)).toEqual({ ok: true, shares: [3000, 5000] });
    expect(removeShare([10000], 0)).toMatchObject({ ok: false });
  });

  it("rows need not total anything", () => {
    const tall = grid([10000], [1800, 1900], [builtin("a", 0, 0), builtin("b", 0, 1)]);
    const short = grid([10000], [100], [builtin("a", 0, 0)]);
    expect(gridProblems(tall)).toEqual([]);
    expect(gridProblems(short)).toEqual([]);
  });
});

describe("column math", () => {
  it("dragging a divider changes only its two tracks and keeps their sum", () => {
    expect(dragDivider([3000, 7000], 0, 3500)).toEqual([3500, 6500]);
    expect(dragDivider([2000, 3000, 5000], 1, 4000)).toEqual([2000, 4000, 4000]);
    // Neither side goes under 1%.
    expect(dragDivider([3000, 7000], 0, -500)).toEqual([MIN_SHARE, 9900]);
    expect(dragDivider([3000, 7000], 0, 20000)).toEqual([9900, MIN_SHARE]);
  });

  it("an exact percentage rescales the other tracks proportionally", () => {
    expect(setShare([3333, 3333, 3334], 0, 3000, "cols")).toEqual({ ok: true, shares: [3000, 3500, 3500] });
    expect(setShare([2000, 2000, 6000], 2, 5000, "cols")).toEqual({ ok: true, shares: [2500, 2500, 5000] });
  });

  it("refuses a percentage that would push a track under 1%, with the reason", () => {
    expect(setShare([5000, 5000], 0, 50, "cols")).toMatchObject({ ok: false, reason: expect.stringMatching(/1%/) });
    expect(setShare([5000, 5000], 0, 9950, "cols")).toMatchObject({ ok: false });
    // The small track would scale under 1%.
    expect(setShare([150, 4850, 5000], 2, 9000, "cols")).toMatchObject({ ok: false, reason: expect.stringMatching(/Column 1/) });
    expect(setShare([10000], 0, 5000, "cols")).toMatchObject({ ok: false });
  });

  it("adding a track gives it 1/(n+1) and shrinks the others proportionally; removing gives its share back", () => {
    expect(insertShare([5000, 5000], 1, "cols")).toEqual({ ok: true, shares: [3334, 3333, 3333] });
    expect(insertShare([3000, 7000], 2, "cols")).toEqual({ ok: true, shares: [2000, 4667, 3333] });
    expect(removeShare([2000, 3000, 5000], 0, "cols")).toEqual({ ok: true, shares: [3750, 6250] });
    expect(removeShare([10000], 0, "cols")).toMatchObject({ ok: false });
  });

  it("splits by largest remainder, deterministically", () => {
    expect(apportion([3, 24], SHARE_TOTAL)).toEqual([1111, 8889]);
    expect(apportion([1, 1, 1], SHARE_TOTAL)).toEqual([3334, 3333, 3333]);
  });

  it("after 1000 random operations each axis totals exactly 10000 and every track is at least 1%", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let shares = [SHARE_TOTAL];
    for (let n = 0; n < 1000; n++) {
      const pick = Math.floor(random() * 4);
      const index = Math.floor(random() * shares.length);
      if (pick === 0) {
        const result = insertShare(shares, Math.floor(random() * (shares.length + 1)), "cols");
        if (result.ok) shares = result.shares;
      } else if (pick === 1 && shares.length > 1) {
        const result = removeShare(shares, index, "cols");
        if (result.ok) shares = result.shares;
      } else if (pick === 2 && index < shares.length - 1) {
        shares = dragDivider(shares, index, Math.floor(random() * SHARE_TOTAL));
      } else {
        const result = setShare(shares, index, Math.floor(random() * SHARE_TOTAL), "cols");
        if (result.ok) shares = result.shares;
      }
      expect(total(shares)).toBe(SHARE_TOTAL);
      expect(Math.min(...shares)).toBeGreaterThanOrEqual(MIN_SHARE);
    }
  });
});


describe("each row has its own columns", () => {
  // Row 1 = 40/30/30, Row 2 = 45/55.
  const doc = rowsDoc([row([4000, 3000, 3000], 400), row([4500, 5500], 550)], [
    builtin("details", 0, 0), builtin("client", 1, 0), builtin("notes", 2, 0), builtin("tasks", 0, 1), builtin("files", 1, 1),
  ]);

  it("saves, reads back and validates two rows with different columns", () => {
    expect(gridProblems(doc)).toEqual([]);
    const saved = layoutDocSaveSchema.parse(doc);
    expect(saved.grid.rows.map((r) => r.cols)).toEqual([[4000, 3000, 3000], [4500, 5500]]);
    const read = savedLayoutSchema.parse({ pageKey: "events.detail", updatedAt: "2026-12-02", updatedBy: null, layout: saved });
    expect(read?.layout).toEqual(saved);
  });

  it("dragging a divider in row 2 leaves row 1's columns alone", () => {
    const next = dragLineDivider(doc, { y: 1 }, 0, 3000);
    expect(next.grid.rows[1].cols).toEqual([3000, 7000]);
    expect(next.grid.rows[0].cols).toEqual([4000, 3000, 3000]);
    const exact = ok(setColumnShare(doc, { y: 1 }, 1, 6000)).doc;
    expect(exact.grid.rows[1].cols).toEqual([4000, 6000]);
    expect(exact.grid.rows[0]).toEqual(doc.grid.rows[0]);
  });

  it("resizing row 1 from 400 to 500 px leaves row 2's height alone", () => {
    const next = ok(setLineHeight(doc, { y: 0 }, 500));
    expect(next.doc.grid.rows.map((r) => r.height)).toEqual([500, 550]);
    expect(next.outcome.message).toBe("Row 1 is 500 px tall; the other rows keep theirs.");
    expect(gridProblems(next.doc)).toEqual([]);
    expect(resizeLine(doc, { y: 0 }, 99999).grid.rows.map((r) => r.height)).toEqual([MAX_ROW, 550]);
    expect(setLineHeight(doc, { y: 0 }, 39)).toMatchObject({ ok: false, reason: "Row 1 can't be under 40 px." });
  });

  it("adds and removes a column in one row only, its blocks shifting with it", () => {
    const added = ok(addColumn(doc, { y: 1 }, 1)).doc;
    expect(added.grid.rows[1].cols).toEqual([3000, 3333, 3667]);
    expect(added.grid.rows[0].cols).toEqual([4000, 3000, 3000]);
    expect(added.blocks.find((b) => b.id === "files")).toMatchObject({ x: 2, y: 1 });
    expect(removeColumn(doc, { y: 0 }, 1)).toMatchObject({ ok: false, reason: "Move client out of column 2 first." });
    const empty = ok(removeColumn(added, { y: 1 }, 1)).doc;
    expect(empty.grid.rows[1].cols).toHaveLength(2);
    expect(empty.blocks.find((b) => b.id === "files")).toMatchObject({ x: 1, y: 1 });
  });

  it("adds a 180 px row with its neighbour's columns; removes only an empty row", () => {
    const added = ok(addRow(doc, {}, 1)).doc;
    expect(added.grid.rows[1]).toEqual(row([4000, 3000, 3000], NEW_ROW));
    expect(added.blocks.find((b) => b.id === "tasks")).toMatchObject({ y: 2 });
    expect(removeRow(doc, {}, 1)).toMatchObject({ ok: false, reason: "Move tasks and files out of row 2 first." });
    expect(ok(removeRow(added, {}, 1)).doc).toEqual(doc);
  });

  it("moves and swaps blocks between rows with different columns", () => {
    const moved = ok(moveBlock(doc, "tasks", { y: 0, x: 2 }, (id) => id));
    expect(moved.outcome.message).toBe("Swap tasks with notes: tasks goes to row 1, column 3, notes to row 2, column 1.");
    expect(gridProblems(moved.doc)).toEqual([]);
  });

  it("merges and unmerges cells within a row only", () => {
    const loose = rowsDoc([row([4000, 3000, 3000], 400), row([5000, 5000], 400)], [builtin("a", 0, 0)]);
    const merged = ok(mergeCells(loose, { y: 0, x: 0, w: 2 })).doc;
    expect(merged.grid.rows[0].merges).toEqual([{ x: 0, w: 2 }]);
    expect(merged.blocks[0]).toMatchObject({ x: 0, w: 2 });
    expect(merged.grid.rows[1].merges).toEqual([]);
    const back = ok(unmergeRegion(merged, { y: 0, x: 1 })).doc;
    expect(back.grid.rows[0].merges).toEqual([]);
    expect(back.blocks[0]).toMatchObject({ x: 0, w: 1 });
    const crowded = rowsDoc([row([5000, 5000], 400)], [builtin("a", 0, 0), builtin("b", 1, 0)]);
    expect(mergeCells(crowded, { y: 0, x: 0, w: 2 })).toMatchObject({ ok: false, reason: "Move a and b out first: a merged area holds one element." });
  });
});

describe("cell stacks", () => {
  // Event details tall on the left; Client and Notes stacked on the right.
  const base = rowsDoc([row([6000, 4000], 400)], [builtin("details", 0, 0), builtin("client", 1, 0), builtin("notes", 0, 1)]);
  base.grid.rows.push(row([10000], 200));

  it("splits a cell into a stack of two that hold two cards beside one tall card", () => {
    const split = ok(splitIntoStack(base, { y: 0, x: 1, w: 1 }, 2, (id) => id));
    expect(split.outcome.message).toBe("Split row 1, column 2 into a stack of 2 rows; client goes to its first row.");
    const stacked = split.doc;
    expect(stacked.grid.rows[0].stacks).toEqual([{ x: 1, w: 1, rows: [{ height: 200, cols: [10000], merges: [] }, { height: 200, cols: [10000], merges: [] }] }]);
    expect(stacked.blocks.find((b) => b.id === "client")).toMatchObject({ y: 0, at: 1, sub: 0, x: 0, w: 1 });
    const moved = ok(moveBlock(stacked, "notes", { y: 0, at: 1, sub: 1, x: 0 })).doc;
    expect(moved.blocks.find((b) => b.id === "notes")).toMatchObject({ y: 0, at: 1, sub: 1 });
    expect(gridProblems(moved)).toEqual([]);
    expect(allSlots(moved.grid).map((s) => `${s.y}.${s.at ?? "-"}.${s.sub ?? "-"}:${s.x}`)).toEqual(["0.-.-:0", "0.1.0:0", "0.1.1:0", "1.-.-:0"]);
    // Unstack needs one element at most.
    expect(unstack(moved, 0, 1)).toMatchObject({ ok: false, reason: "Move client and notes out first: a cell holds one element." });
    const one = ok(moveBlock(moved, "notes", { y: 1, x: 0 })).doc;
    const back = ok(unstack(one, 0, 1)).doc;
    expect(back.grid.rows[0].stacks).toEqual([]);
    expect(back.blocks.find((b) => b.id === "client")).toEqual(builtin("client", 1, 0));
  });

  it("gives a stack's sub-rows their own heights and columns, and refuses splitting a stack again", () => {
    const stacked = ok(splitIntoStack(base, { y: 0, x: 1, w: 1 })).doc;
    const sub = { y: 0, at: 1, sub: 1 };
    const tall = ok(setLineHeight(stacked, sub, 300)).doc;
    expect(tall.grid.rows[0].stacks[0].rows.map((l) => l.height)).toEqual([200, 300]);
    expect(tall.grid.rows[0].height).toBe(400);
    const cols = ok(addColumn(tall, sub, 1)).doc;
    expect(cols.grid.rows[0].stacks[0].rows[1].cols).toEqual([5000, 5000]);
    expect(cols.grid.rows[0].cols).toEqual([6000, 4000]);
    expect(splitIntoStack(cols, { ...sub, x: 0, w: 1 })).toMatchObject({ ok: false, reason: "A stack's cells can't be split again." });
    expect(splitIntoStack(cols, { y: 0, x: 1, w: 1 })).toMatchObject({ ok: false, reason: "That cell is already a stack." });
    const third = ok(addRow(cols, { y: 0, at: 1 }, 2)).doc;
    expect(third.grid.rows[0].stacks[0].rows).toHaveLength(3);
    expect(removeRow(stacked, { y: 0, at: 1 }, 1)).toMatchObject({ ok: false, reason: "A stack keeps at least two rows. Unstack it instead." });
    expect(ok(removeRow(third, { y: 0, at: 1 }, 2)).doc.grid.rows[0].stacks[0].rows).toHaveLength(2);
    // Adding a column left of the stack moves it and its contents along.
    const shifted = ok(addColumn(stacked, { y: 0 }, 0)).doc;
    expect(shifted.grid.rows[0].stacks[0]).toMatchObject({ x: 2, w: 1 });
    expect(shifted.blocks.find((b) => b.id === "client")).toMatchObject({ at: 2, sub: 0 });
    expect(gridProblems(shifted)).toEqual([]);
    expect(removeColumn(stacked, { y: 0 }, 1)).toMatchObject({ ok: false });
    expect(mergeCells(stacked, { y: 0, x: 0, w: 2 })).toMatchObject({ ok: false, reason: "A cell split into a stack can't be merged. Unstack it first." });
  });
});

describe("locked elements", () => {
  const doc = grid([5000, 5000], [400], [builtin("a", 0, 0, 1, 1, { locked: true }), builtin("b", 1, 0)]);
  it("can't move, be swapped away, merged over or stacked until unlocked", () => {
    expect(moveBlock(doc, "a", { y: 0, x: 1 })).toMatchObject({ ok: false, reason: "a is locked. Unlock it first." });
    expect(moveBlock(doc, "b", { y: 0, x: 0 })).toMatchObject({ ok: false, reason: "a is locked. Unlock it first." });
    expect(splitIntoStack(doc, { y: 0, x: 0, w: 1 })).toMatchObject({ ok: false });
    const unlocked = { ...doc, blocks: doc.blocks.map((b) => ({ ...b, locked: undefined })) };
    expect(moveBlock(unlocked, "a", { y: 0, x: 1 }).ok).toBe(true);
  });
});

describe("adding and restoring blocks", () => {
  it("adds a block into an empty cell, or a new one-column row at the bottom", () => {
    const doc = grid([5000, 5000], [400], [builtin("a", 0, 0)]);
    expect(emptySlots(doc)).toEqual([{ y: 0, x: 1, w: 1 }]);
    const into = ok(addBlock(doc, builtin("b", 0, 0), { y: 0, x: 1 })).doc;
    expect(into.blocks[1]).toEqual(builtin("b", 1, 0));
    const bottom = ok(addBlock(doc, builtin("c", 0, 0), "bottom")).doc;
    expect(bottom.grid.rows[1]).toEqual(row([10000], NEW_ROW));
    expect(bottom.blocks[1]).toEqual(builtin("c", 0, 1));
    expect(addBlock(into, builtin("d", 0, 0), { y: 0, x: 0 }, (id) => id)).toMatchObject({ ok: false, reason: "That cell holds a. Pick an empty one." });
  });

  it("restores to the last place when it's free, else asks for a place", () => {
    const taken = grid([5000, 5000], [400, 400], [builtin("a", 0, 0), builtin("b", 1, 0), builtin("c", 0, 0, 1, 1, { hidden: true })]);
    expect(restoreBlock(taken, "c")).toMatchObject({ ok: false, needsPlace: true });
    expect(ok(restoreBlock(taken, "c", { y: 1, x: 1 })).doc.blocks[2]).toMatchObject({ x: 1, y: 1 });
    expect(ok(restoreBlock(taken, "c", "bottom")).doc.grid.rows).toHaveLength(3);
    const hidden = grid([10000], [900], [builtin("h", 0, 0, 1, 1, { hidden: true })]);
    expect(ok(restoreBlock(hidden, "h")).doc.blocks[0]).not.toHaveProperty("hidden");
  });
});

// Versions 1 to 5 read as version 6: every row's % of the screen
// as px at a 900 px screen, so 30% is 270 px.
describe("version 4 converts to version 5, then 6", () => {
  it("gives every row the version 4 columns and keeps one-row merged areas", () => {
    const doc = asLatest(v4([5000, 5000], [3000, 4000], [builtin("a", 0, 0, 2, 1), builtin("b", 1, 1)], [{ x: 0, y: 0, w: 2, h: 1 }]));
    expect(doc.version).toBe(8);
    expect(doc.grid.rows).toEqual([row([5000, 5000], 270, { merges: [{ x: 0, w: 2 }] }), row([5000, 5000], 360)]);
    expect(doc.blocks).toEqual([builtin("a", 0, 0, 2), builtin("b", 1, 1)]);
    expect(gridProblems(doc)).toEqual([]);
  });

  it("turns a block merged across two rows into a stack beside it, keeping every block in place and order", () => {
    // Details spans rows 1–2 in column 1; Client and Notes sit in column 2.
    const doc = asLatest(v4([6000, 4000], [3000, 2500, 2000],
      [builtin("details", 0, 0, 1, 2), builtin("client", 1, 0), builtin("notes", 1, 1), builtin("files", 0, 2, 2, 1)],
      [{ x: 0, y: 0, w: 1, h: 2 }, { x: 0, y: 2, w: 2, h: 1 }]));
    expect(gridProblems(doc)).toEqual([]);
    expect(doc.grid.rows).toHaveLength(2);
    expect(doc.grid.rows[0]).toMatchObject({ height: 495, cols: [6000, 4000], merges: [] });
    expect(doc.grid.rows[0].stacks).toEqual([{ x: 1, w: 1, rows: [{ height: 270, cols: [10000], merges: [] }, { height: 225, cols: [10000], merges: [] }] }]);
    expect(doc.blocks).toEqual([
      builtin("details", 0, 0),
      builtin("client", 0, 0, 1, 1, { at: 1, sub: 0 }),
      builtin("notes", 0, 0, 1, 1, { at: 1, sub: 1 }),
      builtin("files", 0, 1, 2),
    ]);
    // A version 5 Save (a tab still open on the older editor) writes version 6; version 4 is no longer saved.
    const older = v4([6000, 4000], [3000, 2500], [builtin("details", 0, 0, 1, 2)], [{ x: 0, y: 0, w: 1, h: 2 }]);
    expect(layoutDocSaveSchema.parse(convertV4(older)).version).toBe(8);
    expect(layoutDocSaveSchema.safeParse(older).success).toBe(false);
  });

  it("keeps a run of several columns as a stack with their columns and merges", () => {
    const doc = asLatest(v4([2000, 4000, 4000], [2000, 2000],
      [builtin("tall", 0, 0, 1, 2), builtin("wide", 1, 0, 2, 1), builtin("left", 1, 1), builtin("right", 2, 1)],
      [{ x: 0, y: 0, w: 1, h: 2 }, { x: 1, y: 0, w: 2, h: 1 }]));
    expect(gridProblems(doc)).toEqual([]);
    expect(doc.grid.rows[0].cols).toEqual([2000, 8000]);
    expect(doc.grid.rows[0].stacks[0].rows).toEqual([
      { height: 180, cols: [5000, 5000], merges: [{ x: 0, w: 2 }] },
      { height: 180, cols: [5000, 5000], merges: [] },
    ]);
    expect(doc.blocks.map((b) => [b.id, b.at, b.sub, b.x, b.w])).toEqual([
      ["tall", undefined, undefined, 0, 1], ["wide", 1, 0, 0, 2], ["left", 1, 1, 0, 1], ["right", 1, 1, 1, 1],
    ]);
  });

  it("converts version 1 to 3 through version 4, idempotently, and renames still apply", () => {
    const v1 = { version: 1 as const, blocks: [builtin("old-details", 0, 0, 12, 4), builtin("notes", 0, 4, 12, 4)], tables: {}, fieldBoxes: {} } as LayoutDocV1;
    const doc = asLatest(v1);
    expect(doc.version).toBe(8);
    expect(doc.grid.rows.map((r) => r.height)).toEqual([450, 450]);
    expect(asLatest(doc)).toBe(doc);
    const renames = { copy: {}, blocks: { "events.detail/old-details": "details" }, removed: { copy: [], blocks: [] } };
    expect(renameLayoutDoc("events.detail", doc, renames).blocks.map((b) => b.id)).toEqual(["details", "notes"]);
  });

  it("the client schema reads any version as a version 6 grid; PUT takes version 5 and 6 only", () => {
    const saved = savedLayoutSchema.parse({ pageKey: "inventory.bar", updatedAt: "2026-11-24", updatedBy: null,
      layout: { version: 1, blocks: [builtin("filters", 0, 0, 12, 3), builtin("list", 0, 3, 12, 24)], tables: {}, fieldBoxes: {} } });
    expect(saved?.layout.version).toBe(8);
    expect(saved?.layout.grid.rows.map((r) => r.height)).toEqual([100, 800]);
    expect(layoutDocSaveSchema.safeParse({ ...v4([10000], [5000], []), version: 3 }).success).toBe(false);
    expect(layoutDocSaveSchema.safeParse(v4([10000], [5000], [])).success).toBe(false);
  });

  it("keeps hint places for hidden and deleted blocks and leaves removed ones", () => {
    const doc = asLatest(v4([5000, 5000], [3000, 3000],
      [builtin("tall", 0, 0, 1, 2), builtin("hint", 1, 1, 1, 1, { hidden: true }), builtin("gone", 1, 0, 1, 1, { removed: true })],
      [{ x: 0, y: 0, w: 1, h: 2 }]));
    expect(gridProblems(doc)).toEqual([]);
    expect(doc.blocks[1]).toMatchObject({ y: 0, at: 1, sub: 1, hidden: true });
    expect(placementOf(doc.blocks[2])).toBeNull();
  });
});

describe("version 1 to 3 conversion (unchanged)", () => {
  const v1 = (blocks: LayoutBlock[]) => ({ version: 1 as const, blocks, tables: {}, fieldBoxes: {} }) as LayoutDocV1;
  it("Inventory Bar: Filters 12×3 above List 12×24 becomes one column and rows of 11.11% and 88.89%", () => {
    const doc = convertV1(v1([builtin("filters", 0, 0, 12, 3), builtin("list", 0, 3, 12, 24)]));
    expect(doc.grid).toEqual({ cols: [10000], rows: [1111, 8889], regions: [] });
  });
  it("converts version 2 card boxes from 28px rows to pixels", () => {
    const box = { id: "field-1", kind: "field" as const, field: "name", x: 0, y: 2, w: 6, h: 2 };
    expect(boxRowsToPx(box)).toEqual({ ...box, y: 72, h: 64 });
    const v2 = { version: 2 as const, grid: { cols: [10000], rows: [10000], regions: [] }, blocks: [], tables: {}, fieldBoxes: { "lead-facts": { boxes: [box] } } };
    expect(convertV2(v2).fieldBoxes["lead-facts"].boxes[0]).toMatchObject({ y: 72, h: 64 });
  });
});

describe("code default and new built-ins", () => {
  it("the code default is one row per built-in, one column, 22.5 px per unit of code height", () => {
    expect(codeDefaultGrid([{ id: "filters", h: 3 }, { id: "list", h: 24 }]).grid).toEqual({ rows: [row([10000], 68), row([10000], 540)] });
    expect(codeRow(8)).toBe(NEW_ROW);
    expect(codeRow(1)).toBe(MIN_ROW);
  });

});

// A built-in the saved layout never placed joins at the foot of the
// right-most column of the main row of columns (the lowest row with two or
// more), or a new full-width row at the bottom when there is none.
describe("a new built-in joins a saved layout at the bottom of the right column", () => {
  const sub = (id: string, at: number, index: number): LayoutBlock => builtin(id, 0, 1, 1, 1, { at, sub: index });
  // An event page saved in two columns, each a stack, under a full-width row.
  const saved = () => rowsDoc(
    [row([10000], 90), row([6667, 3333], 900, { stacks: [
      { x: 0, w: 1, rows: [newLine([10000], 450), newLine([10000], 450)] },
      { x: 1, w: 1, rows: [newLine([10000], 200), newLine([10000], 300)] },
    ] })],
    [builtin("at-a-glance", 0, 0), sub("event-details", 0, 0), sub("payments", 0, 1), sub("client", 1, 0), sub("venue", 1, 1)],
  );
  const code = ["at-a-glance", "event-details", "payments", "client", "venue"].map((id) => ({ id, h: 8 }));
  const unchanged = (before: LayoutDoc, after: LayoutDoc) =>
    before.blocks.forEach((block, index) => expect(after.blocks[index]).toEqual(block));

  it("puts a new card last in the right column's stack at its code height, moving nothing", () => {
    const doc = saved();
    const next = withCodeBlocks(doc, [...code.slice(0, 4), { id: "influencers", h: 4 }, code[4]]);
    expect(next.blocks.at(-1)).toEqual(sub("influencers", 1, 2));
    const right = next.grid.rows[1].stacks.find((stack) => stack.x === 1)!;
    expect(right.rows.map((line) => [line.height, line.cols])).toEqual([[200, [10000]], [300, [10000]], [90, [10000]]]);
    // Nothing placed moves or changes size: the other rows, the left column, the row's own height.
    unchanged(doc, next);
    expect(next.grid.rows[0]).toEqual(doc.grid.rows[0]);
    expect(next.grid.rows[1].stacks[0]).toEqual(doc.grid.rows[1].stacks[0]);
    expect(next.grid.rows[1].height).toBe(900);
    expect(gridProblems(next)).toEqual([]);
  });

  it("puts two new cards in code order at the bottom of the right column", () => {
    const next = withCodeBlocks(saved(), [{ id: "canva-designs", h: 4 }, ...code, { id: "influencers", h: 4 }]);
    expect(next.blocks.slice(-2)).toEqual([sub("canva-designs", 1, 2), sub("influencers", 1, 3)]);
    expect(gridProblems(next)).toEqual([]);
  });

  it("uses the lowest row with two columns and its right-most cell or merged area", () => {
    // Two rows of columns: the lower one is the main row. Its right column is a merged area.
    const doc = rowsDoc(
      [row([5000, 5000], 300), row([10000], 200), row([4000, 3000, 3000], 400, { merges: [{ x: 1, w: 2 }] }), row([10000], 100)],
      [builtin("a", 0, 0), builtin("b", 1, 0), builtin("c", 0, 1), builtin("d", 0, 2), builtin("e", 1, 2, 2), builtin("f", 0, 3)],
    );
    const next = withCodeBlocks(doc, [..."abcdef"].map((id) => ({ id, h: 8 })).concat({ id: "new", h: 6 }));
    // The cell's card becomes the stack's first sub-row, at the cell's height; the new one goes under it.
    expect(next.grid.rows[2].stacks).toEqual([{ x: 1, w: 2, rows: [newLine([10000], 400), newLine([10000], 135)] }]);
    expect(next.blocks.find((block) => block.id === "e")).toEqual(builtin("e", 0, 2, 1, 1, { at: 1, sub: 0 }));
    expect(next.blocks.at(-1)).toEqual(builtin("new", 0, 2, 1, 1, { at: 1, sub: 1 }));
    expect(next.grid.rows.map((each) => each.height)).toEqual([300, 200, 400, 100]);
    expect(next.blocks.filter((block) => block.id !== "e" && block.id !== "new")).toEqual(doc.blocks.filter((block) => block.id !== "e"));
    expect(gridProblems(next)).toEqual([]);
  });

  it("fills an empty right-most cell", () => {
    const doc = rowsDoc([row([5000, 5000], 300)], [builtin("a", 0, 0)]);
    const next = withCodeBlocks(doc, [{ id: "a", h: 8 }, { id: "b", h: 4 }]);
    expect(next.grid).toEqual(doc.grid);
    expect(next.blocks).toEqual([builtin("a", 0, 0), builtin("b", 1, 0)]);
  });

  it("a single-column layout gets a new full-width row at the bottom, several in code order", () => {
    const doc = grid([10000], [450, 450], [builtin("a", 0, 0), builtin("c", 0, 1)]);
    const next = withCodeBlocks(doc, [{ id: "a", h: 8 }, { id: "b", h: 4 }, { id: "c", h: 8 }, { id: "d", h: 12 }]);
    expect(next.grid.rows.map((r) => [r.height, r.cols])).toEqual([[450, [10000]], [450, [10000]], [90, [10000]], [270, [10000]]]);
    expect(next.blocks.map((b) => [b.id, b.y])).toEqual([["a", 0], ["c", 1], ["b", 2], ["d", 3]]);
    expect(gridProblems(next)).toEqual([]);
  });

  it("a right column merged across rows isn't a column's foot: the card goes to the bottom", () => {
    const down = rowsDoc([row([5000, 5000], 300, { downs: [{ x: 1, w: 1, h: 2 }] }), row([5000, 5000], 300)], [builtin("a", 0, 0), builtin("b", 1, 0)]);
    const next = withCodeBlocks(down, [{ id: "a", h: 8 }, { id: "b", h: 8 }, { id: "n", h: 8 }]);
    expect(next.blocks.at(-1)).toEqual(builtin("n", 0, 2));
    expect(gridProblems(next)).toEqual([]);
  });

  it("puts a card with a row of its own at the bottom, whatever columns the page has", () => {
    const doc = saved();
    const next = withCodeBlocks(doc, [...code, { id: "own", h: 18, ownRow: true }]);
    unchanged(doc, next);
    expect(next.blocks.at(-1)).toEqual(builtin("own", 0, doc.grid.rows.length));
    expect(next.grid.rows).toEqual([...doc.grid.rows, row([10000], codeRow(18))]);
    expect(withCodeBlocks(next, [...code, { id: "own", h: 18, ownRow: true }])).toEqual(next);
  });

  it("keeps removed, hidden and absent cards where they are", () => {
    const doc = saved();
    doc.blocks.push(builtin("staff", 0, 1, 1, 1, { at: 1, sub: 1, hidden: true }), builtin("gone", 0, 0, 1, 1, { removed: true }));
    // Venue isn't rendered for this viewer: it keeps its cell.
    const next = withCodeBlocks(doc, [...code.slice(0, 4), { id: "staff", h: 8 }, { id: "gone", h: 8 }, { id: "influencers", h: 4 }]);
    unchanged(doc, next);
    expect(next.blocks).toHaveLength(doc.blocks.length + 1);
    expect(next.blocks.at(-1)).toEqual(sub("influencers", 1, 2));
  });

  it("at the row limit the card still joins the column, or takes the first empty row", () => {
    const rest = Array.from({ length: MAX_GRID_ROWS - 1 }, () => row([10000], 40));
    const columns = rowsDoc([row([5000, 5000], 300), ...rest], [builtin("a", 0, 0), builtin("b", 1, 0)]);
    const joined = withCodeBlocks(columns, [{ id: "a", h: 8 }, { id: "b", h: 8 }, { id: "n", h: 4 }]);
    expect(joined.grid.rows).toHaveLength(MAX_GRID_ROWS);
    expect(joined.blocks.at(-1)).toMatchObject({ id: "n", y: 0, at: 1, sub: 1 });
    expect(joined.blocks.some((block) => !blockShown(block))).toBe(false);
    const single = rowsDoc([row([10000], 300), ...rest], [builtin("a", 0, 0)]);
    const own = withCodeBlocks(single, [{ id: "a", h: 8 }, { id: "n", h: 4 }]);
    expect(own.grid.rows).toHaveLength(MAX_GRID_ROWS);
    expect(own.grid.rows[1]).toEqual(row([10000], codeRow(4)));
    expect(own.blocks.at(-1)).toEqual(builtin("n", 0, 1));
    expect(gridProblems(own)).toEqual([]);
  });

  it("joins hidden only when every row up to the limit holds a card", () => {
    const full = rowsDoc(Array.from({ length: MAX_GRID_ROWS }, () => row([10000], 40)),
      Array.from({ length: MAX_GRID_ROWS }, (_, y) => builtin(`card-${y}`, 0, y)));
    const next = withCodeBlocks(full, [{ id: "n", h: 4 }]);
    expect(next.grid).toEqual(full.grid);
    expect(next.blocks.at(-1)).toEqual(builtin("n", 0, MAX_GRID_ROWS - 1, 1, 1, { hidden: true }));
  });

  it("a card a full stack has no room for takes its own row", () => {
    const full = rowsDoc([row([5000, 5000], 300, { stacks: [{ x: 1, w: 1, rows: Array.from({ length: MAX_GRID_ROWS }, () => newLine([10000], 40)) }] })], [builtin("a", 0, 0)]);
    expect(withCodeBlocks(full, [{ id: "a", h: 8 }, { id: "n", h: 4 }]).blocks.at(-1)).toEqual(builtin("n", 0, 1));
  });

  it("puts a page's cards back in full-width rows when the layout shows none, whatever columns it has", () => {
    const left = rowsDoc([row([5000, 5000], 300)], [builtin("gone", 0, 0, 1, 1, { hidden: true })]);
    const next = withCodeBlocks(left, [{ id: "a", h: 8 }, { id: "b", h: 4 }], ["a", "b"]);
    expect(next.blocks).toEqual([builtin("a", 0, 1), builtin("b", 0, 2)]);
    expect(next.grid.rows.slice(1)).toEqual([row([10000], codeRow(8)), row([10000], codeRow(4))]);
    expect(gridProblems(next)).toEqual([]);
  });

  it("a page with no saved layout is the code default", () => {
    const code2 = [{ id: "a", h: 4 }, { id: "b", h: 8 }];
    expect(withCodeBlocks({ ...emptyLayout(), blocks: [] }, code2)).toEqual({ ...emptyLayout(), ...codeDefaultGrid(code2) });
  });

  it("a built-in the code dropped leaves its cell empty when the code's ids are known", () => {
    const doc = grid([10000], [450, 450], [builtin("a", 0, 0), builtin("dropped", 0, 1)]);
    const merged = withCodeBlocks(doc, [{ id: "a", h: 8 }], ["a"]);
    expect(merged.blocks.map((b) => b.id)).toEqual(["a"]);
    expect(merged.grid.rows).toHaveLength(2);
  });

  describe("built-ins removed for good close up", () => {
    const gone = new Set(["notes", "canva-designs"]);

    it("drops a row only they held, so the cards below move up and nothing else changes", () => {
      // Partners' old code default: the table, then Notes beside Canva designs.
      const doc = rowsDoc([row([10000], 540), row([6667, 3333], 300), row([10000], 180)], [
        builtin("partners", 0, 0), builtin("notes", 0, 1), builtin("canva-designs", 1, 1), builtin("note-card", 0, 2),
      ]);
      const closed = closeUp(doc, gone);
      expect(closed.grid.rows.map((r) => [r.height, r.cols])).toEqual([[540, [10000]], [180, [10000]]]);
      expect(closed.blocks).toEqual([builtin("partners", 0, 0), builtin("note-card", 0, 1)]);
      expect(gridProblems(closed)).toEqual([]);
    });

    it("drops a column only they held; the columns left share 100% again; a row authored empty stays", () => {
      const doc = rowsDoc([row([2500, 5000, 2500], 300), row([10000], 120)], [builtin("a", 0, 0), builtin("notes", 1, 0), builtin("b", 2, 0)]);
      const closed = closeUp(doc, gone);
      expect(closed.grid.rows.map((r) => r.cols)).toEqual([[5000, 5000], [10000]]);
      expect(closed.blocks).toEqual([builtin("a", 0, 0), builtin("b", 1, 0)]);
      expect(gridProblems(closed)).toEqual([]);
    });

    it("moves a hidden block's restore hint with its row and leaves a page of only removed cards one empty row", () => {
      const doc = rowsDoc([row([10000], 300), row([10000], 300)], [
        builtin("notes", 0, 0), builtin("canva-designs", 0, 1), builtin("old", 0, 1, 1, 1, { hidden: true }),
      ]);
      const closed = closeUp(doc, gone);
      expect(closed.grid.rows).toEqual([newRow()]);
      expect(closed.blocks).toEqual([builtin("old", 0, 0, 1, 1, { hidden: true })]);
      const kept = rowsDoc([row([10000], 300), row([10000], 200)], [builtin("notes", 0, 0), builtin("a", 0, 1), builtin("old", 0, 0, 1, 1, { hidden: true })]);
      expect(closeUp(kept, gone).blocks).toEqual([builtin("a", 0, 0), builtin("old", 0, 0, 1, 1, { hidden: true })]);
    });

    it("puts a stack's only line left into its row, the cells beside it keeping their places", () => {
      const lines = (...cols: number[][]) => cols.map((each) => newLine(each, 200));
      const doc = rowsDoc([row([4000, 6000], 300, { stacks: [{ x: 0, w: 1, rows: lines([5000, 5000], [10000]) }, { x: 1, w: 1, rows: lines([10000], [10000]) }] })], [
        builtin("a", 0, 0, 1, 1, { at: 0, sub: 0 }), builtin("b", 1, 0, 1, 1, { at: 0, sub: 0 }), builtin("notes", 0, 0, 1, 1, { at: 0, sub: 1 }),
        builtin("c", 0, 0, 1, 1, { at: 1, sub: 0 }), builtin("d", 0, 0, 1, 1, { at: 1, sub: 1 }),
      ]);
      const closed = closeUp(doc, gone);
      expect(closed.grid.rows).toEqual([row([2000, 2000, 6000], 300, { stacks: [{ x: 2, w: 1, rows: lines([10000], [10000]) }] })]);
      expect(closed.blocks).toEqual([builtin("a", 0, 0), builtin("b", 1, 0), builtin("c", 0, 0, 1, 1, { at: 2, sub: 0 }), builtin("d", 0, 0, 1, 1, { at: 2, sub: 1 })]);
      expect(gridProblems(closed)).toEqual([]);
    });

    it("returns a layout without them as it is", () => {
      const doc = grid([10000], [300], [builtin("a", 0, 0)]);
      expect(closeUp(doc, gone)).toBe(doc);
    });
  });
});

describe("schema and server invariants", () => {
  const doc = grid([5000, 5000], [900], [builtin("notes", 0, 0)]);
  const paths = (value: LayoutDoc) => layoutProblems("leads.detail", value).map((problem) => problem.path);
  const withRow = (change: Partial<GridRow>): LayoutDoc => ({ ...doc, grid: { rows: [{ ...doc.grid.rows[0], ...change }] } });

  it("accepts a valid grid", () => {
    expect(paths(doc)).toEqual([]);
    expect(layoutDocSchema.safeParse(doc).success).toBe(true);
  });

  it("names the path of each broken invariant, on the server and in the client schema", () => {
    const stack = { x: 1, w: 1, rows: [{ height: 200, cols: [10000], merges: [] }, { height: 200, cols: [10000], merges: [] }] };
    const cases: [LayoutDoc, string][] = [
      [withRow({ cols: [5000, 4999] }), "grid.rows.0.cols"],
      [withRow({ cols: [9901, 99] }), "grid.rows.0.cols.1"],
      [withRow({ cols: [...Array(12).fill(769), 772] }), "grid.rows.0.cols"],
      [{ ...doc, grid: { rows: Array.from({ length: 41 }, () => row([10000], 60)) } }, "grid.rows"],
      [withRow({ height: 39 }), "grid.rows.0.height"],
      [withRow({ height: 2001 }), "grid.rows.0.height"],
      [{ ...withRow({ merges: [{ x: 0, w: 2 }, { x: 1, w: 1 }] }), blocks: [] }, "grid.rows.0.merges.1"],
      [{ ...doc, blocks: [builtin("notes", 0, 0), builtin("event-notes", 0, 0)] }, "blocks.1"],
      [{ ...withRow({ merges: [{ x: 0, w: 2 }] }), blocks: [builtin("notes", 1, 0)] }, "blocks.0"],
      [{ ...doc, blocks: [builtin("notes", 0, 0, 1, 2)] }, "blocks.0"],
      [{ ...withRow({ stacks: [{ ...stack, rows: [stack.rows[0]] }] }), blocks: [] }, "grid.rows.0.stacks.0.rows"],
      [{ ...withRow({ stacks: [{ ...stack, w: 2 }] }), blocks: [] }, "grid.rows.0.stacks.0"],
      [{ ...withRow({ stacks: [stack] }), blocks: [builtin("notes", 1, 0)] }, "blocks.0"],
      [{ ...withRow({ stacks: [stack] }), blocks: [builtin("notes", 0, 0, 1, 1, { at: 1, sub: 2 })] }, "blocks.0"],
      [{ ...withRow({ stacks: [{ ...stack, rows: [stack.rows[0], { ...stack.rows[1], cols: [9000] }] }] }), blocks: [] }, "grid.rows.0.stacks.0.rows.1.cols"],
    ];
    for (const [value, path] of cases) {
      expect(paths(value), path).toContain(path);
      const parsed = layoutDocSchema.safeParse(value);
      expect(parsed.success, path).toBe(false);
      expect(parsed.error?.issues.map((issue) => issue.path.join(".")), path).toContain(path);
    }
  });

  it("ignores the placement of hidden, deleted and removed blocks", () => {
    expect(paths({ ...doc, blocks: [builtin("notes", 0, 0), builtin("event-notes", 0, 0, 1, 1, { hidden: true })] })).toEqual([]);
  });
});

describe("rendering", () => {
  it("sizes tracks as (usable size − gaps) × share", () => {
    expect(trackPixels(1012, [2500, 7500], 12)).toEqual([250, 750]);
    expect(columnEdge([2500, 7500], 1, 12)).toBe("calc((100% - 12px) * 0.25 + 12px)");
  });

  it("collapses a line's column, a row or a sub-row whose only occupants are absent; keeps what was authored empty", () => {
    const rows = [row([5000, 5000], 3000), row([5000, 5000], 3000), row([10000], 4000)];
    const shown = [builtin("a", 0, 0), builtin("gone", 1, 0), builtin("absent", 0, 1)];
    const present = [shown[0]];
    const view = viewGrid({ rows }, shown, present);
    // Row 1 keeps column 1; row 2 held only an absent block; row 3 was authored empty.
    expect(view.grid.rows.map((r) => r.cols)).toEqual([[5000], [10000]]);
    expect(view.items).toEqual([builtin("a", 0, 0)]);
    const stacked = [row([5000, 5000], 3000, { stacks: [{ x: 1, w: 1, rows: [{ height: 1000, cols: [10000], merges: [] }, { height: 1000, cols: [10000], merges: [] }] }] })];
    const inStack = [builtin("a", 0, 0), builtin("s0", 0, 0, 1, 1, { at: 1, sub: 0 }), builtin("s1", 0, 0, 1, 1, { at: 1, sub: 1 })];
    const pruned = viewGrid({ rows: stacked }, inStack, [inStack[0], inStack[2]]);
    expect(pruned.grid.rows[0].stacks[0].rows).toHaveLength(1);
    expect(pruned.items.map((i) => [i.id, i.at, i.sub])).toEqual([["a", undefined, undefined], ["s1", 1, 0]]);
  });

  it("drops a page's rows that hold nothing, and keeps empty cells and rows a merged-down card covers", () => {
    const items = [builtin("a", 0, 1), builtin("tall", 1, 2), builtin("off", 0, 5, 1, 1, { hidden: true })];
    const rows = [
      row([10000], 200),
      row([5000, 5000], 300),
      row([5000, 5000], 300, { downs: [{ x: 1, w: 1, h: 2 }] }),
      row([5000, 5000], 310),
      row([10000], 400),
      row([10000], 500),
    ];
    expect([...emptyRows({ rows }, items)]).toEqual([0, 3, 4, 5]);
    const shown = items.slice(0, 2);
    const view = viewGrid({ rows }, shown, shown, emptyRows({ rows }, items));
    expect(view.grid.rows.map((r) => r.height)).toEqual([300, 300, 310]);
    expect(view.grid.rows[0].cols).toHaveLength(2);
    expect(view.items.map((i) => [i.id, i.y])).toEqual([["a", 0], ["tall", 1]]);
  });

  it("collapses a row or a sub-row whose cards are all folded", () => {
    const items = [builtin("a", 0, 0), builtin("b", 1, 0), builtin("s", 0, 0, 1, 1, { at: 1, sub: 0 })];
    expect(lineFolded(items, { y: 0 }, new Set(["a", "b", "s"]))).toBe(true);
    expect(lineFolded(items, { y: 0 }, new Set(["a"]))).toBe(false);
    expect(lineFolded(items, { y: 0, at: 1, sub: 0 }, new Set(["s"]))).toBe(true);
    expect(lineFolded(items, { y: 1 }, new Set(["a"]))).toBe(false);
  });
});

describe("row heights in px", () => {
  const v5 = (doc: Omit<LayoutDoc, "version">) => ({ ...doc, version: 5 }) as unknown as Parameters<typeof asLatest>[0];

  it("a version 5 layout with a 40% row reads back as a version 6 row of 360 px, card grids too", () => {
    const card = { grid: { rows: [row([10000], 600, { stacks: [] })] }, boxes: [{ id: "field-1", kind: "field" as const, field: "name", x: 0, y: 0, w: 1, h: 1 }] };
    const stack = { x: 1, w: 1, rows: [{ height: 2000, cols: [10000], merges: [] }, { height: 2000, cols: [10000], merges: [] }] };
    const older = v5({
      ...emptyLayout(),
      grid: { rows: [row([5000, 5000], 4000, { stacks: [stack] }), row([10000], 500)] },
      blocks: [builtin("details", 0, 0)],
      fieldBoxes: { "lead-facts": card },
    });
    const doc = asLatest(older);
    expect(doc.version).toBe(8);
    expect(doc.grid.rows.map((r) => r.height)).toEqual([360, 45]);
    expect(doc.grid.rows[0].stacks[0].rows.map((l) => l.height)).toEqual([180, 180]);
    expect(doc.fieldBoxes["lead-facts"].grid!.rows[0].height).toBe(54);
    expect(gridProblems(doc)).toEqual([]);
    // Idempotent, and what PUT stores.
    expect(asLatest(doc)).toBe(doc);
    expect(layoutDocSaveSchema.parse(older)).toEqual(doc);
    // The shortest and tallest version 5 rows stay within 40–2000 px.
    expect(asLatest(v5({ ...emptyLayout(), grid: { rows: [row([10000], 500), row([10000], 20000)] } })).grid.rows.map((r) => r.height)).toEqual([45, 1800]);
  });

  it.each([5, 6, 7, 8])("a stored version %i layout without its tables or field boxes reads with both", (version) => {
    const stored = { version, grid: { rows: [row([10000], 500)] }, blocks: [builtin("notes", 0, 0)] } as unknown as Parameters<typeof asLatest>[0];
    expect(asLatest(stored)).toMatchObject({ version: 8, tables: {}, fieldBoxes: {}, blocks: [builtin("notes", 0, 0)] });
    const withTables = { ...stored, tables: { "venues.venue-list": { columns: [{ key: "name" }] } } } as unknown as Parameters<typeof asLatest>[0];
    expect(asLatest(withTables)).toMatchObject({ tables: { "venues.venue-list": { columns: [{ key: "name" }] } }, fieldBoxes: {} });
  });

  it("PUT accepts versions 5 and 6 and stores 6; gridProblems names a height outside 40–2000 px", () => {
    const doc = grid([10000], [480], [builtin("notes", 0, 0)]);
    expect(layoutDocSaveSchema.parse(doc).version).toBe(8);
    expect(layoutDocSaveSchema.parse(doc).grid.rows[0].height).toBe(480);
    expect(gridProblems(grid([10000], [39], []))).toEqual([{ path: "grid.rows.0.height", message: "Row 1 is under 40 px tall." }]);
    expect(gridProblems(grid([10000], [2001], []))).toEqual([{ path: "grid.rows.0.height", message: "Row 1 is over 2000 px tall." }]);
    expect(gridProblems(grid([10000], [40, 2000], []))).toEqual([]);
  });

  describe("quick actions", () => {
    const doc = rowsDoc([row([5000, 5000], 300), row([2000, 8000], 480), row([10000], 200)], [builtin("a", 0, 0), builtin("b", 1, 1)]);

    it("+ Row below adds an empty row with the active row's columns below it; + Row above, above it", () => {
      const below = ok(addRow(doc, {}, 2, 1));
      expect(below.doc.grid.rows[2]).toEqual(row([2000, 8000], NEW_ROW));
      expect(below.doc.blocks.find((b) => b.id === "b")).toMatchObject({ y: 1 });
      expect(below.outcome.message).toBe("Add row 3, 180 px tall; the other rows keep theirs.");
      const above = ok(addRow(doc, {}, 1, 1)).doc;
      expect(above.grid.rows[1]).toEqual(row([2000, 8000], NEW_ROW));
      expect(above.blocks.find((b) => b.id === "b")).toMatchObject({ y: 2 });
    });

    it("Equal columns sets each column to 100/n %", () => {
      const equal = ok(equalColumns(doc, { y: 1 }));
      expect(equal.doc.grid.rows[1].cols).toEqual([5000, 5000]);
      expect(equal.doc.grid.rows[0]).toEqual(doc.grid.rows[0]);
      expect(equal.outcome.message).toBe("Row 2's 2 columns are each 50%.");
      const three = rowsDoc([row([2000, 3000, 5000], 300)], []);
      expect(ok(equalColumns(three, { y: 0 })).doc.grid.rows[0].cols).toEqual([3334, 3333, 3333]);
    });

    it("Fit content sets the height to the measured content, within 40–2000 px", () => {
      expect(ok(fitLineHeight(doc, { y: 1 }, 312.4)).doc.grid.rows.map((r) => r.height)).toEqual([300, 312, 200]);
      expect(ok(fitLineHeight(doc, { y: 1 }, 0)).doc.grid.rows[1].height).toBe(MIN_ROW);
      expect(ok(fitLineHeight(doc, { y: 1 }, 5000)).doc.grid.rows[1].height).toBe(MAX_ROW);
      expect(ok(fitLineHeight(doc, { y: 1 }, 312)).outcome.message).toBe("Row 2 fits its content: 312 px tall.");
    });

    it("Duplicate row copies its height, columns, merges and stacks, with empty cells", () => {
      const stacked = ok(splitIntoStack(doc, { y: 1, x: 0, w: 1 })).doc;
      const copy = ok(duplicateRow(stacked, 1));
      expect(copy.doc.grid.rows).toHaveLength(4);
      expect(copy.doc.grid.rows[2]).toEqual(stacked.grid.rows[1]);
      expect(copy.doc.blocks.filter((b) => b.y === 2)).toEqual([]);
      expect(copy.doc.blocks.find((b) => b.id === "b")).toMatchObject({ y: 1 });
      expect(gridProblems(copy.doc)).toEqual([]);
    });

    it("Delete row is refused with a reason when the row holds an element", () => {
      expect(removeRow(doc, {}, 1, (id) => id)).toMatchObject({ ok: false, reason: "Move b out of row 2 first." });
      expect(ok(removeRow(doc, {}, 2)).doc.grid.rows).toHaveLength(2);
    });
  });
});

describe("a page always shows a card", () => {
  const here = (...ids: string[]) => new Set(ids);
  const hidden = { hidden: true };
  const deleted = { deleted: { at: "2026-01-05T10:00:00.000Z", by: "u1", name: "Synthetic Admin" } };
  const removed = { removed: true } as const;
  const text = (id: string, y: number, extra: Partial<LayoutBlock> = {}) =>
    ({ kind: "text", id, variant: "text", text: "Synthetic", x: 0, y, w: 1, h: 1, ...extra }) as LayoutBlock;
  const page = (...blocks: LayoutBlock[]) => grid([10000], blocks.map(() => 200), blocks);

  it("counts every way a layout keeps the page's cards off it", () => {
    for (const extra of [hidden, deleted, removed])
      expect(allCardsHidden([builtin("a", 0, 0, 1, 1, extra), builtin("b", 0, 1, 1, 1, hidden)], here("a", "b"))).toBe(true);
    expect(allCardsHidden([builtin("a", 0, 0, 1, 1, hidden), builtin("b", 0, 1)], here("a", "b"))).toBe(false);
    // An Admin's own text or card is something to see; a loose Divider isn't.
    expect(allCardsHidden([builtin("a", 0, 0, 1, 1, hidden), text("t", 1)], here("a"))).toBe(false);
    expect(allCardsHidden([builtin("a", 0, 0, 1, 1, hidden), text("line", 1, { variant: "divider" } as Partial<LayoutBlock>)], here("a"))).toBe(true);
  });

  it("is no layout fault while the page has nothing to draw, or draws another part of itself", () => {
    expect(allCardsHidden([builtin("a", 0, 0, 1, 1, hidden)], here())).toBe(false);
    expect(allCardsHidden([builtin("a", 0, 0, 1, 1, hidden), builtin("other-tab", 0, 1)], here("a"))).toBe(false);
  });

  it("keeps the last card from being hidden or deleted, alone or with the rest", () => {
    const blocks = [builtin("a", 0, 0), builtin("b", 0, 1), builtin("c", 0, 2, 1, 1, hidden)];
    expect(lastCardProblem(blocks, here("a", "b", "c"), ["a"])).toBeUndefined();
    expect(lastCardProblem(blocks, here("a", "b", "c"), ["a", "b"])).toBe(LAST_CARD);
    expect(lastCardProblem([blocks[0], blocks[2]], here("a", "c"), ["a"])).toBe(LAST_CARD);
    // "b" isn't drawn here, so "a" is the last one people see.
    expect(lastCardProblem(blocks, here("a"), ["a"])).toBe(LAST_CARD);
    // A text is a card of the page; a loose Divider isn't, so it can always go.
    expect(lastCardProblem([blocks[0], text("t", 1)], here("a"), ["a"])).toBeUndefined();
    const line = text("line", 1, { variant: "divider" } as Partial<LayoutBlock>);
    expect(lastCardProblem([blocks[0], line], here("a"), ["a"])).toBe(LAST_CARD);
    expect(lastCardProblem([blocks[0], line], here("a"), ["line"])).toBeUndefined();
  });

  it("Show All Cards shows the hidden cards where they were and leaves deleted ones deleted", () => {
    const doc = page(builtin("a", 0, 0, 1, 1, hidden), builtin("b", 0, 1, 1, 1, hidden), builtin("c", 0, 2, 1, 1, deleted));
    const next = showAllCards(doc, [{ id: "a", h: 8 }, { id: "b", h: 8 }, { id: "c", h: 8 }]);
    expect(next.blocks.map((block) => [block.id, block.y, blockShown(block)])).toEqual([["a", 0, true], ["b", 1, true], ["c", 2, false]]);
    expect(gridProblems(next)).toEqual([]);
  });

  it("Show All Cards brings back deleted cards when the page has no other", () => {
    for (const extra of [deleted, removed]) {
      const next = showAllCards(page(builtin("a", 0, 0, 1, 1, extra)), [{ id: "a", h: 8 }]);
      expect(next.blocks.filter(blockShown).map((block) => block.id)).toEqual(["a"]);
      expect(gridProblems(next)).toEqual([]);
    }
  });

  it("Show All Cards finds each card a place when they share one", () => {
    const doc = grid([10000], [200], [builtin("a", 0, 0, 1, 1, hidden), builtin("b", 0, 0, 1, 1, hidden)]);
    const next = showAllCards(doc, [{ id: "a", h: 8 }, { id: "b", h: 8 }]);
    expect(next.blocks.every(blockShown)).toBe(true);
    expect(gridProblems(next)).toEqual([]);
  });
});

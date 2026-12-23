import { describe, expect, it } from "vitest";
import { emptyLayout, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { gridProblems, newLine, newRow, slotKey, type CellRef, type GridRow, type Slot } from "../../shared/page-grid";
import { areaCells, cellsRun, isMerged, mergeArea, mergeAreaProblem, mergeDown, splitMerged } from "../../shared/page-grid-edit";

// Selecting a block of cells by its two corners, making it one cell, and
// splitting that cell back.

const piece = (id: string, x: number, y: number, extra: Partial<LayoutBlock> = {}): LayoutBlock =>
  ({ kind: "builtin", id, x, y, w: 1, h: 1, ...extra }) as LayoutBlock;
const doc = (rows: GridRow[], blocks: LayoutBlock[] = []): LayoutDoc => ({ ...emptyLayout(), grid: { rows }, blocks });
const two = () => [newRow([5000, 5000], 200), newRow([5000, 5000], 300)];
const cells = (of: LayoutDoc, a: CellRef, b: CellRef) => areaCells(of.grid, a, b);
const keys = (list: Slot[]) => list.map(slotKey);
const done = <T,>(result: { ok: true; doc: T } | { ok: false; reason: string }): T => {
  if (!result.ok) throw new Error(result.reason);
  return result.doc;
};

describe("the cells between two cells", () => {
  it("are the four cells of a 2 by 2 block, whichever corner the drag began at", () => {
    const four = ["0:0", "0:1", "1:0", "1:1"];
    expect(keys(cells(doc(two()), { y: 0, x: 0 }, { y: 1, x: 1 }))).toEqual(four);
    expect(keys(cells(doc(two()), { y: 1, x: 1 }, { y: 0, x: 0 }))).toEqual(four);
    expect(keys(cells(doc(two()), { y: 1, x: 0 }, { y: 0, x: 1 }))).toEqual(four);
  });

  it("follow the edges on screen when the rows have different columns", () => {
    const mixed = doc([newRow([5000, 5000]), newRow([2500, 2500, 5000]), newRow([10000])]);
    expect(keys(cells(mixed, { y: 0, x: 0 }, { y: 1, x: 0 }))).toEqual(["0:0", "1:0", "1:1"]);
    expect(keys(cells(mixed, { y: 0, x: 1 }, { y: 1, x: 2 }))).toEqual(["0:1", "1:2"]);
  });

  it("take in a merged cell whole", () => {
    const wide = doc([newRow([3000, 3000, 4000]), { ...newRow([3000, 3000, 4000]), merges: [{ x: 1, w: 2 }] }]);
    expect(keys(cells(wide, { y: 0, x: 0 }, { y: 1, x: 1 }))).toEqual(["0:0", "0:1", "0:2", "1:0", "1:1"]);
    const tall = doc([{ ...newRow([5000, 5000]), downs: [{ x: 0, w: 1, h: 2 }] }, newRow([5000, 5000])]);
    expect(keys(cells(tall, { y: 0, x: 0 }, { y: 0, x: 1 }))).toEqual(["0:0", "0:1", "1:1"]);
  });

  it("stay inside a stack when both are in it, and take the whole stack otherwise", () => {
    const row = newRow([5000, 5000], 400);
    row.stacks = [{ x: 0, w: 1, rows: [newLine([5000, 5000], 200), newLine([5000, 5000], 200)] }];
    const stacked = doc([row]);
    expect(keys(cells(stacked, { y: 0, at: 0, sub: 0, x: 1 }, { y: 0, at: 0, sub: 1, x: 1 }))).toEqual(["0.0.0:1", "0.0.1:1"]);
    expect(keys(cells(stacked, { y: 0, at: 0, sub: 0, x: 0 }, { y: 0, x: 1 }))).toEqual(["0.0.0:0", "0.0.0:1", "0.0.1:0", "0.0.1:1", "0:1"]);
  });

  it("are none when a cell isn't there any more", () => {
    expect(cells(doc(two()), { y: 0, x: 0 }, { y: 4, x: 0 })).toEqual([]);
  });

  it("give the row actions the span picked in one row", () => {
    const picked = cells(doc(two()), { y: 0, x: 0 }, { y: 1, x: 1 });
    expect(cellsRun(picked, { y: 1, x: 1, w: 1 })).toEqual({ y: 1, x: 0, w: 2 });
  });
});

describe("merging a block of cells", () => {
  it("makes one cell of four, its piece filling it, and splits back into the four", () => {
    const before = doc(two(), [piece("notes", 1, 1)]);
    const merged = done(mergeArea(before, cells(before, { y: 0, x: 0 }, { y: 1, x: 1 })));
    expect(keys(cells(merged, { y: 0, x: 0 }, { y: 0, x: 1 }))).toEqual(["0:0"]);
    expect(merged.grid.rows[0]).toMatchObject({ merges: [{ x: 0, w: 2 }], downs: [{ x: 0, w: 2, h: 2 }] });
    expect(merged.blocks[0]).toMatchObject({ id: "notes", x: 0, y: 0, w: 2 });
    expect(gridProblems(merged)).toEqual([]);
    expect(isMerged(merged.grid, { y: 0, x: 0 })).toBe(true);

    const split = done(splitMerged(merged, { y: 0, x: 0 }));
    expect(split.grid).toEqual(before.grid);
    expect(split.blocks[0]).toMatchObject({ id: "notes", x: 0, y: 0, w: 1 });
    expect(gridProblems(split)).toEqual([]);
  });

  it("merges along one row, down one column, and over a cell already merged", () => {
    const base = doc(two());
    expect(done(mergeArea(base, cells(base, { y: 0, x: 0 }, { y: 0, x: 1 }))).grid.rows[0].merges).toEqual([{ x: 0, w: 2 }]);
    const tall = done(mergeArea(base, cells(base, { y: 0, x: 1 }, { y: 1, x: 1 })));
    expect(tall.grid.rows[0].downs).toEqual([{ x: 1, w: 1, h: 2 }]);
    const all = done(mergeArea(tall, cells(tall, { y: 1, x: 0 }, { y: 0, x: 1 })));
    expect(all.grid.rows[0].downs).toEqual([{ x: 0, w: 2, h: 2 }]);
    expect(gridProblems(all)).toEqual([]);
  });

  it("lines up rows whose own columns differ inside the block", () => {
    const base = doc([newRow([5000, 5000]), newRow([2500, 2500, 5000])]);
    const merged = done(mergeArea(base, cells(base, { y: 0, x: 0 }, { y: 1, x: 0 })));
    expect(merged.grid.rows.map((row) => row.merges)).toEqual([[], [{ x: 0, w: 2 }]]);
    expect(merged.grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 2 }]);
    expect(gridProblems(merged)).toEqual([]);
  });

  it("says why it can't: one cell, two pieces, a locked one, a stack or rows that don't line up", () => {
    const base = doc(two(), [piece("notes", 0, 0), piece("client", 1, 1)]);
    const block = (of: LayoutDoc) => mergeAreaProblem(of, cells(of, { y: 0, x: 0 }, { y: 1, x: 1 }));
    expect(mergeAreaProblem(base, cells(base, { y: 0, x: 0 }, { y: 0, x: 0 }))).toBe("Select two or more cells first.");
    expect(block(base)).toBe("Move notes and client out first: a merged cell holds one element.");
    expect(block(doc(two(), [piece("notes", 0, 0, { locked: true })]))).toContain("notes is locked");
    expect(block(doc([newRow([5000, 5000]), newRow([5000, 5000])]))).toBeUndefined();
    const uneven = doc([newRow([5000, 5000]), newRow([3000, 7000])]);
    expect(mergeAreaProblem(uneven, cells(uneven, { y: 0, x: 0 }, { y: 1, x: 0 }))).toContain("don't line up into one block");
    const stacked = doc(two());
    stacked.grid.rows[0].stacks = [{ x: 0, w: 1, rows: [newLine([10000], 100), newLine([10000], 100)] }];
    expect(mergeAreaProblem(stacked, areaCells(stacked.grid, { y: 0, at: 0, sub: 0, x: 0 }, { y: 1, x: 1 }))).toContain("Unstack it first");
  });

  it("splits a cell that was only merged down", () => {
    const base = doc(two());
    const down = done(mergeDown(base, { y: 0, x: 0, w: 1 }));
    expect(done(splitMerged(down, { y: 0, x: 0 })).grid).toEqual(base.grid);
    expect(splitMerged(base, { y: 0, x: 0 })).toMatchObject({ ok: false });
  });
});

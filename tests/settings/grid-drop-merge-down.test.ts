import { describe, expect, it } from "vitest";
import { layoutDocSaveSchema, layoutDocSchema, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { asLatest, gridProblems, newRow, SHARE_TOTAL, slotAt, type GridResult } from "../../shared/page-grid";
import {
  addColumn,
  addRow,
  allSlots,
  dropBlock,
  equalAllColumns,
  fitAllRows,
  mergeDown,
  mergeDownProblem,
  removeRow,
  splitIntoStack,
  unmergeDown,
} from "../../shared/page-grid-edit";

// Merge down across rows, drop rules and
// (Fit content and Equal columns for the whole page) on the layout model.

const ok = <D>(result: GridResult<D>): D => {
  if (!result.ok) throw new Error(result.reason);
  return result.doc;
};
const card = (id: string, y: number, x = 0, extra: Partial<LayoutBlock> = {}): LayoutBlock =>
  ({ kind: "builtin", id, x, y, w: 1, h: 1, ...extra }) as LayoutBlock;
const doc = (rows: number[][], blocks: LayoutBlock[]): LayoutDoc => ({
  version: 8,
  grid: { rows: rows.map((cols) => newRow(cols, 200)) },
  blocks,
  tables: {},
  fieldBoxes: {},
});
const at = (d: LayoutDoc, id: string) => {
  const b = d.blocks.find((each) => each.id === id)!;
  return { y: b.y, x: b.x, w: b.w, ...(b.at !== undefined && { at: b.at, sub: b.sub }) };
};

describe("drop rules", () => {
  const base = doc([[5000, 5000], [SHARE_TOTAL]], [card("a", 0, 0), card("b", 0, 1)]);

  it("onto an empty cell the organizer goes in it", () => {
    const next = ok(dropBlock(base, "a", { y: 1, x: 0 }));
    expect(at(next, "a")).toEqual({ y: 1, x: 0, w: 1 });
    expect(next.grid.rows).toHaveLength(2);
  });

  it("onto a filled cell, the occupant moves into a new row directly below, same column", () => {
    const next = ok(dropBlock(doc([[5000, 5000], [SHARE_TOTAL]], [card("a", 1, 0), card("b", 0, 1)]), "a", { y: 0, x: 1 }));
    expect(at(next, "a")).toEqual({ y: 0, x: 1, w: 1 });
    expect(at(next, "b")).toEqual({ y: 1, x: 1, w: 1 });
    expect(next.grid.rows).toHaveLength(3);
    expect(next.grid.rows[1].cols).toEqual([5000, 5000]);
    expect(gridProblems(next)).toEqual([]);
  });

  it("a block in a row below the new one moves down with its row", () => {
    const d = doc([[5000, 5000], [SHARE_TOTAL], [SHARE_TOTAL]], [card("a", 2, 0), card("b", 0, 0), card("c", 1, 0)]);
    const next = ok(dropBlock(d, "a", { y: 0, x: 0 }));
    expect(at(next, "a")).toEqual({ y: 0, x: 0, w: 1 });
    expect(at(next, "b")).toEqual({ y: 1, x: 0, w: 1 });
    expect(at(next, "c")).toEqual({ y: 2, x: 0, w: 1 });
    expect(gridProblems(next)).toEqual([]);
  });

  it("inside a stack, the occupant moves to a new stack row below", () => {
    const stacked = ok(splitIntoStack(doc([[5000, 5000]], [card("b", 0, 0), card("a", 0, 1)]), { y: 0, x: 0, w: 1 }));
    const next = ok(dropBlock(stacked, "a", { y: 0, at: 0, sub: 0, x: 0 }));
    expect(at(next, "a")).toEqual({ y: 0, x: 0, w: 1, at: 0, sub: 0 });
    expect(at(next, "b")).toEqual({ y: 0, x: 0, w: 1, at: 0, sub: 1 });
    expect(next.grid.rows[0].stacks[0].rows).toHaveLength(3);
    expect(gridProblems(next)).toEqual([]);
  });

  it("onto the space under the last row it adds a bottom row holding the organizer", () => {
    const next = ok(dropBlock(base, "a", { between: 2 }));
    expect(next.grid.rows).toHaveLength(3);
    expect(at(next, "a")).toEqual({ y: 2, x: 0, w: 1 });
  });

  it("onto the space between rows it adds a row there", () => {
    const next = ok(dropBlock(base, "b", { between: 1 }));
    expect(at(next, "b")).toEqual({ y: 1, x: 0, w: 1 });
    expect(next.grid.rows).toHaveLength(3);
  });

  it("refuses a locked occupant or a locked block", () => {
    expect(dropBlock(doc([[5000, 5000]], [card("a", 0, 0), card("b", 0, 1, { locked: true })]), "a", { y: 0, x: 1 }).ok).toBe(false);
    expect(dropBlock(doc([[5000, 5000]], [card("a", 0, 0, { locked: true })]), "a", { between: 1 }).ok).toBe(false);
  });

  it("onto a merged-down occupant the new row goes below the span and the occupant moves into it", () => {
    let d = doc([[5000, 5000], [5000, 5000], [SHARE_TOTAL]], [card("b", 0, 0), card("a", 2, 0)]);
    d = ok(mergeDown(d, { y: 0, x: 0, w: 1 }));
    const next = ok(dropBlock(d, "a", { y: 0, x: 0 }));
    expect(at(next, "a")).toEqual({ y: 0, x: 0, w: 1 });
    expect(at(next, "b")).toEqual({ y: 2, x: 0, w: 1 });
    expect(next.grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 2 }]);
    expect(gridProblems(next)).toEqual([]);
  });
});

describe("merge down", () => {
  const base = doc([[3000, 7000], [3000, 7000], [SHARE_TOTAL]], [card("tall", 0, 0), card("short", 0, 1)]);

  it("Merge down makes the cell span rows 1 and 2; its cell below is no longer a cell", () => {
    const next = ok(mergeDown(base, { y: 0, x: 0, w: 1 }));
    expect(next.grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 2 }]);
    expect(slotAt(next.grid, { y: 1, x: 0 })).toBeUndefined();
    expect(allSlots(next.grid).map((s) => `${s.y}:${s.x}`)).toEqual(["0:0", "0:1", "1:1", "2:0"]);
    expect(gridProblems(next)).toEqual([]);
    // Merging again takes in the next row only when it lines up.
    expect(mergeDown(next, { y: 0, x: 0, w: 1 }).ok).toBe(false);
  });

  it("Unmerge restores two cells; the organizer stays in the top one", () => {
    const merged = ok(mergeDown(base, { y: 0, x: 0, w: 1 }));
    const next = ok(unmergeDown(merged, { y: 0, x: 0, w: 1 }));
    expect(next.grid.rows[0].downs).toBeUndefined();
    expect(at(next, "tall")).toEqual({ y: 0, x: 0, w: 1 });
    expect(slotAt(next.grid, { y: 1, x: 0 })).toEqual({ y: 1, x: 0, w: 1 });
  });

  it("a version 7 layout opens identically, as version 8 with no merged cells", () => {
    const v7 = { ...base, version: 7 } as unknown as LayoutDoc;
    const read = layoutDocSchema.parse(v7);
    expect(read.version).toBe(8);
    expect(read.grid).toEqual(base.grid);
    expect(read.blocks).toEqual(base.blocks);
    expect(layoutDocSaveSchema.parse(v7).version).toBe(8);
    expect(asLatest(v7 as never).grid.rows.every((row) => row.downs === undefined)).toBe(true);
  });

  it("saves and reads back a merged-down cell", () => {
    const merged = ok(mergeDown(base, { y: 0, x: 0, w: 1 }));
    expect(layoutDocSchema.parse(merged).grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 2 }]);
  });

  it("Merge down is refused on a stacked cell and above one", () => {
    const stacked = ok(splitIntoStack(base, { y: 0, x: 1, w: 1 }));
    expect(mergeDownProblem(stacked, { y: 0, x: 1, w: 1 })).toMatch(/stack/);
    const below = ok(splitIntoStack(base, { y: 1, x: 0, w: 1 }));
    expect(mergeDownProblem(below, { y: 0, x: 0, w: 1 })).toMatch(/stack/);
    const merged = ok(mergeDown(base, { y: 0, x: 0, w: 1 }));
    expect(splitIntoStack(merged, { y: 0, x: 0, w: 1 }).ok).toBe(false);
  });

  it("refuses when the cell below is filled or doesn't line up", () => {
    const filled = doc([[3000, 7000], [3000, 7000]], [card("a", 0, 0), card("b", 1, 0)]);
    expect(mergeDownProblem(filled, { y: 0, x: 0, w: 1 })).toMatch(/Move b out/);
    expect(mergeDownProblem(base, { y: 1, x: 0, w: 1 })).toMatch(/no cell lined up/);
  });

  it("ends where a column change or a new row breaks the line-up, and shrinks with a removed row", () => {
    let merged = ok(mergeDown(doc([[5000, 5000], [5000, 5000], [5000, 5000]], [card("a", 0, 0)]), { y: 0, x: 0, w: 1 }));
    merged = ok(mergeDown(merged, { y: 0, x: 0, w: 1 }));
    expect(merged.grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 3 }]);
    expect(ok(addColumn(merged, { y: 2 }, 0)).grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 2 }]);
    expect(ok(addRow(merged, {}, 1, 0)).grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 4 }]);
    expect(ok(removeRow(merged, {}, 1)).grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 2 }]);
  });
});

describe("the whole page at once", () => {
  it("Equal columns turns 30/70 into 50/50 and three cells into thirds", () => {
    const d = doc([[3000, 7000], [2000, 3000, 5000]], []);
    const next = ok(equalAllColumns(d));
    expect(next.grid.rows[0].cols).toEqual([5000, 5000]);
    expect(next.grid.rows[1].cols.map((c) => Math.round(c / 100))).toEqual([33, 33, 33]);
    expect(next.grid.rows[1].cols.reduce((a, b) => a + b)).toBe(SHARE_TOTAL);
  });

  it("Fit content makes every row as tall as its content", () => {
    const d = doc([[SHARE_TOTAL], [SHARE_TOTAL]], []);
    d.grid.rows[0].height = 360;
    const next = ok(fitAllRows(d, (ref) => (ref.y === 0 ? 124 : 80), () => 0, 12));
    expect(next.grid.rows.map((r) => r.height)).toEqual([124, 80]);
  });

  it("Fit content counts a merged cell's span: its last row grows by what is missing", () => {
    const merged = ok(mergeDown(doc([[5000, 5000], [5000, 5000]], [card("a", 0, 0)]), { y: 0, x: 0, w: 1 }));
    const next = ok(fitAllRows(merged, () => 100, () => 300, 12));
    expect(next.grid.rows.map((r) => r.height)).toEqual([100, 188]);
  });
});

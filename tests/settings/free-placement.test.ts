import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSaveSchema, layoutProblems, type LayoutBlock, type LayoutBox, type LayoutDoc } from "../../shared/layout";
import {
  gridProblems,
  newRow,
  viewGrid,
  type GridResult,
  type GridRow,
} from "../../shared/page-grid";
import {
  boxGridDoc,
  clampFree,
  mergeCells,
  moveBlock,
  nudgeFree,
  restack,
  setFreeRect,
  setPlacement,
  splitIntoStack,
  unmergeRegion,
} from "../../shared/page-grid-edit";

// Free placement inside a cell: an element set to Free sits at a
// percentage position and size inside its cell, several may share a cell and
// overlap, ordered by z; a cell holds one snapped element or free ones.

const builtin = (id: string, x: number, y: number, extra: Partial<LayoutBlock> = {}): LayoutBlock =>
  ({ kind: "builtin", id, x, y, w: 1, h: 1, ...extra }) as LayoutBlock;
const row = (cols: number[], height: number): GridRow => newRow(cols, height);
const doc = (rows: GridRow[], blocks: LayoutBlock[]): LayoutDoc => ({ ...emptyLayout(), grid: { rows }, blocks });
const ok = <D,>(result: GridResult<D>) => {
  if (!result.ok) throw new Error(`Refused: ${result.reason}`);
  return result;
};
const named = (id: string) => ({ "event-details": "Event details", "event-notes": "Notes", client: "Client" })[id] ?? id;
const find = (d: LayoutDoc, id: string) => d.blocks.find((block) => block.id === id)!;

// Row 1: Event details | Client. Row 2: Notes.
const twoRows = () => doc([row([5000, 5000], 400), row([10000], 300)], [builtin("event-details", 0, 0), builtin("client", 1, 0), builtin("event-notes", 0, 1)]);

describe("placement: Snap to grid or Free", () => {
  it("Free starts as the whole cell; back to Snap fills the cell again", () => {
    const free = ok(setPlacement(twoRows(), "event-details", true, named));
    expect(find(free.doc, "event-details").free).toEqual({ x: 0, y: 0, w: 10000, h: 10000, z: 0 });
    expect(free.outcome.message).toContain("placed freely");
    const snapped = ok(setPlacement(free.doc, "event-details", false, named));
    expect(find(snapped.doc, "event-details").free).toBeUndefined();
    expect(gridProblems(snapped.doc)).toEqual([]);
  });

  it("several free elements share one cell and overlap; the doc saves and keeps their % places", () => {
    let d = ok(setPlacement(twoRows(), "event-details", true, named)).doc;
    d = setFreeRect(d, "event-details", { x: 0, y: 0, w: 6000, h: 8000 });
    // Notes goes into Event details' cell with Snap to grid off, overlapping it.
    d = ok(moveBlock(d, "event-notes", { y: 0, x: 0 }, named, { free: { x: 3000, y: 2000, w: 5000, h: 5000 } })).doc;
    expect(find(d, "event-notes")).toMatchObject({ y: 0, x: 0, w: 1, free: { x: 3000, y: 2000, w: 5000, h: 5000, z: 1 } });
    expect(gridProblems(d)).toEqual([]);
    const saved = layoutDocSaveSchema.parse(d);
    expect(saved.blocks.find((b) => b.id === "event-notes")?.free).toEqual({ x: 3000, y: 2000, w: 5000, h: 5000, z: 1 });
    expect(layoutProblems("events.detail", saved)).toEqual([]);
    // View mode keeps both in the cell, at their places.
    const view = viewGrid(d.grid, d.blocks, d.blocks);
    expect(view.items.filter((item) => item.y === 0 && item.x === 0).map((item) => item.id).sort()).toEqual(["event-details", "event-notes"]);
  });

  it("a cell holds one snapped element or free ones (schema and moves)", () => {
    const free = ok(setPlacement(twoRows(), "event-details", true, named)).doc;
    // A snapped element can't join free ones…
    const refused = moveBlock(free, "event-notes", { y: 0, x: 0 }, named);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toContain("Turn off Snap to grid");
    // …and a free one can't join a snapped one.
    const refusedFree = moveBlock(free, "event-details", { y: 0, x: 1 }, named);
    expect(refusedFree.ok).toBe(false);
    if (!refusedFree.ok) expect(refusedFree.reason).toContain("Client fills row 1, column 2");
    // The server refuses a document mixing them.
    const mixed = doc([row([10000], 300)], [builtin("a", 0, 0, { free: { x: 0, y: 0, w: 5000, h: 5000, z: 0 } }), builtin("b", 0, 0)]);
    expect(gridProblems(mixed).map((p) => p.message)).toEqual(['"b" and "a" share a cell: a cell holds one snapped element or free ones.']);
  });

  it("back to Snap is refused, with the reason, while other free elements share the cell", () => {
    let d = ok(setPlacement(twoRows(), "event-details", true, named)).doc;
    d = ok(moveBlock(d, "event-notes", { y: 0, x: 0 }, named, { free: { x: 0, y: 5000, w: 5000, h: 5000 } })).doc;
    const refused = setPlacement(d, "event-details", false, named);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe("Row 1, column 1 also holds Notes: a snapped element fills its cell alone. Move it out first.");
    d = ok(moveBlock(d, "event-notes", { y: 1, x: 0 }, named)).doc;
    const snapped = ok(setPlacement(d, "event-details", false, named)).doc;
    expect(find(snapped, "event-details")).toMatchObject({ x: 0, y: 0, w: 1 });
    expect(find(snapped, "event-details").free).toBeUndefined();
  });

  it("dropping in its own cell with Snap to grid off makes a snapped element free there", () => {
    const d = ok(moveBlock(twoRows(), "client", { y: 0, x: 1 }, named, { free: { x: 1000, y: 1000, w: 4000, h: 4000 } })).doc;
    expect(find(d, "client").free).toEqual({ x: 1000, y: 1000, w: 4000, h: 4000, z: 0 });
  });
});

describe("free places stay inside the cell", () => {
  it("clamps to the cell and to at least 5% each way", () => {
    expect(clampFree({ x: -300, y: 9900, w: 200, h: 20000, z: -1 })).toEqual({ x: 0, y: 0, w: 500, h: 10000, z: 0 });
    expect(clampFree({ x: 9000, y: 9000, w: 3000, h: 600, z: 2 })).toEqual({ x: 7000, y: 9000, w: 3000, h: 600, z: 2 });
  });

  it("the schema refuses a place outside the cell or under 5%, naming the path", () => {
    const outside = doc([row([10000], 300)], [builtin("a", 0, 0, { free: { x: 8000, y: 0, w: 3000, h: 5000, z: 0 } })]);
    expect(gridProblems(outside)).toEqual([{ path: "blocks.0.free", message: '"a" must stay inside its cell.' }]);
    const tiny = doc([row([10000], 300)], [builtin("a", 0, 0, { free: { x: 0, y: 0, w: 400, h: 5000, z: 0 } })]);
    expect(gridProblems(tiny)).toEqual([{ path: "blocks.0.free", message: '"a" is at least 5% of its cell each way.' }]);
  });

  it("arrow keys nudge by 0.5% and Shift+arrow by 5%, stopping at the edge", () => {
    let d = ok(setPlacement(twoRows(), "client", true, named)).doc;
    d = setFreeRect(d, "client", { x: 1000, y: 1000, w: 4000, h: 4000 });
    const nudged = ok(nudgeFree(d, "client", 50, 0, named));
    expect(find(nudged.doc, "client").free).toMatchObject({ x: 1050, y: 1000 });
    expect(nudged.outcome.message).toBe("Client is at 10.5% across, 10% down of its cell.");
    const big = ok(nudgeFree(nudged.doc, "client", 0, 500, named));
    expect(find(big.doc, "client").free).toMatchObject({ x: 1050, y: 1500 });
    const edge = setFreeRect(d, "client", { x: 0, y: 0, w: 4000, h: 4000 });
    expect(nudgeFree(edge, "client", -50, 0, named).ok).toBe(false);
  });

  it("a locked free element doesn't move", () => {
    let d = ok(setPlacement(twoRows(), "client", true, named)).doc;
    d = { ...d, blocks: d.blocks.map((b) => (b.id === "client" ? { ...b, locked: true } : b)) };
    expect(setFreeRect(d, "client", { x: 500, y: 0, w: 5000, h: 5000 })).toBe(d);
    expect(nudgeFree(d, "client", 50, 0, named).ok).toBe(false);
  });
});

describe("stacking order", () => {
  it("Bring forward puts Notes above Event details; Send back reverses it", () => {
    let d = ok(setPlacement(twoRows(), "event-details", true, named)).doc;
    d = ok(moveBlock(d, "event-notes", { y: 0, x: 0 }, named, { free: { x: 2000, y: 2000, w: 5000, h: 5000 } })).doc;
    // Notes came in at the front; Send back puts it behind.
    const back = ok(restack(d, "event-notes", "back", named));
    expect(back.outcome.message).toBe("Notes is behind Event details.");
    expect(find(back.doc, "event-notes").free!.z).toBeLessThan(find(back.doc, "event-details").free!.z);
    expect(restack(back.doc, "event-notes", "back", named).ok).toBe(false);
    const forward = ok(restack(back.doc, "event-notes", "forward", named));
    expect(forward.outcome.message).toBe("Notes is in front of Event details.");
    expect(find(forward.doc, "event-notes").free!.z).toBeGreaterThan(find(forward.doc, "event-details").free!.z);
    expect(restack(forward.doc, "event-notes", "forward", named).ok).toBe(false);
  });
});

describe("grid edits with several free elements in a cell", () => {
  it("splitting the cell into a stack, merging and unmerging keep every free element", () => {
    let d = ok(setPlacement(twoRows(), "event-details", true, named)).doc;
    d = ok(moveBlock(d, "event-notes", { y: 0, x: 0 }, named, { free: { x: 0, y: 5000, w: 5000, h: 5000 } })).doc;
    const stacked = ok(splitIntoStack(d, { y: 0, x: 0, w: 1 }, 2, named)).doc;
    expect(stacked.blocks.filter((b) => b.at === 0 && b.sub === 0).map((b) => b.id).sort()).toEqual(["event-details", "event-notes"]);
    expect(gridProblems(stacked)).toEqual([]);
    // A merged area holds one snapped element or free ones: two free ones are refused.
    const moved = ok(moveBlock(d, "client", { y: 1, x: 0 }, named)).doc;
    expect(mergeCells(moved, { y: 0, x: 0, w: 2 }, named).ok).toBe(false);
    const single = doc([row([5000, 5000], 300)], [builtin("a", 0, 0, { free: { x: 0, y: 0, w: 5000, h: 5000, z: 0 } })]);
    const merged = ok(mergeCells(single, { y: 0, x: 0, w: 2 }, named)).doc;
    const unmerged = ok(unmergeRegion(merged, { y: 0, x: 0 }, named)).doc;
    expect(unmerged.blocks[0]).toMatchObject({ x: 0, w: 1, free: { x: 0, y: 0, w: 5000, h: 5000, z: 0 } });
  });
});

describe("boxes inside cards are placed freely too", () => {
  it("a free field box in a card grid saves and validates", () => {
    const boxes: LayoutBox[] = [
      { id: "field-1", kind: "field", field: "title", x: 0, y: 0, w: 1, h: 1 },
      { id: "field-2", kind: "field", field: "date", x: 1, y: 0, w: 1, h: 1 },
    ];
    const card = boxGridDoc({ grid: { rows: [row([5000, 5000], 100)] }, boxes });
    const free = ok(setPlacement(card, "field-2", true)).doc;
    const together = ok(moveBlock(free, "field-1", { y: 0, x: 1 }, undefined, { free: { x: 0, y: 0, w: 5000, h: 5000 } })).doc;
    expect(gridProblems(together)).toEqual([]);
    expect(together.blocks.map((b) => b.free?.z)).toEqual([1, 0]);
  });
});

import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSaveSchema, type LayoutBlock, type LayoutBox, type LayoutDoc } from "../../shared/layout";
import { asLatest, blockShown, gridProblems, MAX_GRID_ROWS, newLine, newRow, slotKey, slotOf, snapPieces, type GridRow } from "../../shared/page-grid";

// Every piece sits in its cell: one an older document placed freely inside a
// cell opens in that cell, in its order there, with none lost or overlapping.

const at = (z: number) => ({ x: 1000, y: 1000, w: 4000, h: 4000, z });
const piece = (id: string, x: number, y: number, extra: Partial<LayoutBlock> = {}): LayoutBlock =>
  ({ kind: "builtin", id, x, y, w: 1, h: 1, ...extra }) as LayoutBlock;
const doc = (rows: GridRow[], blocks: LayoutBlock[]): LayoutDoc => ({ ...emptyLayout(), grid: { rows }, blocks });
const places = (of: LayoutDoc) => Object.fromEntries(of.blocks.filter(blockShown).map((block) => [block.id, slotKey(slotOf(block))]));
const sound = (of: LayoutDoc) => {
  expect(gridProblems(of)).toEqual([]);
  expect(of.blocks.some((block) => block.free)).toBe(false);
  // No two pieces share a cell, so none hides another.
  expect(new Set(Object.values(places(of))).size).toBe(Object.keys(places(of)).length);
  expect(layoutDocSaveSchema.safeParse(of).success).toBe(true);
};

describe("a piece an older document placed freely", () => {
  it("takes its cell when it is alone there, and the row keeps its columns and height", () => {
    const next = asLatest(doc([newRow([5000, 5000], 300)], [piece("notes", 1, 0, { free: at(3) }), piece("client", 0, 0)]));
    expect(places(next)).toEqual({ notes: "0:1", client: "0:0" });
    expect(next.grid).toEqual({ rows: [newRow([5000, 5000], 300)] });
    sound(next);
  });

  it("shares its cell as a stack, back to front, equals in the document's order", () => {
    const next = asLatest(doc([newRow([5000, 5000], 300)], [
      piece("front", 0, 0, { free: at(2) }),
      piece("back", 0, 0, { free: at(0) }),
      piece("back-too", 0, 0, { free: at(0) }),
      piece("client", 1, 0),
    ]));
    expect(places(next)).toEqual({ back: "0.0.0:0", "back-too": "0.0.1:0", front: "0.0.2:0", client: "0:1" });
    expect(next.grid.rows[0].stacks[0].rows.map((line) => line.height)).toEqual([100, 100, 100]);
    sound(next);
  });

  it("does so in a merged area and in one that reaches down over the row below", () => {
    const merged = asLatest(doc([{ ...newRow([3000, 3000, 4000], 200), merges: [{ x: 0, w: 2 }] }], [
      piece("a", 0, 0, { w: 2, free: at(1) }),
      piece("b", 0, 0, { w: 2, free: at(0) }),
    ]));
    expect(merged.grid.rows[0].stacks).toMatchObject([{ x: 0, w: 2 }]);
    sound(merged);
    const down = asLatest(doc([{ ...newRow([5000, 5000], 200), downs: [{ x: 0, w: 1, h: 2 }] }, newRow([5000, 5000], 200)], [
      piece("a", 0, 0, { free: at(0) }),
      piece("b", 0, 0, { free: at(1) }),
      piece("c", 1, 1),
    ]));
    expect(Object.keys(places(down))).toEqual(["a", "b", "c"]);
    sound(down);
  });

  it("takes a new stack row inside a stack, and the pieces below move with theirs", () => {
    const row = newRow([5000, 5000], 400);
    row.stacks = [{ x: 0, w: 1, rows: [newLine([10000], 200), newLine([10000], 200)] }];
    const inStack = (id: string, sub: number, extra: Partial<LayoutBlock> = {}) => piece(id, 0, 0, { at: 0, sub, ...extra });
    const next = asLatest(doc([row], [inStack("a", 0, { free: at(1) }), inStack("b", 0, { free: at(0) }), inStack("below", 1)]));
    expect(places(next)).toEqual({ b: "0.0.0:0", a: "0.0.1:0", below: "0.0.2:0" });
    sound(next);
  });

  it("is never dropped, however many share one cell", () => {
    const many = Array.from({ length: MAX_GRID_ROWS + 5 }, (_, index) => ({ id: `p${index}`, kind: "builtin", x: 0, y: 0, w: 1, h: 1, free: at(index) }));
    const next = snapPieces({ grid: { rows: [newRow([10000], 400)] }, blocks: many });
    const keys = next.blocks.map((block) => slotKey(slotOf(block)));
    expect(new Set(keys).size).toBe(many.length);
    expect(gridProblems({ ...emptyLayout(), grid: next.grid, blocks: next.blocks as LayoutBlock[] })).toEqual([]);
  });

  it("sits in its cell inside a card too", () => {
    const box = (id: string, z: number): LayoutBox => ({ id, kind: "text", text: id, x: 0, y: 0, w: 1, h: 1, free: at(z) }) as LayoutBox;
    const card = piece("card-1", 0, 0, {
      kind: "card",
      card: { title: "Details", organizer: "card", source: { type: "list", list: "events" }, filters: [], limit: 1, display: { type: "boxes", grid: { rows: [newRow([10000], 200)] }, boxes: [box("one", 1), box("two", 0)] } },
    } as Partial<LayoutBlock>);
    const next = asLatest(doc([newRow([10000], 300)], [card]));
    const inner = next.blocks[0];
    if (inner.kind !== "card" || inner.card.display.type !== "boxes") throw new Error("not a card of boxes");
    expect(inner.card.display.boxes.map((each) => [each.id, each.sub, each.free])).toEqual([["one", 1, undefined], ["two", 0, undefined]]);
    sound(next);
  });
});

it("saving a document that still places a piece freely stores it in its cell", () => {
  const parsed = layoutDocSaveSchema.parse(doc([newRow([10000], 300)], [piece("a", 0, 0, { free: at(1) }), piece("b", 0, 0, { free: at(0) })]));
  expect(places(parsed as LayoutDoc)).toEqual({ a: "0.0.1:0", b: "0.0.0:0" });
});

it("a document with every piece in its cell is returned as it is", () => {
  const plain = doc([newRow([5000, 5000], 300)], [piece("a", 0, 0), piece("b", 1, 0)]);
  expect(asLatest(plain)).toBe(plain);
});

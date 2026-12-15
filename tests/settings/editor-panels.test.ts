import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSaveSchema, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { gridProblems, newRow, type GridResult, type GridRow } from "../../shared/page-grid";
import { addBlockInNewRow, addFreeBlock } from "../../shared/page-grid-edit";
import { addName } from "../../src/app/live-edit/text-variants";

// The Add panel's placements: a tile dropped between two rows makes
// a new 180 px row there; one dropped on a cell of free elements is
// placed freely among them. And the Divider, a new text block.

const builtin = (id: string, x: number, y: number, extra: Partial<LayoutBlock> = {}): LayoutBlock =>
  ({ kind: "builtin", id, x, y, w: 1, h: 1, ...extra }) as LayoutBlock;
const row = (cols: number[], height: number): GridRow => newRow(cols, height);
const doc = (rows: GridRow[], blocks: LayoutBlock[]): LayoutDoc => ({ ...emptyLayout(), grid: { rows }, blocks });
const ok = <D>(result: GridResult<D>) => {
  if (!result.ok) throw new Error(result.reason);
  return result;
};
const card: LayoutBlock = {
  kind: "card",
  id: "card-1",
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  card: { title: "", source: { type: "list", list: "events" }, filters: [], limit: 10, display: { type: "table", columns: [{ key: "title" }] } },
};

describe("dropping a tile between rows", () => {
  const start = doc([row([5000, 5000], 300), row([10000], 400)], [builtin("client", 0, 0), builtin("event", 1, 0), builtin("notes", 0, 1)]);

  it("adds a one-column row of 180 px there and moves the rows below down", () => {
    const result = ok(addBlockInNewRow(start, card, 1, (id) => (id === "card-1" ? "Table" : id)));
    expect(result.doc.grid.rows.map((r) => [r.height, r.cols])).toEqual([[300, [5000, 5000]], [180, [10000]], [400, [10000]]]);
    expect(result.doc.blocks.find((b) => b.id === "card-1")).toMatchObject({ y: 1, x: 0, w: 1 });
    expect(result.doc.blocks.find((b) => b.id === "notes")).toMatchObject({ y: 2 });
    expect(result.doc.blocks.find((b) => b.id === "client")).toMatchObject({ y: 0 });
    expect(result.outcome.message).toBe("Table goes into a new row between rows 1 and 2, 180 px tall.");
    expect(gridProblems(result.doc)).toEqual([]);
    expect(layoutDocSaveSchema.safeParse(result.doc).success).toBe(true);
  });

  it("names a new row at the top or the bottom", () => {
    expect(ok(addBlockInNewRow(start, card, 0)).outcome.message).toContain("a new row at the top");
    expect(ok(addBlockInNewRow(start, card, 2)).outcome.message).toContain("a new row at the bottom");
  });
});

describe("dropping a tile on a cell of free elements", () => {
  const free = doc([row([10000], 400)], [builtin("list", 0, 0, { free: { x: 0, y: 0, w: 5000, h: 5000, z: 0 } })]);

  it("places it freely, in front of the others, where it was dropped", () => {
    const result = ok(addFreeBlock(free, card, { y: 0, x: 0 }, { x: 4000, y: 4000, w: 5000, h: 5000 }, () => "Card"));
    expect(result.doc.blocks.find((b) => b.id === "card-1")?.free).toEqual({ x: 4000, y: 4000, w: 5000, h: 5000, z: 1 });
    expect(gridProblems(result.doc)).toEqual([]);
  });

  it("is refused on a cell holding a snapped element", () => {
    const snapped = doc([row([10000], 400)], [builtin("list", 0, 0)]);
    const result = addFreeBlock(snapped, card, { y: 0, x: 0 }, { x: 0, y: 0, w: 5000, h: 5000 }, (id) => (id === "list" ? "List" : id));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("List fills row 1, column 1: a cell holds one snapped element or free ones.");
  });
});

describe("the Add panel's tiles", () => {
  it("names each tile: the four organizers and the content kinds", () => {
    // Card, Note, Fields and Table; Rows and the preset tiles are gone.
    expect(addName({ kind: "card" })).toBe("Card");
    expect(addName({ kind: "note" })).toBe("Note");
    expect(addName({ kind: "text", variant: "button" })).toBe("Button");
    expect(addName({ kind: "text", variant: "list" })).toBe("List");
    expect(addName({ kind: "table" })).toBe("Table");
    expect(addName({ kind: "fields" })).toBe("Fields");
    expect(addName({ kind: "text", variant: "divider" })).toBe("Divider");
  });

  it("saves a Divider as a text block with no words", () => {
    const divider: LayoutBlock = { kind: "text", id: "divider", variant: "divider", text: "", x: 0, y: 0, w: 1, h: 1 };
    expect(layoutDocSaveSchema.safeParse(doc([row([10000], 2000)], [divider])).success).toBe(true);
  });
});

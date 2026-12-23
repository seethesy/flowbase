import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSaveSchema, layoutDocSchema, layoutProblems, type BoxGrid, type LayoutBox, type LayoutDoc } from "../../shared/layout";
import { changeDeletedItem } from "../../shared/layout-deletion";
import {
  asLatest,
  boxGridOf,
  convertBoxes,
  defaultBoxGrid,
  gridProblems,
  newRow,
  slotKey,
  slotOf,
  NEW_BOX_ROW,
  SHARE_TOTAL,
  type GridResult,
} from "../../shared/page-grid";
import {
  addBlock,
  addColumn,
  boxGridDoc,
  dragLineDivider,
  fromBoxGridDoc,
  mergeCells,
  moveBlock,
  placeRestoredBox,
  setColumnShare,
  splitIntoStack,
} from "../../shared/page-grid-edit";

// A card's boxes on their own grid (the page grid's rules and
// operations); version 5, so each card row has its own columns and
// a cell can be split into a stack. Version 3 pixel boxes and version 4 card
// grids convert on read and on save.

const field = (id: string, name: string, x: number, y: number, w: number, h: number, extra: Partial<LayoutBox> = {}): LayoutBox =>
  ({ id, kind: "field", field: name, x, y, w, h, ...extra });
const doc = (fieldBoxes: LayoutDoc["fieldBoxes"]): LayoutDoc => ({ ...emptyLayout(), fieldBoxes });
const ok = (result: GridResult<ReturnType<typeof boxGridDoc>>) => {
  if (!result.ok) throw new Error(result.reason);
  return fromBoxGridDoc(result.doc);
};
const shown = (grid: BoxGrid) => grid.boxes.filter((box) => !box.deleted && !box.removed);
const noSharedCells = (grid: BoxGrid) => new Set(shown(grid).map((box) => slotKey(slotOf(box)))).size === shown(grid).length;

describe("version 3 boxes convert to a version 6 card grid", () => {
  // The old default: two to a row, 64px tall with 8px between rows.
  const v3 = [
    field("field-1", "name", 0, 0, 6, 64), field("field-2", "kind", 6, 0, 6, 64),
    field("field-3", "salespeople", 0, 72, 6, 64), field("field-4", "notes", 6, 72, 6, 64),
    field("field-5", "createdAt", 0, 144, 12, 64),
  ];

  it("keeps every box, in the same reading order and place, with no overlap", () => {
    // Version 3 to version 4 is unchanged ...
    const v4 = convertBoxes(v3);
    expect(v4.grid.rows).toEqual([800, 900, 900]);
    // ... version 4 to 5 gives each row the card's columns, and 5 to 6 makes
    // its height px (8% of a 900 px screen is 72 px).
    const grid = boxGridOf({ boxes: v3 });
    expect(grid.grid.rows.map((row) => [row.height, row.cols, row.merges])).toEqual([
      [72, [5000, 5000], []], [81, [5000, 5000], []], [81, [5000, 5000], [{ x: 0, w: 2 }]],
    ]);
    expect(grid.boxes.map(({ id, x, y, w }) => ({ id, x, y, w }))).toEqual([
      { id: "field-1", x: 0, y: 0, w: 1 }, { id: "field-2", x: 1, y: 0, w: 1 },
      { id: "field-3", x: 0, y: 1, w: 1 }, { id: "field-4", x: 1, y: 1, w: 1 },
      { id: "field-5", x: 0, y: 2, w: 2 },
    ]);
    expect(gridProblems(boxGridDoc(grid))).toEqual([]);
  });

  it("moves a box overlapping an earlier one into a new row at the bottom, so nothing is lost or overlaps", () => {
    const grid = boxGridOf({ boxes: [field("a", "name", 0, 0, 8, 64), field("b", "kind", 4, 20, 8, 64), field("c", "salespeople", 0, 100, 12, 40)] });
    expect(grid.boxes.map((box) => box.id)).toEqual(["a", "b", "c"]);
    expect(noSharedCells(grid)).toBe(true);
    expect(gridProblems(boxGridDoc(grid))).toEqual([]);
  });

  it("converts every card when a version 3 to 5 layout is read, saves version 5 as 6, and is idempotent", () => {
    const v3doc = { version: 3, grid: { cols: [SHARE_TOTAL], rows: [2000] }, fieldBoxes: { "client-facts": { boxes: v3 } },
      blocks: [{ kind: "card", id: "card-1", x: 0, y: 0, w: 1, h: 1,
        card: { title: "Facts", source: { type: "record" }, display: { type: "boxes", boxes: v3.slice(0, 2) } } }] };
    const read = layoutDocSchema.parse(v3doc);
    expect(read.version).toBe(8);
    expect(read.fieldBoxes["client-facts"].grid?.rows[0].cols).toEqual([5000, 5000]);
    const card = read.blocks[0];
    expect(card.kind === "card" && card.card.display.type === "boxes" && card.card.display.grid?.rows[0].cols).toEqual([5000, 5000]);
    expect(layoutProblems("clients.detail", read)).toEqual([]);
    expect(asLatest(read)).toBe(read);
    const v4doc = { version: 4, grid: { cols: [SHARE_TOTAL], rows: [2000], regions: [] }, blocks: [], tables: {},
      fieldBoxes: { "client-facts": { grid: { cols: [5000, 5000], rows: [600, 600], regions: [{ x: 1, y: 0, w: 1, h: 2 }] },
        boxes: [field("a", "name", 0, 0, 1, 1), field("b", "createdAt", 1, 0, 1, 2), field("c", "kind", 0, 1, 1, 1)] } } };
    // Version 4 is read, no longer saved; read, it is version 6.
    expect(layoutDocSaveSchema.safeParse(v4doc).success).toBe(false);
    const saved = layoutDocSchema.parse(v4doc);
    expect(saved.version).toBe(8);
    // The box merged across two rows sits beside a stack holding the other two.
    expect(saved.fieldBoxes["client-facts"].grid?.rows[0].stacks).toEqual([{ x: 0, w: 1, rows: [
      { height: 54, cols: [10000], merges: [] }, { height: 54, cols: [10000], merges: [] }] }]);
    expect(saved.fieldBoxes["client-facts"].boxes.map((b) => [b.id, b.at, b.sub, b.x])).toEqual([["a", 0, 0, 0], ["b", undefined, undefined, 1], ["c", 0, 1, 0]]);
    expect(layoutProblems("clients.detail", saved)).toEqual([]);
  });
});

describe("card grids take per-row columns and stacks", () => {
  const grid = defaultBoxGrid(["name", "kind", "salespeople"]);

  it("the code default is two equal columns per row, the fields two to a row", () => {
    expect(grid.grid).toEqual({ rows: [newRow([5000, 5000], NEW_BOX_ROW), newRow([5000, 5000], NEW_BOX_ROW)] });
    expect(grid.boxes.map(({ x, y }) => [x, y])).toEqual([[0, 0], [1, 0], [0, 1]]);
    expect(layoutProblems("clients.detail", doc({ "client-facts": grid }))).toEqual([]);
  });

  it("gives row 2 its own columns, leaving row 1's", () => {
    let next = ok(addColumn(boxGridDoc(grid), { y: 1 }, 2));
    next = ok(setColumnShare(boxGridDoc(next), { y: 1 }, 2, 3000));
    expect(next.grid.rows[1].cols).toEqual([3500, 3500, 3000]);
    expect(next.grid.rows[0].cols).toEqual([5000, 5000]);
    next = fromBoxGridDoc(dragLineDivider(boxGridDoc(next), { y: 0 }, 0, 7000));
    expect(next.grid.rows.map((row) => row.cols)).toEqual([[7000, 3000], [3500, 3500, 3000]]);
    next = ok(mergeCells(boxGridDoc(next), { y: 1, x: 1, w: 2 }));
    next = ok(addBlock(boxGridDoc(next), field("field-4", "notes", 0, 0, 1, 1), { y: 1, x: 1 }));
    expect(next.boxes.find((box) => box.id === "field-4")).toMatchObject({ x: 1, y: 1, w: 2, h: 1 });
    expect(layoutProblems("clients.detail", doc({ "client-facts": next }))).toEqual([]);
  });

  it("splits a box's cell into a stack holding two boxes beside a tall one", () => {
    let next = ok(splitIntoStack(boxGridDoc(grid), { y: 0, x: 1, w: 1 }));
    next = ok(moveBlock(boxGridDoc(next), "field-3", { y: 0, at: 1, sub: 1, x: 0 }));
    expect(next.boxes.map(({ id, y, at, sub, x }) => [id, y, at, sub, x])).toEqual([
      ["field-1", 0, undefined, undefined, 0], ["field-2", 0, 1, 0, 0], ["field-3", 0, 1, 1, 0],
    ]);
    expect(layoutProblems("clients.detail", doc({ "client-facts": next }))).toEqual([]);
  });

  it("requires a version 5 card's grid and names the box that breaks it", () => {
    expect(layoutProblems("clients.detail", doc({ "client-facts": { boxes: grid.boxes } })).map((p) => p.path)).toContain("fieldBoxes.client-facts.grid");
    const shared = { ...grid, boxes: [...grid.boxes.slice(0, 2), { ...grid.boxes[2], x: 0, y: 0 }] };
    expect(layoutProblems("clients.detail", doc({ "client-facts": shared })).map((p) => p.path)).toContain("fieldBoxes.client-facts.boxes.2");
    const bad = { ...grid, grid: { rows: [{ ...grid.grid.rows[0], cols: [5000, 4000] }, grid.grid.rows[1]] } };
    expect(layoutProblems("clients.detail", doc({ "client-facts": bad })).map((p) => p.path)).toContain("fieldBoxes.client-facts.grid.rows.0.cols");
  });

  it("moves a box onto another cell, swapping with its occupant", () => {
    const moved = ok(moveBlock(boxGridDoc(grid), "field-1", { y: 0, x: 1 }));
    expect(moved.boxes.map(({ id, x, y }) => [id, x, y])).toEqual([["field-1", 1, 0], ["field-2", 0, 0], ["field-3", 0, 1]]);
  });

  it("restores a deleted box to its cell, or the first empty one when it was taken", () => {
    const deleted = { at: "2026-11-30T00:00:00.000Z", by: "admin", name: "Phone" };
    const free = { ...grid, boxes: grid.boxes.map((box) => (box.id === "field-3" ? { ...box, deleted } : box)) };
    expect(changeDeletedItem(doc({ "client-facts": free }), "field-box/client-facts/field-3", "restore").fieldBoxes["client-facts"].boxes[2])
      .toMatchObject({ x: 0, y: 1 });
    const taken = { ...free, boxes: [...free.boxes, field("field-9", "dressCode", 0, 1, 1, 1)] };
    const restored = changeDeletedItem(doc({ "client-facts": taken }), "field-box/client-facts/field-3", "restore").fieldBoxes["client-facts"];
    expect(restored.boxes.find((box) => box.id === "field-3")).toMatchObject({ x: 1, y: 1 });
    expect(placeRestoredBox({ grid: restored.grid!, boxes: restored.boxes }, "field-3")).toEqual({ grid: restored.grid, boxes: restored.boxes });
  });
});

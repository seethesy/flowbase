import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { LayoutBlock } from "../../shared/layout";
import { newRow, type GridDoc, type GridResult, type Slot } from "../../shared/page-grid";
import { addRow, MAX_PAGE_COLUMNS, mergeCells, removeColumn, splitIntoStack } from "../../shared/page-grid-edit";
import { RowActionButtons, rowActions, type RowAction } from "../../src/app/live-edit/row-actions";

// A row's quick actions: what each does to the picked cell's column, when it
// is off, and how Add Row and Add Column open.

const block = (id: string, x: number, y = 0): LayoutBlock => ({ kind: "builtin", id, x, y, w: 1, h: 1 }) as LayoutBlock;
const doc = (rows: number[][], blocks: LayoutBlock[] = []): GridDoc => ({ grid: { rows: rows.map((cols) => newRow(cols, 200)) }, blocks });
const three = doc([[3000, 3000, 4000], [10000]], [block("a", 0), block("c", 2), block("d", 0, 1)]);
const ok = (result: GridResult<GridDoc>) => {
  if (!result.ok) throw new Error(result.reason);
  return result.doc;
};
const actions = (of: GridDoc, y: number, cell?: Slot) => rowActions(of, y, (id) => id, () => 120, cell);
const find = (list: RowAction[], label: string) => list.find((action) => action.label === label)!;
function step(list: RowAction[], label: string, choice?: string) {
  const action = find(list, label);
  return ok("menu" in action ? action.menu.find((each) => each.label === choice)!.run() : action.run());
}
const xOf = (of: GridDoc, id: string) => of.blocks.find((each) => each.id === id)!.x;

it("offers the actions in order, with Merge Down first for a picked cell", () => {
  const plain = ["Add Row", "Add Column", "Delete Column", "Equal Columns", "Fit Content", "Duplicate Row", "Delete Row"];
  expect(actions(three, 0).map((action) => action.label)).toEqual(plain);
  expect(actions(three, 0, { y: 0, x: 1, w: 1 }).map((action) => action.label)).toEqual(["Merge Down", ...plain]);
  // A cell of another row changes nothing here.
  expect(actions(three, 0, { y: 1, x: 0, w: 1 }).map((action) => action.label)).toEqual(plain);
});

it("turns Add Column off on a page's row that holds three columns, and says why", () => {
  const onPage = (of: GridDoc) => rowActions(of, 0, (id) => id, () => 120, undefined, MAX_PAGE_COLUMNS);
  const full = "This row is full: a row here holds 3 columns at most.";
  expect(find(onPage(three), "Add Column").disabled).toBe(full);
  // A card's own grid has no such limit.
  expect(find(actions(three, 0), "Add Column").disabled).toBeUndefined();
  // A row saved with four stays as it is, and takes one again only under three.
  let row = doc([[2500, 2500, 2500, 2500]]);
  expect(find(onPage(row), "Add Column").disabled).toBe(full);
  expect(find(onPage(row), "Duplicate Row").disabled).toMatch(/more than the 3 columns/);
  for (const left of [3, 2]) {
    row = ok(removeColumn(row, { y: 0 }, 0));
    expect(row.grid.rows[0].cols).toHaveLength(left);
    expect(find(onPage(row), "Add Column").disabled).toBe(left < 3 ? undefined : full);
  }
});

it("gives a row added beside a wider one three equal columns on a page", () => {
  const wide = doc([[2500, 2500, 2500, 2500]]);
  expect(step(rowActions(wide, 0, (id) => id, () => 120, undefined, MAX_PAGE_COLUMNS), "Add Row", "Below").grid.rows[1].cols).toEqual([3334, 3333, 3333]);
  expect(ok(addRow(wide, {}, 1)).grid.rows[1].cols).toHaveLength(4);
});

it("puts a new column left or right of the picked cell's column", () => {
  const picked = actions(three, 0, { y: 0, x: 1, w: 1 });
  const left = step(picked, "Add Column", "Left");
  expect(left.grid.rows[0].cols).toHaveLength(4);
  expect([xOf(left, "a"), xOf(left, "c")]).toEqual([0, 3]);
  const first = actions(three, 0, { y: 0, x: 0, w: 1 });
  expect([xOf(step(first, "Add Column", "Left"), "a"), xOf(step(first, "Add Column", "Right"), "a")]).toEqual([1, 0]);
  expect(xOf(step(first, "Add Column", "Right"), "c")).toBe(3);
});

it("adds at the row's start or end with no cell picked", () => {
  const none = actions(three, 0);
  expect([xOf(step(none, "Add Column", "Left"), "a"), xOf(step(none, "Add Column", "Left"), "c")]).toEqual([1, 3]);
  expect([xOf(step(none, "Add Column", "Right"), "a"), xOf(step(none, "Add Column", "Right"), "c")]).toEqual([0, 2]);
});

it("counts a merged cell and a stack's cell as the columns they cover", () => {
  const wide = ok(mergeCells(doc([[3000, 3000, 4000]], [block("c", 2)]), { y: 0, x: 0, w: 2 }));
  expect(xOf(step(actions(wide, 0, { y: 0, x: 0, w: 2 }), "Add Column", "Right"), "c")).toBe(3);
  expect(step(actions(wide, 0, { y: 0, x: 0, w: 2 }), "Add Column", "Right").grid.rows[0].merges).toEqual([{ x: 0, w: 2 }]);
  const stacked = ok(splitIntoStack(three, { y: 0, x: 1, w: 1 }));
  const inside = actions(stacked, 0, { y: 0, at: 1, sub: 1, x: 0, w: 1 });
  expect(inside.map((action) => action.label)).not.toContain("Merge Down");
  expect(step(inside, "Add Column", "Left").grid.rows[0].stacks[0].x).toBe(2);
  expect(step(inside, "Add Column", "Right").grid.rows[0].stacks[0].x).toBe(1);
});

it("deletes the picked cell's column, and refuses one that holds something", () => {
  const empty = step(actions(three, 0, { y: 0, x: 1, w: 1 }), "Delete Column");
  expect(empty.grid.rows[0].cols).toHaveLength(2);
  expect([xOf(empty, "a"), xOf(empty, "c")]).toEqual([0, 1]);
  const held = find(actions(three, 0, { y: 0, x: 2, w: 1 }), "Delete Column");
  expect("run" in held && held.run()).toMatchObject({ ok: false, reason: "Move c out of column 3 first." });
});

it("turns Delete Column off with no cell picked, and on a row of one column", () => {
  expect(find(actions(three, 0), "Delete Column").disabled).toBe("Pick a cell in this row first.");
  expect(find(actions(three, 1, { y: 1, x: 0, w: 1 }), "Delete Column").disabled).toBe("A row keeps at least one column.");
  expect(find(actions(three, 0, { y: 0, x: 0, w: 1 }), "Delete Column").disabled).toBeUndefined();
});

it("adds a row above or below, and deletes only an empty one", () => {
  const list = actions(three, 0);
  expect(step(list, "Add Row", "Above").blocks.map((each) => each.y)).toEqual([1, 1, 2]);
  expect(step(list, "Add Row", "Below").blocks.map((each) => each.y)).toEqual([0, 0, 2]);
  const remove = find(list, "Delete Row");
  expect("run" in remove && remove.run()).toMatchObject({ ok: false, reason: "Move a and c out of row 1 first." });
});

const show = (list = actions(three, 0)) => {
  const onRun = vi.fn();
  render(<RowActionButtons actions={list} onRun={onRun} />);
  return onRun;
};
const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

it("opens Add Row under the pointer, one menu at a time, and runs the choice", () => {
  const onRun = show();
  const trigger = screen.getByRole("button", { name: "Add Row" });
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.pointerEnter(trigger.parentElement!);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  fireEvent.pointerEnter(screen.getByRole("button", { name: "Add Column" }).parentElement!);
  expect(screen.getAllByRole("menuitem").map((each) => each.textContent)).toEqual(["Left", "Right"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Right" }));
  expect(onRun).toHaveBeenCalledOnce();
  expect(ok(onRun.mock.calls[0][0]).grid.rows[0].cols).toHaveLength(4);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("opens with the keyboard, moves with the arrows and closes with Esc", async () => {
  show();
  const trigger = screen.getByRole("button", { name: "Add Row" });
  trigger.focus();
  // Enter on a button is a click with no click count.
  fireEvent.click(trigger, { detail: 0 });
  await frame();
  expect(document.activeElement?.textContent).toBe("Above");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(document.activeElement?.textContent).toBe("Below");
  const outside = vi.fn();
  document.addEventListener("keydown", outside);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  document.removeEventListener("keydown", outside);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  // The editor's own Esc (clear the selection) doesn't run too.
  expect(outside).not.toHaveBeenCalled();
});

it("an action that is off says why and does nothing", () => {
  const onRun = show();
  const button = screen.getByRole("button", { name: "Delete Column" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.title).toBe("Pick a cell in this row first.");
  fireEvent.click(button);
  expect(onRun).not.toHaveBeenCalled();
});

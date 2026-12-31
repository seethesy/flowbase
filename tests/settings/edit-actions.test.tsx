import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addPlace, EditActions, gridSteps } from "../../src/app/live-edit/edit-actions";
import { EditorOwner, EditorProvider, useEditor, type AddWhat, type GridHandle, type OrganizerTools, type PageTools, type Selection } from "../../src/app/live-edit/editor-context";
import { controlTabs } from "../../src/app/live-edit/element-kinds";
import { GridCanvas } from "../../src/app/live-edit/grid-canvas";
import { InspectorPortal } from "../../src/app/live-edit/inspector-tabs";
import { SpacingField } from "../../src/app/live-edit/inspector-controls";
import { toggleBar } from "../../src/app/shortcut-press";
import { StylePanel } from "../../src/app/live-edit/layout-style";
import { newRow, type GridDoc, type GridItem } from "../../shared/page-grid";

// The edit mode's Quick Actions button: what each action does to a page of two
// rows of two cells, whose first cell holds a Notes card with a grid of its own.

type Item = GridItem;
const pageDoc = (): GridDoc<Item> => ({
  grid: { rows: [newRow([5000, 5000], 100), newRow([5000, 5000], 100)] },
  blocks: [{ kind: "builtin", id: "notes", x: 0, y: 0, w: 1, h: 1 }],
});
const cardDoc = (): GridDoc<Item> => ({ grid: { rows: [newRow([10000], 40)] }, blocks: [] });
const names = (id: string) => id[0].toUpperCase() + id.slice(1);
const card: Selection = { key: "block:notes", kind: "block", label: "Notes", crumbs: ["Notes"], gridKey: "page:p", slot: { y: 0, x: 0, w: 1 } };

const added = vi.fn();
const pageTools = { main: true, label: "This Page", refusal: () => undefined, add: (what: AddWhat, target: unknown) => added("page", what, target), placing: false } as unknown as PageTools;
const organizer = {
  label: "Inside Notes", ownerKey: card.key, placing: false,
  refusal: (what: AddWhat) => (what.kind === "text" ? undefined : "An organizer can't go inside another organizer."),
  add: (what: AddWhat, target: unknown) => added("card", what, target),
} as unknown as OrganizerTools;

let locked: string | undefined;
function Canvas({ gridKey, start, main = false }: { gridKey: string; start: () => GridDoc<Item>; main?: boolean }) {
  const [doc, setDoc] = useState(start);
  return (
    <GridCanvas<Item>
      gridKey={gridKey} label={main ? "Page Grid" : "Inside Notes: Grid"} main={main} doc={doc} commit={setDoc} names={names} maxColumns={3}
      colGap={0} rowGap={0} className="page-grid" crumbs={[]} parentSelection={main ? null : card} multiSelect={main}
      page={main ? pageTools : undefined} organizer={main ? undefined : organizer}
      selectionFor={(item, slot, crumbs) => ({ ...card, key: `block:${item.id}`, label: names(item.id), slot, crumbs })}
      renderItem={(item, frame) => (
        <div key={item.id} {...frame.frameProps} style={frame.style}>
          {names(item.id)}
          <EditorOwner.Provider value={{ crumbs: [], selection: card }}><Canvas gridKey="card:notes" start={cardDoc} /></EditorOwner.Provider>
          {frame.selected && (
            <InspectorPortal kind="card-organizer" context="page" name={names(item.id)} spacingIn="layout"
              removal={{ name: names(item.id), disabled: locked, onDelete: () => setDoc({ ...doc, blocks: [] }) }}
              tabs={{ content: "Content", layout: <SpacingField style={undefined} set={() => undefined} />, style: <StylePanel style={undefined} onChange={() => undefined} spacing={false} /> }} />
          )}
        </div>
      )}
    />
  );
}
const Inspector = () => <div ref={useEditor()?.setInspectorHost} />;

const page = () => document.querySelector<HTMLElement>('.page-grid[data-grid-key="page:p"]') ?? screen.getByRole("group", { name: "Page Grid" });
const rows = (gridKey: string) => new Set([...document.querySelectorAll(`[data-grid-key="${gridKey}"][data-slot-key]`)].map((element) => element.getAttribute("data-slot-key")!.split(":")[0])).size;
const cells = (gridKey: string) => document.querySelectorAll(`[data-empty-cell][data-grid-key="${gridKey}"]`).length;
const cell = (y: number, x: number) => document.querySelector(`[data-empty-cell][data-grid-key="page:p"][data-slot-key="${y - 1}:${x - 1}"]`)!;
const pick = (first: Element, ...more: Element[]) => {
  fireEvent.click(first);
  for (const each of more) fireEvent.click(each, { shiftKey: true });
};
const selectCard = () => fireEvent.focus(page().querySelector('[data-item-id="notes"]')!);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }), { detail: 1 });
const openMenu = (name: "Grid" | "Add Content" | "Styling") => {
  press("Quick Actions");
  press(name);
  return screen.getByRole("toolbar", { name });
};
const action = (menu: HTMLElement, name: string) => within(menu).getByRole("button", { name });

describe("the Quick Actions button", () => {
  beforeEach(() => {
    added.mockClear();
    Element.prototype.scrollIntoView = vi.fn();
    locked = undefined;
    render(<EditorProvider><Canvas gridKey="page:p" start={pageDoc} main /><Inspector /><EditActions /></EditorProvider>);
  });

  it("opens to five named icons and closes, and the keyboard follows it", () => {
    const button = screen.getByRole("button", { name: "Quick Actions" });
    button.focus();
    fireEvent.click(button, { detail: 0 });
    const bar = screen.getByRole("toolbar", { name: "Quick Actions" });
    expect(within(bar).getAllByRole("button").map((each) => each.getAttribute("aria-label"))).toEqual(["Grid", "Add Content", "Styling", "Delete Selected", "Close"]);
    const grid = action(bar, "Grid");
    expect(grid).toHaveFocus();
    fireEvent.click(grid, { detail: 0 });
    const menu = screen.getByRole("toolbar", { name: "Grid" });
    expect(within(menu).getAllByRole("button").map((each) => each.getAttribute("aria-label"))).toEqual([
      "Add Row Above", "Add Row Below", "Add Column Left", "Add Column Right", "Delete Row", "Delete Column", "Merge Cells", "Split Cell",
    ]);
    expect(action(menu, "Add Row Above")).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(grid).toHaveFocus();
    fireEvent.keyDown(grid, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Quick Actions" })).toHaveFocus();
  });

  it("opens and closes with its shortcut, an open menu included, and gives the keyboard back", async () => {
    const from = page().querySelector<HTMLElement>('[data-item-id="notes"]')!;
    from.tabIndex = 0;
    from.focus();
    await act(async () => toggleBar());
    expect(action(screen.getByRole("toolbar", { name: "Quick Actions" }), "Grid")).toHaveFocus();
    press("Grid");
    expect(screen.getByRole("toolbar", { name: "Grid" })).toBeInTheDocument();
    await act(async () => toggleBar());
    expect(screen.queryByRole("toolbar", { name: "Grid" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Quick Actions" })).toBeNull();
    expect(from).toHaveFocus();
  });

  it("adds a column to the selected organizer's grid, not the page's", () => {
    selectCard();
    const before = cells("page:p");
    fireEvent.click(action(openMenu("Grid"), "Add Column Right"));
    expect(cells("card:notes")).toBe(2);
    expect(cells("page:p")).toBe(before);
  });

  it("merges two selected cells; with one, Merge Cells says why it can't", () => {
    pick(cell(2, 1));
    const merge = action(openMenu("Grid"), "Merge Cells");
    expect(merge).toHaveAttribute("aria-disabled", "true");
    expect(merge).toHaveAccessibleDescription("Select two or more cells first.");
    fireEvent.click(merge);
    expect(cells("page:p")).toBe(3);
    pick(cell(2, 1), cell(2, 2));
    fireEvent.click(screen.getByRole("button", { name: "Merge Cells" }));
    expect(cells("page:p")).toBe(2);
  });

  it("puts a piece in the selected cell, else in the first empty one", () => {
    const menu = openMenu("Add Content");
    expect(within(menu).getAllByRole("button").map((each) => each.getAttribute("aria-label"))).toEqual(["Card", "Note", "Fields", "Table", "Heading", "Text", "Button", "List", "Divider"]);
    fireEvent.click(action(menu, "Card"));
    expect(added).toHaveBeenLastCalledWith("page", { kind: "card" }, expect.objectContaining({ y: 0, x: 1 }));
    pick(cell(2, 2));
    fireEvent.click(action(menu, "Heading"));
    expect(added).toHaveBeenLastCalledWith("page", { kind: "text", variant: "heading" }, expect.objectContaining({ y: 1, x: 1 }));
    selectCard();
    fireEvent.click(action(menu, "Heading"));
    expect(added).toHaveBeenLastCalledWith("card", { kind: "text", variant: "heading" }, expect.objectContaining({ y: 0, x: 0 }));
    expect(action(menu, "Card")).toHaveAccessibleDescription(/An organizer can't go inside another organizer/);
  });

  it("opens the selected card's own look controls, each in its tab", async () => {
    selectCard();
    const menu = openMenu("Styling");
    fireEvent.click(action(menu, "Border"));
    await waitFor(() => expect(screen.getByRole("button", { name: "No Border" })).toHaveFocus());
    fireEvent.click(action(menu, "Spacing"));
    expect(screen.getByRole("tab", { name: "Layout" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.getByRole("button", { name: "Compact" })).toHaveFocus());
    expect(action(menu, "Alignment")).toHaveAttribute("aria-disabled", "true");
  });

  it("dims Styling and Delete Selected with nothing to change, and says why", () => {
    pick(cell(2, 1));
    expect(action(openMenu("Styling"), "Background")).toHaveAccessibleDescription(/An empty cell has no look of its own/);
    expect(screen.getByRole("button", { name: "Delete Selected" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Delete Selected" })).toHaveAccessibleDescription(/Delete Row and Delete Column in Grid/);
  });

  it("deletes the selected card once it is confirmed", () => {
    selectCard();
    press("Quick Actions");
    press("Delete Selected");
    const dialog = screen.getByRole("dialog", { name: "Delete Notes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(page().querySelector('[data-item-id="notes"]')).toBeInTheDocument();
    press("Delete Selected");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(page().querySelector('[data-item-id="notes"]')).toBeNull();
    expect(rows("page:p")).toBe(2);
  });
});

it("says why a locked card can't be deleted", () => {
  locked = "Notes is locked. Unlock it first.";
  render(<EditorProvider><Canvas gridKey="page:p" start={pageDoc} main /><Inspector /><EditActions /></EditorProvider>);
  selectCard();
  press("Quick Actions");
  expect(screen.getByRole("button", { name: "Delete Selected" })).toHaveAccessibleDescription(locked);
});

describe("what the grid actions act on", () => {
  const grid = { doc: pageDoc(), names, maxColumns: 3 } as Pick<GridHandle, "doc" | "names" | "maxColumns">;
  const step = (cells: Parameters<typeof gridSteps>[1], label: string, on = grid) => {
    const { result } = gridSteps(on, cells).find((each) => each.label === label)!;
    return result.ok ? result.doc.grid.rows.map((row) => row.cols.length) : result.reason;
  };
  it("is the cell's row and column, and both sides of a block of cells", () => {
    const at = (y: number, x: number) => ({ y, x, w: 1 });
    expect(step([at(1, 0)], "Add Column Left")).toEqual([2, 3]);
    expect(step([at(0, 1), at(1, 1)], "Add Row Below")).toHaveLength(3);
    expect(step([at(1, 0)], "Delete Row")).toEqual([2]);
    expect(step([at(1, 0)], "Delete Column")).toEqual([2, 1]);
    expect(step([at(1, 0), at(1, 1)], "Split Cell")).toBe("Select one cell to split.");
  });
  it("is the top, the bottom and the first row with room when no cell is selected", () => {
    const full = { ...grid, doc: { grid: { rows: [newRow([3333, 3333, 3334], 100), newRow([10000], 100)] }, blocks: [] } };
    expect(step([], "Add Row Above", full)).toHaveLength(3);
    expect(step([], "Add Column Right", full)).toEqual([3, 2]);
    expect(step([], "Delete Row")).toBe("Select a cell first.");
    expect(step([], "Split Cell")).toBe("Select a cell first.");
  });
});

it("asks for an empty cell when the selected one is taken, and adds a row when every cell is", () => {
  const taken = { grid: { rows: [newRow([10000], 100)] }, blocks: pageDoc().blocks };
  const grids = [{ key: "page:p", main: true, doc: taken, page: pageTools }] as unknown as GridHandle[];
  expect(addPlace({ grids, selection: null, pick: { gridKey: "page:p", slot: { y: 0, x: 0, w: 1 } } }).why).toBe("The selected cell is taken. Select an empty cell.");
  expect(addPlace({ grids, selection: null, pick: null }).target).toBe("bottom");
});

it("knows the tab each look control is in", () => {
  expect(controlTabs("card-organizer", "page", ["content", "layout", "style"], "layout")).toEqual({ background: "style", border: "style", spacing: "layout" });
  expect(controlTabs("heading", undefined, ["content", "style"])).toEqual({ background: "style", border: "style", spacing: "style" });
  expect(controlTabs("column", undefined, ["content"])).toEqual({ align: "content" });
  expect(controlTabs("table", undefined, ["content", "style", "visibility"])).toEqual({});
});

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorOwner, EditorProvider, useEditor, type Selection } from "../../src/app/live-edit/editor-context";
import { GridCanvas } from "../../src/app/live-edit/grid-canvas";
import { GridTab } from "../../src/app/live-edit/grid-map";
import { newRow, type GridDoc, type GridItem } from "../../shared/page-grid";

// Dragging across cells on the canvas and in the Grid panel's map, and what the
// panel shows for it. A page of two rows of two cells, 200 × 100 px each row,
// with a Notes card in the first cell that has a grid of its own.

type Item = GridItem;
const pageDoc = (): GridDoc<Item> => ({
  grid: { rows: [newRow([5000, 5000], 100), newRow([5000, 5000], 100), newRow([5000, 5000], 100)] },
  blocks: [{ kind: "builtin", id: "notes", x: 0, y: 0, w: 1, h: 1 }],
});
const cardDoc = (): GridDoc<Item> => ({ grid: { rows: [newRow([10000], 40), newRow([10000], 40)] }, blocks: [] });
const names = (id: string) => id[0].toUpperCase() + id.slice(1);
const card: Selection = { key: "block:notes", kind: "block", label: "Notes", crumbs: ["Notes"], gridKey: "page:p", slot: { y: 0, x: 0, w: 1 } };

function Canvas({ gridKey, start, main = false, inner }: { gridKey: string; start: () => GridDoc<Item>; main?: boolean; inner?: boolean }) {
  const [doc, setDoc] = useState(start);
  return (
    <GridCanvas<Item>
      gridKey={gridKey} label={main ? "Page Grid" : "Inside Notes: Grid"} main={main} doc={doc} commit={setDoc} names={names}
      colGap={0} rowGap={0} className="page-grid" crumbs={[]} parentSelection={main ? null : card} multiSelect={main}
      selectionFor={(item, slot, crumbs) => ({ ...card, key: `block:${item.id}`, label: names(item.id), slot, crumbs })}
      renderItem={(item, frame) => (
        <div key={item.id} {...frame.frameProps} style={frame.style}>
          {names(item.id)}
          {inner && <EditorOwner.Provider value={{ crumbs: [], selection: card }}><Canvas gridKey="card:notes" start={cardDoc} /></EditorOwner.Provider>}
        </div>
      )}
    />
  );
}
function Panel() {
  const grid = useEditor()?.activeGrid;
  return grid ? <GridTab grid={grid} /> : null;
}

// Draws the page again while a release is being handed out, before the grid hears of it.
function DrawnOnRelease() {
  const [releases, setReleases] = useState(0);
  useEffect(() => {
    const up = () => flushSync(() => setReleases((count) => count + 1));
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);
  return <div data-releases={releases}><Canvas gridKey="page:p" start={pageDoc} main /></div>;
}

let under: Element | null = null;
const point = (element: Element, x: number, y: number) => {
  under = element;
  return { clientX: x, clientY: y, button: 0, pointerType: "mouse" };
};
function drag(from: Element, to: Element) {
  fireEvent.pointerDown(from, point(from, 10, 10));
  fireEvent.pointerMove(window, point(from, 14, 12));
  fireEvent.pointerMove(window, point(from, 30, 30));
  fireEvent.pointerMove(window, point(to, 150, 150));
  fireEvent.pointerUp(window, point(to, 150, 150));
}
const page = () => screen.getByRole("group", { name: "Page Grid" });
const cell = (y: number, x: number) => document.querySelector(`[data-empty-cell][data-grid-key="page:p"][data-slot-key="${y - 1}:${x - 1}"]`)!;
const picked = () => [...document.querySelectorAll('[data-empty-cell][data-picked="true"]')].map((element) => element.getAttribute("data-slot-key"));
const heading = () => document.querySelector(".editor-grid-of")?.textContent;

describe("dragging across cells", () => {
  beforeEach(() => {
    document.elementsFromPoint = () => (under ? [under] : []);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const y = this.matches(".page-grid[data-grid-key='page:p'] > .grid-row") ? Number(this.dataset.row) : -10;
      return new DOMRect(0, y * 100, 200, 100);
    });
    render(<EditorProvider><Canvas gridKey="page:p" start={pageDoc} main inner /><Panel /></EditorProvider>);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    under = null;
  });

  it("to the diagonal cell selects all four, and Merge Cells makes them one", () => {
    drag(cell(2, 1), cell(3, 2));
    expect(picked()).toEqual(["1:0", "1:1", "2:0", "2:1"]);
    expect(screen.getByText("4 cells selected.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Merge Cells" }));
    expect(picked()).toEqual(["1:0"]);
    fireEvent.click(screen.getByRole("button", { name: "Split Merged Cell" }));
    expect(document.querySelectorAll('[data-empty-cell][data-grid-key="page:p"]')).toHaveLength(5);
  });

  it("starts from the empty part of a cell beside its card, and stops at Esc", () => {
    const row = page().querySelector(".grid-row")!;
    fireEvent.pointerDown(row, point(row, 150, 50));
    fireEvent.pointerMove(window, point(row, 150, 70));
    fireEvent.pointerMove(window, point(cell(2, 2), 150, 150));
    expect(picked()).toEqual(["0:1", "1:1"]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.pointerUp(window);
    expect(picked()).toEqual([]);
  });

  it("from a card moves the card and selects no cells", () => {
    const frame = page().querySelector('[data-item-id="notes"]')!;
    drag(frame, cell(3, 2));
    expect(page().querySelector('[data-item-id="notes"]')).toHaveAttribute("aria-label", expect.stringContaining("Notes, row 3, column 2"));
    expect(picked()).toEqual([]);
  });

  it("works in the map, where Shift-click takes in more", async () => {
    const map = screen.getByRole("region", { name: "Layout Map" });
    const small = (y: number, x: number) => within(map).getByRole("button", { name: `Empty cell, row ${y}, column ${x}` });
    drag(small(2, 1), small(2, 2));
    expect(picked()).toEqual(["1:0", "1:1"]);
    // The click that ends the drag is ignored; the next one isn't.
    fireEvent.click(small(2, 2));
    expect(picked()).toEqual(["1:0", "1:1"]);
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    fireEvent.click(small(3, 2), { shiftKey: true });
    expect(picked()).toEqual(["1:0", "1:1", "2:0", "2:1"]);
  });

  it("follows the selection: a card's own grid under its name, with cells picked in it, then the page's", () => {
    expect(heading()).toBe("Grid: Page Grid");
    const frame = page().querySelector<HTMLElement>('[data-item-id="notes"]')!;
    fireEvent.focus(frame);
    expect(heading()).toBe("Grid: Notes");
    const map = screen.getByRole("region", { name: "Layout Map" });
    fireEvent.click(within(map).getByRole("button", { name: "Empty cell, row 1, column 1" }));
    fireEvent.click(within(map).getByRole("button", { name: "Empty cell, row 2, column 1" }), { shiftKey: true });
    expect(screen.getByText("2 cells selected.")).toBeInTheDocument();
    // The card stays selected, so its grid stays open.
    expect(frame).toHaveAttribute("data-selected", "true");
    fireEvent.click(cell(2, 1));
    expect(heading()).toBe("Grid: Page Grid");
  });
});

it("a press on a card ends with its release, even when the page draws again meanwhile", () => {
  document.elementsFromPoint = () => [];
  render(<EditorProvider><DrawnOnRelease /></EditorProvider>);
  const frame = page().querySelector('[data-item-id="notes"]')!;
  fireEvent.pointerDown(frame, point(frame, 10, 10));
  fireEvent.pointerUp(frame, point(frame, 10, 10));
  expect(document.querySelector("[data-releases='1']")).not.toBeNull();
  fireEvent.pointerMove(window, point(frame, 90, 90));
  expect(page()).not.toHaveClass("is-moving");
});

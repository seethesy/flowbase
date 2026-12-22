import { describe, expect, it } from "vitest";
import { gridFor, type GridHandle, type Selection } from "../../src/app/live-edit/editor-context";

// Which grid the Grid panel shows for what is selected.

const grid = (key: string, extra: Partial<GridHandle> = {}) => ({ key, label: key, main: false, ...extra }) as GridHandle;
const card: Selection = { key: "block:home:notes", kind: "block", label: "Notes", crumbs: [], gridKey: "page:home" };
const page = grid("page:home", { main: true });
const notes = grid("card:home:notes", { ownerKey: card.key, title: "Notes" });
const grids = [notes, page];

describe("the Grid panel's grid", () => {
  it("is a selected organizer's own, with cells picked in it or not", () => {
    expect(gridFor(grids, card, [], null)).toBe(notes);
    expect(gridFor(grids, card, [], { gridKey: page.key, slot: { y: 0, x: 0, w: 1 } })).toBe(notes);
    expect(gridFor(grids, card, [], { gridKey: notes.key, slot: { y: 0, x: 0, w: 1 } })).toBe(notes);
  });

  it("is the grid an element or a cell sits on", () => {
    const box: Selection = { key: "box:card:home:notes:a", kind: "box", label: "Text", crumbs: [], gridKey: notes.key, parent: card };
    const cell: Selection = { key: "cell:page:home:0:1", kind: "cell", label: "Empty cell", crumbs: [], gridKey: page.key };
    expect(gridFor(grids, box, [], null)).toBe(notes);
    expect(gridFor(grids, cell, [], null)).toBe(page);
    // A heading in the card names no grid of its own.
    expect(gridFor(grids, { key: "heading:x", kind: "heading", label: "Title", crumbs: [], parent: card }, [], null)).toBe(notes);
  });

  it("is the page's own with nothing selected, several cards selected, or a card without a grid", () => {
    expect(gridFor(grids, null, [], null)).toBe(page);
    expect(gridFor(grids, card, [{ ...card, key: "block:home:tasks" }, card], null)).toBe(page);
    expect(gridFor(grids, { ...card, key: "block:home:tasks" }, [], null)).toBe(page);
  });

  it("falls back to the page when Undo took the selected organizer away", () => {
    expect(gridFor([page], card, [], null)).toBe(page);
    expect(gridFor([page], { ...card, key: "block:other:x", gridKey: "page:other" }, [], null)).toBe(page);
  });
});

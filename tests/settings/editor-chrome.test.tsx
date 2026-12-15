import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { BoxContent } from "../../src/components/layout-boxes";
import { addContentBlock, addTextBox, contentPlaceholder, defaultContentText, emptyBoxGrid, FIT_BOX_ROW, insertBoxRow, textBox } from "../../src/app/live-edit/box-editor";
import { miniToolbarSpot } from "../../src/app/live-edit/mini-toolbar";
import { NEW_BOX_ROW, newRow } from "../../shared/page-grid";
import { boxGridDoc } from "../../shared/page-grid-edit";
import { SHARE_TOTAL } from "../../shared/grid-tracks";

// The mini toolbar's place and where
// added content goes. Synthetic layouts only.

const frame = { left: 100, right: 500, top: 300, bottom: 400 };
const size = { width: 200, height: 26 };
const room = { top: 56, bottom: 800 };

describe("the mini toolbar sits above the selected element", () => {
  it("goes just above the frame's top-left corner when there is room", () => {
    expect(miniToolbarSpot(frame, size, room, [])).toEqual({ place: "above", lift: 0 });
  });
  it("is raised over an open row bar it would cover, never on it", () => {
    const bar = { left: 250, right: 500, top: 276, bottom: 300 };
    const spot = miniToolbarSpot(frame, size, room, [bar]);
    expect(spot.place).toBe("above");
    // Level it would end at 270 (300 - 4 - 26); raised, its bottom is a gap above the bar's top (246 to 272).
    expect(spot).toEqual({ place: "above", lift: 300 - 4 - 26 - (276 - 4 - 26) });
  });
  it("stays level beside a row bar that doesn't reach it", () => {
    const bar = { left: 320, right: 500, top: 276, bottom: 300 };
    expect(miniToolbarSpot(frame, size, room, [bar])).toEqual({ place: "above", lift: 0 });
  });
  it("with no room above (under the top bar), goes inside the top-right corner, or under a text's frame", () => {
    const high = { ...frame, top: 70, bottom: 170 };
    expect(miniToolbarSpot(high, size, room, [])).toEqual({ place: "inside" });
    expect(miniToolbarSpot(high, size, room, [], true)).toEqual({ place: "below" });
    // A text with no room under it either: inside.
    expect(miniToolbarSpot({ ...high, bottom: 790 }, size, room, [], true)).toEqual({ place: "inside" });
  });
  it("counts a clipping scroller's top edge as the limit", () => {
    expect(miniToolbarSpot(frame, size, { top: 290, bottom: 800 }, [])).toEqual({ place: "inside" });
  });
});

describe("content added to an organizer", () => {
  it("fills the first empty cell, then a new row at the bottom; each row fits its content", () => {
    const card = addTextBox(addTextBox(emptyBoxGrid(), "heading"), "text");
    expect(card.grid.rows).toHaveLength(2);
    expect(card.boxes.map((box) => [box.kind, box.y])).toEqual([["heading", 0], ["text", 1]]);
    expect(card.grid.rows.map((row) => row.height)).toEqual([FIT_BOX_ROW, FIT_BOX_ROW]);
  });
  it("never leaves an empty first row: an explicit bottom still adds a row only when it must", () => {
    const empty = emptyBoxGrid();
    expect(empty.grid.rows[0].height).toBe(NEW_BOX_ROW);
    const one = addTextBox(empty, "heading");
    expect(one.grid.rows).toHaveLength(1);
    expect(one.boxes[0].y).toBe(0);
  });
  it("keeps a row's height when the new content joins others in it", () => {
    const grid = { ...emptyBoxGrid(), grid: { rows: [newRow([SHARE_TOTAL / 2, SHARE_TOTAL / 2], 200)] } };
    const first = addTextBox(grid, "heading");
    expect(first.grid.rows[0].height).toBe(FIT_BOX_ROW);
    const tall = { ...first, grid: { rows: [{ ...first.grid.rows[0], height: 200 }] } };
    const second = addTextBox(tall, "text");
    expect(second.boxes.map((box) => [box.kind, box.y, box.x])).toEqual([["heading", 0, 0], ["text", 0, 1]]);
    expect(second.grid.rows[0].height).toBe(200);
  });
  it("puts content dropped at the insertion line in a row that fits it", () => {
    const placed = insertBoxRow(addTextBox(emptyBoxGrid(), "heading"), textBox([], "text"), 0);
    expect(placed.grid.rows[0].height).toBe(FIT_BOX_ROW);
  });
  it("a canvas add into a picked cell fits that row too", () => {
    const doc = boxGridDoc(emptyBoxGrid());
    const result = addContentBlock(doc, textBox([], "note"), { y: 0, x: 0 });
    expect(result.ok && result.doc.grid.rows[0].height).toBe(FIT_BOX_ROW);
  });
  it("starts a Heading, Text or Note with no words; their kind is only a placeholder", () => {
    for (const kind of ["heading", "text", "note"] as const) {
      expect(defaultContentText(kind), kind).toBe("");
      expect(textBox([], kind).text, kind).toBe("");
    }
    expect(contentPlaceholder("heading")).toBe("Heading");
    expect(contentPlaceholder("text")).toBe("Text");
    expect(contentPlaceholder("note")).toBe("Double-click to write");
    // A Button keeps its words (it needs a name to press) and a List its two items.
    expect(defaultContentText("button")).toBe("Button");
    expect(defaultContentText("list")).toBe("First item\nSecond item");
    expect(contentPlaceholder("button")).toBeUndefined();
  });
  it("an empty Heading or Text shows nothing on the page", () => {
    const { container } = render(
      <>
        <BoxContent box={{ ...textBox([], "heading"), id: "heading-1" }} source="events" row={null} />
        <BoxContent box={{ ...textBox([], "text"), id: "text-1" }} source="events" row={null} />
      </>,
    );
    expect(container.innerHTML).toBe("");
    const words = render(<BoxContent box={{ ...textBox([], "heading"), text: "Chef's picks" }} source="events" row={null} />);
    expect(words.getByRole("heading", { name: "Chef's picks" })).toBeTruthy();
  });
});

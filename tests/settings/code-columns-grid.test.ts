import { describe, expect, it } from "vitest";
import { emptyLayout } from "../../shared/layout";
import { codeColumnsGrid, codeRow, gridProblems, linePixels, SHARE_TOTAL, withCodeBlocks } from "../../shared/page-grid";
import { contentHeight } from "../../shared/page-layout-defaults";

// The Company settings › Records tab's code default, in two columns.
const builtins = [
  { id: "lists", h: 20 },
  { id: "ratio-defaults", h: 10 },
  { id: "fields", h: 14 },
  { id: "categories", h: 12 },
  { id: "locations", h: 12 },
  { id: "imports", h: 14 },
];
const spec = { columns: [["lists", "ratio-defaults"], ["fields", "categories", "locations"]], below: ["imports"] };

describe("codeColumnsGrid", () => {
  it("lays the columns side by side, stacked, with imports full width below", () => {
    const doc = codeColumnsGrid(builtins, spec);
    expect(gridProblems(doc)).toEqual([]);
    const [top, below] = doc.grid.rows;
    expect(doc.grid.rows).toHaveLength(2);
    expect(top.cols).toEqual([SHARE_TOTAL / 2, SHARE_TOTAL / 2]);
    expect(top.stacks.map((stack) => [stack.x, stack.rows.length])).toEqual([[0, 2], [1, 3]]);
    expect(below.cols).toEqual([SHARE_TOTAL]);
    expect(below.height).toBe(codeRow(14));
    const place = Object.fromEntries(doc.blocks.map((block) => [block.id, block]));
    expect(place.lists).toMatchObject({ y: 0, at: 0, sub: 0 });
    expect(place["ratio-defaults"]).toMatchObject({ y: 0, at: 0, sub: 1 });
    expect(place.locations).toMatchObject({ y: 0, at: 1, sub: 2 });
    expect(place.imports).toMatchObject({ x: 0, y: 1 });
  });

  it("leaves out blocks the code didn't render", () => {
    const doc = codeColumnsGrid(builtins.filter((block) => !["ratio-defaults", "imports"].includes(block.id)), spec);
    expect(gridProblems(doc)).toEqual([]);
    expect(doc.grid.rows).toHaveLength(1);
    expect(doc.blocks.find((block) => block.id === "lists")).toMatchObject({ x: 0, y: 0 });
    expect(doc.blocks.map((block) => block.id).sort()).toEqual(["categories", "fields", "lists", "locations"]);
  });

  it("a row with a column of one block is that block's code height; stacked columns size themselves", () => {
    // Like a vendor page: Items alone on the left, four cards stacked on the right.
    const vendor = [{ id: "items", h: 10 }, ...["a", "b", "c", "d"].map((id) => ({ id, h: 8 }))];
    const doc = codeColumnsGrid(vendor, { columns: [["items"], ["a", "b", "c", "d"]] });
    expect(gridProblems(doc)).toEqual([]);
    expect(doc.grid.rows[0].height).toBe(codeRow(10));
    expect(doc.grid.rows[0].stacks[0].rows.map((line) => line.height)).toEqual([codeRow(8), codeRow(8), codeRow(8), codeRow(8)]);
    // Two stacked columns: the taller total, as before.
    expect(codeColumnsGrid(builtins, spec).grid.rows[0].height).toBe(codeRow(14) + codeRow(12) + codeRow(12));
  });

  it("keeps no more space for a card of contentHeight than its title bar takes", () => {
    const recipe = ["facts", "ingredients", "method", "notes", "photos"].map((id) => ({ id, h: contentHeight }));
    const doc = codeColumnsGrid(recipe, { columns: [["ingredients", "method"], ["notes", "photos"]], above: ["facts"] });
    const lines = doc.grid.rows.flatMap((row) => [...(row.stacks.length ? [] : [row]), ...row.stacks.flatMap((stack) => stack.rows)]);
    expect(lines).toHaveLength(5);
    // A card's title bar and its padding are 56px and more.
    for (const line of lines) expect(linePixels(line)).toBeLessThan(50);
  });

  it("puts blocks the spec doesn't name in rows below", () => {
    const doc = codeColumnsGrid([...builtins, { id: "extra", h: 8 }], spec);
    expect(gridProblems(doc)).toEqual([]);
    expect(doc.blocks.find((block) => block.id === "extra")).toMatchObject({ x: 0, y: 2 });
  });
});

// Events › Overview: the calendar full width, This week and Next week
// side by side, then the events table.
describe("codeColumnsGrid with rows above", () => {
  const calendar = [{ id: "calendar", h: 30 }, { id: "this-week", h: 10 }, { id: "next-week", h: 10 }, { id: "events", h: 20 }];
  const overview = { above: ["calendar"], columns: [["this-week"], ["next-week"]], below: ["events"] };

  it("puts the week cards side by side in one row between the calendar and the table", () => {
    const doc = codeColumnsGrid(calendar, overview);
    expect(gridProblems(doc)).toEqual([]);
    expect(doc.grid.rows.map((row) => row.cols.length)).toEqual([1, 2, 1]);
    const place = Object.fromEntries(doc.blocks.map((block) => [block.id, block]));
    expect(place.calendar).toMatchObject({ x: 0, y: 0 });
    expect(place["this-week"]).toMatchObject({ x: 0, y: 1 });
    expect(place["next-week"]).toMatchObject({ x: 1, y: 1 });
    expect(place.events).toMatchObject({ x: 0, y: 2 });
  });

  it("keeps stacked columns on the row below the rows above", () => {
    const doc = codeColumnsGrid([{ id: "head", h: 4 }, ...builtins], { ...spec, above: ["head"] });
    expect(gridProblems(doc)).toEqual([]);
    const place = Object.fromEntries(doc.blocks.map((block) => [block.id, block]));
    expect(place.head).toMatchObject({ y: 0 });
    expect(place.lists).toMatchObject({ y: 1, at: 0, sub: 0 });
    expect(place.imports).toMatchObject({ y: 2 });
  });
});

// A card whose title starts off (Settings' General) carries it in the default
// and when it joins a saved layout, and only there.
it("starts a card's title off when the code says so", () => {
  const cards = [{ id: "general", h: 8, titleHidden: true }, { id: "email-settings", h: 14 }];
  const doc = { ...emptyLayout(), ...codeColumnsGrid(cards, { above: ["general"], columns: [["email-settings"]] }) };
  expect(doc.blocks.map((block) => [block.id, block.style])).toEqual([["general", { titleHidden: true }], ["email-settings", undefined]]);
  const joined = withCodeBlocks({ ...doc, blocks: doc.blocks.slice(1) }, cards);
  expect(joined.blocks.at(-1)).toMatchObject({ id: "general", style: { titleHidden: true } });
  // Turned on by the Admin, it stays on.
  const shown = { ...doc, blocks: doc.blocks.map((block) => ({ ...block, style: undefined })) };
  expect(withCodeBlocks(shown, cards)).toEqual(shown);
});

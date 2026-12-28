// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSaveSchema, layoutProblems, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { lineFixed, newRow, rowFixed, viewGrid, type GridResult, type GridRow } from "../../shared/page-grid";
import { duplicateRow, fitAllRows, fitLineHeight, resizedMessage, resizeLine, setLineHeight, splitIntoStack } from "../../shared/page-grid-edit";
import { rowContent } from "../../src/app/live-edit/grid-canvas";
import { fillStyle, GridLayout } from "../../src/app/live-edit/grid-layout";

// A row of a page set shorter than its content is `fixed`: exactly its height,
// its cards scrolling inside it. Every other row's height is a minimum.

const builtin = (id: string, x: number, y: number, extra: Partial<LayoutBlock> = {}): LayoutBlock =>
  ({ kind: "builtin", id, x, y, w: 1, h: 1, ...extra }) as LayoutBlock;
const row = (cols: number[], height: number, extra: Partial<GridRow> = {}): GridRow => ({ ...newRow(cols, height), ...extra });
const rowsDoc = (rows: GridRow[], blocks: LayoutBlock[]): LayoutDoc => ({ ...emptyLayout(), grid: { rows }, blocks });
const ok = <D,>(result: GridResult<D>) => {
  if (!result.ok) throw new Error(result.reason);
  return result;
};
const pair = () => rowsDoc([row([5000, 5000], 300), row([10000], 200)], [builtin("shifts", 0, 0), builtin("time-off", 1, 0), builtin("notes", 0, 1)]);

describe("a row's height set by hand, with its content's height known", () => {
  it("under its content: the row is fixed, and the editor says its content scrolls", () => {
    const next = ok(setLineHeight(pair(), { y: 0 }, 180, 420));
    expect(next.doc.grid.rows[0]).toMatchObject({ height: 180, fixed: true });
    expect(next.doc.grid.rows[1].fixed).toBeUndefined();
    expect(next.outcome.message).toBe("Row 1 is 180 px tall, shorter than its content, which scrolls inside it; the other rows keep theirs.");
  });

  it("at its content's height or over it: the row grows with its content again", () => {
    const fixed = ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc;
    for (const height of [420, 600]) {
      const next = ok(setLineHeight(fixed, { y: 0 }, height, 420));
      expect(next.doc.grid.rows[0].height).toBe(height);
      expect("fixed" in next.doc.grid.rows[0]).toBe(false);
      expect(next.outcome.message).toBe(`Row 1 is ${height} px tall; the other rows keep theirs.`);
    }
  });

  it("dragging the edge follows the same rule, within 40 to 2000 px", () => {
    const dragged = resizeLine(pair(), { y: 0 }, 12, 420);
    expect(dragged.grid.rows[0]).toMatchObject({ height: 40, fixed: true });
    expect(resizedMessage(dragged, { y: 0 })).toContain("which scrolls inside it");
    const back = resizeLine(dragged, { y: 0 }, 500, 420);
    expect(back.grid.rows[0].fixed).toBeUndefined();
    expect(resizedMessage(back, { y: 0 })).toBe("Row 1 is 500 px tall; the other rows keep theirs.");
  });

  it("without the content's height (a card's own grid) a row keeps the rule it had", () => {
    expect(ok(setLineHeight(pair(), { y: 0 }, 60)).doc.grid.rows[0].fixed).toBeUndefined();
    expect(resizeLine(pair(), { y: 0 }, 60).grid.rows[0].fixed).toBeUndefined();
    const fixed = ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc;
    expect(ok(setLineHeight(fixed, { y: 0 }, 150)).doc.grid.rows[0]).toMatchObject({ height: 150, fixed: true });
  });

  it("a row that holds a stack, and a stack's row, always grow", () => {
    const stacked = ok(splitIntoStack(pair(), { y: 0, x: 0, w: 1 })).doc;
    expect(ok(setLineHeight(stacked, { y: 0 }, 100, 420)).doc.grid.rows[0].fixed).toBeUndefined();
    const sub = ok(setLineHeight(stacked, { y: 0, at: 0, sub: 0 }, 60, 420)).doc;
    expect(sub.grid.rows[0].fixed).toBeUndefined();
    expect(sub.grid.rows[0].stacks[0].rows[0]).toEqual({ height: 60, cols: [10000], merges: [] });
  });

  it("Fit content, for the row or the whole page, and splitting a cell into a stack let it grow again", () => {
    const fixed = ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc;
    expect("fixed" in ok(fitLineHeight(fixed, { y: 0 }, 420)).doc.grid.rows[0]).toBe(false);
    expect("fixed" in ok(fitAllRows(fixed, () => 420, () => 0, 12)).doc.grid.rows[0]).toBe(false);
    expect("fixed" in ok(splitIntoStack(fixed, { y: 0, x: 0, w: 1 })).doc.grid.rows[0]).toBe(false);
    // A copy of the row starts empty, so it grows.
    expect(ok(duplicateRow(fixed, 0)).doc.grid.rows.map((each) => Boolean(each.fixed))).toEqual([true, false, false]);
  });
});

describe("a fixed row in a saved layout", () => {
  it("is saved and read back, and a layout without one is unchanged", () => {
    const fixed = ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc;
    const saved = layoutDocSaveSchema.parse(fixed);
    expect(saved.grid.rows[0]).toMatchObject({ height: 180, fixed: true });
    expect(layoutProblems("staffing.my-schedule", saved)).toEqual([]);
    expect("fixed" in layoutDocSaveSchema.parse(pair()).grid.rows[0]).toBe(false);
    // Only `true` marks a row.
    const wrong = { ...fixed, grid: { rows: [{ ...fixed.grid.rows[0], fixed: false }, fixed.grid.rows[1]] } };
    expect(layoutDocSaveSchema.safeParse(wrong).success).toBe(false);
  });

  it("stays fixed for a viewer who sees only one of its cards", () => {
    const fixed = ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc;
    const view = viewGrid(fixed.grid, fixed.blocks, fixed.blocks.filter((block) => block.id !== "time-off"));
    expect(view.grid.rows[0]).toMatchObject({ height: 180, fixed: true });
    expect(lineFixed(view.grid, { y: 0 })).toBe(true);
    expect(lineFixed(view.grid, { y: 1 })).toBe(false);
  });

  it("counts as fixed only while it holds no stack", () => {
    expect(rowFixed(row([10000], 200, { fixed: true }))).toBe(true);
    expect(rowFixed(row([10000], 200))).toBe(false);
    expect(rowFixed(row([10000], 200, { fixed: true, stacks: [{ x: 0, w: 1, rows: [newRow([10000], 100), newRow([10000], 100)] }] }))).toBe(false);
  });
});

describe("drawing a fixed row", () => {
  const draw = (doc: LayoutDoc, collapsed?: (ref: { y: number }) => boolean) =>
    render(
      <GridLayout grid={doc.grid} items={doc.blocks} colGap={12} rowGap={12} className="page-grid" collapsed={collapsed}
        renderItem={(block, place) => <div key={block.id} data-block-id={block.id} style={{ ...place.style, ...fillStyle(block, doc.grid, place.slot, false) }} />} />,
    ).container.querySelectorAll<HTMLElement>(".grid-row");

  it("is exactly its height, the others at least theirs", () => {
    const [first, second] = draw(ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc);
    expect(first.dataset.fixed).toBe("true");
    expect(first.style.height).toBe("180px");
    expect(first.style.minHeight).toBe("");
    expect(first.style.gridTemplateRows).toBe("minmax(0px, 1fr)");
    expect(second.dataset.fixed).toBeUndefined();
    expect(second.style.minHeight).toBe("200px");
    expect(second.style.height).toBe("");
  });

  it("with every card in it folded it shrinks to them like any other row", () => {
    const [first] = draw(ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc, (ref) => ref.y === 0);
    expect(first.dataset.fixed).toBeUndefined();
    expect(first.dataset.shrunk).toBe("true");
    expect(first.style.height).toBe("");
    expect(first.style.minHeight).toBe("");
  });

  it("a row drawn at its content's height, and a stack's row, give the editor no content height to set a row under", () => {
    document.body.innerHTML = '<div role="group" data-grid-key="page"><div class="grid-row" data-row="0" data-shrunk="true"></div><div class="grid-row" data-row="1"></div></div>';
    expect(rowContent("page", { y: 0 })).toBeUndefined();
    expect(rowContent("page", { y: 1 })).toBe(0);
    expect(rowContent("page", { y: 1, at: 0, sub: 0 })).toBeUndefined();
    document.body.innerHTML = "";
  });

  it("a card with Fill the whole space off is still as tall as the row; folded, it is just its header", () => {
    const doc = ok(setLineHeight(pair(), { y: 0 }, 180, 420)).doc;
    const card = { fill: false };
    expect(fillStyle(card, doc.grid, { y: 0 }, false)).toEqual({ alignSelf: "stretch" });
    expect(fillStyle(card, doc.grid, { y: 0 }, true)).toEqual({ alignSelf: "start" });
    expect(fillStyle(card, doc.grid, { y: 1 }, false)).toEqual({ alignSelf: "start", minHeight: 200 });
  });
});

// The stylesheets' rules for a card alone in a fixed row's cell. The card is a
// column of its parts; a part that cuts what overflows it (a table's card)
// shrinks to fit unless told not to, and then nothing scrolls.
describe("a fixed row's card in the stylesheets", () => {
  const bodyOf = (file: string, selector: string) =>
    [...readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((rule) => rule[1].split(",").some((part) => part.trim() === selector))
      .map((rule) => rule[2])
      .join(";");
  const cell = ".grid-row[data-fixed] > .page-grid-block:not([data-folded])";

  it.each([
    [join("src", "styles", "globals.css"), `${cell} > .panel:only-child`],
    [join("src", "features", "staff", "availability.css"), `${cell} > .availability-card:only-child > .panel`],
  ])("in %s the card shrinks to the row and scrolls, and none of its parts shrinks", (file, card) => {
    expect(bodyOf(file, card)).toMatch(/flex:\s*1 1 auto/);
    expect(bodyOf(file, card)).toMatch(/min-height:\s*0/);
    expect(bodyOf(file, card)).toMatch(/overflow:\s*auto/);
    expect(bodyOf(file, `${card} > *`)).toMatch(/flex-shrink:\s*0/);
  });

  it("a cell that holds anything else scrolls as a whole, and nothing in it shrinks", () => {
    const globals = join("src", "styles", "globals.css");
    expect(bodyOf(globals, ".grid-row[data-fixed] > .page-grid-block")).toMatch(/overflow:\s*auto/);
    expect(bodyOf(globals, ".grid-row[data-fixed] > .page-grid-block > *")).toMatch(/flex-shrink:\s*0/);
  });
});

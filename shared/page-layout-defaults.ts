import type { LayoutDoc } from "./layout";
import { blockShown, codeColumnsGrid, codeRow, getLine, MAX_GRID_ROWS, newRow, place } from "./page-grid";

// The code default of a page a saved layout can go back to: its built-in
// blocks with their code heights, and the columns they stand in. The page
// draws from it (each <Block>'s h, and PageGrid's `columns`), and the layout
// reader rebuilds it (worker/records/settings/layout-read.ts), so the two
// can't differ. A layout saved with a block the page no longer has opens with
// this default, the cards an Admin added under it.
export type PageDefault = {
  columns: { above?: string[]; columns: string[][]; below?: string[]; weights?: number[] };
  heights: Record<string, number>;
};

export const leadPage = {
  columns: {
    above: ["at-a-glance"],
    columns: [["notes", "communication-log"], ["details", "proposal", "duplicates"]],
    below: ["history", "payload"],
    weights: [2, 1],
  },
  heights: { "at-a-glance": 4, notes: 6, "communication-log": 10, details: 8, proposal: 6, duplicates: 6, history: 2, payload: 2 },
} satisfies PageDefault;

export const pageDefaults: Record<string, PageDefault> = { "leads.detail": leadPage };

// A saved layout put back to the page's default: every built-in in its default
// place, then each card or text an Admin added, in the order it was read, in a
// full-width row of its own at the height it had. One the Admin deleted stays
// deleted, to restore. Field boxes and the chosen At a glance fields go back to
// the default with their cards.
export function resetToDefault(doc: LayoutDoc, { columns, heights }: PageDefault): LayoutDoc {
  const base = codeColumnsGrid(Object.entries(heights).map(([id, h]) => ({ id, h })), columns);
  const rows = [...base.grid.rows];
  const added = doc.blocks
    .filter((block) => block.kind !== "builtin" && blockShown(block))
    .sort((a, b) => a.y - b.y || (a.at ?? a.x) - (b.at ?? b.x) || (a.sub ?? 0) - (b.sub ?? 0) || a.x - b.x)
    .slice(0, MAX_GRID_ROWS - rows.length)
    .map((block) => {
      const height = getLine(doc.grid, block)?.height ?? codeRow(8);
      rows.push(newRow(undefined, height));
      return place(block, { y: rows.length - 1, x: 0, w: 1 });
    });
  const last = { y: rows.length - 1, x: 0, w: 1 };
  const deleted = doc.blocks.filter((block) => block.kind !== "builtin" && block.deleted && !block.removed).map((block) => place(block, last));
  const next = { ...doc, grid: { rows }, blocks: [...base.blocks, ...added, ...deleted], fieldBoxes: {} };
  delete next.glance;
  return next;
}

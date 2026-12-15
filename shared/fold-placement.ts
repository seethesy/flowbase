import type { LineRef, PageGridSpec } from "./page-grid";

// Column-based collapse (replacing the older "whole row folded"
// rule for moving things up): in view mode an element moves up into the space
// freed above it when, across its whole width, everything directly above it
// is folded (or the space there is empty, beside a folded card). It is a view-time placement only:
// the saved layout never changes and unfolding puts everything back.
//
// Works on measured boxes (layout px, as if nothing had moved yet), so the
// same rule holds for any row structure: rows with their own columns, merged
// areas and stacks (a stack's sub-row looks at the sub-row above it; its top
// sub-row, like a plain cell, at the row above, where a stack counts by its
// bottom sub-row). On a phone's single column it reduces to "move up when
// the card above is folded".

export type PlacedBox = {
  id: string;
  y: number;
  at?: number;
  sub?: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  folded: boolean;
};
export type LineBox = { top: number; bottom: number };

export const lineKey = (ref: LineRef) => (ref.at !== undefined && ref.sub !== undefined ? `${ref.y}.${ref.at}.${ref.sub}` : `${ref.y}`);

// Horizontal overlap of more than a pixel: touching edges don't count.
const overlaps = (a: PlacedBox, b: PlacedBox) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1;

// How far each element moves up, in px (0 or absent: it stays).
export function liftOffsets(grid: PageGridSpec, boxes: PlacedBox[], lines: ReadonlyMap<string, LineBox>): Map<string, number> {
  const lifts = new Map<string, number>();
  const lastSub = (y: number, at: number) => (grid.rows[y]?.stacks.find((stack) => stack.x === at)?.rows.length ?? 1) - 1;
  const inStack = (box: PlacedBox) => box.at !== undefined && box.sub !== undefined;
  // Top to bottom, so an element under a moved folded element follows it.
  const ordered = [...boxes].sort((a, b) => a.y - b.y || (a.sub ?? 0) - (b.sub ?? 0));
  for (const box of ordered) {
    const stacked = inStack(box) && box.sub! > 0;
    if (!stacked && box.y === 0) continue;
    const aboveKey = stacked ? lineKey({ y: box.y, at: box.at, sub: box.sub! - 1 }) : lineKey({ y: box.y - 1 });
    const line = lines.get(aboveKey);
    if (!line) continue;
    const above = boxes.filter((other) =>
      other.id !== box.id &&
      (stacked
        ? other.y === box.y && other.at === box.at && other.sub === box.sub! - 1
        : other.y === box.y - 1 && (!inStack(other) || other.sub === lastSub(other.y, other.at!))) &&
      overlaps(other, box));
    // Only folded (or empty) space is freed; a short open card frees nothing.
    // Authored empty space alone never moves anything: something above must be folded.
    if (!above.length || above.some((other) => !other.folded)) continue;
    const floor = Math.max(line.top, ...above.map((other) => other.bottom - (lifts.get(other.id) ?? 0)));
    const lift = Math.round(line.bottom - floor);
    if (lift > 0) lifts.set(box.id, lift);
  }
  return lifts;
}

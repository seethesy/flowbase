// @vitest-environment node
import { expect, it } from "vitest";
import { lineFolded } from "../../shared/page-grid";

// On the version 5 grid: a row whose present cards are all
// folded collapses to their headers; rows with an unfolded card, and rows no
// card covers, keep their set height. A stack's row collapses the same way.
const blocks = [
  { id: "a", kind: "card", x: 0, y: 0, w: 2, h: 1 },
  { id: "b", kind: "card", x: 0, y: 1, w: 1, h: 1 },
  { id: "c", kind: "card", x: 1, y: 1, w: 1, h: 1 },
  { id: "d", kind: "card", x: 0, y: 3, w: 2, h: 1 },
];
const rows = (folded: string[]) => [0, 1, 2, 3].map((y) => lineFolded(blocks, { y }, new Set(folded)));

it("collapses only rows whose cards are all folded", () => {
  expect(rows([])).toEqual([false, false, false, false]);
  expect(rows(["a"])).toEqual([true, false, false, false]);
  expect(rows(["b"])).toEqual([false, false, false, false]);
  expect(rows(["b", "c"])).toEqual([false, true, false, false]);
  // Row 3 holds no card: it keeps its authored space.
  expect(rows(["a", "b", "c", "d"])).toEqual([true, true, false, true]);
});

it("collapses a stack's row when its cards are folded, and the row only when its stacks' cards are too", () => {
  const stacked = [
    { id: "tall", kind: "card", x: 0, y: 0, w: 1, h: 1 },
    { id: "top", kind: "card", x: 0, y: 0, w: 1, h: 1, at: 1, sub: 0 },
    { id: "bottom", kind: "card", x: 0, y: 0, w: 1, h: 1, at: 1, sub: 1 },
  ];
  expect(lineFolded(stacked, { y: 0, at: 1, sub: 0 }, new Set(["top"]))).toBe(true);
  expect(lineFolded(stacked, { y: 0 }, new Set(["top", "tall"]))).toBe(false);
  expect(lineFolded(stacked, { y: 0 }, new Set(["top", "bottom", "tall"]))).toBe(true);
});

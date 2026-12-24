// Track math for page and card grids (rows too):
// column shares in basis points of the width (1% = 100, exactly 10000 in
// all), row heights a minimum in px (40 to 2000, no total). Pure functions
// on arrays of numbers; shared/page-grid.ts applies them to a grid's lines
// and shared/page-grid-v4.ts to saved version 1 to 4 grids.

export const SHARE_TOTAL = 10000;
export const MIN_SHARE = 100;
export const MAX_GRID_COLUMNS = 12;
export const MAX_GRID_ROWS = 40;
// A row's height: a minimum height in px. Rows still grow to fit
// their content, except a page's row marked fixed (shared/page-grid.ts).
export const MIN_ROW = 40;
export const MAX_ROW = 2000;
// A new row: 180 px (20% of the reference screen).
export const NEW_ROW = 180;
// Saved versions 2 to 5 stored a row as basis points of the screen height
// (5% to 200%, in 0.1% steps). Read only: they convert to px at a
// 900 px reference screen (rowPx).
export const MIN_ROW_V5 = 500;
export const MAX_ROW_V5 = 20000;
const ROW_STEP_V5 = 10;
export const REFERENCE_SCREEN_PX = 900;

export type Axis = "cols" | "rows";
export type TrackRefusal = { ok: false; reason: string };
export type SharesResult = { ok: true; shares: number[] } | TrackRefusal;

export const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
export const trackNoun = (axis: Axis) => (axis === "cols" ? "column" : "row");
export const trackName = (axis: Axis, index: number) => `${axis === "cols" ? "Column" : "Row"} ${index + 1}`;

// Splits `total` across `weights` proportionally in steps of `unit`; the rounding
// residue goes to the largest remainders, ties to the earlier track. Integer
// arithmetic throughout, so the result always totals exactly `total`.
export function apportion(weights: number[], total: number, unit = 1): number[] {
  if (!weights.length) return [];
  const steps = Math.round(total / unit);
  const base = sum(weights) > 0 ? weights : weights.map(() => 1);
  const whole = sum(base);
  const floors = base.map((weight) => Math.floor((weight * steps) / whole));
  const order = base
    .map((weight, index) => ({ index, rest: weight * steps - floors[index] * whole }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  // Flooring leaves fewer steps than there are tracks to hand out.
  for (let left = steps - sum(floors), k = 0; left > 0; left--, k++) floors[order[k % order.length].index] += 1;
  return floors.map((count) => count * unit);
}

// Raises tracks under 1% to 1%, taking the difference from the others
// proportionally (conversion of very thin v1 rows).
export function withMinimum(shares: number[]): number[] {
  const fixed = new Set<number>();
  let next = shares;
  for (;;) {
    const low = next.findIndex((share, index) => share < MIN_SHARE && !fixed.has(index));
    if (low === -1) return next;
    for (const [index, share] of next.entries()) if (share < MIN_SHARE) fixed.add(index);
    const free = next.map((_, index) => index).filter((index) => !fixed.has(index));
    const spread = apportion(free.map((index) => shares[index]), SHARE_TOTAL - MIN_SHARE * fixed.size);
    next = next.map((_, index) => (fixed.has(index) ? MIN_SHARE : spread[free.indexOf(index)]));
  }
}

// A row's height within its limits, in whole px; resizing a row
// changes only that row.
export const clampRow = (value: number) => Math.min(MAX_ROW, Math.max(MIN_ROW, Math.round(value)));
// A version 2 to 5 row height (basis points of the screen) within its limits,
// to the 0.1% step: what those versions' conversions produce.
export const clampRowV5 = (value: number) => Math.min(MAX_ROW_V5, Math.max(MIN_ROW_V5, Math.round(value / ROW_STEP_V5) * ROW_STEP_V5));
// A version 5 row height as px: round(% × 900 / 100).
export const rowPx = (basis: number) => clampRow(Math.round((basis * REFERENCE_SCREEN_PX) / SHARE_TOTAL));

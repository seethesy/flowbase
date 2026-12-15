import {
  apportion,
  clampRow,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  MAX_ROW,
  MIN_ROW,
  MIN_SHARE,
  NEW_ROW,
  SHARE_TOTAL,
  trackName,
  trackNoun,
  type Axis,
  type SharesResult,
  type TrackRefusal,
} from "./grid-tracks";

// Track editing: resize, drag, set, insert and remove
// rows and columns. Only the editors use it, so it loads with them.

const refuse = (reason: string): TrackRefusal => ({ ok: false, reason });

// Resizing a row changes only that row.
export function resizeRow(rows: number[], index: number, value: number): number[] {
  const next = [...rows];
  next[index] = clampRow(value);
  return next;
}

// Dragging the divider after column `index`: only it and the next column
// change, their combined share stays, and neither goes under 1%.
export function dragDivider(shares: number[], index: number, first: number): number[] {
  const pair = shares[index] + shares[index + 1];
  const value = Math.min(pair - MIN_SHARE, Math.max(MIN_SHARE, Math.round(first)));
  const next = [...shares];
  next[index] = value;
  next[index + 1] = pair - value;
  return next;
}

// An exact size for one track. A row takes it alone, between 5% and 200% of
// the screen height. A column's share: the others scale
// proportionally to absorb the difference, to the nearest 0.1% when that totals
// exactly (so 30% of three equal columns gives 30/35/35), else to the basis
// point.
export function setShare(shares: number[], index: number, value: number, axis: Axis = "rows"): SharesResult {
  const target = Math.round(value);
  const name = trackName(axis, index);
  if (axis === "rows") {
    if (target < MIN_ROW) return refuse(`${name} can't be under ${MIN_ROW} px.`);
    if (target > MAX_ROW) return refuse(`${name} can't be over ${MAX_ROW} px.`);
    const next = [...shares];
    next[index] = target;
    return { ok: true, shares: next };
  }
  if (shares.length === 1)
    return target === SHARE_TOTAL ? { ok: true, shares: [SHARE_TOTAL] } : refuse(`A single ${trackNoun(axis)} is always 100%.`);
  if (target < MIN_SHARE) return refuse(`${name} can't be smaller than 1%.`);
  const rest = SHARE_TOTAL - target;
  const others = shares.filter((_, k) => k !== index);
  if (rest < MIN_SHARE * others.length) return refuse(`That leaves less than 1% for another ${trackNoun(axis)}.`);
  let scaled = apportion(others, rest, rest % 10 === 0 ? 10 : 1);
  if (scaled.some((share) => share < MIN_SHARE)) scaled = apportion(others, rest);
  const small = scaled.findIndex((share) => share < MIN_SHARE);
  if (small !== -1) {
    const original = small < index ? small : small + 1;
    return refuse(`That would make ${trackName(axis, original)} smaller than 1%.`);
  }
  const next = [...scaled];
  next.splice(index, 0, target);
  return { ok: true, shares: next };
}

// A new row at position `at` is 20% of the screen height and leaves the others
// alone. A new column gets 1/(n+1); the others shrink proportionally.
export function insertShare(shares: number[], at: number, axis: Axis = "rows"): SharesResult {
  const max = axis === "cols" ? MAX_GRID_COLUMNS : MAX_GRID_ROWS;
  if (shares.length >= max) return refuse(`A page grid holds at most ${max} ${trackNoun(axis)}s.`);
  if (axis === "rows") return { ok: true, shares: [...shares.slice(0, at), NEW_ROW, ...shares.slice(at)] };
  const weights = shares.map((share) => share * shares.length);
  weights.splice(at, 0, SHARE_TOTAL);
  const next = apportion(weights, SHARE_TOTAL);
  if (next.some((share) => share < MIN_SHARE))
    return refuse(`There isn't room for another ${trackNoun(axis)}: a ${trackNoun(axis)} would go under 1%.`);
  return { ok: true, shares: next };
}

// A removed row leaves the others alone; a removed column's share
// goes to the others proportionally.
export function removeShare(shares: number[], at: number, axis: Axis = "rows"): SharesResult {
  if (shares.length === 1) return refuse(`A page grid keeps at least one ${trackNoun(axis)}.`);
  if (axis === "rows") return { ok: true, shares: shares.filter((_, k) => k !== at) };
  return { ok: true, shares: apportion(shares.filter((_, k) => k !== at), SHARE_TOTAL) };
}

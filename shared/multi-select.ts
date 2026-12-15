import { FREE_TOTAL, sameSlot, slotOf, type FreeRect, type GridItem } from "./page-grid";
import { clampFree } from "./page-grid-edit";

// Several elements selected at once in live edit: align and match
// the size of free elements in one cell, and the shared values the
// inspector shows ("Mixed" where they differ). Pure: the page grid editor
// applies a result as one change, so one Undo takes it all back.
// Locked elements are skipped and counted.

export type AlignEdge = "left" | "centre" | "right" | "top" | "middle" | "bottom";
export type Axis = "horizontal" | "vertical";
export type GroupResult<I> = { ok: true; blocks: I[]; changed: number; skipped: number } | { ok: false; reason: string };

// Why the selection can't be aligned, or null: two or more free elements, all
// in the same cell (locked ones count, and are then skipped).
export function alignProblem<I extends GridItem>(items: I[]): string | null {
  if (items.length < 2) return "Select two or more elements to align them.";
  if (items.some((item) => !item.free)) return "Align works on free elements only: snapped elements fill their cells.";
  const slot = slotOf(items[0]);
  if (items.some((item) => !sameSlot(slotOf(item), slot))) return "Align works on free elements in the same cell.";
  return null;
}

function regroup<I extends GridItem>(blocks: I[], ids: string[], change: (items: I[]) => Map<string, Partial<FreeRect>>): GroupResult<I> {
  const items = ids.map((id) => blocks.find((block) => block.id === id)).filter((item): item is I => Boolean(item));
  const problem = alignProblem(items);
  if (problem) return { ok: false, reason: problem };
  const movable = items.filter((item) => !item.locked);
  const skipped = items.length - movable.length;
  if (!movable.length) return { ok: false, reason: `${lockedText(skipped)}: nothing to change.` };
  const rects = change(movable);
  let changed = 0;
  const next = blocks.map((block) => {
    const patch = rects.get(block.id);
    if (!patch || !block.free) return block;
    const free = clampFree({ ...block.free, ...patch });
    if (free.x === block.free.x && free.y === block.free.y && free.w === block.free.w && free.h === block.free.h) return block;
    changed += 1;
    return { ...block, free };
  });
  return { ok: true, blocks: next, changed, skipped };
}

export const lockedText = (count: number) => `${count} locked item${count === 1 ? "" : "s"} skipped`;

// Align to the selection's own edge, centre or middle (its bounding box).
export function alignFree<I extends GridItem>(blocks: I[], ids: string[], edge: AlignEdge): GroupResult<I> {
  return regroup(blocks, ids, (items) => {
    const rects = items.map((item) => item.free!);
    const left = Math.min(...rects.map((r) => r.x));
    const right = Math.max(...rects.map((r) => r.x + r.w));
    const top = Math.min(...rects.map((r) => r.y));
    const bottom = Math.max(...rects.map((r) => r.y + r.h));
    return new Map(
      items.map((item) => {
        const r = item.free!;
        const patch: Partial<FreeRect> =
          edge === "left" ? { x: left }
          : edge === "right" ? { x: right - r.w }
          : edge === "centre" ? { x: Math.round((left + right) / 2 - r.w / 2) }
          : edge === "top" ? { y: top }
          : edge === "bottom" ? { y: bottom - r.h }
          : { y: Math.round((top + bottom) / 2 - r.h / 2) };
        return [item.id, patch];
      }),
    );
  });
}

// Equal gaps between the elements, the outermost two staying where they are.
export function distributeFree<I extends GridItem>(blocks: I[], ids: string[], axis: Axis): GroupResult<I> {
  const items = ids.map((id) => blocks.find((block) => block.id === id)).filter((item): item is I => Boolean(item));
  if (items.filter((item) => !item.locked).length < 3) return { ok: false, reason: "Select three or more unlocked free elements to distribute them." };
  return regroup(blocks, ids, (movable) => {
    const at = axis === "horizontal" ? "x" : "y";
    const size = axis === "horizontal" ? "w" : "h";
    const sorted = [...movable].sort((a, b) => a.free![at] - b.free![at]);
    const start = sorted[0].free![at];
    const end = Math.max(...sorted.map((item) => item.free![at] + item.free![size]));
    const gap = (end - start - sorted.reduce((sum, item) => sum + item.free![size], 0)) / (sorted.length - 1);
    let cursor = start;
    return new Map(
      sorted.map((item) => {
        const patch = { [at]: Math.round(cursor) } as Partial<FreeRect>;
        cursor += item.free![size] + gap;
        return [item.id, patch];
      }),
    );
  });
}

// Same width or height as the first selected element (the anchor).
export function matchSize<I extends GridItem>(blocks: I[], ids: string[], dimension: "width" | "height"): GroupResult<I> {
  const anchor = blocks.find((block) => block.id === ids[0]);
  return regroup(blocks, ids, (items) => {
    const key = dimension === "width" ? "w" : "h";
    const value = anchor?.free?.[key] ?? FREE_TOTAL;
    return new Map(items.filter((item) => item.id !== anchor?.id).map((item) => [item.id, { [key]: value } as Partial<FreeRect>]));
  });
}

// ---- Shared values ("Mixed") ------------------------------------------------------

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The value every item has, or mixed.
export function sharedValue<T>(values: T[]): { mixed: boolean; value: T | undefined } {
  if (!values.length) return { mixed: false, value: undefined };
  const mixed = values.some((value) => !same(value, values[0]));
  return { mixed, value: mixed ? undefined : values[0] };
}

// The style the inspector shows for several elements: each option every one
// has the same; the options that differ are listed as mixed.
export function sharedStyle<S extends Record<string, unknown>>(styles: (S | undefined)[]): { style: S | undefined; mixed: Set<keyof S> } {
  const keys = new Set(styles.flatMap((style) => Object.keys(style ?? {}))) as Set<keyof S>;
  const style: Partial<S> = {};
  const mixed = new Set<keyof S>();
  for (const key of keys) {
    const { mixed: differs, value } = sharedValue(styles.map((each) => each?.[key]));
    if (differs) mixed.add(key);
    else if (value !== undefined) style[key] = value as S[keyof S];
  }
  return { style: Object.keys(style).length ? (style as S) : undefined, mixed };
}

// One element's style after a change made to the shared style: only the
// options that changed apply, so a mixed option each element keeps its own;
// `replace` (a preset or Default look) sets the whole style for everyone.
export function applyStyleChange<S extends Record<string, unknown>>(
  current: S | undefined,
  before: S | undefined,
  next: S | undefined,
  replace: boolean,
): S | undefined {
  if (replace) return next ? { ...next } : undefined;
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(next ?? {})]) as Set<keyof S>;
  const result: Partial<S> = { ...(current ?? {}) } as Partial<S>;
  for (const key of keys) {
    if (same(before?.[key], next?.[key])) continue;
    if (next?.[key] === undefined) delete result[key];
    else result[key] = next[key];
  }
  return Object.keys(result).length ? (result as S) : undefined;
}

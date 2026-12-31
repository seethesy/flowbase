// Several elements selected at once in live edit: the shared values the
// inspector shows ("Mixed" where they differ), and a change made to them all.
// Pure: the page grid editor applies a result as one change, so one Undo takes
// it all back. Locked elements are skipped and counted.

import { counted } from "./plural";

export const lockedText = (count: number) => `${counted(count, "locked item")} skipped`;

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

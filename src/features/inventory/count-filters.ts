import { useState } from "react";
import type { CountLine } from "../../../shared/inventory";

// A stock count's filters: Category and Type narrow the lines to what the person
// is counting now, beside Not Counted and the search. None of them changes a
// count; Finish always covers every line.

// The Category and Type of a line that has none.
export const NONE = "@none";
const categoryOf = (line: CountLine) => line.categoryName || NONE;
const typeOf = (line: CountLine) => line.typeId ?? NONE;

export type CountFilters = { category: string[]; type: string[]; show: "all" | "not_counted" };
export const noCountFilters: CountFilters = { category: [], type: [], show: "all" };

type Choice = { value: string; label: string; group?: string };
const byLabel = (a: Choice, b: Choice) =>
  Number(a.value === NONE) - Number(b.value === NONE) || a.label.localeCompare(b.label);

// What the count holds: its categories, and the types of the chosen ones (of
// every category when none is chosen), each under its category's name.
export function countChoices(lines: readonly CountLine[], category: readonly string[], words: { noCategory: string; noType: string }) {
  const categories = new Map<string, Choice>();
  const types = new Map<string, Choice>();
  for (const line of lines) {
    const own = categoryOf(line);
    categories.set(own, { value: own, label: line.categoryName || words.noCategory });
    if (category.length && !category.includes(own)) continue;
    types.set(typeOf(line), line.typeId
      ? { value: line.typeId, label: line.typeName, group: line.categoryName }
      : { value: NONE, label: words.noType });
  }
  return {
    categories: [...categories.values()].sort(byLabel),
    types: [...types.values()].sort((a, b) =>
      Number(a.value === NONE) - Number(b.value === NONE) || (a.group ?? "").localeCompare(b.group ?? "") || byLabel(a, b)),
  };
}

// The lines of the chosen categories and types, which the progress line counts.
export const linesOf = (lines: readonly CountLine[], { category, type }: Pick<CountFilters, "category" | "type">) =>
  lines.filter((line) => (!category.length || category.includes(categoryOf(line))) && (!type.length || type.includes(typeOf(line))));

// Those lines with Not Counted and the search applied: what the page lists.
export function listedLines(lines: readonly CountLine[], filters: CountFilters, search: string) {
  const needle = search.trim().toLowerCase();
  return linesOf(lines, filters).filter((line) =>
    (filters.show === "all" || !line.counted) && (!needle || line.name.toLowerCase().includes(needle)));
}

// The filters of one count, kept on this device while it is open, so leaving the
// page and coming back finds them. Another count starts without any.
const filtersKey = (userId: string, countId: string) => `flowbase.stock-count.${userId}.${countId}.filters`;
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : []);
function readFilters(key: string): CountFilters {
  try {
    const kept = JSON.parse(window.localStorage.getItem(key) ?? "null") as Partial<CountFilters> | null;
    return { category: strings(kept?.category), type: strings(kept?.type), show: kept?.show === "not_counted" ? "not_counted" : "all" };
  } catch {
    return noCountFilters;
  }
}
export function useCountFilters(userId: string, countId: string, lines: readonly CountLine[]) {
  const key = filtersKey(userId, countId);
  const [kept, setKept] = useState(() => readFilters(key));
  // A category or type the count no longer holds filters nothing.
  const category = kept.category.filter((value) => lines.some((line) => categoryOf(line) === value));
  const type = kept.type.filter((value) => linesOf(lines, { category, type: [] }).some((line) => typeOf(line) === value));
  const filters: CountFilters = { category, type, show: kept.show };
  return {
    filters,
    change: (next: Partial<CountFilters>) => {
      const value = { ...filters, ...next };
      setKept(value);
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Storage full or blocked: they last until the page is left.
      }
    },
  };
}
export function forgetCountFilters(userId: string, countId: string) {
  try {
    window.localStorage.removeItem(filtersKey(userId, countId));
  } catch {
    // Storage blocked: nothing was kept.
  }
}

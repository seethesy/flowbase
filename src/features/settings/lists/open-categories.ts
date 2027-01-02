// The skill categories a person left open on Company settings › Setup › Lists, on this
// device. Null until they open or close one.

export const openCategoriesKey = (userId: string) => `flowbase.skill-categories.${userId}`;

export function readOpenCategories(userId: string | null): string[] | null {
  if (!userId) return null;
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(openCategoriesKey(userId)) ?? "null");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : null;
  } catch {
    return null;
  }
}

export function writeOpenCategories(userId: string | null, ids: readonly string[]) {
  if (!userId) return;
  try {
    window.localStorage.setItem(openCategoriesKey(userId), JSON.stringify(ids));
  } catch {
    // Private windows and blocked storage: open and closed still work for the visit.
  }
}

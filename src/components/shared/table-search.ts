// A table's Search box matches the text a row shows, case and
// accent insensitive ("cafe" finds "Café"), as list routes do.
import { foldText } from "../../../shared/text-search";
export { foldText };

// The Search box shows on tables with more rows than this.
export const TABLE_SEARCH_MIN_ROWS = 8;

// How long typing pauses before the rows are filtered (or, on a paged table,
// before the list route is asked).
export const TABLE_SEARCH_DELAY_MS = 150;

// Keys of an object cell value that hold what it shows: a person's name, a
// record's title. Ids and emails are never matched.
const shownKeys = ["name", "title", "label"] as const;

// The text of one cell value: strings and numbers as they are, every entry of
// a list, and the name or title of an object (a person, a linked record).
export function valueText(value: unknown): string {
  if (value === null || value === undefined || typeof value === "boolean") return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join(" ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return shownKeys.map((key) => valueText(record[key])).filter(Boolean).join(" ");
  }
  return "";
}

// Whether a column's text holds what was typed (already folded by foldText).
// Nothing typed matches every row.
export const textMatches = (text: string, folded: string) =>
  !folded || foldText(text).includes(folded);


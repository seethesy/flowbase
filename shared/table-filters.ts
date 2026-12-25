import { z } from "zod";
import type { Actor } from "./access";
import { canReadField, fieldDef, type FieldType, type SourceKey } from "./fields";

// A table's filters in live edit. The Admin adds a filter on any
// filterable registry field of the table's source, removes, hides or reorders
// filters and renames an added one; the setup is part of the page layout
// (LayoutDoc.tableFilters, keyed by the table's layout key) and the same for
// everyone. What each viewer picks in a filter is theirs and isn't saved.
//
// The matching below runs in the browser on a table that has all its rows, and
// in the Worker (worker/fields.ts, `tableWhere=`) on each page of a table that
// pages from the API, so a filter applies across every page. A field the
// viewer can't read is never shown to them as a filter and never filters for
// them.

// One entry of a table's filter bar, in order: a built-in filter (the code's,
// by its id) or an added one (on `field`). Hidden built-ins stay listed so they
// can be shown again; deleted added ones keep a tombstone.
export const tableFilterItemSchema = z
  .object({
    id: z.string().max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    field: z.string().max(60).optional(),
    label: z.string().trim().min(1).max(60).optional(),
    hidden: z.literal(true).optional(),
    deleted: z.object({ at: z.string().datetime(), by: z.string().min(1).max(200), name: z.string().min(1).max(200) }).strict().optional(),
    removed: z.literal(true).optional(),
  })
  .strict();
export type TableFilterItem = z.infer<typeof tableFilterItemSchema>;
export const MAX_TABLE_FILTERS = 30;

// The control a field's type gets.
export type FilterControl = "choices" | "yes-no" | "dates" | "people" | "numbers" | "text";
export function filterControl(type: FieldType): FilterControl {
  switch (type) {
    case "status":
      return "choices";
    case "boolean":
      return "yes-no";
    case "date":
    case "datetime":
      return "dates";
    case "person":
      return "people";
    case "number":
    case "money":
      return "numbers";
    case "link":
    case "phone":
    case "text":
    default:
      return "text";
  }
}

// What a viewer picked in one filter; empty values filter nothing.
export const tableFilterValueSchema = z.union([
  z.object({ field: z.string().max(60), in: z.array(z.string().max(200)).max(100) }).strict(),
  z.object({ field: z.string().max(60), yesNo: z.enum(["yes", "no", "unset"]) }).strict(),
  z.object({ field: z.string().max(60), from: z.union([z.string().max(40), z.number()]).optional(), to: z.union([z.string().max(40), z.number()]).optional() }).strict(),
  z.object({ field: z.string().max(60), text: z.string().max(200) }).strict(),
]);
export type TableFilterValue = z.infer<typeof tableFilterValueSchema>;
export const tableWhereSchema = tableFilterValueSchema.array().max(MAX_TABLE_FILTERS);

export function filterValueActive(value: TableFilterValue): boolean {
  if ("in" in value) return value.in.length > 0;
  if ("yesNo" in value) return true;
  if ("text" in value) return value.text.trim().length > 0;
  return (value.from !== undefined && value.from !== "") || (value.to !== undefined && value.to !== "");
}

const empty = (value: unknown) => value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);
// A person value's ids: an id, { id }, or a list of either.
function personIds(value: unknown): string[] {
  const one = (each: unknown) =>
    typeof each === "string" ? [each] : each && typeof each === "object" && "id" in each ? [String((each as { id: unknown }).id)] : [];
  return Array.isArray(value) ? value.flatMap(one) : one(value);
}
const text = (value: unknown): string =>
  Array.isArray(value) ? value.map(text).join(", ") : value && typeof value === "object" && "name" in value ? String((value as { name: unknown }).name) : empty(value) ? "" : String(value);
const time = (value: unknown) => {
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
};

// Whether a row passes one filter. `actor` null: no read rules (a test, or
// the browser before sign-in). A field the viewer can't read passes.
export function rowMatches(actor: Actor | null, source: SourceKey, row: Record<string, unknown>, value: TableFilterValue): boolean {
  const def = fieldDef(source, value.field);
  if (!def || !filterValueActive(value)) return true;
  if (actor && !canReadField(actor, source, value.field, row)) return true;
  const cell = row[value.field];
  if ("in" in value) {
    if (def.type === "person") return personIds(cell).some((id) => value.in.includes(id));
    const values = Array.isArray(cell) ? cell.map(String) : empty(cell) ? [] : [String(cell)];
    return values.some((each) => value.in.includes(each));
  }
  if ("yesNo" in value) return value.yesNo === "unset" ? cell === null || cell === undefined : cell === (value.yesNo === "yes");
  if ("text" in value) return text(cell).toLowerCase().includes(value.text.trim().toLowerCase());
  if (empty(cell)) return false;
  if (def.type === "date" || def.type === "datetime") {
    const at = time(cell);
    if (at === null) return false;
    // A date range is inclusive of both days.
    const from = value.from !== undefined && value.from !== "" ? time(`${String(value.from).slice(0, 10)}T00:00:00Z`) : null;
    const to = value.to !== undefined && value.to !== "" ? time(`${String(value.to).slice(0, 10)}T23:59:59.999Z`) : null;
    return (from === null || at >= from) && (to === null || at <= to);
  }
  const number = Number(cell);
  if (!Number.isFinite(number)) return false;
  // Money is stored in cents and entered in dollars.
  const scale = def.type === "money" ? 100 : 1;
  const from = value.from !== undefined && value.from !== "" ? Number(value.from) * scale : null;
  const to = value.to !== undefined && value.to !== "" ? Number(value.to) * scale : null;
  return (from === null || number >= from) && (to === null || number <= to);
}

// Every active filter, combined with AND.
export function filterRows<R>(actor: Actor | null, source: SourceKey, rows: R[], values: TableFilterValue[]): R[] {
  const active = values.filter(filterValueActive);
  if (!active.length) return rows;
  return rows.filter((row) => active.every((value) => rowMatches(actor, source, row as Record<string, unknown>, value)));
}

// The `tableWhere=` query parameter a paged table sends.
export const tableWhereParam = (values: TableFilterValue[]) => {
  const active = values.filter(filterValueActive);
  return active.length ? JSON.stringify(active) : undefined;
};

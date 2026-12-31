import { z } from "zod";
import type { Actor } from "./access";
import { canReadField, fieldDef, type FieldDef, type SourceKey } from "./fields";
import { pipelineLabels } from "./pipeline";
import { counted } from "./plural";

// Conditional visibility. On a record page, a block or a box can
// carry `showWhen`: conditions on the page record's own fields, combined with
// AND. In view mode an element whose conditions fail is left out and its cell
// stays empty, like a hidden block; a field the viewer can't read counts as
// empty. Edit mode shows everything. Not a security boundary: the API still
// returns data by permissions.

export const conditionOps = [
  // Status (pipeline) and choice
  "is",
  "is_not",
  "at_or_after",
  "before",
  "any_of",
  // Yes/No
  "is_yes",
  "is_no",
  // Number and money
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  // Date ("before" above is shared with the pipeline)
  "after",
  "within_days",
  // Date and text
  "is_set",
  "is_empty",
  "contains",
] as const;
export type ConditionOp = (typeof conditionOps)[number];
export const MAX_CONDITIONS = 10;

export const conditionSchema = z
  .object({
    field: z.string().max(60),
    op: z.enum(conditionOps),
    value: z.union([z.string().max(200), z.number().finite(), z.array(z.string().max(200)).max(50)]).optional(),
  })
  .strict();
export type Condition = z.infer<typeof conditionSchema>;
export const showWhenSchema = conditionSchema.array().max(MAX_CONDITIONS);

// The operator group a field's type gets.
export type ConditionKind = "pipeline" | "choice" | "yes-no" | "number" | "date" | "text";

// A pipeline status: a status field labelled with the pipeline statuses
// (Inquiry → … → Closed, Finished; Lost apart).
const isPipeline = (def: FieldDef) => def.type === "status" && def.options?.copyId === "labels.pipeline-status";
// The statuses in order, Lost and Canceled left out (they are neither at or after nor before anything).
export const pipelineOrder = (def: FieldDef): string[] =>
  Object.keys(def.options?.labels ?? {}).filter((value) => value !== "lost" && value !== "canceled");

// A rule saved on an event page while events carried the lead's statuses still
// holds: Closing reads as Pending, Closed as Confirmed and Lost as Canceled,
// and every event is past the statuses before Closing (null here).
export const retiredEventStatuses: Record<string, string | null> = {
  inquiry: null, pitching: null, p_creation: null, p_sent: null, negotiation: null,
  closing: "pending", closed: "preparation", lost: "canceled",
};
const BEFORE_EVENTS = Symbol("before every event status");
const eventStatusNow = (source: SourceKey, field: string, value: unknown): unknown =>
  source === "events" && field === "status" && typeof value === "string" && Object.hasOwn(retiredEventStatuses, value)
    ? retiredEventStatuses[value] ?? BEFORE_EVENTS
    : value;

export function conditionKind(def: FieldDef): ConditionKind {
  if (isPipeline(def)) return "pipeline";
  switch (def.type) {
    case "status":
      return "choice";
    case "boolean":
      return "yes-no";
    case "number":
    case "money":
      return "number";
    case "date":
    case "datetime":
      return "date";
    case "link":
    case "person":
    case "phone":
    case "text":
    default:
      return "text";
  }
}

export const opsByKind: Record<ConditionKind, ConditionOp[]> = {
  pipeline: ["is", "is_not", "at_or_after", "before"],
  choice: ["is", "is_not", "any_of"],
  "yes-no": ["is_yes", "is_no"],
  number: ["eq", "ne", "gt", "gte", "lt", "lte"],
  date: ["before", "after", "within_days", "is_set", "is_empty"],
  text: ["contains", "is_empty", "is_set"],
};

export const opNames: Record<ConditionOp, string> = {
  is: "is",
  is_not: "is not",
  at_or_after: "is at or after",
  before: "is before",
  any_of: "is any of",
  is_yes: "is yes",
  is_no: "is no",
  eq: "=",
  ne: "≠",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  after: "is after",
  within_days: "is within the next",
  is_set: "is set",
  is_empty: "is empty",
  contains: "contains",
};
// The date "before" reads as a date; the pipeline's as a status.
export const opName = (kind: ConditionKind, op: ConditionOp) => (kind === "date" && op === "before" ? "is before" : opNames[op]);

// Operators that take no value.
export const valueless = (op: ConditionOp) => op === "is_yes" || op === "is_no" || op === "is_set" || op === "is_empty";

// What's wrong with one condition on a source, or null. The path is relative
// to the condition.
export function conditionProblem(source: SourceKey, condition: Condition): { path: string; message: string } | null {
  const def = fieldDef(source, condition.field);
  if (!def) return { path: "field", message: `Unknown field "${condition.field}".` };
  const kind = conditionKind(def);
  if (!opsByKind[kind].includes(condition.op)) return { path: "op", message: `"${condition.op}" doesn't apply to ${def.label}.` };
  const { value, op } = condition;
  if (valueless(op)) return value === undefined ? null : { path: "value", message: `"${opNames[op]}" takes no value.` };
  if (kind === "number" || op === "within_days")
    return typeof value === "number" && (op !== "within_days" || (Number.isInteger(value) && value >= 0 && value <= 3650))
      ? null
      : { path: "value", message: op === "within_days" ? "Use a number of days from 0 to 3650." : "Use a number." };
  if (kind === "date")
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? null : { path: "value", message: "Use a date such as 2026-12-31." };
  if (kind === "pipeline" || kind === "choice") {
    const options = Object.keys(def.options?.labels ?? {});
    // A saved rule may still name a status events no longer carry; it keeps working (retiredEventStatuses).
    const retired = (each: string) => source === "events" && condition.field === "status" && Object.hasOwn(retiredEventStatuses, each);
    const known = (each: unknown) => typeof each === "string" && (!options.length || options.includes(each) || retired(each));
    if (op === "any_of")
      return Array.isArray(value) && value.length > 0 && value.every(known) ? null : { path: "value", message: "Pick one or more values." };
    if ((op === "at_or_after" || op === "before") && (value === "lost" || value === "canceled"))
      return { path: "value", message: `${value === "lost" ? "Lost" : "Canceled"} isn't on the statuses' order.` };
    return known(value) ? null : { path: "value", message: "Pick a value." };
  }
  return typeof value === "string" ? null : { path: "value", message: "Use some text." };
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
const text = (value: unknown): string =>
  Array.isArray(value) ? value.map(text).join(", ") : value && typeof value === "object" && "name" in value ? String((value as { name: unknown }).name) : isEmpty(value) ? "" : String(value);
// A day as "YYYY-MM-DD", in UTC (dates are stored as days; date-times compare by their day).
const day = (value: unknown): string | null => {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const raw = String(value instanceof Date ? value.toISOString() : value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString().slice(0, 10);
};
const addDays = (start: string, days: number) => new Date(Date.parse(`${start}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

// Whether the record meets one condition. A field the viewer can't read
// (actor given) counts as empty; `today` is "YYYY-MM-DD" for "within the next".
export function conditionMet(
  source: SourceKey,
  row: Record<string, unknown> | null | undefined,
  condition: Condition,
  options: { actor?: Actor | null; today?: string } = {},
): boolean {
  const def = fieldDef(source, condition.field);
  // A field the code no longer has: the condition can't hold.
  if (!def) return false;
  const readable = !options.actor || canReadField(options.actor, source, condition.field, row ?? undefined);
  const cell = readable && row ? row[condition.field] : undefined;
  const kind = conditionKind(def);
  const { op } = condition;
  const value = Array.isArray(condition.value)
    ? condition.value.map((each) => eventStatusNow(source, condition.field, each))
    : eventStatusNow(source, condition.field, condition.value);
  if (op === "is_empty") return isEmpty(cell);
  if (op === "is_set") return !isEmpty(cell);
  if (op === "is_yes") return cell === true;
  if (op === "is_no") return cell === false;
  if (kind === "pipeline" || kind === "choice") {
    const current = isEmpty(cell) ? null : String(cell);
    if (op === "is") return current !== null && current === value;
    if (op === "is_not") return current !== value;
    if (op === "any_of") return current !== null && Array.isArray(value) && value.includes(current);
    const order = pipelineOrder(def);
    const at = current === null ? -1 : order.indexOf(current);
    if (value === BEFORE_EVENTS) return op === "at_or_after" && at >= 0;
    const target = typeof value === "string" ? order.indexOf(value) : -1;
    if (at < 0 || target < 0) return false;
    return op === "at_or_after" ? at >= target : op === "before" ? at < target : false;
  }
  if (kind === "number") {
    if (isEmpty(cell) || typeof value !== "number") return false;
    const number = Number(cell);
    if (!Number.isFinite(number)) return false;
    // Money is stored in cents and entered in dollars.
    const target = def.type === "money" ? Math.round(value * 100) : value;
    switch (op) {
      case "eq": return number === target;
      case "ne": return number !== target;
      case "gt": return number > target;
      case "gte": return number >= target;
      case "lt": return number < target;
      case "lte": return number <= target;
      case "after":
      case "any_of":
      case "at_or_after":
      case "before":
      case "contains":
      case "is":
      case "is_not":
      case "within_days":
      default: return false;
    }
  }
  if (kind === "date") {
    const at = day(cell);
    if (at === null) return false;
    if (op === "within_days") {
      if (typeof value !== "number") return false;
      const today = options.today ?? new Date().toISOString().slice(0, 10);
      return at >= today && at <= addDays(today, value);
    }
    if (typeof value !== "string") return false;
    return op === "before" ? at < value : op === "after" ? at > value : false;
  }
  if (op === "contains") return typeof value === "string" && text(cell).toLowerCase().includes(value.trim().toLowerCase());
  return false;
}

// Every condition holds (AND). No conditions: shown.
export function conditionsMet(
  source: SourceKey,
  row: Record<string, unknown> | null | undefined,
  conditions: readonly Condition[] | undefined,
  options: { actor?: Actor | null; today?: string } = {},
): boolean {
  return !conditions?.length || conditions.every((condition) => conditionMet(source, row, condition, options));
}

// The rule in words, for the "Conditional" tag's tooltip: "Status is at or after Closing and Guests > 100".
export function conditionsText(source: SourceKey, conditions: readonly Condition[]): string {
  return conditions
    .map((condition) => {
      const def = fieldDef(source, condition.field);
      if (!def) return `${condition.field} (unknown field)`;
      const kind = conditionKind(def);
      // A status events no longer carry reads as the lead's word for it.
      const label = (value: string) => def.options?.labels[value]
        ?? (source === "events" && condition.field === "status" ? (pipelineLabels as Record<string, string>)[value] : undefined) ?? value;
      const value = condition.value;
      const shown = valueless(condition.op)
        ? ""
        : Array.isArray(value)
          ? ` ${value.map(label).join(", ")}`
          : condition.op === "within_days"
            ? ` ${counted(Number(value), "day")}`
            : typeof value === "string" && (kind === "pipeline" || kind === "choice")
              ? ` ${label(value)}`
              : kind === "number" && def.type === "money"
                ? ` $${value}`
                : ` ${value ?? ""}`;
      return `${def.label} ${opName(kind, condition.op)}${shown}`;
    })
    .join(" and ");
}

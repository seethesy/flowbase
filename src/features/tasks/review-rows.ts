import { dueOf, MAX_TASKS_PER_REQUEST, type TaskManyRow, type TaskRowError, type TaskSuggestions } from "../../../shared/tasks";
import { utcToBusinessTime } from "../../../shared/time";
import { taskifyText } from "./taskify-split";

// The rules of the task review list: New task's Add Many, Generate tasks and
// Taskify all show rows of tasks under one For All Rows strip. A row follows
// the strip's Due and Assignee until it is given its own; a value given to a
// row stays when the strip changes later. Kept apart from the screen so the
// rules are tested on their own.

// A due date with an optional time (null: no due date).
export type ReviewDue = { date: string; time: string | null } | null;
export type ReviewRecord = { kind: "event" | "lead"; id: string; title: string };

export type ReviewRow = {
  // The row's own key on screen (not sent).
  key: string;
  ticked: boolean;
  title: string;
  notes: string;
  // The row's own values; left out, it follows the strip.
  due?: ReviewDue;
  assigneeIds?: string[];
  // A template suggestion: its item, its group (the template) and the due
  // and assignees it suggests, which "from template" in the strip uses.
  templateItemId?: string | null;
  group?: string;
  suggested?: { due: ReviewDue; assigneeIds: string[] };
};

export type SharedValues = {
  // The record every row belongs to (an event or a lead), or none.
  record: ReviewRecord | null;
  // "template": each row's suggested value.
  due: ReviewDue | "template";
  assigneeIds: string[] | "template";
  // Null: the default managers, as New task leaves them to the server.
  managerIds: string[] | null;
};

let made = 0;
export const rowKey = () => `row-${Date.now().toString(36)}-${(made += 1)}`;
export const blankRow = (): ReviewRow => ({ key: rowKey(), ticked: false, title: "", notes: "" });

export function rowDue(row: ReviewRow, shared: SharedValues): ReviewDue {
  if (row.due !== undefined) return row.due;
  return shared.due === "template" ? row.suggested?.due ?? null : shared.due;
}
export function rowAssignees(row: ReviewRow, shared: SharedValues): string[] {
  if (row.assigneeIds !== undefined) return row.assigneeIds;
  return shared.assigneeIds === "template" ? row.suggested?.assigneeIds ?? [] : shared.assigneeIds;
}
// Whether a row has a value of its own (marked on screen).
export const ownsDue = (row: ReviewRow) => row.due !== undefined;
export const ownsAssignees = (row: ReviewRow) => row.assigneeIds !== undefined;

export const hasTitle = (row: ReviewRow) => row.title.trim().length > 0;
// The rows Create sends: ticked and titled, in order.
export const tickedRows = (rows: ReviewRow[]) => rows.filter((row) => row.ticked && hasTitle(row));
export const createLimit = MAX_TASKS_PER_REQUEST;

// The create-many rows for the ticked rows, in the order shown.
export function toManyRows(rows: ReviewRow[], shared: SharedValues): TaskManyRow[] {
  return tickedRows(rows).map((row) => {
    const due = rowDue(row, shared);
    return {
      title: row.title.trim(),
      notes: row.notes.trim(),
      ...(due ? dueOf(due.date, due.time) : { dueAt: null, dueHasTime: true }),
      assigneeIds: rowAssignees(row, shared),
      ...(shared.managerIds ? { managerIds: shared.managerIds } : {}),
      eventId: shared.record?.kind === "event" ? shared.record.id : null,
      leadId: shared.record?.kind === "lead" ? shared.record.id : null,
      templateItemId: row.templateItemId ?? null,
    };
  });
}

// The server's row errors, by row key (its rows are the ticked rows in order).
export function errorsByKey(rows: ReviewRow[], errors: TaskRowError[]): Map<string, string> {
  const sent = tickedRows(rows);
  const byKey = new Map<string, string>();
  for (const error of errors) {
    const row = sent[error.row];
    if (row && !byKey.has(row.key)) byKey.set(row.key, error.message);
  }
  return byKey;
}

// The rows Generate tasks starts with: every suggestion, unticked, grouped
// by its template.
export function suggestionRows(suggestions: TaskSuggestions): ReviewRow[] {
  return suggestions.groups.flatMap((group) => group.suggestions.map((each) => ({
    key: `item-${each.templateItemId}`,
    ticked: false,
    title: each.title,
    notes: each.notes,
    templateItemId: each.templateItemId,
    group: group.templateId,
    suggested: { due: dueFrom(each.dueAt), assigneeIds: each.assignees.map((person) => person.id) },
  })));
}
export function dueFrom(dueAt: string | null): ReviewDue {
  if (!dueAt) return null;
  const at = utcToBusinessTime(new Date(dueAt));
  return { date: at.date, time: at.time };
}

const sameTitle = (title: string) => title.trim().toLocaleLowerCase();
export type RowFlag = "same-title" | "already-on";
// A typed list's warnings: a title typed twice for the same record, and
// a title matching an open task already on the record.
export function rowFlags(rows: ReviewRow[], openTitles: readonly string[]): Map<string, RowFlag> {
  const open = new Set(openTitles.map(sameTitle));
  const seen = new Set<string>();
  const flags = new Map<string, RowFlag>();
  for (const row of rows) {
    if (!hasTitle(row)) continue;
    const title = sameTitle(row.title);
    if (open.has(title)) flags.set(row.key, "already-on");
    else if (seen.has(title)) flags.set(row.key, "same-title");
    seen.add(title);
  }
  return flags;
}

// When the record's open tasks arrive (or the record changes), a row whose
// title is already on it is unticked; ticking it again afterwards sticks.
export function untickOpen(rows: ReviewRow[], openTitles: readonly string[]): ReviewRow[] {
  const open = new Set(openTitles.map(sameTitle));
  if (!open.size || !rows.some((row) => row.ticked && open.has(sameTitle(row.title)))) return rows;
  return rows.map((row) => (row.ticked && open.has(sameTitle(row.title)) ? { ...row, ticked: false } : row));
}

// A row's title as it is typed: a row is ticked once it first has a
// title, unless that title is already on the record; and the list always
// ends with one blank row.
export function typeTitle(rows: ReviewRow[], key: string, title: string, openTitles: readonly string[]): ReviewRow[] {
  const open = new Set(openTitles.map(sameTitle));
  const next = rows.map((row) => {
    if (row.key !== key) return row;
    const started = !hasTitle(row) && title.trim().length > 0;
    return { ...row, title, ticked: started ? !open.has(sameTitle(title)) : row.ticked && title.trim().length > 0 };
  });
  return withTrailingBlank(next);
}

// A list pasted into a row's name: split into tasks as Taskify splits text
// (its headings, date lines and bullets too), each ticked unless already on the
// record. The first takes a blank row's place; under a row with a name they are
// all new. `leftOut` counts the lines over the limit.
export function pasteTasks(rows: ReviewRow[], key: string, text: string, openTitles: readonly string[], now = new Date()): { rows: ReviewRow[]; leftOut: number } {
  const split = taskifyText(text, { now });
  const at = rows.findIndex((row) => row.key === key);
  if (at < 0 || !split.rows.length) return { rows, leftOut: 0 };
  const open = new Set(openTitles.map(sameTitle));
  const made = split.rows.map((task) => ({
    ...blankRow(),
    title: task.title,
    notes: task.notes,
    ...(task.due ? { due: task.due } : {}),
    ticked: !open.has(sameTitle(task.title)),
  }));
  if (hasTitle(rows[at])) return { rows: withTrailingBlank([...rows.slice(0, at + 1), ...made, ...rows.slice(at + 1)]), leftOut: split.leftOut };
  made[0].key = rows[at].key;
  return { rows: withTrailingBlank([...rows.slice(0, at), ...made, ...rows.slice(at + 1)]), leftOut: split.leftOut };
}

export const removeRow = (rows: ReviewRow[], key: string) => withTrailingBlank(rows.filter((row) => row.key !== key));

// The list's last row: blank, waiting for the next task.
export const isEntryRow = (rows: ReviewRow[], row: ReviewRow) => row === rows.at(-1) && !hasTitle(row) && !row.notes.trim();

export function withTrailingBlank(rows: ReviewRow[]): ReviewRow[] {
  const last = rows.at(-1);
  if (last && !hasTitle(last) && !last.notes.trim()) return rows;
  return [...rows, blankRow()];
}

// Whether closing would lose work: a row ticked, or a value changed.
export function hasWork(rows: ReviewRow[], initial: ReviewRow[]): boolean {
  if (rows.some((row) => row.ticked)) return true;
  const before = new Map(initial.map((row) => [row.key, row]));
  return rows.some((row) => {
    const was = before.get(row.key);
    if (!was) return hasTitle(row) || Boolean(row.notes.trim());
    return was.title !== row.title || was.notes !== row.notes || row.due !== was.due || row.assigneeIds !== was.assigneeIds;
  });
}

// A fresh id for one Create: a repeat of it returns the first answer.
export const requestIdOf = () => crypto.randomUUID();

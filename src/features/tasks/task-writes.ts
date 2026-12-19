import type { Query } from "@tanstack/react-query";
import { taskRowErrorSchema, type TaskBulkArchiveResult, type TaskCreateManyResult, type TaskManyRow, type TaskRowError, type TaskSummary, type TaskUpdate } from "../../../shared/tasks";
import { mapRecords, optimistic } from "../../app/optimistic";
import { queryClient } from "../../app/queryClient";
import { ApiRequestError } from "../../services/core";
import { tasksApi } from "../../services/tasks";

// Task clicks that show their result at once: ticking done, a status
// or another field edited in a task table or list, and Delete. Every cached task
// screen (keys starting "tasks": All tasks, the Tasks cards, an event's tasks, a
// task's page) shows the change; the server's answer (a task summary)
// then takes its place, and the lists on view load once more, since a change
// can move a task in or out of a filtered list.

const taskQueries = { predicate: (query: Query) => query.queryKey[0] === "tasks" };

// The fields a row shows that a change sets directly; people (assignees,
// managers) and links need names from the server, so they wait for its answer.
function expected(change: TaskUpdate): Partial<TaskSummary> {
  const shown: Partial<TaskSummary> = {};
  if (change.status !== undefined) shown.status = change.status;
  if (change.type !== undefined) shown.type = change.type;
  if (change.title !== undefined) shown.title = change.title;
  if (change.dueAt !== undefined) {
    shown.dueAt = change.dueAt;
    shown.dueHasTime = change.dueHasTime ?? true;
  }
  if (change.position !== undefined) shown.position = change.position || null;
  return shown;
}

// The task itself (a task page's cached task) or the rows in any list of tasks.
const changeTask = (data: unknown, id: string, change: (task: TaskSummary) => TaskSummary | null) =>
  (data as { id?: unknown }).id === id
    ? (change(data as TaskSummary) ?? data)
    : mapRecords<TaskSummary>(data, new Set([id]), change);

export function saveTask(task: Pick<TaskSummary, "id">, change: TaskUpdate) {
  const shown = expected(change);
  return optimistic({
    queries: taskQueries,
    apply: (data) => changeTask(data, task.id, (row) => ({ ...row, ...shown })),
    save: () => tasksApi.updateSummary(task.id, change),
    // Gone from what the caller may see (null): the rows leave.
    commit: (data, summary) => summary
      ? changeTask(data, task.id, (row) => ({ ...row, ...summary }))
      : mapRecords<TaskSummary>(data, new Set([task.id]), () => null),
    reconcile: true,
    queue: `task:${task.id}`,
  });
}

// Delete in a task table: the rows leave at once, one request archives them all;
// a task the server skips comes back with the next load.
export function archiveTasks(ids: string[]): Promise<TaskBulkArchiveResult> {
  const gone = new Set(ids);
  return optimistic({
    queries: taskQueries,
    apply: (data) => mapRecords<TaskSummary>(data, gone, () => null),
    save: () => tasksApi.setManyArchived(ids, true),
    reconcile: true,
  });
}

// Undo: one request restores them, and the task lists on view load them back.
export async function restoreTasks(ids: string[]) {
  const result = await tasksApi.setManyArchived(ids, false);
  await queryClient.invalidateQueries({ ...taskQueries, refetchType: "active" });
  if (result.skipped.length) throw new Error(result.skipped.map((row) => `${row.name} ${row.reason}`).join("; "));
}

// Several tasks created in one request (the review list's Create): all or
// none. A refused request answers its message and, when the server named
// them, the bad rows (indexes into `rows`). The same requestId sent again
// returns the first answer, so a retry never makes a task twice.
export type CreateTogether =
  | { ok: true; result: TaskCreateManyResult }
  | { ok: false; message: string; rows: TaskRowError[] };
export async function createTasksTogether(requestId: string, rows: TaskManyRow[]): Promise<CreateTogether> {
  try {
    return { ok: true, result: await tasksApi.createMany({ requestId, rows }) };
  } catch (error) {
    const named = error instanceof ApiRequestError
      ? taskRowErrorSchema.array().safeParse((error.body as { rows?: unknown } | null)?.rows)
      : null;
    return { ok: false, message: (error as Error).message, rows: named?.success ? named.data : [] };
  }
}

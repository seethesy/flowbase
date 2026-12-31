import { dueBucket, type TaskSummary } from "../../../shared/tasks";

// The groups a phone's task cards fold into, in their order. An open task is in
// the group of its due date (Upcoming holds the ones with no date), a done one
// in Done.
export const taskGroups = ["overdue", "today", "upcoming", "done"] as const;
export type TaskGroup = (typeof taskGroups)[number];

export const taskGroupOf = (task: Pick<TaskSummary, "status" | "dueAt">, now: Date): TaskGroup =>
  task.status === "done" ? "done" : dueBucket(task.dueAt, now);

// A group lists its first tasks; the rest come with Show All.
export const GROUP_SHOWS = 5;

export function groupTasks<Each extends { row: TaskSummary }>(rows: readonly Each[], now: Date): { group: TaskGroup; rows: Each[] }[] {
  return taskGroups.map((group) => ({ group, rows: rows.filter((each) => taskGroupOf(each.row, now) === group) }))
    .filter((each) => each.rows.length > 0);
}

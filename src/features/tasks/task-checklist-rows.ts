import { dueBucket, type TaskStatus, type TaskSummary } from "../../../shared/tasks";
import { businessToday, formatBusinessDate, formatBusinessTime, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";

// What a task checklist shows (task-checklist.tsx): the order of its rows and
// the chips on each.

type Due = Pick<TaskSummary, "dueAt" | "dueHasTime">;

// Open tasks by due date, soonest first and those with no date last; tasks due
// together keep the order they came in. Done tasks apart, the last finished
// first. All of them in one list go by due date, so ticking one doesn't move it.
export function checklistRows<T extends Pick<TaskSummary, "status" | "dueAt" | "completedAt">>(tasks: readonly T[]): { open: T[]; done: T[]; all: T[] } {
  const at = (value: string | null) => (value ? Date.parse(value) : Infinity);
  const latest = (a: number, b: number) => (a === b ? 0 : b > a ? 1 : -1);
  const all = [...tasks].sort((a, b) => -latest(at(a.dueAt), at(b.dueAt)));
  return {
    all,
    open: all.filter((task) => task.status !== "done"),
    done: tasks.filter((task) => task.status === "done").sort((a, b) => latest(at(a.completedAt), at(b.completedAt))),
  };
}

// A due as the business date and time an editor holds; a due with no time has none.
export type ChecklistDue = { date: string; time: string | null };
export function checklistDue(task: Due): ChecklistDue | null {
  if (!task.dueAt) return null;
  const { date, time } = utcToBusinessTime(new Date(task.dueAt));
  return { date, time: task.dueHasTime ? time : null };
}

// "Nov 6", or "Sat, Nov 6"; the year only when it isn't this one.
export function shortDay(date: string, now: Date, weekday = false): string {
  const text = weekday ? formatBusinessWeekdayDate(date) : formatBusinessDate(date);
  return date.slice(0, 4) === businessToday(now).slice(0, 4) ? text.replace(/, \d{4}$/, "") : text;
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

export type TaskChips = {
  // The status chip after the name; none on a task still to do or done.
  status: TaskStatus | null;
  date: string | null;
  time: string | null;
  // The date and time chips are red.
  overdue: boolean;
  // The first assignee, and how many more; null: "Needs Delegation".
  person: { name: string; more: number } | null;
};
export function taskChips(task: Pick<TaskSummary, "status" | "dueAt" | "dueHasTime" | "assignees">, now: Date, weekday = false): TaskChips {
  const due = checklistDue(task);
  return {
    status: task.status === "todo" || task.status === "done" ? null : task.status,
    date: due && shortDay(due.date, now, weekday),
    time: due?.time ? formatBusinessTime(due.time) : null,
    overdue: task.status !== "done" && task.dueAt !== null && dueBucket(task.dueAt, now) === "overdue",
    person: task.assignees.length ? { name: task.assignees[0].name, more: task.assignees.length - 1 } : null,
  };
}

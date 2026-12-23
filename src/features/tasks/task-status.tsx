import { taskStatusLabels, type TaskStatus } from "../../../shared/tasks";
import { LabelT } from "../../app/copy";

// A task status's bubble colour: the task page's Status dropdown and
// glance tile, an event's Tasks card and the Task dialog use the same one.
export const taskStatusTone: Record<TaskStatus, string> = {
  todo: "neutral",
  in_progress: "info",
  blocked: "error",
  awaiting_approval: "warning",
  done: "success",
};
export const taskStatusPillClass = (status: string) =>
  `status-pill status-pill--${taskStatusTone[status as TaskStatus] ?? "neutral"}`;
export function TaskStatusPill({ status }: { status: TaskStatus }) {
  return <span className={taskStatusPillClass(status)} data-task-status={status}>
    <LabelT id="labels.task-status" value={status}>{taskStatusLabels[status]}</LabelT>
  </span>;
}

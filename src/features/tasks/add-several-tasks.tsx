import type { TaskCreateManyResult } from "../../../shared/tasks";
import { T } from "../../app/copy";
import { TaskReviewDialog } from "./task-review-list";
import { rowKey, type ReviewRow, type SharedValues } from "./review-rows";

// Add several tasks (New task's Add several): the review list in entry mode.
// The strip's Due, Assignee, Manager and record start as New task had them;
// a title already typed there is the first row.
export function AddSeveralTasksDialog({ shared, firstTitle = "", onClose, onCreated }: {
  shared: SharedValues;
  firstTitle?: string;
  onClose: () => void;
  onCreated: (result: TaskCreateManyResult) => void;
}) {
  const rows: ReviewRow[] = firstTitle.trim() ? [{ key: rowKey(), ticked: true, title: firstTitle, notes: "" }] : [];
  return (
    <TaskReviewDialog mode="entry" title={<T id="tasks.add-several-tasks.title">Add several tasks</T>}
      rows={rows} shared={shared} onClose={onClose} onCreated={onCreated} />
  );
}

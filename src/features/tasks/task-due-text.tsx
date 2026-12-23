import { CalendarDays, Clock } from "lucide-react";
import { T } from "../../app/copy";
import type { TaskChips } from "./task-checklist-rows";
import "./task-checklist.css";

// The date and time chips as text: for someone who can't change them, and in
// the Task dialog.
export function TaskDueText({ chips }: { chips: Pick<TaskChips, "date" | "time" | "overdue"> }) {
  const tone = chips.overdue ? " task-check-chip--overdue" : "";
  return <>
    {chips.date && <span className={`task-check-chip${tone}`}>
      <CalendarDays size={13} aria-hidden="true" />{chips.date}
      {chips.overdue && <span className="sr-only"><T id="fields.value.overdue">Overdue</T></span>}
    </span>}
    {chips.time && <span className={`task-check-chip${tone}`}><Clock size={13} aria-hidden="true" />{chips.time}</span>}
  </>;
}

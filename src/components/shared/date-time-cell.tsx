import type { ReactNode } from "react";
import { formatBusinessDate, formatBusinessInstant, formatBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { T } from "../../app/copy";

// A table cell holding a date and a time: the date as the main text,
// the time beneath it, smaller and muted. A value with only one part shows
// that part as plain text.
export function DateTimeCell({ date, time }: { date?: ReactNode; time?: ReactNode }) {
  const hasDate = date !== undefined && date !== null && date !== "";
  const hasTime = time !== undefined && time !== null && time !== "";
  if (!hasDate && !hasTime) return <>—</>;
  // A "YYYY-MM-DD" date shows as "Dec 11, 2026".
  const shownDate = typeof date === "string" ? formatBusinessDate(date) : date;
  if (!hasDate || !hasTime) return <>{hasDate ? shownDate : typeof time === "string" ? formatBusinessTime(time) : time}</>;
  return (
    <span className="date-time-cell">
      <span className="date-time-cell__date">{shownDate}</span>
      <small className="date-time-cell__time">{typeof time === "string" ? formatBusinessTime(time) : time}</small>
    </span>
  );
}

// An instant (ISO string) as the business day and time, as dateTimeLabel
// writes them ("2026-09-03" and "18:00").
export function instantParts(iso: string | null | undefined): { date: string; time: string } | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return utcToBusinessTime(at);
}

// An instant as a medium date and a short time in business time
// ("Sep 3, 2026" and "6:00 PM"), as registry datetime fields show it.
export function instantLabels(iso: string): { date: string; time: string } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return {
    date: formatBusinessDate(at),
    time: formatBusinessInstant(at),
  };
}

// The sort key of a wall-clock date and time ("2026-09-03T18:00"), so a column
// that shows both sorts by both. A missing time sorts first on its day.
export const dateTimeSortKey = (date: string | null | undefined, time?: string | null) =>
  date ? `${date}T${time ?? ""}` : "";

// A task's due date and time (the date alone for a due with no time): an
// open task past its due says "Overdue" above them, in the warning colour,
// wherever tasks are listed.
export function DueCell({ dueAt, overdue, hasTime = true }: { dueAt: string; overdue: boolean; hasTime?: boolean }) {
  const parts = instantLabels(dueAt);
  const cell = parts ? <DateTimeCell date={parts.date} time={hasTime ? parts.time : undefined} /> : <>{dueAt}</>;
  if (!overdue) return cell;
  return <span className="due-cell--overdue"><span className="due-cell__flag"><T id="fields.value.overdue">Overdue</T></span>{cell}</span>;
}
// Overdue: not done, and its due time has passed (taskRowState's rule).
export const isOverdue = (status: unknown, dueAt: string | null | undefined, now = new Date()) =>
  status !== "done" && !!dueAt && Date.parse(dueAt) < now.getTime();

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Clock, User } from "lucide-react";
import { dueDateOf } from "../../../shared/tasks";
import { businessToday, formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { FactDot, FactText, InsideRecordLink, RecordBubble } from "../../components/shared";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import type { ReviewDue } from "./review-rows";
import "./tasks.css";

// The chips New task and the task review list are filled in with: a rounded
// box with an icon, a name and the current value, opening its menu on click,
// Enter or Space; Escape closes the menu, not the form.

export function chipSummary(icon: ReactNode, name: ReactNode, value: ReactNode) {
  return <span className="task-chip__summary">
    {icon}
    <span className="task-chip__name">{name}</span>
    <InsideRecordLink><span className="task-chip__value">{value}</span></InsideRecordLink>
  </span>;
}

// People as a chip's value: the first as a bubble, "+N" for the rest.
export function peopleValue(ids: string[], staff: { id: string; name: string }[], empty: ReactNode = "-"): ReactNode {
  const people = ids.map((id) => staff.find((member) => member.id === id)).filter((person) => person !== undefined);
  if (!people.length) return empty;
  return <>
    <RecordBubble kind="person" id={people[0].id} oneLine>{people[0].name}</RecordBubble>
    {people.length > 1 && <span className="task-chip__more">+{people.length - 1}</span>}
  </>;
}

// The review list's Due and Assignee chips can also hold "template" (the strip:
// each row's suggested value) and, with `onFollow` (a row), offer to go back to
// the strip's value: greyed while `following` it, so the menu's other options
// stay where they are when the row is given its own.
type Followable = { fromTemplate?: boolean; onFollow?: () => void; following?: boolean };
const FOLLOW = "follow";
const TEMPLATE = "template";

// Due: Today, Tomorrow, a picked date or none, with a time when one is added.
// The date and time boxes show beside the chip once asked for.
export function DueChip({ label, value, onChange, fromTemplate = false, onFollow, following = false }: Followable & {
  label: string;
  value: ReviewDue | "template";
  onChange: (due: ReviewDue | "template") => void;
}) {
  const [picking, setPicking] = useState(false);
  const [timing, setTiming] = useState(false);
  const dateInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (picking) dateInput.current?.focus();
  }, [picking]);
  const now = new Date();
  const [today, tomorrow] = [businessToday(now), dueDateOf({ kind: "tomorrow" }, now)!];
  const due = value === TEMPLATE ? null : value;
  const kind = value === TEMPLATE ? TEMPLATE : !due ? "none" : due.date === today ? "today" : due.date === tomorrow ? "tomorrow" : "";
  const day = !due ? null : kind === "today" ? <T id="tasks.review-list.due-today">Today</T>
    : kind === "tomorrow" ? <T id="tasks.review-list.due-tomorrow">Tomorrow</T> : formatBusinessDate(due.date);
  return <>
    <span className={`task-chip${kind === "none" ? "" : " task-chip--set"}`}>
      <Dropdown variant="pill" aria-label={label} value={kind}
        options={[
          ...(fromTemplate ? [{ value: TEMPLATE, label: <T id="tasks.review-list.due-from-template">From Template</T>, text: "From Template" }] : []),
          ...(onFollow ? [{ value: FOLLOW, label: <T id="tasks.review-list.same-as-all">Same As All Rows</T>, text: "Same As All Rows", disabled: following }] : []),
          { value: "today", label: <T id="tasks.review-list.due-today">Today</T>, text: "Today" },
          { value: "tomorrow", label: <span className="task-chip-option"><T id="tasks.review-list.due-tomorrow">Tomorrow</T><small>{formatBusinessDate(tomorrow)}</small></span>, text: "Tomorrow" },
          { value: "date", label: <T id="tasks.review-list.pick-a-date">Pick a date…</T>, text: "Pick a date…" },
          { value: "none", label: <T id="tasks.review-list.no-due">No due date</T>, text: "No due date" },
          { value: "time", label: <span className="task-chip-option"><Clock size={14} aria-hidden="true" /><T id="tasks.review-list.add-a-time">Add a Time</T></span>, text: "Add a Time", disabled: !due },
        ]}
        onValueChange={(picked) => {
          if (picked === "time") return setTiming(true);
          if (picked === "date") {
            if (!due) onChange({ date: tomorrow, time: null });
            return setPicking(true);
          }
          setPicking(false);
          if (picked === "today" || picked === "tomorrow") return onChange({ date: picked === "today" ? today : tomorrow, time: due?.time ?? null });
          setTiming(false);
          if (picked === FOLLOW) return onFollow?.();
          onChange(picked === TEMPLATE ? TEMPLATE : null);
        }}
        summary={chipSummary(<CalendarDays size={14} aria-hidden="true" />, <T id="tasks.review-list.due">Due</T>,
          value === TEMPLATE ? <T id="tasks.review-list.due-from-template">From Template</T>
            : due ? <FactText>{day}{due.time && <><FactDot />{formatBusinessTime(due.time)}</>}</FactText> : <T id="tasks.review-list.due-none">None</T>)} />
    </span>
    {picking && due && <input ref={dateInput} type="date" className="task-chip-date" aria-label={`${label} Date`} value={due.date}
      onChange={(event) => event.target.value && onChange({ date: event.target.value, time: due.time })} />}
    {timing && due && <TimeInput compact aria-label={`${label} Time`} value={due.time ?? ""}
      onChange={(event) => onChange({ date: due.date, time: event.target.value || null })} />}
  </>;
}

// Assignee or Manager: people picked from a searchable list with checkboxes.
export function PeopleChip({ label, name, value, staff, options, empty, disabled, onChange, fromTemplate = false, onFollow, following = false }: Followable & {
  label: string;
  name: ReactNode;
  value: string[] | "template";
  staff: { id: string; name: string }[];
  options: { value: string; label: string; text: string }[];
  // Shown with nobody picked.
  empty?: ReactNode;
  disabled?: boolean;
  onChange: (ids: string[] | "template") => void;
}) {
  const fromTemplateText = useCopy("tasks.review-list.assignee-from-template", "From template");
  const followText = useCopy("tasks.review-list.same-as-all", "Same As All Rows");
  const ids = value === TEMPLATE ? [] : value;
  return (
    <span className={`task-chip${value === TEMPLATE || ids.length ? " task-chip--set" : ""}`}>
      <Dropdown variant="pill" multiple checkboxes searchable aria-label={label} disabled={disabled} value={value === TEMPLATE ? [TEMPLATE] : ids}
        options={[
          ...(fromTemplate ? [{ value: TEMPLATE, label: fromTemplateText, text: fromTemplateText }] : []),
          ...(onFollow ? [{ value: FOLLOW, label: followText, text: followText, disabled: following }] : []),
          ...options,
        ]}
        onValueChange={(picked) => {
          if (picked.includes(FOLLOW)) return onFollow?.();
          // Picking "From template" clears the people; picking a person leaves it.
          if (picked.includes(TEMPLATE) && value !== TEMPLATE) return onChange(TEMPLATE);
          onChange(picked.filter((id) => id !== TEMPLATE));
        }}
        summary={chipSummary(<User size={14} aria-hidden="true" />, name, value === TEMPLATE ? fromTemplateText : peopleValue(ids, staff, empty))} />
    </span>
  );
}

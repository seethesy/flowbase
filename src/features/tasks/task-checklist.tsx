import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CalendarDays, ChevronRight, Clock, Plus, Trash2, User } from "lucide-react";
import { taskManagerRoles } from "../../../shared/access";
import { dueOf, type TaskSummary } from "../../../shared/tasks";
import { formatBusinessTime, isBusinessTime } from "../../../shared/time";
import { FloatingPopover } from "../../app/live-edit/floating-popover";
import { LoadMore } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { playSound } from "../../app/sounds";
import { T, useCopy } from "../../app/copy";
import { Button, ErrorText, LoadingSkeleton, markCreated, showToast, useJustCreated } from "../../components/shared";
import { TimeInput } from "../../components/shared/time-input";
import { initials } from "../../components/record-display";
import { Dropdown } from "../../components/ui/Dropdown";
import { peopleOptions } from "../../components/ui/people-picker";
import { tasksApi } from "../../services/tasks";
import { checklistDue, checklistRows, firstName, shortDay, taskChips, type ChecklistDue } from "./task-checklist-rows";
import { TaskDueText } from "./task-due-text";
import { DoneCheck, mayManage, RowIcon } from "./task-table";
import { TaskDialog } from "./task-dialog";
import { TaskStatusPill } from "./task-status";
import { archiveTasks, restoreTasks, saveTask } from "./task-writes";
import type { useActiveStaff } from "./task-people";
import "./task-checklist.css";

// A record's tasks as a checklist: how many are done, a row for each open task
// (tick box, name, status, then its date, time and person as chips), the done
// ones in a fold under them, and a last row that adds a task. A task's name
// opens the Task dialog; its chips are changed in place by whoever manages it.
// The action bar's Tasks popup (src/features/home/tasks-popup.tsx) can also show
// the done tasks alone, or every task in one list.
// The API checks the same rules as for the task tables (task-table.tsx).

type Staff = ReturnType<typeof useActiveStaff>;
type Person = { id: string; name: string };

const NO_TIME = "That time doesn't exist on that date in New York. Pick another time.";

// The due editor: a date and a time under the chips, either of them left empty.
function DueEditor({ label, due, start, onClose, onSet }: {
  label: string;
  due: ChecklistDue | null;
  // The box that takes focus: the chip that opened it.
  start: "date" | "time";
  onClose: () => void;
  onSet: (due: ChecklistDue | null) => void;
}) {
  const [date, setDate] = useState(due?.date ?? "");
  const [time, setTime] = useState(due?.time ?? "");
  const [error, setError] = useState<ReactNode>(null);
  // The popover puts focus in the box marked this way once it is placed.
  const form = (element: HTMLFormElement | null) =>
    element?.querySelector(start === "time" ? ".time-input__hour" : "input[type=date]")?.setAttribute("data-autofocus", "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (time && !date) return setError(<T id="tasks.checklist.time-needs-date">Pick a date for this time.</T>);
    if (time && !isBusinessTime(date, time)) return setError(NO_TIME);
    onSet(date ? { date, time: time || null } : null);
    onClose();
  };
  return (
    <FloatingPopover className="task-due-editor" label={label} onClose={onClose}>
      <form ref={form} noValidate onSubmit={submit}>
        <label className="task-due-editor__field">
          <T id="tasks.checklist.date">Date</T>
          <input type="date" aria-label="Due Date" value={date}
            onChange={(event) => { setDate(event.target.value); setError(null); }} />
        </label>
        <div className="task-due-editor__field">
          <T id="tasks.checklist.time">Time</T>
          <TimeInput compact aria-label="Due Time" value={time} onChange={(event) => { setTime(event.target.value); setError(null); }} />
        </div>
        {error && <p role="alert" className="error-message">{error}</p>}
        <div className="task-due-editor__actions">
          <Button type="button" variant="outline" disabled={!due && !date && !time} onClick={() => { onSet(null); onClose(); }}>
            <T id="tasks.checklist.clear-due">Clear</T>
          </Button>
          <Button type="submit"><T id="tasks.checklist.set-due">Set</T></Button>
        </div>
      </form>
    </FloatingPopover>
  );
}

// A due as its date and time chips, both opening the due editor. `adding`: the
// add row, whose chips read Due and Time until they are set; on a task the time
// chip shows only when it has a time.
function DueChips({ name, due, overdue = false, adding = false, onSet }: {
  // What the due is of, for a screen reader.
  name: string;
  due: ChecklistDue | null;
  overdue?: boolean;
  adding?: boolean;
  onSet: (due: ChecklistDue | null) => void;
}) {
  const [editing, setEditing] = useState<"date" | "time" | null>(null);
  const day = due && shortDay(due.date, new Date());
  const time = due?.time ? formatBusinessTime(due.time) : null;
  const tone = overdue ? " task-check-chip--overdue" : "";
  const late = overdue ? ", overdue" : "";
  const toggle = (part: "date" | "time") => setEditing(editing ? null : part);
  return (
    <span className="task-check__due">
      <button type="button" className={`task-check-chip${day ? tone : " task-check-chip--empty"}`} aria-haspopup="dialog" aria-expanded={editing !== null}
        aria-label={day ? `Due ${day}${late}, ${name}` : `Due, ${name}`} onClick={() => toggle("date")}>
        <CalendarDays size={13} aria-hidden="true" />{day ?? <T id="tasks.checklist.due">Due</T>}
      </button>
      {(time || adding) && (
        <button type="button" className={`task-check-chip${time ? tone : " task-check-chip--empty"}`} aria-haspopup="dialog" aria-expanded={editing !== null}
          aria-label={time ? `Due at ${time}${late}, ${name}` : `Time, ${name}`} onClick={() => toggle("time")}>
          <Clock size={13} aria-hidden="true" />{time ?? <T id="tasks.checklist.time">Time</T>}
        </button>
      )}
      {editing && <DueEditor label={`Due date and time, ${name}`} due={due} start={editing} onClose={() => setEditing(null)} onSet={onSet} />}
    </span>
  );
}

// The first person by avatar and first name, "+N" for the rest.
function PersonLabel({ people }: { people: readonly Person[] }) {
  return <>
    <span className="avatar" aria-hidden="true">{initials(people[0].name)}</span>
    <span className="task-check-chip__name">{firstName(people[0].name)}</span>
    {people.length > 1 && <span className="task-check-chip__more">+{people.length - 1}</span>}
  </>;
}

// The person chip, opening the assignee picker. The people ticked are kept once
// the list closes; the chip shows them while they save.
function AssigneeChip({ label, value, staff, options, empty, onSet }: {
  label: string;
  value: readonly Person[];
  staff: readonly Person[];
  options: readonly Person[];
  empty: ReactNode;
  onSet: (ids: string[]) => Promise<void> | void;
}) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const picked = useRef<string[] | null>(null);
  const change = (ids: string[] | null) => { picked.current = ids; setDraft(ids); };
  const ids = draft ?? value.map((person) => person.id);
  const known = [...value, ...options, ...staff];
  const people = ids.flatMap((id) => known.find((person) => person.id === id) ?? []);
  const choices = [...options, ...value.filter((person) => !options.some((each) => each.id === person.id))];
  const onOpenChange = (open: boolean) => {
    if (open) return change(value.map((person) => person.id));
    const next = picked.current;
    picked.current = null;
    if (!next) return;
    if ([...next].sort().join() === value.map((person) => person.id).sort().join()) return setDraft(null);
    // A list opened again before the save ends keeps its own ticks.
    void Promise.resolve(onSet(next)).finally(() => { if (!picked.current) setDraft(null); });
  };
  return (
    <span className={`task-check-chip task-check-chip--person${people.length ? "" : " task-check-chip--empty"}`}
      title={people.length > 1 ? people.map((person) => person.name).join(", ") : undefined}>
      <Dropdown variant="pill" multiple checkboxes searchable aria-label={label} value={ids} onValueChange={change} onOpenChange={onOpenChange}
        options={choices.map((person) => ({ value: person.id, label: person.name, text: person.name }))}
        summary={people.length ? <PersonLabel people={people} /> : empty} />
    </span>
  );
}

// Who this person may assign: anyone who can delegate, or who manages the task,
// picks from everyone; the others only themself (the API checks it too).
function assignable(staff: Staff, actor: { userId: string } | null, everyone: boolean): Person[] {
  return everyone ? peopleOptions(staff, "assignees") : staff.filter((person) => person.id === actor?.userId);
}

function ChecklistRow({ task, staff, onError, onOpen, onLeave }: {
  task: TaskSummary;
  staff: Staff;
  onError: (message: string) => void;
  onOpen: () => void;
  // The row is about to go to the other list, or away.
  onLeave: (row: HTMLElement | null) => void;
}) {
  const { actor, can } = usePermissions();
  const fresh = useJustCreated().has(task.id);
  const row = useRef<HTMLLIElement>(null);
  const manage = mayManage(actor, task);
  const everyone = can("tasks.delegate") || task.managers.some((person) => person.id === actor?.userId);
  const chips = taskChips(task, new Date());
  const failed = (cause: unknown) => onError(cause instanceof Error ? cause.message : String(cause));
  const save = async (change: Parameters<typeof saveTask>[1]) => {
    onError("");
    try { await saveTask(task, change); } catch (cause) { failed(cause); }
  };
  const remove = async () => {
    onError("");
    onLeave(row.current);
    try {
      const result = await archiveTasks([task.id]);
      if (!result.done.length) return onError(result.skipped.map((each) => `${each.name} ${each.reason}`).join("; "));
      playSound("delete");
      showToast({
        lead: <T id="tasks.checklist.deleted">Task deleted</T>,
        text: task.title,
        undo: () => { restoreTasks([task.id]).catch(failed); },
      });
    } catch (cause) {
      failed(cause);
    }
  };
  return (
    <li ref={row} className={`task-check${task.status === "done" ? " task-check--done" : ""}${fresh ? " created-glow" : ""}`}>
      <DoneCheck task={task} onError={onError} save={async (done) => {
        onLeave(row.current);
        await saveTask(task, { status: done ? "done" : "todo" });
      }} />
      <div className="task-check__main">
        <span className="task-check__what">
          <button type="button" className="task-check__name" aria-haspopup="dialog" onClick={onOpen}>{task.title}</button>
          {chips.status && <TaskStatusPill status={chips.status} />}
        </span>
        <span className="task-check__chips">
          {manage
            ? <DueChips name={task.title} due={checklistDue(task)} overdue={chips.overdue}
              onSet={(due) => void save(due ? dueOf(due.date, due.time) : { dueAt: null })} />
            : <TaskDueText chips={chips} />}
          {manage
            ? <AssigneeChip label={`Assignee, ${task.title}`} value={task.assignees} staff={staff} options={assignable(staff, actor, everyone)}
              empty={<T id="tasks.checklist.needs-delegation">Needs Delegation</T>} onSet={(assigneeIds) => save({ assigneeIds })} />
            : <span className={`task-check-chip task-check-chip--person${task.assignees.length ? "" : " task-check-chip--empty"}`}
              title={task.assignees.map((person) => person.name).join(", ") || undefined}>
              {task.assignees.length ? <PersonLabel people={task.assignees} /> : <T id="tasks.checklist.needs-delegation">Needs Delegation</T>}
            </span>}
        </span>
      </div>
      {manage && <RowIcon tone="delete" ownSound icon={<Trash2 size={15} aria-hidden="true" />}
        name={<T id="task-lists.row-actions.delete">Delete</T>} label={`Delete ${task.title}`} onClick={() => void remove()} />}
    </li>
  );
}

// The last row: a name, with a due and people to set first. Enter adds the task
// and empties the row for the next one.
function AddTaskRow({ eventId, staff, onNeedStaff, onAdded }: {
  eventId: string;
  staff: Staff;
  onNeedStaff: () => void;
  onAdded: () => void;
}) {
  const { actor, can } = usePermissions();
  const placeholder = useCopy("tasks.checklist.add.placeholder", "Add a task and press Enter");
  const delegates = can("tasks.delegate");
  // Someone who can't delegate starts as the assignee, as in New task.
  const first = actor && !delegates ? [actor.userId] : [];
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<ChecklistDue | null>(null);
  const [assigneeIds, setAssigneeIds] = useState<string[]>(first);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pressed = useRef(false);
  const options = assignable(staff, actor, delegates);
  const add = async () => {
    if (pressed.current || !title.trim()) return;
    pressed.current = true;
    setSaving(true);
    setError("");
    try {
      const manages = actor && (taskManagerRoles as readonly string[]).includes(actor.role);
      const task = await tasksApi.create({
        title: title.trim(),
        eventId,
        ...(due ? dueOf(due.date, due.time) : {}),
        assigneeIds,
        // You when you may manage tasks; otherwise the server's default managers.
        ...(manages ? { managerIds: [actor.userId] } : {}),
      });
      setTitle("");
      setDue(null);
      setAssigneeIds(first);
      // Its row glows, and the toast plays the save sound.
      markCreated(task.id);
      showToast({ check: true, lead: <T id="task-lists.new-task-drawer.task-added">Task added</T>, text: task.title, href: `/tasks/${task.id}` });
      onAdded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      pressed.current = false;
      setSaving(false);
    }
  };
  return <>
    <div className="task-check task-check--add" role="group" aria-label="Add a Task" aria-busy={saving || undefined}
      onFocusCapture={onNeedStaff} onPointerDownCapture={onNeedStaff}>
      <Plus size={16} aria-hidden="true" className="task-check__plus" />
      <div className="task-check__main">
        <input className="task-check__new" aria-label="New Task Name" placeholder={placeholder} data-copy-id="tasks.checklist.add.placeholder"
          maxLength={200} value={title} readOnly={saving} enterKeyHint="done" autoComplete="off" onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void add();
          }} />
        <span className="task-check__chips">
          <DueChips adding name="new task" due={due} onSet={setDue} />
          <AssigneeChip label="Assignee, New Task" staff={staff} options={options} onSet={setAssigneeIds}
            value={staff.filter((person) => assigneeIds.includes(person.id))}
            empty={<><User size={13} aria-hidden="true" /><T id="tasks.checklist.assignee">Assignee</T></>} />
        </span>
      </div>
    </div>
    <ErrorText message={error} />
  </>;
}

export type ChecklistView = "open" | "done" | "all";

export function TaskChecklist({ eventId, list, staff, view = "open", onNeedStaff, onError }: {
  eventId: string;
  list: { data?: TaskSummary[]; hasMore: boolean; loadingMore: boolean; loadMore: () => void; reload: () => void };
  staff: Staff;
  // "open": the open tasks, with the done ones in the fold.
  view?: ChecklistView;
  // The add row was reached: the people to pick from are wanted now.
  onNeedStaff: () => void;
  onError: (message: string) => void;
}) {
  const { can } = usePermissions();
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const { open, done, all } = useMemo(() => checklistRows(list.data ?? []), [list.data]);
  const region = useRef<HTMLDivElement>(null);
  // A row that leaves its list hands a keyboard user's place to the row after
  // it (or before), instead of losing it.
  const leaving = useRef<{ row: HTMLElement; next: Element | null } | null>(null);
  useEffect(() => {
    const gone = leaving.current;
    if (!gone || gone.row.isConnected) return;
    leaving.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const next = gone.next?.isConnected ? gone.next : region.current;
    next?.querySelector<HTMLElement>(".task-check__name, .task-check__new, .task-checklist__fold")?.focus({ preventScroll: true });
  });
  const leave = (row: HTMLElement | null) => {
    leaving.current = row && { row, next: row.nextElementSibling ?? row.previousElementSibling };
  };
  if (!list.data) return <LoadingSkeleton />;
  const total = list.data.length;
  const shown = list.data.find((task) => task.id === openId);
  const rows = (tasks: TaskSummary[]) => tasks.map((task) => (
    <ChecklistRow key={task.id} task={task} staff={staff} onError={onError} onOpen={() => setOpenId(task.id)} onLeave={leave} />
  ));
  return (
    <div className="task-checklist" role="region" aria-label="Event Tasks" ref={region}>
      {total > 0 && (
        <div className="task-checklist__progress">
          <div className="task-checklist__bar" role="progressbar" aria-label="Tasks Done" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done.length}>
            <span style={{ width: `${(done.length / total) * 100}%` }} />
          </div>
          <span className="task-checklist__count">
            {/* "+": more tasks than one page holds. */}
            <T id="tasks.checklist.count" values={{ done: done.length, total: `${total}${list.hasMore ? "+" : ""}` }}>{"{done} of {total} Done"}</T>
          </span>
        </div>
      )}
      {view === "open" && open.length > 0 && <ul className="task-checklist__rows" aria-label="Open Tasks">{rows(open)}</ul>}
      {view === "all" && total > 0 && <ul className="task-checklist__rows" aria-label="All Tasks">{rows(all)}</ul>}
      {view === "done" && done.length > 0 && <ul className="task-checklist__rows" aria-label="Done Tasks">{rows(done)}</ul>}
      {view === "done" && total > 0 && !done.length && <p className="muted"><T id="tasks.checklist.none-done">No finished tasks yet.</T></p>}
      <LoadMore list={list} />
      {view !== "done" && can("tasks.write") && <AddTaskRow eventId={eventId} staff={staff} onNeedStaff={onNeedStaff} onAdded={list.reload} />}
      {view === "open" && done.length > 0 && <>
        <button type="button" className="task-checklist__fold" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
          <ChevronRight size={14} aria-hidden="true" />
          <T id="tasks.checklist.done" values={{ count: done.length }}>{"Done · {count}"}</T>
        </button>
        {showDone && <ul className="task-checklist__rows" aria-label="Done Tasks">{rows(done)}</ul>}
      </>}
      {shown && <TaskDialog task={shown} onClose={() => setOpenId(null)} />}
    </div>
  );
}

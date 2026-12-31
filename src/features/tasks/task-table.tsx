import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "../../app/use-navigate";
import type { ColumnDef } from "../../components/shared/table-features";
import {
  claimButton,
  dueOf,
  taskRowState,
  taskStatuses,
  taskStatusLabels,
  taskStatusSchema,
  taskTypeLabels,
  type Task,
  type TaskSummary,
} from "../../../shared/tasks";
import { mayManageTask } from "../../../shared/policy";
import { formatBusinessDate, isBusinessTime, utcToBusinessTime } from "../../../shared/time";
import type { StaffMember } from "../../../shared/staff";
import { usePermissions } from "../../app/permissions";
import { LabelT, T } from "../../app/copy";
import { Button, DataTable, DueCell, FactDot, Facts, instantParts, isOverdue, useTableRemove, type CardShows, type TablePaging, type TableSearch, RecordBubble } from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { OWN_SOUND } from "../../app/sounds";
import { Trash2, UserMinus, UserPlus } from "lucide-react";
import { peopleOptions } from "../../components/ui/people-picker";
import { tasksApi } from "../../services/tasks";
import { dateTimeLabel } from "../inventory/inventory-labels";
import { names } from "./task-form";
import { usePhone } from "../../components/shared/use-phone";
import { TaskGroupList } from "./task-group-list";
import { archiveTasks, restoreTasks, saveTask } from "./task-writes";
import "./tasks.css";

// The task tables: the Tasks subtab's four cards and All tasks. An event's Tasks
// card is a checklist of its own (task-checklist.tsx). Like
// the app's other tables: a check circle first that marks the task done (and
// un-done), row colors for overdue, due today and done, fields edited in place,
// and Pick Up, Drop and Delete (with Undo) as icons in the last column.
// The API checks the
// same rules: status for anyone who sees the task, the rest for whoever manages
// it (mayManageTask).

export const mayManage = (actor: ReturnType<typeof usePermissions>["actor"], task: TaskSummary) =>
  !!actor && mayManageTask(actor, { createdBy: task.creator?.id ?? null, managerIds: task.managers.map((person) => person.id) });

// New York wall-clock "YYYY-MM-DDTHH:MM" for the Due cell's editor, the
// date alone for a due with no time.
const localDue = (task: Pick<TaskSummary, "dueAt" | "dueHasTime">) => {
  if (!task.dueAt) return "";
  const { date, time } = utcToBusinessTime(new Date(task.dueAt));
  return task.dueHasTime ? `${date}T${time}` : date;
};

// The task page's Pick up, or Drop for an assignee (claimButton), colored.
// The task tables use TaskRowActions.
export function ClaimButton({ task, onDone, onGone, onError, busy = false }: {
  task: Pick<Task, "id" | "title" | "status" | "assignees">;
  onDone: (task: Task) => void;
  // After a Drop that leaves the task out of what this person may see.
  onGone?: () => void;
  onError: (message: string) => void;
  busy?: boolean;
}) {
  const { actor, can } = usePermissions();
  const [running, setRunning] = useState(false);
  const kind = claimButton(task, actor?.userId ?? null, can("tasks.write"));
  if (!kind) return null;
  const run = async () => {
    setRunning(true);
    onError("");
    try {
      const next = kind === "drop" ? await tasksApi.drop(task.id) : await tasksApi.claim(task.id);
      if (next) onDone(next);
      else (onGone ?? (() => undefined))();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRunning(false);
    }
  };
  return kind === "drop"
    ? <Button className="task-drop" disabled={busy || running} aria-label={`Drop ${task.title}`} onClick={() => void run()}>
      <T id="task-lists.task-actions.drop">Drop</T></Button>
    : <Button className="task-pick-up" disabled={busy || running} aria-label={`Pick Up ${task.title}`} onClick={() => void run()}>
      <T id="task-lists.task-actions.pick-up">Pick Up</T></Button>;
}

// The check circle: shows the new state at once and goes back
// if the save fails.
export function DoneCheck({ task, save, onError }: {
  task: Pick<TaskSummary, "title" | "status">;
  save: (done: boolean) => Promise<void>;
  onError: (message: string) => void;
}) {
  const saved = task.status === "done";
  const [pending, setPending] = useState<boolean | null>(null);
  // The reloaded row takes over once its status arrives.
  useEffect(() => setPending(null), [task.status]);
  const checked = pending ?? saved;
  return (
    <RoundCheck
      checked={checked}
      aria-label={`Done: ${task.title}`}
      onChange={(event) => {
        const done = event.target.checked;
        setPending(done);
        onError("");
        save(done).catch((cause: unknown) => {
          setPending(null);
          onError(cause instanceof Error ? cause.message : String(cause));
        });
      }}
    />
  );
}

// The title, linking to the task. It is renamed only on the Task details page; the row also opens the task.
function TitleCell({ task }: { task: TaskSummary }) {
  return <span className="task-title-cell">
    <RecordBubble kind="task" id={task.id} className="task-title">{task.title}</RecordBubble>
  </span>;
}

// One action of a row as a bare icon. Its name shows above it on hover and
// keyboard focus, drawn over the page so the table's scrolling never cuts it
// off; a screen reader hears the name with the task's title.
export function RowIcon({ icon, name, label, tone, disabled, ownSound = false, onClick }: {
  icon: ReactNode;
  name: ReactNode;
  label: string;
  tone: "pick-up" | "drop" | "delete";
  disabled?: boolean;
  // The press plays a sound of its own, so no Pop.
  ownSound?: boolean;
  onClick: () => void;
}) {
  const [tip, setTip] = useState<{ left: number; top: number } | null>(null);
  const show = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    setTip({ left: box.left + box.width / 2, top: box.top - 6 });
  };
  const hide = () => setTip(null);
  // A scroll moves the icon away from the fixed name.
  const shown = tip !== null;
  useEffect(() => {
    if (!shown) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [shown]);
  return <>
    <button type="button" className={`task-row-icon task-row-icon--${tone}`} aria-label={label} disabled={disabled} {...(ownSound ? { [OWN_SOUND]: "" } : {})}
      onMouseEnter={(event) => show(event.currentTarget)} onMouseLeave={hide}
      onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) show(event.currentTarget); }} onBlur={hide}
      onClick={() => { hide(); onClick(); }}>
      {icon}
    </button>
    {tip && createPortal(<span role="tooltip" className="task-row-icon-tip" style={tip}>{name}</span>, document.body)}
  </>;
}

// A row's icons: Pick Up on a task nobody holds, Drop on one of yours, Delete
// for whoever manages the task (joining a task someone else holds is on its
// page). Delete is the table's own delete, so Undo and Ctrl/Cmd+Z work as on
// other tables.
function TaskRowActions({ task, manage, extra, onDone, onError }: {
  task: TaskSummary;
  manage: boolean;
  extra?: ReactNode;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const { actor, can } = usePermissions();
  const remove = useTableRemove();
  const [running, setRunning] = useState(false);
  const kind = claimButton(task, actor?.userId ?? null, can("tasks.write"));
  const run = async (claim: "claim" | "drop") => {
    setRunning(true);
    onError("");
    try {
      await (claim === "drop" ? tasksApi.drop(task.id) : tasksApi.claim(task.id));
      onDone();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRunning(false);
    }
  };
  return <div className="task-line-actions">
    {extra}
    <span className="task-row-icons">
      {kind === "pick-up" && !task.assignees.length && <RowIcon tone="pick-up" icon={<UserPlus size={15} aria-hidden="true" />} disabled={running}
        name={<T id="task-lists.row-actions.pick-up">Pick Up</T>} label={`Pick Up ${task.title}`} onClick={() => void run("claim")} />}
      {kind === "drop" && <RowIcon tone="drop" icon={<UserMinus size={15} aria-hidden="true" />} disabled={running}
        name={<T id="task-lists.row-actions.drop">Drop</T>} label={`Drop ${task.title}`} onClick={() => void run("drop")} />}
      {manage && remove && <RowIcon tone="delete" icon={<Trash2 size={15} aria-hidden="true" />} disabled={running} ownSound
        name={<T id="task-lists.row-actions.delete">Delete</T>} label={`Delete ${task.title}`} onClick={() => void remove([task.id])} />}
    </span>
  </div>;
}

// A task on a phone, as a card: the title, then its event and due
// date (an overdue one says so in the warning colour, with no red row), the
// row's icons on the right and the list's own extra control under them.
function TaskCard({ task, shows, overdue, action }: { task: TaskSummary; shows: CardShows; overdue: boolean; action: ReactNode }) {
  const due = instantParts(task.dueAt);
  return <>
    <span className="phone-card-main">
      <TitleCell task={task} />
      <Facts className="phone-card-meta">
        {shows("eventTitle") && task.eventId && task.eventTitle && <RecordBubble kind="event" id={task.eventId}>{task.eventTitle}</RecordBubble>}
        {shows("dueAt") && <span className={overdue ? "task-card-due task-card-due--overdue" : "task-card-due"}>
          {overdue && <><T id="task-lists.phone-card.overdue">Overdue</T>{due && <FactDot />}</>}
          {due ? <T id="task-lists.phone-card.due" values={{ date: formatBusinessDate(due.date) }}>{"Due {date}"}</T>
            : !overdue && <T id="task-lists.dashboard-table.no-due-date">No due date</T>}
        </span>}
      </Facts>
    </span>
    {action}
  </>;
}

export function TaskTable({
  tasks,
  staff,
  copyKey,
  onChanged,
  onError,
  actions,
  now = new Date(),
  paging,
  search,
  loading,
  groups,
}: {
  tasks: TaskSummary[];
  // The first load: the table's header with grey rows (a paged list's
  // comes with `paging`).
  loading?: boolean;
  // Active staff, for the assignee (anyone, with or without an account) and
  // manager (Admin accounts) choices.
  staff: Pick<StaffMember, "id" | "name" | "active" | "hasAccount" | "role">[];
  copyKey: string;
  onChanged: () => void;
  onError: (message: string) => void;
  // More per-row controls, e.g. Needs delegation's quick assign.
  actions?: (task: TaskSummary) => ReactNode;
  now?: Date;
  // An API-paged list (All tasks).
  paging?: TablePaging;
  // All tasks searches on the server.
  search?: TableSearch;
  // On a phone the tasks fold into groups by due date: the name the card's
  // folds are kept under, and the task a link points to.
  groups?: { card: string; target: string | null };
}) {
  const grouped = usePhone() && groups;
  const navigate = useNavigate();
  const { actor } = usePermissions();
  // Shown at once in every task list; the lists on view load once
  // more after the save (task-writes.ts), so no reload here.
  const patch = async (task: TaskSummary, change: Parameters<typeof tasksApi.update>[1]) => {
    await saveTask(task, change);
  };
  // The people a cell may pick, plus whoever is on the task already.
  const choices = (kind: "assignees" | "managers", current: { id: string; name: string }[]) => [
    ...peopleOptions(staff, kind).map((person) => ({ value: person.id, label: person.name })),
    ...current.filter((person) => !peopleOptions(staff, kind).some((member) => member.id === person.id))
      .map((person) => ({ value: person.id, label: person.name })),
  ];
  const columns: ColumnDef<TaskSummary, unknown>[] = [
    {
      id: "done",
      header: "",
      enableSorting: false,
      meta: { exportable: false },
      cell: ({ row }) => (
        <DoneCheck task={row.original} onError={onError}
          save={(done) => patch(row.original, { status: done ? "done" : "todo" })} />
      ),
    },
    {
      accessorKey: "title",
      header: "Task",
      // The title is a link to the task, renamed on its page.
      cell: ({ row }) => <TitleCell task={row.original} />,
      meta: { opensRecord: true },
    },
    {
      id: "eventTitle",
      header: "Event",
      accessorFn: (task) => task.eventTitle ?? "",
      cell: ({ row }) => row.original.eventId && row.original.eventTitle
        ? <RecordBubble kind="event" id={row.original.eventId}>{row.original.eventTitle}</RecordBubble>
        : "—",
    },
    {
      id: "dueAt",
      header: "Due",
      // An ISO instant sorts by date and time together.
      accessorFn: (task) => task.dueAt ?? "",
      // The date with its time beneath it.
      cell: ({ row }) => {
        // An overdue task says so above its date.
        return row.original.dueAt ? <DueCell dueAt={row.original.dueAt} hasTime={row.original.dueHasTime} overdue={isOverdue(row.original.status, row.original.dueAt)} />
          : <T id="task-lists.dashboard-table.no-due-date">No due date</T>;
      },
      meta: {
        csv: (task) => (task.dueAt ? task.dueHasTime ? dateTimeLabel(task.dueAt) : formatBusinessDate(utcToBusinessTime(new Date(task.dueAt)).date) : ""),
        edit: "datetime",
        canEdit: (task) => mayManage(actor, task),
        editValue: (task) => localDue(task),
        onEdit: (task, value) => {
          if (!value) return patch(task, { dueAt: null });
          // A date alone keeps the task's time of day, or stays a date-only
          // due (the end of that day) when it had none.
          const [date, time = localDue(task).split("T")[1] || ""] = value.split("T");
          if (time && !isBusinessTime(date, time))
            return Promise.reject(new Error("Pick a due time that exists in New York time."));
          return patch(task, dueOf(date, time));
        },
      },
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (task) => taskStatusLabels[task.status],
      cell: ({ row }) => <LabelT id="labels.task-status" value={row.original.status}>{taskStatusLabels[row.original.status]}</LabelT>,
      // Anyone who sees a task may change its status.
      meta: {
        edit: "select",
        editValue: (task) => task.status,
        editOptions: taskStatuses.map((value) => ({ value, label: taskStatusLabels[value] })),
        onEdit: (task, value) => patch(task, { status: taskStatusSchema.parse(value) }),
      },
    },
    {
      id: "assignees",
      header: "Assignee",
      accessorFn: (task) => names(task.assignees),
      cell: ({ row }) => row.original.assignees.length
        ? names(row.original.assignees)
        : <T id="task-lists.dashboard-table.unassigned">Unassigned</T>,
      meta: {
        edit: "select",
        editMultiple: true,
        canEdit: (task) => mayManage(actor, task),
        editValue: (task) => task.assignees.map((person) => person.id).join(","),
        editOptions: (task) => choices("assignees", task.assignees),
        onEdit: (task, value) => patch(task, { assigneeIds: value.split(",").filter(Boolean) }),
      },
    },
    {
      id: "managers",
      header: "Manager",
      accessorFn: (task) => task.managers.map((person) => person.name).join(", "),
      meta: {
        edit: "select",
        editMultiple: true,
        canEdit: (task) => mayManage(actor, task),
        editValue: (task) => task.managers.map((person) => person.id).join(","),
        editOptions: (task) => choices("managers", task.managers),
        onEdit: (task, value) => patch(task, { managerIds: value.split(",").filter(Boolean) }),
      },
    },
    {
      id: "type",
      header: "Type",
      accessorFn: (task) => taskTypeLabels[task.type],
      cell: ({ row }) => <LabelT id="labels.task-type" value={row.original.type}>{taskTypeLabels[row.original.type]}</LabelT>,
    },
    {
      // The staff position expected to do it, as on the old list.
      id: "position",
      header: "Position",
      accessorFn: (task) => task.position ?? "",
      meta: {
        edit: "text",
        canEdit: (task) => mayManage(actor, task),
        editValue: (task) => task.position ?? "",
        onEdit: (task, value) => patch(task, { position: value.trim() || null }),
      },
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      meta: { exportable: false },
      cell: ({ row }) => (
        <TaskRowActions task={row.original} manage={mayManage(actor, row.original)} extra={actions?.(row.original)}
          onDone={onChanged} onError={onError} />
      ),
    },
  ];
  return (
    <DataTable
      copyKey={copyKey}
      data={tasks}
      paging={paging}
      loading={loading}
      search={search}
      columns={columns}
      onRow={(task) => navigate(`/tasks/${task.id}`)}
      label={<T id="task-lists.dashboard-table.tasks">tasks</T>} labelOne={<T id="task-lists.dashboard-table.tasks-one">task</T>}
      phoneCard={(task, shows) => <TaskCard task={task} shows={shows} overdue={taskRowState(task, now) === "overdue"} action={
        <TaskRowActions task={task} manage={mayManage(actor, task)} extra={actions?.(task)} onDone={onChanged} onError={onError} />} />}
      allRows={Boolean(grouped)}
      phoneGroups={grouped ? (rows, searching) => <TaskGroupList rows={rows} searching={searching} now={now} {...grouped} /> : undefined}
      rowClassName={(task) => {
        const state = taskRowState(task, now);
        return state ? `task-row--${state}` : undefined;
      }}
      selection={{
        rowId: (task) => task.id,
        // Archive (the creator or a manager); restore undoes it. A
        // task this person may not delete is skipped with the reason.
        // The rows leave at once; one request archives them all.
        onDelete: async (ids) => {
          const result = await archiveTasks(ids);
          return { deleted: result.done, skipped: result.skipped };
        },
        onRestore: (ids) => restoreTasks(ids),
      }}
    />
  );
}

import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TrailBackLink } from "../../app/navigation-trail";
import { Dropdown } from "../../components/ui/Dropdown";
import { PeoplePicker } from "../../components/ui/people-picker";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  taskStatuses,
  taskStatusLabels,
  type Task,
  type TaskStatus,
  type TaskUpdate,
} from "../../../shared/tasks";
import { businessTimeToUtc, businessToday, formatBusinessTime, formatBusinessWeekdayDate, isBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { daysBetween } from "../../../shared/sub-rentals";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { optimistic } from "../../app/optimistic";
import { Button, FormField, LoadingSkeleton, PageHeader, Section, ErrorText, RecordBubble } from "../../components/shared";
import { CardEditActions, useRecordEdit } from "../../components/shared/record-edit";
import { confirmDialog } from "../../components/shared/dialog";
import { staffApi } from "../../services/staff";
import { tasksApi } from "../../services/tasks";
import { Attachments } from "../common/attachments";
import { ClaimButton } from "./task-table";
import { useUpcomingEvents } from "./task-form";
import { dateTimeLabel } from "../inventory/inventory-labels";
import { TimeInput } from "../../components/shared/time-input";
import { AtAGlance, useInGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { LayoutItem } from "../../app/live-edit/layout-row";
import "./tasks.css";
import { T, useCopy, LabelT, Plural } from "../../app/copy";

// One task: where a task notification leads. Anyone who can
// see the task changes its status, claims it and comments. Whoever manages it
// edits its details, reassigns it and changes its managers. The lists
// and dashboard are in task-lists.tsx. The Option A record page, with
// At a glance, card edit on Details and Notes, and no Priority or Checklist
// (both stay stored).

const names = (people: { name: string }[]) =>
  people.map((person) => person.name).join(", ") || "—";

function AssignmentHistory({ history }: { history: { data?: Awaited<ReturnType<typeof tasksApi.assignments>>; error?: string | null } }) {
  if (history.error) return <ErrorText message={history.error} />;
  if (!history.data) return <LoadingSkeleton />;
  // Newest first.
  const entries = [...history.data].sort((a, b) => b.at.localeCompare(a.at));
  if (!entries.length) return <p className="task-empty"><T id="tasks.task-detail.no-assignments-yet">Nobody has been assigned yet.</T></p>;
  return <ul className="task-history" aria-label="Assignment history">{entries.map((entry) => <li key={entry.id}>
    {entry.user.name} · {entry.action === "added" ? <T id="tasks.task-detail.assigned">Assigned</T> : <T id="tasks.task-detail.removed">Removed</T>}
    {entry.actor && <> · <T id="tasks.task-detail.history-by" values={{ name: entry.actor.name }}>{"by {name}"}</T></>} · {dateTimeLabel(entry.at)}
  </li>)}</ul>;
}

// A task status's bubble colour: the header's Status dropdown, the
// glance tile and Details use the same one.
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

// The header's Status dropdown, drawn as the status bubble.
function TaskStatusSelect({ status, disabled, onChange }: { status: TaskStatus; disabled: boolean; onChange: (status: TaskStatus) => void }) {
  return <Dropdown variant="pill" aria-label="Status" value={status} disabled={disabled} pill={taskStatusPillClass}
    options={taskStatuses.map((value) => ({ value, label: <LabelT id="labels.task-status" value={value}>{taskStatusLabels[value]}</LabelT>, text: taskStatusLabels[value] }))}
    onValueChange={(next) => { if (next !== status) onChange(next as TaskStatus); }} />;
}

// "in 5 days · 5:00 PM", "today · 5:00 PM", "2 days ago · 5:00 PM".
function dueSubline(dueAt: string): ReactNode {
  const { date, time } = utcToBusinessTime(new Date(dueAt));
  const days = daysBetween(businessToday(), date);
  const when = days === 0 ? <T id="tasks.task-detail.due-today">today</T>
    : days > 0 ? <Plural id="tasks.task-detail.due-in-days" count={days} one="in {count} day" other="in {count} days" />
      : <Plural id="tasks.task-detail.due-days-ago" count={-days} one="{count} day ago" other="{count} days ago" />;
  return <>{when} · {formatBusinessTime(time)}</>;
}

// The first manager, and "+ Jordan Ellis" or "+ 2 others" under it.
function managersGlance(people: { name: string }[]): { value: ReactNode; sub: ReactNode } {
  if (!people.length) return { value: "—", sub: null };
  const rest = people.slice(1);
  return {
    value: people[0].name,
    sub: rest.length === 1 ? `+ ${rest[0].name}`
      : rest.length > 1 ? <Plural id="tasks.task-detail.managers-others" count={rest.length} one="+ {count} other" other="+ {count} others" /> : null,
  };
}

type TaskDraft = {
  title: string;
  status: TaskStatus;
  dueDate: string;
  dueTime: string;
  assigneeIds: string[];
  managerIds: string[];
  eventId: string;
  notes: string;
};
const draftOf = (task: Task): TaskDraft => {
  const due = task.dueAt ? utcToBusinessTime(new Date(task.dueAt)) : null;
  return {
    title: task.title,
    status: task.status,
    dueDate: due?.date ?? "",
    dueTime: due?.time ?? "",
    assigneeIds: task.assignees.map((person) => person.id),
    managerIds: task.managers.map((person) => person.id),
    eventId: task.eventId ?? "",
    notes: task.notes,
  };
};
const dueAtOf = (draft: TaskDraft) =>
  draft.dueDate ? businessTimeToUtc(draft.dueDate, draft.dueTime || "17:00").toISOString() : null;
const sameIds = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
// Only what the card changed is sent, so a Notes save never touches the
// assignees and a Details save never touches the notes.
export function taskPatch(task: Task, draft: TaskDraft): TaskUpdate {
  const before = draftOf(task);
  const patch: TaskUpdate = {};
  if (draft.title.trim() !== before.title) patch.title = draft.title.trim();
  if (draft.status !== before.status) patch.status = draft.status;
  if (draft.dueDate !== before.dueDate || draft.dueTime !== before.dueTime) patch.dueAt = dueAtOf(draft);
  if (!sameIds(draft.assigneeIds, before.assigneeIds)) patch.assigneeIds = draft.assigneeIds;
  if (!sameIds(draft.managerIds, before.managerIds)) patch.managerIds = draft.managerIds;
  if (draft.eventId !== before.eventId) patch.eventId = draft.eventId || null;
  if (draft.notes !== before.notes) patch.notes = draft.notes;
  return patch;
}
const draftProblem = (draft: TaskDraft) =>
  !draft.title.trim() ? "Enter a title."
    : draft.dueDate && !isBusinessTime(draft.dueDate, draft.dueTime || "17:00") ? "That time doesn't exist on that date in New York. Pick another time."
      : null;

// A card's own Edit, or its Cancel and Save, for whoever may change it.
const cardActions = (allowed: boolean, edit: Parameters<typeof CardEditActions>[0]["edit"], card: string, onSave: () => void) =>
  allowed ? <CardEditActions edit={edit} card={card} onSave={onSave} /> : undefined;

// Details: its Edit (for whoever manages the task) turns only this
// card into a form with Status, Due, Assigned to, Managers and Event.
// Read, it leaves out what the header (Status) and At a glance already show,
// so each fact is on the page once.
function TaskDetailsCard({ task, edit, onSave }: {
  task: Task;
  edit: ReturnType<typeof useRecordEdit<Task, TaskDraft>>;
  onSave: () => void;
}) {
  const editing = edit.editingCard("details");
  const inGlance = useInGlance("tasks");
  const facts = [
    !inGlance("dueAt") && <div key="due"><dt className="field-label"><T id="tasks.task-detail.due">Due</T></dt>
      <dd className="field-value">{task.dueAt ? dateTimeLabel(task.dueAt) : "—"}</dd></div>,
    !inGlance("assignees") && <div key="assignees"><dt className="field-label"><T id="tasks.task-detail.assigned-to">Assigned to</T></dt>
      <dd className="field-value">{names(task.assignees)}</dd></div>,
    !inGlance("overseer") && <div key="managers"><dt className="field-label"><T id="tasks.task-detail.overseer">Managers</T></dt>
      <dd className="field-value">{names(task.managers)}</dd></div>,
    !inGlance("eventTitle") && <div key="event" className="info-item--wide"><dt className="field-label"><T id="tasks.task-detail.event">Event</T></dt>
      <dd className="field-value">{!task.eventId ? "—" : task.eventTitle
        ? <><RecordBubble kind="event" id={task.eventId}>{task.eventTitle}</RecordBubble>{task.eventDate && <> · {formatBusinessWeekdayDate(task.eventDate)}</>}</>
        : <T id="tasks.task-detail.another-event">Another event</T>}</dd></div>,
  ].filter(Boolean);
  return <Section title={<T id="tasks.task-detail.details">Details</T>} action={cardActions(task.canManage, edit, "details", onSave)}>
    {editing && edit.draft
      ? <TaskDetailsForm task={task} draft={edit.draft} set={edit.set} onSubmit={onSave} />
      : facts.length || task.description
        ? <dl className="info-grid task-detail-facts">
          {facts}
          {task.description && <p className="task-description info-item--wide">{task.description}</p>}
        </dl>
        : <p className="task-empty"><T id="tasks.task-detail.no-description">No description.</T></p>}
  </Section>;
}

function TaskDetailsForm({ task, draft, set, onSubmit }: {
  task: Task;
  draft: TaskDraft;
  set: <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => void;
  onSubmit: () => void;
}) {
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true });
  const upcoming = useUpcomingEvents();
  const people = (staff.data ?? []).filter(
    (member) => member.active || draft.assigneeIds.includes(member.id) || draft.managerIds.includes(member.id),
  );
  // The task's own event stays a choice even when it is past.
  const events = task.eventId && !upcoming.some((event) => event.id === task.eventId)
    ? [{ id: task.eventId, title: task.eventTitle ?? "Another event", date: task.eventDate }, ...upcoming]
    : upcoming;
  return <form className="card-edit-form task-details-form" aria-label="Edit details"
    onSubmit={(event: FormEvent) => { event.preventDefault(); onSubmit(); }}>
    <FormField label={<T id="tasks.task-detail.title">Title</T>}>
      <input aria-label="Task title" required maxLength={200} value={draft.title} onChange={(event) => set("title", event.target.value)} />
    </FormField>
    <FormField label={<T id="tasks.task-detail.status">Status</T>}>
      <Dropdown aria-label="Task status" value={draft.status} onChange={(event) => set("status", event.target.value as TaskStatus)}>
        {taskStatuses.map((status) => <option key={status} value={status}>{taskStatusLabels[status]}</option>)}
      </Dropdown>
    </FormField>
    <div className="task-due-fields">
      <FormField label={<T id="tasks.task-detail.due-date">Due date</T>}>
        <input type="date" aria-label="Due date" value={draft.dueDate} onChange={(event) => set("dueDate", event.target.value)} />
      </FormField>
      <FormField label={<T id="tasks.task-detail.due-time">Due time</T>}>
        <TimeInput aria-label="Due time" value={draft.dueTime} onChange={(event) => set("dueTime", event.target.value)} />
      </FormField>
    </div>
    <FormField label={<T id="tasks.reassign.assigned-to">Assigned to</T>} hint={<T id="tasks.reassign.pick-one-or-more-people">Pick one or more people.</T>}>
      <PeoplePicker staff={people} kind="assignees" value={draft.assigneeIds} onChange={(ids) => set("assigneeIds", ids)} />
    </FormField>
    <FormField label={<T id="tasks.reassign.overseer">Managers</T>}>
      <PeoplePicker staff={people} kind="managers" value={draft.managerIds} onChange={(ids) => set("managerIds", ids)} />
    </FormField>
    <FormField label={<T id="tasks.task-detail.event">Event</T>}>
      <Dropdown aria-label="Event" value={draft.eventId} onChange={(event) => set("eventId", event.target.value)}>
        <option value="">-</option>
        {events.map((event) => <option key={event.id} value={event.id}>
          {event.title}{event.date ? ` (${formatBusinessWeekdayDate(event.date)})` : ""}
        </option>)}
      </Dropdown>
    </FormField>
  </form>;
}

// More: the linked SOP, and Delete task for whoever manages it.
function TaskMoreMenu({ task, onDelete }: { task: Task; onDelete: () => void }) {
  const choices = [
    ...(task.sopId ? [{ value: "sop", label: <T id="tasks.task-detail.open-sop">Open SOP</T>, text: "Open SOP" }] : []),
    ...(task.canManage ? [{ value: "delete", label: <T id="tasks.task-detail.delete">Delete task</T>, text: "Delete task" }] : []),
  ];
  const navigate = useNavigate();
  if (!choices.length) return null;
  return <Dropdown aria-label="More" value="" summary={<T id="tasks.task-detail.more">More</T>} options={choices}
    onValueChange={(choice) => {
      if (choice === "sop" && task.sopId) navigate(`/sops/${task.sopId}`);
      if (choice === "delete") onDelete();
    }} />;
}

export function TaskDetail() {
  const writeACommentPlaceholder = useCopy("tasks.task-detail.write-a-comment.placeholder", "Write a comment");
  const deleteQuestion = useCopy("tasks.task-detail.delete-confirm", "Delete this task?");
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { actor } = usePermissions();
  const task = useResource(["tasks", id], () => tasksApi.get(id));
  const history = useResource(["tasks", id, "assignments"], () => tasksApi.assignments(id));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState("");
  const [archived, setArchived] = useState(false);
  const edit = useRecordEdit<Task, TaskDraft>({
    record: task.data,
    draftOf,
    save: async (record, draft) => {
      const patch = taskPatch(record, draft);
      return Object.keys(patch).length ? tasksApi.update(record.id, patch) : record;
    },
    load: (taskId) => tasksApi.get(taskId),
    onSaved: (next) => { task.replace(next); history.reload(); },
    what: "task",
  });
  if (task.error) return <ErrorText message={task.error} />;
  if (!task.data) return <LoadingSkeleton />;
  const data = task.data;
  // After Delete: Undo, or back to the Tasks subtab.
  if (archived) return <>
    <PageHeader pageKey="tasks.detail" title={data.title} />
    <section className="panel task-deleted">
      <p role="status"><T id="tasks.task-detail.deleted">Task deleted.</T></p>
      <div className="task-line-actions">
        <Button onClick={async () => { try { await tasksApi.setArchived(id, false); setArchived(false); task.reload(); } catch (cause) { setError((cause as Error).message); } }}>
          <T id="tasks.task-detail.undo">Undo</T></Button>
        <Button asChild variant="outline"><Link to="/tasks"><T id="tasks.task-detail.back-to-tasks">Back to Tasks</T></Link></Button>
      </div>
      <ErrorText message={error} />
    </section>
  </>;
  const act = async (change: () => Promise<Task>, after?: () => void) => {
    setBusy(true);
    setError("");
    try {
      task.replace(await change());
      after?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const addComment = (event: FormEvent) => {
    event.preventDefault();
    if (!comment.trim()) return;
    void act(() => tasksApi.addComment(id, comment.trim()), () => setComment(""));
  };
  // Delete task, from More: it asks first, then offers Undo.
  const remove = async () => {
    try { await tasksApi.setArchived(id, true); setArchived(true); } catch (cause) { setError((cause as Error).message); }
  };
  const save = () => void edit.submit(draftProblem);
  const mayWriteNotes = data.canManage || data.assignees.some((person) => person.id === actor?.userId);
  const managers = managersGlance(data.managers);
  const row = data as unknown as Record<string, unknown>;
  const notesEditing = edit.editingCard("notes");
  return (
    <>
      <TrailBackLink to="/tasks">
        <T id="tasks.task-detail.back">← Back</T>
      </TrailBackLink>
      <PageHeader pageKey="tasks.detail" title={data.title}>
        <LayoutItem id="tasks.detail.status" name="Status">
          {/* the new status shows at once; a failed save puts it back. */}
          <TaskStatusSelect status={data.status} disabled={busy}
            onChange={(status) => {
              setError("");
              optimistic({
                queries: { queryKey: ["tasks", id], exact: true },
                apply: (cached) => ({ ...(cached as Task), status }),
                save: () => tasksApi.update(id, { status }),
                commit: (_cached, next) => next,
                queue: `task:${id}`,
              }).catch((cause: unknown) => setError((cause as Error).message));
            }} />
        </LayoutItem>
        {/* Claim (Pick up / Drop, as on the task tables) next to Status. */}
        <LayoutItem id="tasks.detail.claim" name="Claim">
          <ClaimButton task={data} busy={busy} onDone={(next) => { task.replace(next); history.reload(); }}
            onGone={() => navigate("/tasks", { replace: true })} onError={setError} />
        </LayoutItem>
        <LayoutItem id="tasks.detail.more" name="More">
          <TaskMoreMenu task={data} onDelete={() => void confirmDialog({ title: deleteQuestion, confirmLabel: <T id="tasks.task-detail.delete-yes">Delete</T>, cancelLabel: <T id="tasks.task-detail.delete-cancel">Cancel</T>, tone: "danger" })
            .then((ok) => { if (ok) void remove(); })} />
        </LayoutItem>
      </PageHeader>
      <ErrorText message={error || edit.error} />
      <RecordPageLayout pageKey="tasks.detail">
      <PageGrid pageKey="tasks.detail" record={{ source: "tasks", id, row }}
        columns={{ above: ["at-a-glance"], columns: [["details", "notes", "comments"], ["assignments", "attachments"]], weights: [2, 1] }}>
      <Block id="at-a-glance" name="At a glance" h={4}>
        <AtAGlance source="tasks" row={row}
          labels={{ assignees: <T id="tasks.task-detail.assigned-to">Assigned to</T>, overseer: <T id="tasks.task-detail.overseer">Managers</T> }}
          values={{
            status: <TaskStatusPill status={data.status} />,
            dueAt: data.dueAt ? formatBusinessWeekdayDate(utcToBusinessTime(new Date(data.dueAt)).date) : "—",
            assignees: names(data.assignees),
            eventTitle: data.eventId && data.eventTitle ? <RecordBubble kind="event" id={data.eventId}>{data.eventTitle}</RecordBubble> : "—",
            overseer: managers.value,
          }}
          sublines={{
            status: <T id="tasks.task-detail.status-since" values={{ date: formatBusinessWeekdayDate(utcToBusinessTime(new Date(data.statusChangedAt)).date) }}>{"since {date}"}</T>,
            dueAt: data.dueAt ? dueSubline(data.dueAt) : null,
            assignees: data.position,
            eventTitle: data.eventDate ? formatBusinessWeekdayDate(data.eventDate) : null,
            overseer: managers.sub,
          }} />
      </Block>
      <Block id="details" name="Task details" h={10}>
        <TaskDetailsCard task={data} edit={edit} onSave={save} />
      </Block>
      <Block id="notes" name="Notes" h={8}>
        <Section title={<T id="tasks.task-detail.notes">Notes</T>}
          action={cardActions(mayWriteNotes, edit, "notes", save)}>
          {notesEditing && edit.draft
            ? <form className="card-edit-form" aria-label="Edit notes" onSubmit={(event) => { event.preventDefault(); save(); }}>
              <textarea aria-label="Task notes" rows={5} maxLength={5000} value={edit.draft.notes} onChange={(event) => edit.set("notes", event.target.value)} />
            </form>
            : data.notes ? <p className="task-notes">{data.notes}</p>
              : <p className="task-empty"><T id="tasks.task-detail.no-notes">No notes yet.</T></p>}
        </Section>
      </Block>
      <Block id="assignments" name="Assignment history" h={8}><Section title={<T id="tasks.task-detail.assignment-history">Assignment history</T>}>
        <AssignmentHistory history={history} />
      </Section></Block>
      <Block id="comments" name="Comments" h={10}>
      <Section title={<T id="tasks.task-detail.comments">Comments</T>}>
        <ul className="task-comments">
          {data.comments.map((entry) => (
            <li key={entry.id}>
              <strong>{entry.author?.name ?? <T id="tasks.task-detail.system">System</T>}</strong>
              <small>{dateTimeLabel(entry.createdAt)}</small>
              <p>{entry.body}</p>
            </li>
          ))}
        </ul>
        <form className="task-inline-form" onSubmit={addComment}>
          <textarea
            aria-label="New comment"
            placeholder={writeACommentPlaceholder} data-copy-id="tasks.task-detail.write-a-comment.placeholder"
            rows={2}
            maxLength={5000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={busy || !comment.trim()}>
            <T id="tasks.task-detail.comment">Comment</T>
          </Button>
        </form>
      </Section>
      </Block>
      <Block id="attachments" name="Task attachments" h={8}><Attachments recordType="task" recordId={id} /></Block>
      </PageGrid>
      </RecordPageLayout>
    </>
  );
}

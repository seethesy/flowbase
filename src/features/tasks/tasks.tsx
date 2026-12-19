import { FileText, StickyNote, Users } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TrailBackLink } from "../../app/navigation-trail";
import { Dropdown } from "../../components/ui/Dropdown";
import { PeoplePicker } from "../../components/ui/people-picker";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  dueOf,
  taskStatuses,
  taskStatusLabels,
  taskTypeLabels,
  taskTypes,
  type Task,
  type TaskStatus,
  type TaskType,
  type TaskUpdate,
} from "../../../shared/tasks";
import { businessToday, formatBusinessDate, formatBusinessTime, formatBusinessWeekdayDate, isBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { daysBetween } from "../../../shared/sub-rentals";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { optimistic } from "../../app/optimistic";
import { RecordPlaceholder, Button, LoadingSkeleton, PageHeader, Section, ErrorText, RecordBubble, EmptyState } from "../../components/shared";
import { InfoItem } from "../../components/shared/record-edit";
import { EditingMark, PageEditActions, RecordTitleInput, usePageEdit, type EditCheck } from "../../components/shared/page-edit";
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
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { RecordHeaderActions } from "../../components/shared/record-header";
import "./tasks.css";
import { T, useCopy, LabelT, Plural } from "../../app/copy";

// One task: where a task notification leads. Anyone who can
// see the task changes its status, claims it and comments. Whoever manages it
// edits its details, reassigns it and changes its managers. The lists
// and dashboard are in task-lists.tsx. The Option A record page, with
// At a glance and no Priority or Checklist (both stay stored). One
// Edit in the header for Details and Notes together.

const names = (people: { name: string }[]) =>
  people.map((person) => person.name).join(", ") || "—";

function AssignmentHistory({ history }: { history: { data?: Awaited<ReturnType<typeof tasksApi.assignments>>; error?: string | null } }) {
  if (history.error) return <ErrorText message={history.error} />;
  if (!history.data) return <LoadingSkeleton />;
  // Newest first.
  const entries = [...history.data].sort((a, b) => b.at.localeCompare(a.at));
  if (!entries.length) return <EmptyState compact icon={Users} title={<T id="tasks.task-detail.no-assignments-yet">Nobody has been assigned yet.</T>} />;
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

// "in 5 days · 5:00 PM", "today · 5:00 PM", "2 days ago · 5:00 PM"; a
// due with no time ends at the day ("in 5 days").
function dueSubline(dueAt: string, hasTime: boolean): ReactNode {
  const { date, time } = utcToBusinessTime(new Date(dueAt));
  const days = daysBetween(businessToday(), date);
  const when = days === 0 ? <T id="tasks.task-detail.due-today">today</T>
    : days > 0 ? <Plural id="tasks.task-detail.due-in-days" count={days} one="in {count} day" other="in {count} days" />
      : <Plural id="tasks.task-detail.due-days-ago" count={-days} one="{count} day ago" other="{count} days ago" />;
  return hasTime ? <>{when} · {formatBusinessTime(time)}</> : when;
}
// The due as the Details card says it: date and time, or the date alone.
const dueLabel = (task: Pick<Task, "dueAt" | "dueHasTime">) =>
  !task.dueAt ? "—" : task.dueHasTime ? dateTimeLabel(task.dueAt) : formatBusinessDate(utcToBusinessTime(new Date(task.dueAt)).date);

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

// The task page's Edit: Details and Notes in one draft. The status
// isn't in it: the header's Status dropdown changes it at any time.
export type TaskDraft = {
  title: string;
  type: TaskType;
  dueDate: string;
  dueTime: string;
  assigneeIds: string[];
  managerIds: string[];
  eventId: string;
  description: string;
  notes: string;
};
export const taskDraftOf = (task: Task): TaskDraft => {
  const due = task.dueAt ? utcToBusinessTime(new Date(task.dueAt)) : null;
  return {
    title: task.title,
    type: task.type,
    dueDate: due?.date ?? "",
    // Empty for a due with no time.
    dueTime: task.dueHasTime ? due?.time ?? "" : "",
    assigneeIds: task.assignees.map((person) => person.id),
    managerIds: task.managers.map((person) => person.id),
    eventId: task.eventId ?? "",
    description: task.description,
    notes: task.notes,
  };
};
// An empty time saves a date-only due (the end of that day).
const dueAtOf = (draft: TaskDraft): Pick<TaskUpdate, "dueAt" | "dueHasTime"> =>
  draft.dueDate ? dueOf(draft.dueDate, draft.dueTime) : { dueAt: null };
const sameIds = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
// Only what changed is sent: an assignee's save carries only the notes (the
// rest needs whoever manages the task), and a status changed in the header
// meanwhile is left alone.
export function taskPatch(task: Task, draft: TaskDraft): TaskUpdate {
  const before = taskDraftOf(task);
  const patch: TaskUpdate = {};
  if (draft.title.trim() !== before.title) patch.title = draft.title.trim();
  if (draft.type !== before.type) patch.type = draft.type;
  if (draft.dueDate !== before.dueDate || draft.dueTime !== before.dueTime) Object.assign(patch, dueAtOf(draft));
  if (!sameIds(draft.assigneeIds, before.assigneeIds)) patch.assigneeIds = draft.assigneeIds;
  if (!sameIds(draft.managerIds, before.managerIds)) patch.managerIds = draft.managerIds;
  if (draft.eventId !== before.eventId) patch.eventId = draft.eventId || null;
  if (draft.description !== before.description) patch.description = draft.description;
  if (draft.notes !== before.notes) patch.notes = draft.notes;
  return patch;
}
// What Save changes checks, in reading order: the title, then Details.
export const taskChecks: EditCheck<TaskDraft>[] = [
  (draft) => !draft.title.trim() && { field: "title", message: "Enter a title." },
  (draft) => Boolean(draft.dueDate) && Boolean(draft.dueTime) && !isBusinessTime(draft.dueDate, draft.dueTime) &&
    { field: "dueAt", message: "Details › Due: that time doesn't exist on that date in New York. Pick another time." },
];

type TaskInputs = Partial<Record<string, ReactNode | null>>;

// Details: read, it leaves out what the header (Status) and At a
// glance already show, so each fact is on the page once. In the
// page's Edit every stored field is its input in place, for
// whoever manages the task; for an assignee it stays as it reads.
function TaskDetailsCard({ task, inputs }: { task: Task; inputs: TaskInputs | null }) {
  const inGlance = useInGlance("tasks");
  const input = (field: string) => (inputs && field in inputs ? (inputs[field] ?? undefined) : undefined);
  const eventValue = !task.eventId ? "—" : task.eventTitle
    ? <><RecordBubble kind="event" id={task.eventId}>{task.eventTitle}</RecordBubble>{task.eventDate && <> · {formatBusinessWeekdayDate(task.eventDate)}</>}</>
    : <T id="tasks.task-detail.another-event">Another event</T>;
  const typeLabel = <LabelT id="labels.task-type" value={task.type}>{taskTypeLabels[task.type]}</LabelT>;
  const title = <T id="tasks.task-detail.details">Details</T>;
  if (inputs)
    return <Section title={title}>
      <div className="info-grid">
        <InfoItem label={<T id="tasks.task-detail.type">Type</T>} editing input={input("type")}>{typeLabel}</InfoItem>
        <InfoItem label={<T id="tasks.task-detail.due">Due</T>} editing input={input("dueAt")}>{dueLabel(task)}</InfoItem>
        <InfoItem wide label={<T id="tasks.task-detail.assigned-to">Assignee</T>} editing input={input("assignees")}>{names(task.assignees)}</InfoItem>
        <InfoItem wide label={<T id="tasks.task-detail.overseer">Manager</T>} editing input={input("overseer")}>{names(task.managers)}</InfoItem>
        <InfoItem wide label={<T id="tasks.task-detail.event">Event</T>} editing input={input("eventTitle")}>{eventValue}</InfoItem>
        <InfoItem wide label={<T id="tasks.task-detail.description">Description</T>} editing input={input("description")}>{task.description || "—"}</InfoItem>
      </div>
    </Section>;
  const facts = [
    !inGlance("type") && task.type !== "none" && <div key="type"><dt className="field-label"><T id="tasks.task-detail.type">Type</T></dt>
      <dd className="field-value">{typeLabel}</dd></div>,
    !inGlance("dueAt") && <div key="due"><dt className="field-label"><T id="tasks.task-detail.due">Due</T></dt>
      <dd className="field-value">{dueLabel(task)}</dd></div>,
    !inGlance("assignees") && <div key="assignees"><dt className="field-label"><T id="tasks.task-detail.assigned-to">Assignee</T></dt>
      <dd className="field-value">{names(task.assignees)}</dd></div>,
    !inGlance("overseer") && <div key="managers"><dt className="field-label"><T id="tasks.task-detail.overseer">Manager</T></dt>
      <dd className="field-value">{names(task.managers)}</dd></div>,
    !inGlance("eventTitle") && <div key="event" className="info-item--wide"><dt className="field-label"><T id="tasks.task-detail.event">Event</T></dt>
      <dd className="field-value">{eventValue}</dd></div>,
  ].filter(Boolean);
  return <Section title={title}>
    {facts.length || task.description
      ? <dl className="info-grid task-detail-facts">
        {facts}
        {task.description && <p className="task-description info-item--wide">{task.description}</p>}
      </dl>
      : <EmptyState compact icon={FileText} title={<T id="tasks.task-detail.no-description">No description.</T>} />}
  </Section>;
}

// The page's code-default columns, for its grid and its placeholder.
const taskColumns = { above: ["at-a-glance"], columns: [["details", "notes", "comments"], ["assignments", "attachments"]], weights: [2, 1] };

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
  // Whoever manages the task edits Details and Notes; an assignee edits Notes.
  const managing = Boolean(task.data?.canManage);
  const assigned = Boolean(task.data?.assignees.some((person) => person.id === actor?.userId));
  // One Edit for the page: Details and Notes in one draft, saved
  // through the task's own update.
  const edit = usePageEdit<Task, TaskDraft>({
    record: task.data,
    canEdit: managing || assigned,
    draftOf: taskDraftOf,
    checks: taskChecks,
    save: async (record, draft) => {
      const patch = taskPatch(record, draft);
      return Object.keys(patch).length ? tasksApi.update(record.id, patch) : record;
    },
    load: (taskId) => tasksApi.get(taskId),
    onSaved: (next) => { task.replace(next); history.reload(); },
    what: "task",
  });
  const choosing = edit.editing && managing;
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true, enabled: choosing });
  const upcoming = useUpcomingEvents(choosing);
  if (task.error) return <ErrorText message={task.error} />;
  if (!task.data) return <RecordPlaceholder pageKey="tasks.detail" columns={taskColumns} />;
  const data = task.data;
  // After Delete: Undo, or back to the Tasks subtab.
  if (archived) return <>
    <PageHeader pageKey="tasks.detail" title={data.title} />
    <section className="panel task-deleted">
      <p role="status"><T id="tasks.task-detail.deleted">Task deleted.</T></p>
      <div className="task-line-actions">
        <Button data-usage="undo" onClick={async () => { try { await tasksApi.setArchived(id, false); setArchived(false); task.reload(); } catch (cause) { setError((cause as Error).message); } }}>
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
  const { draft, set } = edit;
  // Details' inputs, for whoever manages the task. Inactive people already on
  // the task stay choices; so does the task's own event when it is past.
  const people = (staff.data ?? []).filter(
    (member) => member.active || draft?.assigneeIds.includes(member.id) || draft?.managerIds.includes(member.id),
  );
  const events = data.eventId && !upcoming.some((event) => event.id === data.eventId)
    ? [{ id: data.eventId, title: data.eventTitle ?? "Another event", date: data.eventDate }, ...upcoming]
    : upcoming;
  const inputs: TaskInputs | null = draft && managing
    ? {
        title: null,
        status: null,
        type: (
          <Dropdown aria-label="Type" variant="field" value={draft.type}
            options={taskTypes.map((value) => ({ value, label: <LabelT id="labels.task-type" value={value}>{taskTypeLabels[value]}</LabelT>, text: taskTypeLabels[value] }))}
            onValueChange={(next) => set("type", next as TaskType)} />
        ),
        dueAt: (
          <span className="info-item-inputs" {...edit.field("dueAt")}>
            <input type="date" aria-label="Due date" value={draft.dueDate} onChange={(event) => set("dueDate", event.target.value)} />
            <TimeInput aria-label="Due time" value={draft.dueTime} onChange={(event) => set("dueTime", event.target.value)} />
          </span>
        ),
        assignees: <PeoplePicker label="Assignee" staff={people} kind="assignees" value={draft.assigneeIds} onChange={(ids) => set("assigneeIds", ids)} />,
        overseer: <PeoplePicker label="Manager" staff={people} kind="managers" value={draft.managerIds} onChange={(ids) => set("managerIds", ids)} />,
        eventTitle: (
          <Dropdown aria-label="Event" variant="field" value={draft.eventId} onValueChange={(next) => set("eventId", next)}
            options={[{ value: "", label: "-" }, ...events.map((event) => ({
              value: event.id,
              label: `${event.title}${event.date ? ` (${formatBusinessWeekdayDate(event.date)})` : ""}`,
            }))]} />
        ),
        description: (
          <textarea aria-label="Description" rows={3} maxLength={5000} value={draft.description}
            onChange={(event) => set("description", event.target.value)} {...edit.field("description")} />
        ),
      }
    : null;
  // Every field box on the page (Details, and any "This record" card) edits
  // the same draft.
  const editor = draft ? recordFieldEditor({ source: "tasks", inputs: inputs ?? {} }) : null;
  const managers = managersGlance(data.managers);
  const row = data as unknown as Record<string, unknown>;
  return (
    <>
      <TrailBackLink to="/tasks">
        <T id="tasks.task-detail.back">← Back</T>
      </TrailBackLink>
      {/* The record header rule: the status beside the title, Pick up as the
          main action, Edit (Cancel and Save changes while editing), and More
          (the linked SOP, then Delete task last). */}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
      <PageHeader pageKey="tasks.detail" eyebrowAside={<EditingMark edit={edit} />}
        title={draft && managing
          ? <RecordTitleInput label="Task title" value={draft.title} onChange={(title) => set("title", title)} {...edit.field("title", true)} />
          : data.title}
        titleAside={
        // The new status shows at once; a failed save puts it back.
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
      }>
        <RecordHeaderActions
          // Claim: Pick up, or Drop once it is yours, as on the task tables.
          main={<LayoutItem id="tasks.detail.claim" name="Claim">
            <ClaimButton task={data} busy={busy} onDone={(next) => { task.replace(next); history.reload(); }}
              onGone={() => navigate("/tasks", { replace: true })} onError={setError} />
          </LayoutItem>}
          edit={edit.canEdit && <LayoutItem id="tasks.detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
          more={[
            data.sopId && { id: "sop", kind: "navigate", text: "Open SOP", label: <T id="tasks.task-detail.open-sop">Open SOP</T>,
              onSelect: () => navigate(`/sops/${data.sopId}`) },
            // It asks first, then offers Undo.
            data.canManage && { id: "delete", kind: "destructive", text: "Delete task", label: <T id="tasks.task-detail.delete">Delete task</T>,
              onSelect: () => void confirmDialog({ title: deleteQuestion, confirmLabel: <T id="tasks.task-detail.delete-yes">Delete</T>, cancelLabel: <T id="tasks.task-detail.delete-cancel">Cancel</T>, tone: "danger" })
                .then((ok) => { if (ok) void remove(); }) },
          ]}
        />
      </PageHeader>
      </div>
      <ErrorText message={error || edit.error} />
      <RecordPageLayout pageKey="tasks.detail">
      <RecordEditing source="tasks" editor={editor}>
      <PageGrid pageKey="tasks.detail" record={{ source: "tasks", id, row }}
        columns={taskColumns}>
      <Block id="at-a-glance" name="At a glance" h={4}>
        <AtAGlance source="tasks" row={row}
          labels={{ assignees: <T id="tasks.task-detail.assigned-to">Assignee</T>, overseer: <T id="tasks.task-detail.overseer">Manager</T> }}
          values={{
            status: <TaskStatusPill status={data.status} />,
            dueAt: data.dueAt ? formatBusinessWeekdayDate(utcToBusinessTime(new Date(data.dueAt)).date) : "—",
            assignees: names(data.assignees),
            eventTitle: data.eventId && data.eventTitle ? <RecordBubble kind="event" id={data.eventId}>{data.eventTitle}</RecordBubble> : "—",
            overseer: managers.value,
          }}
          sublines={{
            status: <T id="tasks.task-detail.status-since" values={{ date: formatBusinessWeekdayDate(utcToBusinessTime(new Date(data.statusChangedAt)).date) }}>{"since {date}"}</T>,
            dueAt: data.dueAt ? dueSubline(data.dueAt, data.dueHasTime) : null,
            assignees: data.position,
            eventTitle: data.eventDate ? formatBusinessWeekdayDate(data.eventDate) : null,
            overseer: managers.sub,
          }} />
      </Block>
      <Block id="details" name="Task details" h={10}>
        <TaskDetailsCard task={data} inputs={inputs} />
      </Block>
      <Block id="notes" name="Notes" h={8}>
        <Section title={<T id="tasks.task-detail.notes">Notes</T>}>
          {draft
            ? <textarea className="task-notes-input" aria-label="Task notes" rows={5} maxLength={5000} value={draft.notes}
              onChange={(event) => set("notes", event.target.value)} {...edit.field("notes")} />
            : data.notes ? <p className="task-notes">{data.notes}</p>
              : <EmptyState compact icon={StickyNote} title={<T id="tasks.task-detail.no-notes">No notes yet.</T>} />}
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
      </RecordEditing>
      </RecordPageLayout>
    </>
  );
}

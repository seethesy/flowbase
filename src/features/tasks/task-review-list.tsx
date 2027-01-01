import { useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { FileText, Link2, Pencil, Plus, X } from "lucide-react";
import { taskManagerRoles } from "../../../shared/access";
import { taskStatusLabels, type TaskCreateManyResult, type TaskStatus } from "../../../shared/tasks";
import { isBusinessTime } from "../../../shared/time";
import { LabelT, Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { useUnsavedEdits } from "../../app/unsavedEdits";
import { usePickerRows } from "../../app/picker-search";
import { AppDialog as Dialog, Button, ErrorText, RecordBubble, confirmDialog, markCreated, showToast } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { peopleOptions } from "../../components/ui/people-picker";
import { leadsApi } from "../../services/leads";
import { tasksApi } from "../../services/tasks";
import { useEventSearch } from "../events/event-search";
import { chipSummary, DueChip, PeopleChip } from "./task-chips";
import { useActiveStaff } from "./task-people";
import { createTasksTogether } from "./task-writes";
import {
  createLimit,
  errorsByKey,
  hasTitle,
  hasWork,
  isEntryRow,
  ownsAssignees,
  ownsDue,
  pasteTasks,
  removeRow,
  requestIdOf,
  rowAssignees,
  rowDue,
  rowFlags,
  tickedRows,
  toManyRows,
  typeTitle,
  untickOpen,
  withTrailingBlank,
  type ReviewRecord,
  type ReviewRow,
  type RowFlag,
  type SharedValues,
} from "./review-rows";
import "./task-review-list.css";

// The task review list: rows of tasks under a For All Rows strip (Record, Due,
// Assignee, Manager), with one Create button for the ticked rows, sent as one
// create-many request. New task's Add Many holds it beside Add One
// (task-form.tsx); Generate tasks and Taskify open it as a dialog of its own
// (TaskReviewDialog).
//
// Each row is two lines: a tick box, the task's name and ✕, then its Due,
// Assignee and Notes chips. The last row is always blank: typing in it makes a
// task (ticked), Enter goes on to the next row, and a pasted list makes a row
// per task, split as Taskify splits text. A row given its own Due or Assignee
// keeps it when the strip changes; the others follow the strip (review-rows.ts).
//
// - mode "generate": the rows are template suggestions, grouped by template,
//   all unticked, and Due and Assignee can come "From template".
// - mode "entry": names typed twice or already open on the record are flagged.
//   Rows given in `rows` keep their own ticked state (Taskify: unticked).

export type TaskReviewGroup = { key: string; name: string };
export type AlreadyOnTask = { taskId: string; title: string; status: TaskStatus; archived?: boolean; group?: string };

type ReviewMode = "generate" | "entry";
type ReviewListProps = {
  // The record is fixed (Generate tasks: the event).
  fixedRecord?: boolean;
  // The groups the rows' `group` names, in order (Generate tasks: templates).
  groups?: TaskReviewGroup[];
  // Template tasks the record already has, listed greyed and never ticked.
  alreadyOn?: AlreadyOnTask[];
  // A line above the list (Taskify: how many rows were left out).
  lead?: ReactNode;
  // A line under the list, e.g. where the rows came from.
  note?: ReactNode;
  // Shown when there are no rows to tick.
  empty?: ReactNode;
};
export type TaskReviewDialogProps = ReviewListProps & {
  mode: ReviewMode;
  title: ReactNode;
  rows: ReviewRow[];
  shared: SharedValues;
  onClose: () => void;
  onCreated?: (result: TaskCreateManyResult) => void;
  // Closes the list from outside it, as Cancel does; false when it stays open.
  closer?: Ref<() => Promise<boolean>>;
};

export type TaskReview = ReturnType<typeof useTaskReview>;

// The list's state and its Create, for the dialog that holds it. `active`:
// the list is on screen (New task keeps it while Add One shows).
export function useTaskReview({ mode, rows: given, shared: first, active = true }: { mode: ReviewMode; rows: ReviewRow[]; shared: SharedValues; active?: boolean }) {
  const { actor, can } = usePermissions();
  const entry = mode === "entry";
  const [initial] = useState(() => withTrailingBlank(given));
  const [rows, setRows] = useState<ReviewRow[]>(initial);
  const [shared, setShared] = useState<SharedValues>(() => {
    // Manager: you when you may manage tasks; otherwise the server's defaults.
    const mayManage = actor ? (taskManagerRoles as readonly string[]).includes(actor.role) : false;
    return { ...first, managerIds: first.managerIds ?? (entry && mayManage && actor ? [actor.userId] : null) };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [rowErrors, setRowErrors] = useState<Map<string, string>>(new Map());
  const [leftOut, setLeftOut] = useState(0);
  const pressed = useRef(false);
  // One id per list: a press repeated after a lost answer returns the first.
  const requestId = useRef(requestIdOf());
  const work = hasWork(rows, initial);
  useUnsavedEdits(work);

  // Open tasks already on the record, for "Already on this event".
  const record = shared.record;
  const open = useResource(["tasks", "review-open", record?.kind ?? "", record?.id ?? ""],
    async () => (await tasksApi.list(record!.kind === "event" ? { eventId: record!.id } : { leadId: record!.id })).rows,
    { enabled: active && entry && Boolean(record) });
  const openTitles = useMemo(() => (entry && record ? (open.data ?? []).filter((task) => task.status !== "done").map((task) => task.title) : []),
    [entry, record, open.data]);
  useEffect(() => { setRows((now) => untickOpen(now, openTitles)); }, [openTitles]);

  const ticked = tickedRows(rows);
  return {
    mode, rows, shared, ticked, work, saving, error, rowErrors, leftOut,
    delegates: can("tasks.delegate"),
    actorId: actor?.userId ?? "",
    flags: entry ? rowFlags(rows, openTitles) : new Map<string, RowFlag>(),
    canCreate: ticked.length > 0 && ticked.length <= createLimit,
    share: (change: Partial<SharedValues>) => setShared((now) => ({ ...now, ...change })),
    update: (key: string, change: Partial<ReviewRow>) => {
      setRows((now) => now.map((row) => (row.key === key ? { ...row, ...change } : row)));
      setRowErrors((now) => { if (!now.has(key)) return now; const left = new Map(now); left.delete(key); return left; });
    },
    type: (key: string, title: string) => setRows((now) => typeTitle(now, key, title, openTitles)),
    remove: (key: string) => setRows((now) => removeRow(now, key)),
    // Whether the text was a list and became rows; one line is pasted as typed.
    paste: (key: string, text: string) => {
      if (!/\r?\n/.test(text.trim())) return false;
      const pasted = pasteTasks(rows, key, text, openTitles);
      if (pasted.rows === rows) return false;
      setRows(pasted.rows);
      setLeftOut(pasted.leftOut);
      return true;
    },
    // Creates the ticked rows; null when nothing was created (the list says why).
    create: async (): Promise<TaskCreateManyResult | null> => {
      if (pressed.current || !ticked.length) return null;
      const bad = ticked.find((row) => { const due = rowDue(row, shared); return due?.time && !isBusinessTime(due.date, due.time); });
      if (bad) {
        setRowErrors(new Map([[bad.key, "That time doesn't exist on that date in New York. Pick another time."]]));
        return null;
      }
      pressed.current = true;
      setSaving(true);
      setError("");
      const answer = await createTasksTogether(requestId.current, toManyRows(rows, shared));
      pressed.current = false;
      setSaving(false);
      if (!answer.ok) {
        setError(answer.message);
        setRowErrors(errorsByKey(rows, answer.rows));
        return null;
      }
      for (const task of answer.result.created) markCreated(task.id);
      const skipped = answer.result.skipped.length;
      showToast({
        check: true,
        lead: <Plural id="tasks.review-list.created" count={answer.result.created.length} one="{count} task created" other="{count} tasks created" />,
        text: skipped ? <Plural id="tasks.review-list.skipped" count={skipped} one="{count} was already on this event." other="{count} were already on this event." /> : undefined,
      });
      return answer.result;
    },
    // Whether the list may close: true at once with nothing to lose.
    mayDiscard: async () => !work || confirmDialog({
      title: <T id="tasks.review-list.discard-title">Discard these tasks?</T>,
      body: <T id="tasks.review-list.discard-body">The ticked and changed rows are not created.</T>,
      confirmLabel: <T id="tasks.review-list.discard">Discard</T>,
      cancelLabel: <T id="tasks.review-list.keep-editing">Keep Editing</T>,
      tone: "danger",
    }),
  };
}

// The footer's words: how many rows are ticked, and the Create button's.
export function ReviewCount({ review }: { review: TaskReview }) {
  return <span className="task-review__count" aria-live="polite">
    {review.mode === "entry"
      ? <T id="tasks.review-list.ticked" values={{ count: review.ticked.length }}>{"{count} ticked"}</T>
      : <T id="tasks.review-list.ticked-of" values={{ count: review.ticked.length, total: review.rows.filter(hasTitle).length }}>{"{count} of {total} ticked"}</T>}
  </span>;
}
export function ReviewCreateLabel({ review }: { review: TaskReview }) {
  return review.saving
    ? <T id="tasks.review-list.creating">Creating…</T>
    : <Plural id="tasks.review-list.create" count={review.ticked.length} one="Create {count} Task" other="Create {count} Tasks" />;
}

export function TaskReviewDialog({ mode, title, rows, shared, onClose, onCreated, closer, ...list }: TaskReviewDialogProps) {
  const review = useTaskReview({ mode, rows, shared });
  const close = async () => {
    if (review.saving || !(await review.mayDiscard())) return false;
    onClose();
    return true;
  };
  useImperativeHandle(closer, () => close);
  const create = async () => {
    const result = await review.create();
    if (!result) return;
    onCreated?.(result);
    onClose();
  };
  return (
    <Dialog open size="lg" className="task-review" title={title} onClose={() => void close()}
      actions={<>
        <ReviewCount review={review} />
        <Button variant="outline" onClick={() => void close()} disabled={review.saving}><T id="tasks.review-list.cancel">Cancel</T></Button>
        <Button onClick={() => void create()} disabled={review.saving || !review.canCreate} aria-busy={review.saving || undefined}>
          <ReviewCreateLabel review={review} />
        </Button>
      </>}>
      <ErrorText message={review.error} />
      <TaskReviewList review={review} {...list} />
    </Dialog>
  );
}

// The strip and the rows.
export function TaskReviewList({ review, fixedRecord = false, groups = [], alreadyOn = [], lead, note, empty }: ReviewListProps & { review: TaskReview }) {
  const staff = useActiveStaff();
  const { rows, ticked } = review;
  const rowView = (row: ReviewRow) => <ReviewRowView key={row.key} row={row} review={review} staff={staff} blank={isEntryRow(rows, row)} />;
  const grouped = groups.map((group) => ({ group, rows: rows.filter((row) => row.group === group.key) }))
    .filter((entryGroup) => entryGroup.rows.length);
  const loose = rows.filter((row) => !row.group || !groups.some((group) => group.key === row.group));
  // Enter in a box never submits the form around the list (New task).
  const keepEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
  };
  return (
    <div className="task-review-list" onKeyDown={keepEnter}>
      <SharedStrip review={review} staff={staff} fixedRecord={fixedRecord} />
      {ticked.length > createLimit && <p role="alert" className="error-message">
        <T id="tasks.review-list.too-many" values={{ count: createLimit }}>{"Create at most {count} tasks at once."}</T>
      </p>}
      {lead && <p className="task-review__lead" role="status">{lead}</p>}
      {review.leftOut > 0 && <p className="task-review__lead" role="status">
        <Plural id="tasks.review-list.left-out" count={review.leftOut} values={{ limit: createLimit }}
          one="{count} more task was left out: at most {limit} are made at once." other="{count} more tasks were left out: at most {limit} are made at once." />
      </p>}
      {!rows.some(hasTitle) && empty && <p className="task-review__empty">{empty}</p>}
      <div className="task-review__list">
        {grouped.map(({ group, rows: inGroup }) => (
          <section key={group.key} className="task-review__group" aria-label={group.name}>
            <h3 className="task-review__group-head">{group.name}
              <small><T id="tasks.review-list.suggested" values={{ count: inGroup.length }}>{"{count} suggested"}</T></small></h3>
            <ul className="task-review__rows">{inGroup.map(rowView)}</ul>
          </section>
        ))}
        <ul className="task-review__rows">{loose.map(rowView)}</ul>
      </div>
      {alreadyOn.length > 0 && (
        <section className="task-review__already" aria-label="Already on This Event">
          <h3 className="task-review__group-head"><T id="tasks.review-list.already-on">Already on This Event · Not Offered Again</T></h3>
          <ul className="task-review__rows">
            {alreadyOn.map((task) => (
              <li key={task.taskId} className="task-review__done-row">
                <RoundCheck checked={false} disabled aria-label={task.title} />
                <strong>{task.title}</strong>
                <span>
                  {task.archived ? <T id="tasks.review-list.removed">Removed</T>
                    : <LabelT id="labels.task-status" value={task.status}>{taskStatusLabels[task.status]}</LabelT>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {note && <p className="task-review__note">{note}</p>}
    </div>
  );
}

type Person = ReturnType<typeof useActiveStaff>[number];
// Someone who can't delegate picks only themself.
const pickable = (staff: Person[], who: "assignees" | "managers", { delegates, actorId }: TaskReview) =>
  (delegates ? peopleOptions(staff, who) : staff.filter((member) => member.id === actorId))
    .map((person) => ({ value: person.id, label: person.name, text: person.name }));

// The For All Rows strip.
function SharedStrip({ review, staff, fixedRecord }: { review: TaskReview; staff: Person[]; fixedRecord: boolean }) {
  const { shared, share } = review;
  const label = useCopy("tasks.review-list.for-all-rows", "For All Rows");
  const dueLabel = useCopy("tasks.review-list.due", "Due");
  const assigneeLabel = useCopy("tasks.review-list.assignee", "Assignee");
  const managerLabel = useCopy("tasks.review-list.manager", "Manager");
  const templates = review.mode === "generate";
  return (
    <section className="task-review__shared" aria-label={label}>
      <span className="task-review__shared-label"><T id="tasks.review-list.for-all-rows">For All Rows</T></span>
      <RecordChip value={shared.record} fixed={fixedRecord} onChange={(record) => share({ record })} />
      <DueChip label={dueLabel} value={shared.due} fromTemplate={templates} onChange={(due) => share({ due })} />
      <PeopleChip label={assigneeLabel} name={<T id="tasks.review-list.assignee">Assignee</T>} value={shared.assigneeIds} staff={staff}
        options={pickable(staff, "assignees", review)} fromTemplate={templates} onChange={(assigneeIds) => share({ assigneeIds })} />
      <PeopleChip label={managerLabel} name={<T id="tasks.review-list.manager">Manager</T>} value={shared.managerIds ?? []} staff={staff}
        options={pickable(staff, "managers", review)} disabled={!review.delegates}
        empty={<T id="tasks.review-list.default-managers">Default managers</T>}
        onChange={(ids) => share({ managerIds: ids !== "template" && ids.length ? ids : null })} />
    </section>
  );
}

// An event or a lead, found as the tables find them; `fixed` only names it. The
// chosen one takes its name from its option, so nothing else belongs there.
function RecordChip({ value, fixed, onChange }: { value: ReviewRecord | null; fixed: boolean; onChange: (record: ReviewRecord | null) => void }) {
  const label = useCopy("tasks.review-list.record", "Record");
  const noneText = useCopy("tasks.review-list.no-record", "No record");
  const eventsGroup = useCopy("tasks.review-list.events", "Events");
  const leadsGroup = useCopy("tasks.review-list.leads", "Leads");
  const events = useEventSearch(!fixed);
  const leads = usePickerRows("leads", events.text, (search) => leadsApi.list({ search }), !fixed);
  const records = (eventRows: typeof events.first, leadRows: typeof leads.first) => [
    ...eventRows.map((event) => ({ value: `event:${event.id}`, label: event.title, text: event.title, group: eventsGroup })),
    ...leadRows.map((lead) => {
      const name = lead.eventName?.trim() || lead.name;
      return { value: `lead:${lead.id}`, label: name, text: name, group: leadsGroup };
    }),
  ];
  const first = records(events.first, leads.first);
  // The events lead, so the list waits for them; the leads follow once found.
  const found = events.found && records(events.found, leads.found ?? []);
  const options = [
    { value: "", label: noneText, text: noneText },
    ...(value && !first.some((each) => each.value === `${value.kind}:${value.id}`)
      ? [{ value: `${value.kind}:${value.id}`, label: value.title, text: value.title }] : []),
    ...first,
  ];
  const summary = chipSummary(<Link2 size={14} aria-hidden="true" />, <T id="tasks.review-list.record">Record</T>,
    value ? <RecordBubble kind={value.kind} id={value.id} oneLine>{value.title || "…"}</RecordBubble> : "-");
  return (
    <span className={`task-chip${value ? " task-chip--set" : ""}`}>
      {fixed ? summary : <Dropdown variant="pill" searchable aria-label={label} onQueryChange={events.onQueryChange} found={found ? { text: events.text, options: found } : null}
        value={value ? `${value.kind}:${value.id}` : ""} options={options} summary={summary}
        onValueChange={(picked) => {
          if (!picked) return onChange(null);
          const [kind, id] = picked.split(":") as ["event" | "lead", string];
          onChange({ kind, id, title: [...(found ?? []), ...options].find((each) => each.value === picked)?.text ?? "" });
        }} />}
    </span>
  );
}

// The name box of the row after this one.
const nextName = (from: HTMLElement) => {
  const names = [...from.closest(".task-review__list")?.querySelectorAll<HTMLInputElement>("[data-task-name]") ?? []];
  const own = from.closest("[data-row]")?.querySelector<HTMLInputElement>("[data-task-name]");
  return own ? names[names.indexOf(own) + 1] : undefined;
};

function ReviewRowView({ row, review, staff, blank }: { row: ReviewRow; review: TaskReview; staff: Person[]; blank: boolean }) {
  const [noting, setNoting] = useState(false);
  const { shared, update } = review;
  const flag = review.flags.get(row.key);
  const error = review.rowErrors.get(row.key);
  const name = row.title.trim();
  const taskLabel = useCopy("tasks.review-list.task", "Task");
  const notesLabel = useCopy("tasks.review-list.notes", "Notes");
  const dueLabel = useCopy("tasks.review-list.due", "Due");
  const assigneeLabel = useCopy("tasks.review-list.assignee", "Assignee");
  const placeholder = useCopy("tasks.review-list.entry.placeholder", "Type a task and press Enter, or paste a list");
  const tickLabel = useCopy("tasks.review-list.tick", "Create {title}", { title: name || "this task" });
  const removeLabel = useCopy("tasks.review-list.remove-row", "Remove {title}", { title: name || "this task" });
  const of = name || taskLabel;
  const errorId = `review-${row.key}-error`;
  return (
    <li className={`task-review__row${blank ? " is-blank" : ""}${error ? " is-invalid" : ""}`} data-row={row.key}>
      {blank
        ? <Plus size={16} className="task-review__plus" aria-hidden="true" />
        : <RoundCheck checked={row.ticked} disabled={!name} aria-label={tickLabel} onChange={(event) => update(row.key, { ticked: event.target.checked })} />}
      <span key="name" className="task-review__name">
        <input data-task-name="" aria-label={taskLabel} maxLength={200} value={row.title} placeholder={blank ? placeholder : undefined}
          data-copy-id="tasks.review-list.entry.placeholder"
          aria-invalid={Boolean(error) || undefined} aria-describedby={error ? errorId : undefined}
          onChange={(event) => review.type(row.key, event.target.value)}
          onPaste={(event) => { if (review.paste(row.key, event.clipboardData.getData("text"))) event.preventDefault(); }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            nextName(event.currentTarget)?.focus();
          }} />
        {!blank && <Pencil size={14} aria-hidden="true" />}
      </span>
      {!blank && <>
        <button type="button" className="task-review__remove" aria-label={removeLabel} onClick={(event) => {
          nextName(event.currentTarget)?.focus();
          review.remove(row.key);
        }}>
          <X size={16} aria-hidden="true" />
        </button>
        <div className="task-review__chips">
          <DueChip label={`${dueLabel}: ${of}`} value={rowDue(row, shared)} onChange={(due) => update(row.key, { due: due === "template" ? undefined : due })}
            following={!ownsDue(row)} onFollow={() => update(row.key, { due: undefined })} />
          <PeopleChip label={`${assigneeLabel}: ${of}`} name={<T id="tasks.review-list.assignee">Assignee</T>} value={rowAssignees(row, shared)} staff={staff}
            options={pickable(staff, "assignees", review)} empty={<T id="tasks.review-list.needs-delegation">Needs delegation</T>}
            onChange={(ids) => update(row.key, { assigneeIds: ids === "template" ? undefined : ids })}
            following={!ownsAssignees(row)} onFollow={() => update(row.key, { assigneeIds: undefined })} />
          <button type="button" className={`task-review__notes-chip${row.notes.trim() ? " is-set" : ""}`} aria-expanded={noting}
            aria-label={`${notesLabel}: ${of}`} onClick={() => setNoting(!noting)}>
            {row.notes.trim()
              ? <><FileText size={12} aria-hidden="true" /><span>{row.notes}</span></>
              : <><Plus size={12} aria-hidden="true" /><T id="tasks.review-list.notes">Notes</T></>}
          </button>
        </div>
        {noting && <textarea className="task-review__notes" rows={2} maxLength={5000} aria-label={`${notesLabel} for ${of}`} autoFocus value={row.notes}
          onChange={(event) => update(row.key, { notes: event.target.value })} />}
      </>}
      {flag && <p className="task-review__flag">
        {flag === "same-title" ? <T id="tasks.review-list.same-title">Same title twice</T>
          : shared.record?.kind === "lead" ? <T id="tasks.review-list.already-on-lead">Already on this lead</T>
            : <T id="tasks.review-list.already-on-event">Already on this event</T>}
      </p>}
      {error && <p role="alert" id={errorId} className="task-review__error">{error}</p>}
    </li>
  );
}

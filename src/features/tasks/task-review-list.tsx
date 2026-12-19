import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { taskManagerRoles } from "../../../shared/access";
import { taskStatusLabels, type TaskStatus } from "../../../shared/tasks";
import { formatBusinessDate, formatBusinessTime, isBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { LabelT, Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { useUnsavedEdits } from "../../app/unsavedEdits";
import { useDebounced } from "../../app/paging";
import { AppDialog as Dialog, Button, ErrorText, RecordBubble, confirmDialog, markCreated, showToast } from "../../components/shared";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { peopleOptions } from "../../components/ui/people-picker";
import { eventsApi } from "../../services/core";
import { leadsApi } from "../../services/leads";
import { tasksApi } from "../../services/tasks";
import { useActiveStaff } from "./task-form";
import { createTasksTogether } from "./task-writes";
import {
  blankRow,
  createLimit,
  errorsByKey,
  hasTitle,
  hasWork,
  ownsAssignees,
  ownsDue,
  pasteTitles,
  requestIdOf,
  rowAssignees,
  rowDue,
  rowFlags,
  tickedRows,
  toManyRows,
  typeTitle,
  untickOpen,
  withTrailingBlank,
  type ReviewDue,
  type ReviewRecord,
  type ReviewRow,
  type SharedValues,
} from "./review-rows";
import type { TaskCreateManyResult } from "../../../shared/tasks";
import "./task-review-list.css";

// The task review list: one dialog of task rows under a "For all rows" strip
// (Record, Due, Assignee and, when adding, Manager), with one Create button for
// the ticked rows, sent as one create-many request. Generate tasks, Add several
// tasks and Taskify all use it.
//
// - mode "generate": the rows are given (template suggestions, grouped by
//   template), every box starts unticked, each row opens with Edit, Add row
//   adds a blank one, and the strip offers "from template" for Due and Assignee.
// - mode "entry": rows are typed in place, typing in the last row adds a
//   blank one, several pasted lines make one row each, a row is ticked once it
//   has a title, and titles typed twice or already open on the record are
//   flagged. Rows given in `rows` keep their own ticked state (Taskify gives
//   them unticked).
// A row given its own Due or Assignee keeps it when the strip changes; the
// others follow the strip (review-rows.ts). On a phone the dialog is a
// full-screen sheet and each row is a card that opens to edit.

export type TaskReviewGroup = { key: string; name: string };
export type AlreadyOnTask = { taskId: string; title: string; status: TaskStatus; archived?: boolean; group?: string };

export type TaskReviewDialogProps = {
  mode: "generate" | "entry";
  title: ReactNode;
  rows: ReviewRow[];
  shared: SharedValues;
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
  onClose: () => void;
  onCreated?: (result: TaskCreateManyResult) => void;
};

export function TaskReviewDialog(props: TaskReviewDialogProps) {
  const { mode, fixedRecord = false, groups = [], alreadyOn = [] } = props;
  const { actor, can } = usePermissions();
  const delegates = can("tasks.delegate");
  const staff = useActiveStaff();
  const entry = mode === "entry";
  const [initial] = useState(() => (entry ? withTrailingBlank(props.rows) : props.rows));
  const [rows, setRows] = useState<ReviewRow[]>(initial);
  const [shared, setShared] = useState<SharedValues>(() => {
    // Manager: you when you may manage tasks; otherwise the server's defaults.
    const mayManage = actor ? (taskManagerRoles as readonly string[]).includes(actor.role) : false;
    return { ...props.shared, managerIds: props.shared.managerIds ?? (entry && mayManage && actor ? [actor.userId] : null) };
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [rowErrors, setRowErrors] = useState<Map<string, string>>(new Map());
  const pressed = useRef(false);
  // One id per dialog: a press repeated after a lost answer returns the first.
  const requestId = useRef(requestIdOf());
  const work = hasWork(rows, initial);
  useUnsavedEdits(work);

  // Open tasks already on the record, for "Already on this event".
  const record = shared.record;
  const open = useResource(["tasks", "review-open", record?.kind ?? "", record?.id ?? ""],
    async () => (await tasksApi.list(record!.kind === "event" ? { eventId: record!.id } : { leadId: record!.id })).rows,
    { enabled: entry && Boolean(record) });
  const openTitles = useMemo(() => (entry && record ? (open.data ?? []).filter((task) => task.status !== "done").map((task) => task.title) : []),
    [entry, record, open.data]);
  const flags = entry ? rowFlags(rows, openTitles) : new Map();
  useEffect(() => { setRows((now) => untickOpen(now, openTitles)); }, [openTitles]);

  const ticked = tickedRows(rows);
  const tickable = rows.filter(hasTitle).length;
  const nameOf = (id: string) => staff.find((member) => member.id === id)?.name ?? "";
  const update = (key: string, change: Partial<ReviewRow>) => {
    setRows((now) => now.map((row) => (row.key === key ? { ...row, ...change } : row)));
    setRowErrors((now) => { if (!now.has(key)) return now; const left = new Map(now); left.delete(key); return left; });
  };

  const close = async () => {
    if (saving) return;
    if (work && !(await confirmDialog({
      title: <T id="tasks.review-list.discard-title">Discard these tasks?</T>,
      body: <T id="tasks.review-list.discard-body">The ticked and changed rows are not created.</T>,
      confirmLabel: <T id="tasks.review-list.discard">Discard</T>,
      cancelLabel: <T id="tasks.review-list.keep-editing">Keep editing</T>,
      tone: "danger",
    }))) return;
    props.onClose();
  };

  const create = async () => {
    if (pressed.current || !ticked.length) return;
    const bad = ticked.find((row) => { const due = rowDue(row, shared); return due?.time && !isBusinessTime(due.date, due.time); });
    if (bad) {
      setRowErrors(new Map([[bad.key, "That time doesn't exist on that date in New York. Pick another time."]]));
      return;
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
      return;
    }
    for (const task of answer.result.created) markCreated(task.id);
    const skipped = answer.result.skipped.length;
    showToast({
      check: true,
      lead: <Plural id="tasks.review-list.created" count={answer.result.created.length} one="{count} task created" other="{count} tasks created" />,
      text: skipped ? <Plural id="tasks.review-list.skipped" count={skipped} one="{count} was already on this event." other="{count} were already on this event." /> : undefined,
    });
    props.onCreated?.(answer.result);
    props.onClose();
  };

  const rowView = (row: ReviewRow) => (
    <ReviewRowView key={row.key} row={row} shared={shared} entry={entry} staff={staff} delegates={delegates} actorId={actor?.userId ?? ""}
      editing={editing === row.key} onEdit={(on) => setEditing(on ? row.key : null)} nameOf={nameOf}
      flag={flags.get(row.key)} error={rowErrors.get(row.key)} recordKind={record?.kind ?? "event"}
      onChange={(change) => update(row.key, change)}
      onTitle={(title) => entry ? setRows((now) => typeTitle(now, row.key, title, openTitles)) : update(row.key, { title })}
      onPaste={(event) => {
        if (!entry) return;
        const text = event.clipboardData.getData("text");
        if (!/\r?\n/.test(text.trim())) return;
        event.preventDefault();
        setRows((now) => pasteTitles(now, row.key, text, openTitles));
      }} />
  );
  const grouped = groups.map((group) => ({ group, rows: rows.filter((row) => row.group === group.key) }))
    .filter((entryGroup) => entryGroup.rows.length);
  const loose = rows.filter((row) => !row.group || !groups.some((group) => group.key === row.group));

  return (
    <Dialog open size="lg" className="task-review" title={props.title} onClose={() => void close()}
      actions={<>
        <span className="task-review__count" aria-live="polite">
          {entry
            ? <T id="tasks.review-list.ticked" values={{ count: ticked.length }}>{"{count} ticked"}</T>
            : <T id="tasks.review-list.ticked-of" values={{ count: ticked.length, total: tickable }}>{"{count} of {total} ticked"}</T>}
        </span>
        <Button variant="outline" onClick={() => void close()} disabled={saving}><T id="tasks.review-list.cancel">Cancel</T></Button>
        <Button onClick={() => void create()} disabled={saving || !ticked.length || ticked.length > createLimit} aria-busy={saving || undefined}>
          {saving
            ? <T id="tasks.review-list.creating">Creating…</T>
            : <Plural id="tasks.review-list.create" count={ticked.length} one="Create {count} task" other="Create {count} tasks" />}
        </Button>
      </>}>
      <SharedStrip shared={shared} onChange={(change) => setShared((now) => ({ ...now, ...change }))} entry={entry}
        fixedRecord={fixedRecord} templates={!entry} staff={staff} delegates={delegates} actorId={actor?.userId ?? ""} />
      <ErrorText message={error} />
      {ticked.length > createLimit && <p role="alert" className="error-message">
        <T id="tasks.review-list.too-many" values={{ count: createLimit }}>{"Create at most {count} tasks at once."}</T>
      </p>}
      {props.lead && <p className="task-review__lead" role="status">{props.lead}</p>}
      <div className="task-review__list">
        {grouped.map(({ group, rows: inGroup }) => (
          <section key={group.key} className="task-review__group" aria-label={group.name}>
            <h3 className="task-review__group-head">{group.name}
              <small><T id="tasks.review-list.suggested" values={{ count: inGroup.length }}>{"{count} suggested"}</T></small></h3>
            <ul className="task-review__rows">{inGroup.map(rowView)}</ul>
          </section>
        ))}
        {loose.length > 0 && <ul className="task-review__rows">{loose.map(rowView)}</ul>}
        {!rows.length && props.empty && <p className="task-review__empty">{props.empty}</p>}
        {!entry && (
          <Button variant="ghost" className="task-review__add" onClick={() => {
            const row = blankRow();
            setRows((now) => [...now, row]);
            setEditing(row.key);
          }}>
            <Plus size={14} aria-hidden="true" /><T id="tasks.review-list.add-row">Add row</T>
          </Button>
        )}
        {alreadyOn.length > 0 && (
          <section className="task-review__group task-review__group--done" aria-label="Already on this event">
            <h3 className="task-review__group-head"><T id="tasks.review-list.already-on">Already on this event · not offered again</T></h3>
            <ul className="task-review__rows">
              {alreadyOn.map((task) => (
                <li key={task.taskId} className="task-review__row task-review__row--done">
                  <RoundCheck checked={false} disabled aria-label={task.title} />
                  <span className="task-review__text"><strong>{task.title}</strong></span>
                  <span className="task-review__status">
                    {task.archived ? <T id="tasks.review-list.removed">Removed</T>
                      : <LabelT id="labels.task-status" value={task.status}>{taskStatusLabels[task.status]}</LabelT>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {props.note && <p className="task-review__note">{props.note}</p>}
    </Dialog>
  );
}

type Person = ReturnType<typeof useActiveStaff>[number];

// The "For all rows" strip.
function SharedStrip({ shared, onChange, entry, fixedRecord, templates, staff, delegates, actorId }: {
  shared: SharedValues;
  onChange: (change: Partial<SharedValues>) => void;
  entry: boolean;
  fixedRecord: boolean;
  templates: boolean;
  staff: Person[];
  delegates: boolean;
  actorId: string;
}) {
  const dueLabel = useCopy("tasks.review-list.due", "Due");
  const assigneeLabel = useCopy("tasks.review-list.assignee", "Assignee");
  const managerLabel = useCopy("tasks.review-list.manager", "Manager");
  const recordLabel = useCopy("tasks.review-list.record", "Record");
  const fromTemplate = useCopy("tasks.review-list.due-from-template", "Due from template");
  const assigneeFromTemplate = useCopy("tasks.review-list.assignee-from-template", "Assignee from template");
  const noDue = useCopy("tasks.review-list.no-due", "No due date");
  const nobody = useCopy("tasks.review-list.nobody", "Nobody");
  const oneDate = useCopy("tasks.review-list.one-date", "One date for every row");
  const people = (delegates ? peopleOptions(staff, "assignees") : staff.filter((member) => member.id === actorId))
    .map((person) => ({ value: person.id, label: person.name, text: person.name }));
  const managers = (delegates ? peopleOptions(staff, "managers") : staff.filter((member) => member.id === actorId))
    .map((person) => ({ value: person.id, label: person.name, text: person.name }));
  const dueKind = shared.due === "template" ? "template" : shared.due ? "date" : "none";
  const assigneeValue = shared.assigneeIds === "template" ? ["template"] : shared.assigneeIds;
  return (
    <section className="task-review__shared" aria-label="For all rows">
      <span className="task-review__shared-label"><T id="tasks.review-list.for-all-rows">For all rows</T></span>
      <label className="task-review__field">
        <span>{recordLabel}</span>
        {fixedRecord || !entry
          ? shared.record ? <RecordBubble kind={shared.record.kind} id={shared.record.id} oneLine>{shared.record.title}</RecordBubble> : <span>-</span>
          : <RecordPicker value={shared.record} onChange={(record) => onChange({ record })} label={recordLabel} />}
      </label>
      <label className="task-review__field">
        <span>{dueLabel}</span>
        <Dropdown aria-label={dueLabel} value={dueKind} onValueChange={(kind) => onChange({
          due: kind === "template" ? "template" : kind === "none" ? null : { date: shared.due && shared.due !== "template" ? shared.due.date : utcToBusinessTime(new Date()).date, time: null },
        })} options={[
          ...(templates ? [{ value: "template", label: fromTemplate, text: fromTemplate }] : []),
          { value: "date", label: oneDate, text: oneDate },
          { value: "none", label: noDue, text: noDue },
        ]} />
        {shared.due && shared.due !== "template" && (
          <input type="date" aria-label={`${dueLabel}: ${oneDate}`} value={shared.due.date}
            onChange={(event) => event.target.value && onChange({ due: { date: event.target.value, time: null } })} />
        )}
      </label>
      <label className="task-review__field">
        <span>{assigneeLabel}</span>
        <Dropdown multiple checkboxes searchable aria-label={assigneeLabel} value={assigneeValue}
          summary={shared.assigneeIds === "template" ? assigneeFromTemplate
            : shared.assigneeIds.length ? shared.assigneeIds.map((id) => staff.find((member) => member.id === id)?.name ?? "").join(", ") : nobody}
          onValueChange={(values) => {
            // Picking "from template" again clears the people; picking a person leaves it.
            const picked = values.filter((value) => value !== "template");
            onChange({ assigneeIds: values.includes("template") && shared.assigneeIds !== "template" ? "template" : picked });
          }}
          options={[...(templates ? [{ value: "template", label: assigneeFromTemplate, text: assigneeFromTemplate }] : []), ...people]} />
      </label>
      {entry && (
        <label className="task-review__field">
          <span>{managerLabel}</span>
          <Dropdown multiple checkboxes searchable aria-label={managerLabel} disabled={!delegates}
            value={shared.managerIds ?? []} onValueChange={(managerIds) => onChange({ managerIds: managerIds.length ? managerIds : null })}
            summary={shared.managerIds?.length ? shared.managerIds.map((id) => staff.find((member) => member.id === id)?.name ?? "").join(", ")
              : <T id="tasks.review-list.default-managers">Default managers</T>}
            options={managers} />
        </label>
      )}
    </section>
  );
}

// An event or a lead, searched by name.
function RecordPicker({ value, onChange, label }: { value: ReviewRecord | null; onChange: (record: ReviewRecord | null) => void; label: string }) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const placeholder = useCopy("tasks.review-list.record.placeholder", "Search events and leads");
  const noneText = useCopy("tasks.review-list.no-record", "No record");
  const eventsGroup = useCopy("tasks.review-list.events", "Events");
  const leadsGroup = useCopy("tasks.review-list.leads", "Leads");
  const events = useResource(["events", "picker", term], async () => (await eventsApi.list({ search: term || undefined })).rows, { reference: true, keepPrevious: true });
  const leads = useResource(["leads", "picker", term], async () => (await leadsApi.list({ search: term || undefined })).rows, { reference: true, keepPrevious: true });
  const options = [
    { value: "", label: noneText, text: noneText },
    ...(value && ![...(events.data ?? []), ...(leads.data ?? [])].some((each) => each.id === value.id)
      ? [{ value: `${value.kind}:${value.id}`, label: value.title, text: value.title }] : []),
    ...(events.data ?? []).map((event) => ({ value: `event:${event.id}`, label: event.title, text: event.title, group: eventsGroup })),
    ...(leads.data ?? []).map((lead) => {
      const name = lead.eventName?.trim() || lead.name;
      return { value: `lead:${lead.id}`, label: name, text: name, group: leadsGroup };
    }),
  ];
  return (
    <span className="task-review__record">
      <Dropdown searchable aria-label={label} placeholder={placeholder} onQueryChange={setSearch}
        value={value ? `${value.kind}:${value.id}` : ""} options={options}
        summary={value ? <RecordBubble kind={value.kind} id={value.id} oneLine>{value.title}</RecordBubble> : noneText}
        onValueChange={(picked) => {
          if (!picked) return onChange(null);
          const [kind, id] = picked.split(":") as ["event" | "lead", string];
          const option = options.find((each) => each.value === picked);
          onChange({ kind, id, title: option?.text ?? "" });
        }} />
      {value && <button type="button" className="task-review__clear" aria-label={`Remove ${value.title}`} onClick={() => onChange(null)}>
        <X size={12} aria-hidden="true" />
      </button>}
    </span>
  );
}

const dueText = (due: ReviewDue) => (due ? `${formatBusinessDate(due.date)}${due.time ? ` · ${formatBusinessTime(due.time)}` : ""}` : "");

function ReviewRowView({ row, shared, entry, staff, delegates, actorId, editing, onEdit, nameOf, flag, error, recordKind, onChange, onTitle, onPaste }: {
  row: ReviewRow;
  shared: SharedValues;
  entry: boolean;
  staff: Person[];
  delegates: boolean;
  actorId: string;
  editing: boolean;
  onEdit: (on: boolean) => void;
  nameOf: (id: string) => string;
  flag?: "same-title" | "already-on";
  error?: string;
  recordKind: "event" | "lead";
  onChange: (change: Partial<ReviewRow>) => void;
  onTitle: (title: string) => void;
  onPaste: (event: ClipboardEvent<HTMLInputElement>) => void;
}) {
  const due = rowDue(row, shared);
  const assignees = rowAssignees(row, shared);
  const taskLabel = useCopy("tasks.review-list.task", "Task");
  const notesLabel = useCopy("tasks.review-list.notes", "Notes");
  const dueLabel = useCopy("tasks.review-list.due", "Due");
  const assigneeLabel = useCopy("tasks.review-list.assignee", "Assignee");
  const tickLabel = useCopy("tasks.review-list.tick", "Create {title}", { title: row.title || "this task" });
  const editLabel = useCopy("tasks.review-list.edit-row", "Edit {title}", { title: row.title || "this task" });
  const people = (delegates ? peopleOptions(staff, "assignees") : staff.filter((member) => member.id === actorId))
    .map((person) => ({ value: person.id, label: person.name, text: person.name }));
  const names = assignees.map(nameOf).filter(Boolean).join(", ");
  const open = entry || editing;
  const id = `review-${row.key}`;
  return (
    <li className={`task-review__row${open ? " is-open" : ""}${error ? " is-invalid" : ""}`} data-row={row.key}>
      <RoundCheck checked={row.ticked} disabled={!hasTitle(row)} aria-label={tickLabel}
        onChange={(event) => onChange({ ticked: event.target.checked })} />
      {open ? (
        <div className="task-review__edit">
          <label className="task-review__cell task-review__cell--title">
            <span>{taskLabel}</span>
            <input id={`${id}-title`} aria-label={taskLabel} maxLength={200} value={row.title} autoFocus={editing && !entry}
              aria-invalid={Boolean(error) || undefined} onPaste={onPaste} onChange={(event) => onTitle(event.target.value)} />
          </label>
          <label className="task-review__cell">
            <span>{notesLabel}</span>
            <input aria-label={notesLabel} maxLength={5000} value={row.notes} onChange={(event) => onChange({ notes: event.target.value })} />
          </label>
          <span className={`task-review__cell${ownsDue(row) ? " is-own" : " is-shared"}`}>
            <span>{dueLabel}</span>
            <span className="task-review__due-inputs">
              <input type="date" aria-label={`${dueLabel}: ${row.title || taskLabel}`} value={due?.date ?? ""}
                onChange={(event) => onChange({ due: event.target.value ? { date: event.target.value, time: due?.time ?? null } : null })} />
              {due && <TimeInput compact aria-label={`Due time: ${row.title || taskLabel}`} value={due.time ?? ""}
                onChange={(event) => onChange({ due: { date: due.date, time: event.target.value || null } })} />}
              {ownsDue(row) && <button type="button" className="task-review__clear" aria-label={`Use the shared due for ${row.title || taskLabel}`}
                onClick={() => onChange({ due: undefined })}><X size={12} aria-hidden="true" /></button>}
            </span>
          </span>
          <span className={`task-review__cell${ownsAssignees(row) ? " is-own" : " is-shared"}`}>
            <span>{assigneeLabel}</span>
            <span className="task-review__due-inputs">
              <Dropdown multiple checkboxes searchable aria-label={`${assigneeLabel}: ${row.title || taskLabel}`} value={assignees}
                summary={names || <T id="tasks.review-list.needs-delegation">Needs delegation</T>}
                onValueChange={(assigneeIds) => onChange({ assigneeIds })} options={people} />
              {ownsAssignees(row) && <button type="button" className="task-review__clear" aria-label={`Use the shared assignee for ${row.title || taskLabel}`}
                onClick={() => onChange({ assigneeIds: undefined })}><X size={12} aria-hidden="true" /></button>}
            </span>
          </span>
          {!entry && <Button variant="outline" className="task-review__done" onClick={() => onEdit(false)}><T id="tasks.review-list.done">Done</T></Button>}
        </div>
      ) : (
        <>
          <span className="task-review__text">
            <strong>{row.title || <T id="tasks.review-list.untitled">New task</T>}</strong>
            {row.notes && <small>{row.notes}</small>}
          </span>
          <span className={`task-review__due${ownsDue(row) ? " is-own" : ""}`}>{dueText(due) || <T id="tasks.review-list.no-due">No due date</T>}</span>
          <span className={`task-review__assignee${ownsAssignees(row) ? " is-own" : ""}`}>{names || <T id="tasks.review-list.needs-delegation">Needs delegation</T>}</span>
          <Button variant="ghost" aria-label={editLabel} onClick={() => onEdit(true)}><T id="tasks.review-list.edit">Edit</T></Button>
        </>
      )}
      {flag && <p className="task-review__flag">
        {flag === "same-title" ? <T id="tasks.review-list.same-title">Same title twice</T>
          : recordKind === "lead" ? <T id="tasks.review-list.already-on-lead">Already on this lead</T>
            : <T id="tasks.review-list.already-on-event">Already on this event</T>}
      </p>}
      {error && <p role="alert" className="task-review__error">{error}</p>}
    </li>
  );
}

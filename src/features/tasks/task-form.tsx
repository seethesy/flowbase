import { useEffect, useRef, useState } from "react";
import { CalendarDays, Clock, ListPlus, Plus, Tag, User, X } from "lucide-react";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { peopleOptions } from "../../components/ui/people-picker";
import { quickDue, dueDateOf, taskTypeLabels, taskTypes, type DueChoice, type TaskType } from "../../../shared/tasks";
import { formatBusinessDate, formatBusinessTime, isBusinessTime } from "../../../shared/time";
import { isAdminRole, taskManagerRoles } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { useDebounced } from "../../app/paging";
import { AddField, created, ErrorText, FactDot, FactText, FormDrawer, HintTip, MissingBanner, RecordBubble, RequiredStatus, useRequiredFields } from "../../components/shared";
import { eventsApi } from "../../services/core";
import { tasksApi } from "../../services/tasks";
import { useBusinessSettings } from "../../services/settings";
import { RoundCheck } from "../../components/ui/round-check";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { LabelT, T, useCopy } from "../../app/copy";
import { date as eventDay } from "../events/event-format";
import { chipSummary, peopleValue } from "./task-chips";
import { useActiveStaff } from "./task-people";
import { ReviewCount, ReviewCreateLabel, TaskReviewList, useTaskReview } from "./task-review-list";
import "./tasks.css";

// The new-task form, and the upcoming-event picker it shares with the task
// lists.

export const names = (people: { name: string }[]) =>
  people.map((person) => person.name).join(", ") || "Unassigned";

// Upcoming events, for the event filter and the task page's Edit (loaded
// only once `enabled`).
export function useUpcomingEvents(enabled = true) {
  const events = useResource(
    ["tasks", "event-options"],
    async () => (await eventsApi.list({})).rows,
    { reference: true, enabled },
  );
  return events.data ?? [];
}

type Required = "title" | "managers";

// New task, in two tabs. Add One is a large Title, then one row of chips
// (Manager, Assignee, Due, Event, Type) with starting values, so most tasks need
// only a title; Add notes and Needs approval under them. Add Many is the task
// review list (./task-review-list.tsx), whose For All Rows strip starts with the
// chips' values the first time it opens. Both tabs keep what was typed until the
// form closes. Opened from an event's Tasks section, the task is on that event.
export function NewTaskDrawer({
  onClose,
  onCreated,
  eventId = null,
  eventTitle,
}: {
  // Callers mount it only while it is open.
  open?: boolean;
  onClose: () => void;
  onCreated: () => void;
  eventId?: string | null;
  eventTitle?: string;
}) {
  const { actor, can } = usePermissions();
  const staff = useActiveStaff();
  const defaults = useBusinessSettings().defaults.defaultTaskManagers;
  const delegates = can("tasks.delegate");
  const [title, setTitle] = useState("");
  const [type, setType] = useState<TaskType>("none");
  const [due, setDue] = useState<DueChoice>({ kind: "today" });
  const [time, setTime] = useState("");
  const [timeShown, setTimeShown] = useState(false);
  const [picking, setPicking] = useState(false);
  const [event, setEvent] = useState<{ id: string; title: string; date?: string } | null>(
    eventId ? { id: eventId, title: eventTitle ?? "" } : null);
  const [notes, setNotes] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false);
  // Assignee starts as you only for people who can't delegate; for everyone
  // else it starts empty, so the task goes to Needs delegation.
  const [assignees, setAssignees] = useState<string[]>(() => (actor && !delegates ? [actor.userId] : []));
  const [managers, setManagers] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"one" | "many" | null>(null);
  const many = tab === "many";
  const manyOpened = useRef(false);
  const review = useTaskReview({ mode: "entry", rows: [], shared: { record: null, due: null, assigneeIds: [], managerIds: null }, active: many });
  const form = useRef<HTMLDivElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  const [eventSearch, setEventSearch] = useState("");
  const eventTerm = useDebounced(eventSearch.trim());
  const events = useResource(["events", "picker", eventTerm],
    async () => (await eventsApi.list({ search: eventTerm || undefined })).rows, { reference: true, keepPrevious: true });
  // Opened from an event whose name the caller didn't pass: read it.
  const opened = useResource(["events", "task-form", eventId ?? ""], () => eventsApi.get(eventId!), { enabled: Boolean(eventId && !eventTitle) });
  useEffect(() => {
    if (opened.data && event?.id === opened.data.id && !event.title) setEvent({ id: opened.data.id, title: opened.data.title, date: opened.data.date });
  }, [opened.data, event]);
  useEffect(() => {
    if (picking) dateInput.current?.focus();
  }, [picking]);
  const tabsLabel = useCopy("task-lists.new-task-drawer.tabs", "How Many Tasks to Add");
  const addOne = useCopy("task-lists.new-task-drawer.add-one", "Add One");
  const addMany = useCopy("task-lists.new-task-drawer.add-many", "Add Many");
  const searchEvents = useCopy("task-lists.new-task-drawer.event.placeholder", "Search events");

  // The current user when they can manage tasks; otherwise the configured
  // defaults (the server uses the same ones).
  const mayManage = actor ? (taskManagerRoles as readonly string[]).includes(actor.role) : false;
  const defaultManagers = !actor ? [] : mayManage ? [actor.userId] : defaults.mode === "all_admins"
    ? staff.filter((member) => isAdminRole(member.role) && member.hasAccount).map((member) => member.id)
    : defaults.userIds.filter((id) => staff.some((member) => member.id === id && member.hasAccount && isAdminRole(member.role)));
  const selectedManagers = managers ?? defaultManagers;
  const required = useRequiredFields<Required>({ title: Boolean(title.trim()), managers: selectedManagers.length > 0 || !delegates });
  const { missing, shows } = required;
  if (!actor) return null;

  const now = new Date();
  const dueDate = dueDateOf(due, now);
  const dueName = due.kind === "today" ? <T id="task-lists.new-task-drawer.due-today">Today</T>
    : due.kind === "tomorrow" ? <T id="task-lists.new-task-drawer.due-tomorrow">Tomorrow</T>
      : due.kind === "none" ? <T id="task-lists.new-task-drawer.due-none">None</T>
        : dueDate ? formatBusinessDate(dueDate) : "-";
  const dueValue = due.kind !== "none" && time ? <FactText>{dueName}<FactDot />{formatBusinessTime(time)}</FactText> : dueName;
  const tomorrow = dueDateOf({ kind: "tomorrow" }, now)!;
  const listedEvents: Pick<FlowEvent, "id" | "title" | "date">[] = [
    ...(event && !events.data?.some((each) => each.id === event.id) ? [{ id: event.id, title: event.title, date: event.date ?? "" }] : []),
    ...(events.data ?? []),
  ];
  const people = (ids: "assignees" | "managers") => {
    // Someone who can't delegate picks only themself.
    const options = delegates ? peopleOptions(staff, ids) : staff.filter((member) => member.id === actor.userId);
    return options.map((person) => ({ value: person.id, label: person.name, text: person.name }));
  };

  const focusField = (key: Required) =>
    form.current?.querySelector<HTMLElement>(key === "title" ? "#new-task-title" : "#new-task-managers")?.focus();
  const save = async () => {
    setError("");
    if (!required.attempt()) return focusField(missing[0]);
    if (dueDate && time && !isBusinessTime(dueDate, time)) {
      setError("That time doesn't exist on that date in New York. Pick another time.");
      return;
    }
    setSaving(true);
    try {
      const task = await tasksApi.create({
        title: title.trim(),
        type,
        notes,
        needsApproval,
        ...quickDue(due, time || null, now),
        eventId: event?.id ?? null,
        assigneeIds: assignees,
        // Without delegation the server takes the configured managers,
        // or you when you may manage tasks.
        ...(delegates || mayManage ? { managerIds: selectedManagers } : {}),
      });
      return created({
        lead: <T id="task-lists.new-task-drawer.task-added">Task added</T>,
        name: task.title,
        href: `/tasks/${task.id}`,
        id: task.id,
        done: () => { onCreated(); onClose(); },
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const showTab = (next: "one" | "many") => {
    setTab(next);
    if (next !== "many" || manyOpened.current) return;
    manyOpened.current = true;
    review.share({
      record: event ? { kind: "event", id: event.id, title: event.title } : null,
      due: dueDate ? { date: dueDate, time: time || null } : null,
      assigneeIds: assignees,
      managerIds: delegates || mayManage ? selectedManagers : null,
    });
  };
  const createMany = async () => {
    if (!await review.create()) return;
    onCreated();
    onClose();
  };
  // Add Many's rows are asked about from either tab.
  const cancel = async () => {
    if (await review.mayDiscard()) onClose();
  };
  const managedByYou = selectedManagers.length === 1 && selectedManagers[0] === actor.userId;
  const nameOf: Record<Required, string> = { title: "Title", managers: "Manager" };

  return (
    <FormDrawer
      add
      onClose={onClose}
      className="task-quick"
      usage="task.save"
      size={many ? "xl" : "md"}
      title={<T id="task-lists.new-task-drawer.new-task">New Task</T>}
      onSubmit={many ? createMany : save}
      error={many ? review.error : error}
      saving={many ? review.saving : saving}
      saveDisabled={many && !review.canCreate}
      unsaved={review.work}
      onCancel={() => void cancel()}
      footerNote={many ? <ReviewCount review={review} /> : managedByYou && !(required.tried && missing.length)
        ? <span className="task-quick__you"><T id="task-lists.new-task-drawer.manager-is-you">Manager is set to you</T></span>
        : <RequiredStatus missing={missing.length} tried={required.tried} />}
      saveLabel={many ? <ReviewCreateLabel review={review} /> : <T id="task-lists.new-task-drawer.create-task">Create Task</T>}
      cancelLabel={<T id="task-lists.new-task-drawer.cancel">Cancel</T>}
    >
      <div className="task-quick__tabs">
        <SegmentedControl quiet label={tabsLabel} value={many ? "many" : "one"} onChange={showTab} options={[
          { value: "one", label: addOne, icon: <Plus size={14} /> },
          { value: "many", label: addMany, icon: <ListPlus size={14} /> },
        ]} />
      </div>
      {many ? <TaskReviewList review={review} /> : <div ref={form}>
        {events.error && <ErrorText message={events.error} />}
        {required.tried && <MissingBanner count={missing.length}>
          <T id="task-lists.new-task-drawer.banner" values={{ fields: missing.map((key) => nameOf[key]).join(" and ") }}>{"Fill in {fields} to create the task."}</T>
        </MissingBanner>}
        <AddField className="task-quick__title" label={<T id="task-lists.new-task-drawer.title">Title</T>} htmlFor="new-task-title" required
          error={shows("title") ? <T id="task-lists.new-task-drawer.title-missing">Give the task a title.</T> : undefined} errorId="new-task-title-error">
          <input id="new-task-title" aria-label="Title" aria-required="true" maxLength={200} value={title} autoFocus={tab === null}
            aria-invalid={shows("title") || undefined} aria-describedby={shows("title") ? "new-task-title-error" : undefined}
            onChange={(e) => setTitle(e.target.value)} />
        </AddField>
        <div className="task-quick__chips" role="group" aria-label="Task Details">
          <span className={`task-chip${managers === null && managedByYou ? " task-chip--set" : ""}${shows("managers") ? " is-invalid" : ""}`}>
            <Dropdown id="new-task-managers" variant="pill" multiple checkboxes searchable aria-label="Manager"
              aria-invalid={shows("managers") || undefined} aria-describedby={shows("managers") ? "new-task-managers-error" : undefined}
              disabled={!delegates} value={selectedManagers} onValueChange={setManagers} options={people("managers")}
              summary={chipSummary(<User size={14} aria-hidden="true" />, <T id="task-lists.new-task-drawer.overseer">Manager</T>, peopleValue(selectedManagers, staff))} />
          </span>
          <span className="task-chip">
            <Dropdown variant="pill" multiple checkboxes searchable aria-label="Assignee" value={assignees} onValueChange={setAssignees}
              options={people("assignees")}
              summary={chipSummary(<User size={14} aria-hidden="true" />, <T id="task-lists.new-task-drawer.assign-to">Assignee</T>, peopleValue(assignees, staff))} />
          </span>
          <span className="task-chip">
            <Dropdown variant="pill" aria-label="Due" value={due.kind}
              options={[
                { value: "today", label: <T id="task-lists.new-task-drawer.due-today">Today</T>, text: "Today" },
                { value: "tomorrow", label: <span className="task-chip-option"><T id="task-lists.new-task-drawer.due-tomorrow">Tomorrow</T><small>{formatBusinessDate(tomorrow)}</small></span>, text: "Tomorrow" },
                { value: "date", label: <T id="task-lists.new-task-drawer.pick-a-date">Pick a date…</T>, text: "Pick a date…" },
                { value: "none", label: <span className="task-chip-option"><T id="task-lists.new-task-drawer.due-none">None</T><small><T id="task-lists.new-task-drawer.no-due-date">No due date</T></small></span>, text: "None" },
                { value: "time", label: <span className="task-chip-option"><Clock size={14} aria-hidden="true" /><T id="task-lists.new-task-drawer.add-a-time">Add a Time</T></span>, text: "Add a Time", disabled: due.kind === "none" },
              ]}
              onValueChange={(value) => {
                if (value === "time") return setTimeShown(true);
                if (value === "date") {
                  setDue({ kind: "date", date: dueDate ?? tomorrow });
                  return setPicking(true);
                }
                setPicking(false);
                if (value === "none") {
                  setTime("");
                  setTimeShown(false);
                }
                setDue({ kind: value as "today" | "tomorrow" | "none" });
              }}
              summary={chipSummary(<CalendarDays size={14} aria-hidden="true" />, <T id="task-lists.new-task-drawer.due">Due</T>, dueValue)} />
          </span>
          {picking && due.kind === "date" && <input ref={dateInput} type="date" className="task-quick__date" aria-label="Due Date" value={due.date}
            onChange={(e) => e.target.value && setDue({ kind: "date", date: e.target.value })} />}
          {(timeShown || time) && due.kind !== "none" && <TimeInput compact aria-label="Due Time" value={time} onChange={(e) => setTime(e.target.value)} />}
          <span className="task-chip">
            <Dropdown variant="pill" searchable aria-label="Event" value={event?.id ?? ""} onQueryChange={setEventSearch} placeholder={searchEvents}
              options={listedEvents.map((each) => {
                const text = each.date ? `${each.title} · ${eventDay(each.date)}` : each.title;
                return { value: each.id, label: text, text };
              })}
              onValueChange={(id) => {
                const picked = listedEvents.find((each) => each.id === id);
                setEvent(picked ? { id: picked.id, title: picked.title, date: picked.date } : null);
              }}
              summary={chipSummary(<CalendarDays size={14} aria-hidden="true" />, <T id="task-lists.new-task-drawer.event">Event</T>,
                event ? <RecordBubble kind="event" id={event.id} oneLine>{event.title || "…"}</RecordBubble> : "-")} />
            {event && <button type="button" className="task-chip__remove" aria-label={`Remove ${event.title}`} onClick={() => setEvent(null)}>
              <X size={12} aria-hidden="true" />
            </button>}
          </span>
          <span className="task-chip">
            <Dropdown variant="pill" aria-label="Type" value={type} onValueChange={(value) => setType(value as TaskType)}
              options={taskTypes.map((value) => ({ value, label: <LabelT id="labels.task-type" value={value}>{taskTypeLabels[value]}</LabelT>, text: taskTypeLabels[value] }))}
              summary={chipSummary(<Tag size={14} aria-hidden="true" />, <T id="task-lists.new-task-drawer.type">Type</T>,
                <LabelT id="labels.task-type" value={type}>{taskTypeLabels[type]}</LabelT>)} />
          </span>
        </div>
        {shows("managers") && <p className="add-field__error" id="new-task-managers-error">
          <T id="task-lists.new-task-drawer.manager-missing">Pick at least one manager.</T>
        </p>}
        <div className="task-quick__more">
          {notesOpen
            ? <AddField label={<T id="task-lists.new-task-drawer.notes">Notes</T>} htmlFor="new-task-notes">
              <textarea id="new-task-notes" rows={3} maxLength={5000} value={notes} autoFocus onChange={(e) => setNotes(e.target.value)} />
            </AddField>
            : <button type="button" className="task-quick__add-notes tap-target" onClick={() => setNotesOpen(true)}>
              <Plus size={14} aria-hidden="true" /><T id="task-lists.new-task-drawer.add-notes">Add Notes</T>
            </button>}
          <span className="task-quick__approval">
            <label className="task-check">
              <RoundCheck checked={needsApproval} onChange={(e) => setNeedsApproval(e.target.checked)} />
              <T id="task-lists.new-task-drawer.mark-needs-approval">Needs Approval</T>
            </label>
            <HintTip field="Needs Approval"><T id="task-lists.new-task-drawer.needs-approval-hint">When the assignee finishes it, a manager approves it before it counts as done.</T></HintTip>
          </span>
        </div>
      </div>}
    </FormDrawer>
  );
}

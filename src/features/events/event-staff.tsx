import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Plus, StickyNote, Trash2 } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import {
  shiftKindLabels,
  shiftKindSchema,
  type EventRoster,
  type EventShift,
  type ShiftInput,
  type ShiftKind,
  type StaffSlot,
} from "../../../shared/event-staff";
import type { AvailabilityData } from "../../../shared/availability";
import { roleTimes, roleTimeText, type SchedulePerson, type SheetRole } from "../../../shared/schedule";
import { editsSchedule } from "../../../shared/visibility";
import { listOptions } from "../../../shared/settings";
import { addLocalDays, formatBusinessWeekdayDate } from "../../../shared/time";
import { LabelT, T, useCopy } from "../../app/copy";
import { FloatingPopover } from "../../app/live-edit/floating-popover";
import { optimistic } from "../../app/optimistic";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FormDrawer, FormField, LoadingSkeleton, SaveOnBlur, Section } from "../../components/shared";
import { confirmDialog } from "../../components/shared/dialog";
import { showToast } from "../../components/shared/toast";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { eventStaffApi } from "../../services/event-staff";
import { useBusinessSettings } from "../../services/settings";
import { staffApi } from "../../services/staff";
import { BookedBadge, PersonOnRole, roleAfter, RoleNoteLine, UnavailableBadge, type RoleInput } from "../staff/staffing-sheet";
import { PersonPicker } from "../staff/person-picker";
import "../staff/schedule.css";
import "./event-staff.css";

// The event page's Staffing card: the same roles and notes as the event's row on
// Staffing › Schedule. Whoever may edit the event changes every row where it is
// (Position, Person, Shift, a Note button, a trash can with Undo), with no need for the
// page's Edit: each change saves on its own and shows on the Schedule, with the
// Schedule's warnings beside a person who can't work it or is already booked.
// The row under a list adds a role; a day's heading edits or removes the day.
// Everyone else reads the same rows as plain text. An event with more than one
// shift (a prep day) has one list per day, under its date.

// The roster's slot as the Schedule's role, so the card uses the sheet's parts.
const asRole = (eventId: string, shift: EventShift, slot: StaffSlot): SheetRole => ({
  id: slot.id,
  eventId,
  position: slot.position,
  assigneeId: slot.assignee?.id ?? null,
  personName: slot.personName,
  name: slot.assignee?.name ?? slot.personName,
  time: slot.time,
  note: slot.note,
  date: shift.date,
  conflicts: slot.conflicts,
});

// A day's own hours, which a role with no time of its own works.
const dayHours = (shift: EventShift) => roleTimeText(shift.startTime, shift.endTime);

const rosterKey = (eventId: string) => ["event-staff", eventId];
// The event's staffing, and the staff to choose from for whoever may change it.
export function useEventStaffing(eventId: string) {
  const roster = useResource(rosterKey(eventId), () => eventStaffApi.roster(eventId));
  const staff = useResource(["staff"], () => staffApi.list(), { enabled: roster.data?.canEdit ?? false, reference: true });
  return { roster, staff };
}

export function EventStaffSection({ event }: { event: FlowEvent }) {
  const key = rosterKey(event.id);
  const { roster, staff } = useEventStaffing(event.id);
  const { actor } = usePermissions();
  const settings = useBusinessSettings();
  const [error, setError] = useState("");
  const [shiftForm, setShiftForm] = useState<EventShift | "new" | null>(null);
  const editable = roster.data?.canEdit ?? false;
  const title = <T id="event-staffing.title">Staffing</T>;
  if (roster.error) return <Section title={title}><ErrorText message={roster.error} /></Section>;
  if (!roster.data) return <LoadingSkeleton />;
  const data = roster.data;
  const roles = data.shifts.flatMap((shift) => shift.slots.map((slot) => asRole(event.id, shift, slot)));
  const filled = roles.filter((role) => role.name).length;
  const people: SchedulePerson[] = (staff.data ?? []).filter((member) => member.active)
    .map(({ id, name, skills }) => ({ id, name, skills: skills.map((skill) => skill.id) }));
  const positions = listOptions(settings.lists.staff_position).map((option) => ({ value: option.label, label: option.label, text: option.label }));
  // Other screens that show this event's staff load it again.
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["schedule"] });
    void queryClient.invalidateQueries({ queryKey: ["event-roster", event.id] });
  };
  // Saves one change and shows the saved roster; `shown` is a role as the change
  // leaves it, shown at once. Changes save one after another.
  const change = async (run: () => Promise<EventRoster>, shown?: (role: StaffSlot) => StaffSlot | null) => {
    setError("");
    try {
      const saved = await optimistic({
        queries: { queryKey: key, exact: true },
        apply: (cached) => {
          const current = cached as EventRoster;
          return shown ? { ...current, shifts: current.shifts.map((shift) => ({ ...shift, slots: shift.slots.flatMap((slot) => shown(slot) ?? []) })) } : current;
        },
        save: run,
        commit: (_, next) => next,
        queue: `event-staffing:${event.id}`,
      });
      refresh();
      return saved;
    } catch (cause) {
      setError((cause as Error).message);
      return null;
    }
  };
  const saveRole = (role: SheetRole, input: RoleInput) => void change(
    () => eventStaffApi.updateRole(event.id, role.id, input),
    (slot) => {
      if (slot.id !== role.id) return slot;
      const next = roleAfter(role, input, people);
      return { ...slot, position: next.position, time: next.time, note: next.note, personName: next.personName,
        assignee: next.assigneeId ? { id: next.assigneeId, name: next.name } : null, conflicts: next.conflicts ?? [] };
    },
  );
  const removeRole = async (role: SheetRole) => {
    const removed = await change(() => eventStaffApi.removeRole(event.id, role.id), (slot) => (slot.id === role.id ? null : slot));
    if (!removed) return;
    showToast({
      lead: <T id="event-staffing.removed">Role removed</T>,
      text: role.name ? `${role.position} · ${role.name}` : role.position,
      undo: () => void change(() => eventStaffApi.restoreRole(event.id, role.id)),
    });
  };
  const saveNotes = (notes: string) => change(() => eventStaffApi.setNotes(event.id, notes));
  // Two shifts on one day say which is which.
  const dayHeading = (shift: EventShift) =>
    data.shifts.filter((other) => other.date === shift.date).length > 1
      ? <><LabelT id="labels.shift-kind" value={shift.kind}>{shiftKindLabels[shift.kind]}</LabelT> · {formatBusinessWeekdayDate(shift.date)}</>
      : formatBusinessWeekdayDate(shift.date);
  const removeDay = async (shift: EventShift) => {
    const ok = await confirmDialog({
      title: <T id="event-staffing.remove-day.title" values={{ day: formatBusinessWeekdayDate(shift.date) }}>{"Remove {day} and its roles?"}</T>,
      confirmLabel: <T id="event-staffing.remove-day.confirm">Remove Day</T>,
      tone: "danger",
    });
    if (ok) await change(() => eventStaffApi.archiveShift(event.id, shift.id));
  };
  // An event with no day yet gets its event day from the first role, as on the
  // Schedule.
  const addRow = (shift?: EventShift) => (
    <StaffAddRow date={shift?.date ?? event.date} day={shift && data.shifts.length > 1 ? formatBusinessWeekdayDate(shift.date) : null}
      positions={positions} people={people} availability={data.availability ?? undefined}
      onAdd={async (input) => Boolean(await change(() => eventStaffApi.addRole(event.id, { ...input, shiftId: shift?.id })))} />
  );
  return (
    <Section
      title={title}
      action={
        <div className="page-actions event-staffing-actions">
          {roles.length > 0 && <span className="card-chip card-chip--good event-staffing-filled" data-testid="staffing-filled">
            <T id="event-staffing.filled" values={{ filled, total: roles.length }}>{"{filled} of {total} Filled"}</T>
          </span>}
          {actor && editsSchedule(actor) && (
            <Link className="card-link" to={`/staffing/schedule?event=${encodeURIComponent(event.id)}`} data-usage="staffing.open">
              <T id="event-staffing.open-in-schedule">Open in Schedule ↗</T>
            </Link>
          )}
        </div>
      }
    >
      <ErrorText message={error || staff.error} />
      <div className="event-staffing-frame"><div className="event-staffing" data-mode={editable ? "edit" : "view"}>
        {data.shifts.map((shift) => (
          <StaffDay
            key={shift.id}
            shift={shift}
            heading={editable || data.shifts.length > 1 ? dayHeading(shift) : null}
            actions={editable && (
              <span className="event-staffing-day-actions">
                <button type="button" className="card-link" onClick={() => setShiftForm(shift)}><T id="event-staffing.edit-day">Edit Day</T></button>
                <button type="button" className="card-link" onClick={() => void removeDay(shift)}><T id="event-staffing.remove-day">Remove Day</T></button>
              </span>
            )}
          >
            {editable ? (
              <>
                {shift.slots.length > 0 && <ul className="event-staffing-rows">
                  <StaffHeads />
                  {shift.slots.map((slot) => {
                    const role = asRole(event.id, shift, slot);
                    return <StaffRow key={role.id} role={role} shift={shift} positions={positions} people={people}
                      availability={data.availability ?? undefined} onSave={(input) => saveRole(role, input)} onRemove={() => void removeRole(role)} />;
                  })}
                </ul>}
                {addRow(shift)}
              </>
            ) : <StaffList roles={shift.slots.map((slot) => asRole(event.id, shift, slot))} />}
          </StaffDay>
        ))}
        {!data.shifts.length && (editable ? addRow() : <p className="muted"><T id="event-staffing.no-roles">No roles yet.</T></p>)}
        <section className="event-staffing-notes" aria-label="Staffing Notes">
          <p className="event-staffing-label"><T id="event-staffing.notes">Staffing Notes</T></p>
          {editable
            ? <NotesBox value={data.notes} onSave={(notes) => void saveNotes(notes)} />
            : <p className="event-staffing-notes-text">{data.notes || <span className="not-set"><T id="events.event-detail.not-set">Not set</T></span>}</p>}
        </section>
      </div></div>
      {editable && (
        <div className="event-staffing-foot">
          <button type="button" className="card-link" onClick={() => setShiftForm("new")}>
            <Plus size={13} aria-hidden="true" /><T id="event-staffing.add-day">Add Day</T>
          </button>
          <p className="event-staffing-hint muted"><T id="event-staffing.saves-on-its-own">Every change saves on its own and shows on Staffing › Schedule.</T></p>
        </div>
      )}
      {shiftForm && (
        <ShiftForm
          event={event}
          shift={shiftForm === "new" ? undefined : shiftForm}
          onClose={() => setShiftForm(null)}
          onSave={async (input) => {
            const next = shiftForm === "new"
              ? await eventStaffApi.addShift(event.id, input)
              : await eventStaffApi.updateShift(event.id, shiftForm.id, input);
            roster.replace(next);
            refresh();
            setShiftForm(null);
          }}
        />
      )}
    </Section>
  );
}

function NotesBox({ value, onSave }: { value: string; onSave: (notes: string) => void }) {
  const placeholder = useCopy("event-staffing.notes.placeholder", "Notes for the staff on this event");
  return <SaveOnBlur multiline grow aria-label="Staffing Notes" value={value} placeholder={placeholder}
    data-copy-id="event-staffing.notes.placeholder" onSave={onSave} />;
}

type Option = { value: string; label: string; text: string };

// The add row under a day's roles: Role (from the Staff positions list), Person
// (optional; a staff member's exact name links them, anything else is kept as
// typed) and Notes (the role's note), then Add.
function StaffAddRow({ date, day, positions, people, availability, onAdd }: {
  date: string;
  // The day it adds to, named when the event has several.
  day: string | null;
  positions: Option[];
  people: SchedulePerson[];
  availability?: AvailabilityData;
  onAdd: (input: { position: string; person: string; note: string }) => Promise<boolean>;
}) {
  const rolePlaceholder = useCopy("event-staffing.add-row.role", "Role");
  const personPlaceholder = useCopy("event-staffing.add-row.person", "Person (optional)");
  const notesPlaceholder = useCopy("event-staffing.add-row.notes", "Notes");
  const addLabel = useCopy("event-staffing.add-row.add", "Add");
  const [position, setPosition] = useState("");
  const [person, setPerson] = useState("");
  const [notes, setNotes] = useState("");
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState("");
  const add = async () => {
    if (!position) return setProblem("Choose a role.");
    setProblem("");
    setAdding(true);
    try {
      if (!(await onAdd({ position, person: person.trim(), note: notes.trim() }))) return;
      setPosition("");
      setPerson("");
      setNotes("");
    } finally {
      setAdding(false);
    }
  };
  return (
    <form className="event-staffing-add" aria-label={day ? `Add a role on ${day}` : "Add a role"} onSubmit={(event) => { event.preventDefault(); void add(); }}>
      <Dropdown searchable variant="field" aria-label="Role" value={position} placeholder={rolePlaceholder}
        options={positions} onValueChange={setPosition} />
      <PersonPicker bubble className="event-staffing-add-person" label="Person (optional)" value={person} placeholder={personPlaceholder}
        placeholderId="event-staffing.add-row.person" people={people} availability={availability} date={date} position={position}
        onPick={(choice) => setPerson("assigneeId" in choice ? choice.name : choice.person)} />
      <input aria-label="Role notes" value={notes} maxLength={500} placeholder={notesPlaceholder}
        data-copy-id="event-staffing.add-row.notes" onChange={(event) => setNotes(event.target.value)} />
      <Button type="submit" variant="outline" size="icon" disabled={adding} aria-label={addLabel} title={addLabel}><Plus size={14} aria-hidden="true" /></Button>
      <ErrorText message={problem} />
    </form>
  );
}

function StaffDay({ shift, heading, actions, children }: { shift: EventShift; heading: ReactNode; actions: ReactNode; children: ReactNode }) {
  return (
    <div className="event-staffing-day" data-shift-id={shift.id} role="group" aria-label={heading ? `Staff on ${formatBusinessWeekdayDate(shift.date)}` : "Staff"}>
      {heading && <div className="event-staffing-day-head"><h4>{heading}</h4>{actions}</div>}
      {children}
    </div>
  );
}

// The rows' column headings, on a card with room for one line a role.
function StaffHeads() {
  return (
    <li className="event-staffing-heads" aria-hidden="true">
      <span><T id="event-staffing.column.position">Position</T></span>
      <span><T id="event-staffing.column.person">Person</T></span>
      <span><T id="event-staffing.column.shift">Shift</T></span>
    </li>
  );
}

function StaffRow({ role, shift, positions, people, availability, onSave, onRemove }: {
  role: SheetRole;
  shift: EventShift;
  positions: Option[];
  people: SchedulePerson[];
  availability?: AvailabilityData;
  onSave: (input: RoleInput) => void;
  onRemove: () => void;
}) {
  const assign = useCopy("event-staffing.assign", "Assign");
  const removeLabel = useCopy("event-staffing.remove-role", "Remove {position}", { position: role.position });
  return (
    <li className="event-staffing-row" data-role-id={role.id}>
      <Dropdown searchable variant="quiet" className="event-staffing-position" aria-label="Position" value={role.position}
        onValueChange={(position) => position && position !== role.position && onSave({ position })}
        options={[...(positions.some((option) => option.value === role.position) ? [] : [{ value: role.position, label: role.position, text: role.position }]), ...positions]} />
      <span className="event-staffing-person">
        <PersonPicker bubble value={role.name} placeholder={assign} placeholderId="event-staffing.assign"
          people={people} availability={availability} date={shift.date} time={role.time || dayHours(shift)} position={role.position} currentId={role.assigneeId}
          onPick={(choice) => onSave("assigneeId" in choice ? { assigneeId: choice.assigneeId } : { person: choice.person })} />
        {availability && <UnavailableBadge availability={availability} role={role} date={shift.date} />}
        <BookedBadge role={role} />
      </span>
      <ShiftPicker time={role.time} hours={dayHours(shift)} onSave={(time) => onSave({ time })} />
      <NotePicker note={role.note} onSave={(note) => onSave({ note })} />
      <Button variant="destructive-ghost" size="icon" className="event-staffing-remove" aria-label={removeLabel} title={removeLabel} onClick={onRemove}>
        <Trash2 size={14} aria-hidden="true" />
      </Button>
      {role.note && <p className="event-staffing-note-text">{role.note}</p>}
    </li>
  );
}

// A role's note, behind a button: the row shows the note itself under it.
// Clicking elsewhere saves what was typed, Escape leaves it as it was.
function NotePicker({ note, onSave }: { note: string; onSave: (note: string) => void }) {
  const label = useCopy("event-staffing.column.note", "Note");
  const placeholder = useCopy("event-staffing.note.placeholder", "Note");
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() !== note.trim()) onSave(draft.trim());
  };
  return (
    <span className="event-staffing-note">
      <Button variant="ghost" size="icon" aria-label={label} title={note || label} aria-haspopup="dialog" aria-expanded={draft !== null}
        data-noted={note ? "" : undefined} onClick={() => (draft === null ? setDraft(note) : save())}>
        <StickyNote size={14} aria-hidden="true" />
      </Button>
      {draft !== null && (
        <FloatingPopover className="event-staffing-popover" label="Note" onClose={save}>
          <form onSubmit={(event) => { event.preventDefault(); save(); }}
            onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setDraft(null); } }}>
            <textarea data-autofocus rows={3} maxLength={500} aria-label="Note" value={draft} placeholder={placeholder}
              data-copy-id="event-staffing.note.placeholder" onChange={(event) => setDraft(event.target.value)} />
            <Button shortcut="save" type="submit"><T id="event-staffing.note.save">Save</T></Button>
          </form>
        </FloatingPopover>
      )}
    </span>
  );
}

// A role's shift: its own start and end, or the day's hours until it has them.
// Both boxes empty gives it the day's hours again. Clicking elsewhere saves what
// was entered, Escape leaves it as it was.
function ShiftPicker({ time, hours, onSave }: { time: string; hours: string; onSave: (time: string) => void }) {
  const [draft, setDraft] = useState<{ start: string; end: string } | null>(null);
  const [problem, setProblem] = useState("");
  const missing = useCopy("event-staffing.shift.both", "Enter a start and an end.");
  const open = () => { setProblem(""); setDraft(roleTimes(time || hours)); };
  const save = (leaving: boolean) => {
    if (!draft) return;
    if (Boolean(draft.start) !== Boolean(draft.end)) return leaving ? setDraft(null) : setProblem(missing);
    const before = roleTimes(time || hours);
    setDraft(null);
    if (draft.start !== before.start || draft.end !== before.end) onSave(draft.start ? roleTimeText(draft.start, draft.end) : "");
  };
  return (
    <span className="event-staffing-shift">
      <button type="button" className="event-staffing-shift-trigger" aria-label={`Shift ${time || hours}`} aria-haspopup="dialog" aria-expanded={draft !== null}
        title={time || undefined} data-own={time ? "" : undefined} onClick={() => (draft ? save(true) : open())}>
        <span>{time || hours}</span>
      </button>
      {draft && (
        <FloatingPopover className="event-staffing-popover" label="Shift" onClose={() => save(true)}>
          <form onSubmit={(event) => { event.preventDefault(); save(false); }}
            onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setDraft(null); } }}>
            <FormField label={<T id="event-staffing.shift.start">Start</T>}>
              <TimeInput aria-label="Shift start" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} />
            </FormField>
            <FormField label={<T id="event-staffing.shift.end">End</T>}>
              <TimeInput aria-label="Shift end" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} />
            </FormField>
            <ErrorText message={problem} />
            <Button shortcut="save" type="submit"><T id="event-staffing.shift.save">Save</T></Button>
          </form>
        </FloatingPopover>
      )}
    </span>
  );
}

// The rows for whoever can't edit them: plain text, people as bubbles.
function StaffList({ roles }: { roles: SheetRole[] }) {
  if (!roles.length) return <p className="muted"><T id="event-staffing.no-roles">No roles yet.</T></p>;
  return (
    <ul className="event-staffing-roles">
      {roles.map((role) => (
        <li key={role.id} className="event-staffing-role" data-role-id={role.id}>
          <span className="event-staffing-role-position" title={role.position}>{role.position}</span>
          <span className="event-staffing-role-person"><PersonOnRole role={role} /></span>
          <span className="event-staffing-role-time" title={role.time || undefined}>{role.time}</span>
          <RoleNoteLine note={role.note} />
        </li>
      ))}
    </ul>
  );
}

// The pull/load and setup days default to the day before the event.
const defaultShiftDate = (event: FlowEvent, kind: ShiftKind) =>
  kind === "event_day" ? event.date : addLocalDays(event.date, -1);

function ShiftForm({
  event,
  shift,
  onClose,
  onSave,
}: {
  event: FlowEvent;
  shift?: EventShift;
  onClose: () => void;
  onSave: (input: ShiftInput) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ShiftInput>(() =>
    shift
      ? { kind: shift.kind, date: shift.date, startTime: shift.startTime, endTime: shift.endTime, activities: shift.activities }
      : { kind: "setup", date: defaultShiftDate(event, "setup"), startTime: "", endTime: "", activities: "" },
  );
  const [error, setError] = useState("");
  const set = <K extends keyof ShiftInput>(key: K, value: ShiftInput[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  return (
    <FormDrawer
      onClose={onClose}
      title={shift ? <T id="event-staffing.shift-form.edit-day">Edit Day</T> : <T id="event-staffing.shift-form.add-day">Add Day</T>}
      description={<T id="event-staff.shift-form.times-are-new-york-time">Times are New York time. An end time before the start runs past midnight.</T>}
      onSubmit={async () => {
        if (!draft.date || !draft.startTime || !draft.endTime)
          return setError("Day, date, start and end time are required.");
        try {
          setError("");
          await onSave(draft);
        } catch (err) {
          setError((err as Error).message);
        }
      }}
      error={error}
      saveLabel={<T id="event-staffing.shift-form.save-day">Save day</T>}
      cancelLabel={<T id="event-staff.shift-form.cancel">Cancel</T>}
    >
      <div className="form-grid">
        <FormField label={<T id="event-staff.shift-form.day">Day</T>}>
          <Dropdown
            aria-label="Day"
            value={draft.kind}
            onChange={(e) => {
              const kind = shiftKindSchema.parse(e.target.value);
              set("kind", kind);
              if (!shift) set("date", defaultShiftDate(event, kind));
            }}
          >
            {shiftKindSchema.options.map((kind) => (
              <option key={kind} value={kind}>
                {shiftKindLabels[kind]}
              </option>
            ))}
          </Dropdown>
        </FormField>
        <FormField label={<T id="event-staff.shift-form.date">Date</T>}>
          <input type="date" aria-label="Date" value={draft.date} onChange={(e) => set("date", e.target.value)} />
        </FormField>
        <FormField label={<T id="event-staff.shift-form.start-time">Start time</T>}>
          <TimeInput aria-label="Start time" value={draft.startTime} onChange={(e) => set("startTime", e.target.value)} />
        </FormField>
        <FormField label={<T id="event-staff.shift-form.end-time">End time</T>}>
          <TimeInput aria-label="End time" value={draft.endTime} onChange={(e) => set("endTime", e.target.value)} />
        </FormField>
      </div>
    </FormDrawer>
  );
}

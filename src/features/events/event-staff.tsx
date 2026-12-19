import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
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
import type { SheetRole } from "../../../shared/schedule";
import { editsSchedule } from "../../../shared/visibility";
import { listOptions } from "../../../shared/settings";
import { addLocalDays, formatBusinessWeekdayDate } from "../../../shared/time";
import { LabelT, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FormDrawer, FormField, LoadingSkeleton, Section } from "../../components/shared";
import { confirmDialog } from "../../components/shared/dialog";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { eventStaffApi } from "../../services/event-staff";
import { useBusinessSettings } from "../../services/settings";
import { staffApi } from "../../services/staff";
import { PersonOnRole, RoleLine, RoleNoteLine, SaveOnBlur } from "../staff/staffing-sheet";
import { PersonPicker } from "../staff/person-picker";
import "../staff/schedule.css";
import "./event-staff.css";

// The event page's Staffing card, in the Schedule's look: Staff
// (role, person, time) and Notes, the same roles and Notes as the event's row on
// Staffing › Schedule. View shows record bubbles; the card's Edit turns them into
// the Schedule's role rows and its growing Notes box, and every change saves on
// its own. An event with more than one shift (a prep day) has one Staff block
// per day, under its date. No phases, Production Leads (Event details has them),
// department breakdown or double-booking warnings.
// The card has no Edit of its own: the page's Edit shows the role
// rows (each change still saves on its own), and the add row under the roles
// (Role, Person, Notes, Add) works without Edit.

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
});

export function EventStaffSection({ event, editing = false }: { event: FlowEvent; editing?: boolean }) {
  const roster = useResource(["event-staff", event.id], () => eventStaffApi.roster(event.id));
  const { actor } = usePermissions();
  const [error, setError] = useState("");
  const [shiftForm, setShiftForm] = useState<EventShift | "new" | null>(null);
  const title = <T id="event-staffing.title">Staffing</T>;
  if (roster.error) return <Section title={title}><ErrorText message={roster.error} /></Section>;
  if (!roster.data) return <LoadingSkeleton />;
  const data = roster.data;
  const editable = data.canEdit && editing;
  const roles = data.shifts.flatMap((shift) => shift.slots.map((slot) => asRole(event.id, shift, slot)));
  const filled = roles.filter((role) => role.name).length;
  // Applies a change and shows the saved roster; the Schedule reloads its copy.
  const change = async (run: () => Promise<EventRoster>) => {
    setError("");
    try {
      roster.replace(await run());
      void queryClient.invalidateQueries({ queryKey: ["schedule"] });
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    }
  };
  // Two shifts on one day say which is which.
  const dayHeading = (shift: EventShift) =>
    data.shifts.filter((other) => other.date === shift.date).length > 1
      ? <><LabelT id="labels.shift-kind" value={shift.kind}>{shiftKindLabels[shift.kind]}</LabelT> · {formatBusinessWeekdayDate(shift.date)}</>
      : formatBusinessWeekdayDate(shift.date);
  const removeDay = async (shift: EventShift) => {
    const ok = !shift.slots.length || await confirmDialog({
      title: <T id="event-staffing.remove-day.title" values={{ day: formatBusinessWeekdayDate(shift.date) }}>{"Remove {day} and its roles?"}</T>,
      confirmLabel: <T id="event-staffing.remove-day.confirm">Remove day</T>,
      tone: "danger",
    });
    if (ok) await change(() => eventStaffApi.archiveShift(event.id, shift.id));
  };
  return (
    <Section
      title={title}
      action={
        <div className="page-actions event-staffing-actions">
          <span className="card-chip card-chip--good event-staffing-filled" data-testid="staffing-filled">
            <T id="event-staffing.filled" values={{ filled, total: roles.length }}>{"{filled} of {total} filled"}</T>
          </span>
          {actor && editsSchedule(actor) && (
            <Link className="event-staffing-open" to={`/staffing/schedule?event=${encodeURIComponent(event.id)}`} data-usage="staffing.open">
              <T id="event-staffing.open-in-schedule">Open in Schedule ↗</T>
            </Link>
          )}
        </div>
      }
    >
      <ErrorText message={error} />
      {editable && (
        <p className="event-staffing-hint muted"><T id="event-staffing.saves-on-its-own">Every change saves on its own.</T></p>
      )}
      <div className="event-staffing-frame"><div className="event-staffing" data-mode={editable ? "edit" : "view"}>
        <section className="event-staffing-part event-staffing-staff" aria-label="Staff">
          <p className="event-staffing-label"><T id="event-staffing.staff">Staff</T></p>
          {data.shifts.length === 0 && !editable && (
            <p className="muted"><T id="event-staffing.no-roles">No roles yet.</T></p>
          )}
          {data.shifts.map((shift) => (
            <StaffDay
              key={shift.id}
              eventId={event.id}
              shift={shift}
              heading={data.shifts.length > 1 ? dayHeading(shift) : null}
              editing={editable}
              onChange={(run) => void change(run)}
              onEditDay={() => setShiftForm(shift)}
              onRemoveDay={() => void removeDay(shift)}
            />
          ))}
          {editable && (
            <button type="button" className="link-button event-staffing-add-day" onClick={() => setShiftForm("new")}>
              <Plus size={12} /> <T id="event-staffing.add-day">Add day</T>
            </button>
          )}
        </section>
        <section className="event-staffing-part event-staffing-notes" aria-label="Notes">
          <p className="event-staffing-label"><T id="event-staffing.notes">Notes</T></p>
          {editable
            ? <NotesBox value={data.notes} onSave={(notes) => void change(() => eventStaffApi.setNotes(event.id, notes))} />
            : <p className="event-staffing-notes-text">{data.notes || <span className="not-set"><T id="events.event-detail.not-set">Not set</T></span>}</p>}
        </section>
      </div></div>
      {/* adds at once, without the page's Edit. An event with no
          shift yet gets its event-day shift from the first role, as on the
          Schedule; with several days the role goes on the event day. */}
      {data.canEdit && (
        <StaffAddRow date={event.date} onAdd={(input) => change(() => eventStaffApi.addRole(event.id, {
          ...input,
          shiftId: data.shifts.find((shift) => shift.kind === "event_day")?.id ?? data.shifts[0]?.id,
        }))} />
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
            void queryClient.invalidateQueries({ queryKey: ["schedule"] });
            setShiftForm(null);
          }}
        />
      )}
    </Section>
  );
}

function NotesBox({ value, onSave }: { value: string; onSave: (notes: string) => void }) {
  const placeholder = useCopy("staffing-sheet.notes.placeholder", "Notes");
  return <SaveOnBlur multiline grow aria-label="Notes" value={value} placeholder={placeholder}
    data-copy-id="staffing-sheet.notes.placeholder" onSave={onSave} />;
}

// The add row under the roles, like the pull list's: Role (from the
// Staff positions list), Person (optional; the person picker: a staff member's
// exact name links them, anything else is kept as typed) and Notes (
// the role's note, shown under it), then Add.
function StaffAddRow({ date, onAdd }: { date: string; onAdd: (input: { position: string; person: string; note: string }) => Promise<boolean> }) {
  const settings = useBusinessSettings();
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true });
  const rolePlaceholder = useCopy("event-staffing.add-row.role", "Role");
  const personPlaceholder = useCopy("event-staffing.add-row.person", "Person (optional)");
  const notesPlaceholder = useCopy("event-staffing.add-row.notes", "Notes");
  const [position, setPosition] = useState("");
  const [person, setPerson] = useState("");
  const [notes, setNotes] = useState("");
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState("");
  const positions = listOptions(settings.lists.staff_position).map((option) => ({ value: option.label, label: option.label, text: option.label }));
  const people = (staff.data ?? []).filter((member) => member.active)
    .map(({ id, name, skills }) => ({ id, name, skills: skills.map((skill) => skill.id) }));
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
    <form className="event-staffing-add" aria-label="Add a role" onSubmit={(event) => { event.preventDefault(); void add(); }}>
      <Dropdown searchable variant="field" aria-label="Role" value={position} placeholder={rolePlaceholder}
        options={positions} onValueChange={setPosition} />
      <PersonPicker className="event-staffing-add-person" label="Person (optional)" value={person} placeholder={personPlaceholder}
        placeholderId="event-staffing.add-row.person" people={people} date={date} position={position}
        onPick={(choice) => setPerson("assigneeId" in choice ? choice.name : choice.person)} />
      <input aria-label="Role notes" value={notes} maxLength={500} placeholder={notesPlaceholder}
        data-copy-id="event-staffing.add-row.notes" onChange={(event) => setNotes(event.target.value)} />
      <Button type="submit" disabled={adding}><Plus size={14} /><T id="event-staffing.add-row.add">Add</T></Button>
      <ErrorText message={problem} />
    </form>
  );
}

function AddRole({ label, shiftId, onAdd }: { label: string | null; shiftId?: string; onAdd: (position: string, shiftId?: string) => void }) {
  const settings = useBusinessSettings();
  const addRole = useCopy("staffing-sheet.role.add", "Add role");
  const positions = listOptions(settings.lists.staff_position).map((option) => ({ value: option.label, label: option.label, text: option.label }));
  return (
    <div className="sheet-role-actions">
      <Dropdown searchable variant="filter" aria-label={label ? `${addRole} (${label})` : addRole} value="" placeholder={<><Plus size={16} aria-hidden="true" />{addRole}</>}
        onValueChange={(position) => position && onAdd(position, shiftId)} options={positions} />
    </div>
  );
}

function StaffDay({ eventId, shift, heading, editing, onChange, onEditDay, onRemoveDay }: {
  eventId: string;
  shift: EventShift;
  heading: ReactNode;
  editing: boolean;
  onChange: (run: () => Promise<EventRoster>) => void;
  onEditDay: () => void;
  onRemoveDay: () => void;
}) {
  const settings = useBusinessSettings();
  const staff = useResource(["staff"], () => staffApi.list(), { enabled: editing });
  const positions = listOptions(settings.lists.staff_position).map((option) => ({ value: option.label, label: option.label }));
  const roles = shift.slots.map((slot) => asRole(eventId, shift, slot));
  const roleChars = Math.max(0, ...roles.map((role) => role.position.length));
  const people = (staff.data ?? []).filter((member) => member.active)
    .map(({ id, name, skills }) => ({ id, name, skills: skills.map((skill) => skill.id) }));
  const dayLabel = formatBusinessWeekdayDate(shift.date);
  return (
    <div className="event-staffing-day" data-shift-id={shift.id} role="group" aria-label={heading ? `Staff on ${dayLabel}` : "Staff"}>
      {(heading || editing) && (
        <div className="event-staffing-day-head">
          {heading && <h4>{heading}</h4>}
          {editing && (
            <span className="event-staffing-day-actions">
              <button type="button" className="link-button" onClick={onEditDay}><T id="event-staffing.edit-day">Edit day</T></button>
              <button type="button" className="link-button" onClick={onRemoveDay}><T id="event-staffing.remove-day">Remove day</T></button>
            </span>
          )}
        </div>
      )}
      {editing ? (
        <>
          <ErrorText message={staff.error} />
          <ul className="sheet-roles">
            {roles.map((role) => (
              <RoleLine key={role.id} role={role} positions={positions} roleChars={roleChars} highlighted={false}
                people={{ staff: people, date: shift.date }}
                onSave={(input) => onChange(() => eventStaffApi.updateRole(eventId, role.id, input))}
                onRemove={() => onChange(() => eventStaffApi.removeRole(eventId, role.id))} />
            ))}
          </ul>
          <AddRole label={heading ? dayLabel : null} shiftId={shift.id}
            onAdd={(position, shiftId) => onChange(() => eventStaffApi.addRole(eventId, { position, shiftId }))} />
        </>
      ) : roles.length ? (
        <ul className="event-staffing-roles">
          {roles.map((role) => (
            <li key={role.id} className="event-staffing-role" data-role-id={role.id}>
              <span className="event-staffing-position" title={role.position}>{role.position}</span>
              <span className="event-staffing-person"><PersonOnRole role={role} /></span>
              <span className="event-staffing-time" title={role.time || undefined}>{role.time}</span>
              <RoleNoteLine note={role.note} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted"><T id="event-staffing.no-roles">No roles yet.</T></p>
      )}
    </div>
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
      title={shift ? <T id="event-staffing.shift-form.edit-day">Edit day</T> : <T id="event-staffing.shift-form.add-day">Add day</T>}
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

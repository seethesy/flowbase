import { CalendarDays, ChevronRight, Plus } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { listOptions } from "../../../shared/settings";
import {
  collapsedRowSummary,
  defaultRoleTime,
  otherBookings,
  roleIsFor,
  roleWindow,
  type SchedulePerson,
  type SheetEvent,
  type SheetRole,
  type StaffingSheet as Sheet,
} from "../../../shared/schedule";
import { workState, type AvailabilityData } from "../../../shared/availability";
import { formatBusinessInstant, formatBusinessWeekdayDate } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { AutoGrowTextarea, ErrorText, LoadingSkeleton, RecordBubble, EmptyState } from "../../components/shared";
import { fromRowControl } from "../../components/shared/row-open";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { scheduleApi } from "../../services/schedule";
import { useBusinessSettings } from "../../services/settings";
import { confirmClientEvent, confirmInternalSwitch } from "../events/record-confirm";
import { PersonPicker } from "./person-picker";
import { firstOfDay, newRole, rowsWithDrafts, type RowDraft, type RowError } from "./sheet-draft";
import { useDraftBookings, useSheetEditing, type SheetEditing, type SheetFocus, type SheetNotice } from "./sheet-editing";
import { useSheetRowFolds, type SheetRowFolds } from "./sheet-row-folds";
import { uuidPattern } from "../../../shared/app-usage";
import { usageStep } from "../../app/usage";

// Staffing › Schedule's List view: one row per event with Date, Event
// (name and phases), Staff (roles: person and time) and Notes. Rows are plain
// text where events and people are record bubbles; with a person chosen, only
// their shifts show. Whoever may edit the schedule selects rows with a click
// (Shift for a range, Space on the keyboard) and opens them for editing from
// the card's heading (sheet-editing.tsx). A day's date shows once, on its first
// listed row. A row's chevron collapses it to one line (date, event, fill
// count, phases), and the heading's fold button acts on every listed row.

const ALL = "all";

// A role whose person can't work (all or part of) its time.
export function UnavailableBadge({ availability, role, date }: {
  availability: AvailabilityData; role: Pick<SheetRole, "assigneeId" | "time">; date: string;
}) {
  if (!role.assigneeId) return null;
  const { state, hint } = workState(availability, role.assigneeId, date, roleWindow(role.time));
  if (state === "available") return null;
  return <span className="unavailable-badge" title={hint} data-state={state}><T id="schedule.role.unavailable">unavailable</T></span>;
}

// A role whose person is already booked on another event at that time.
export function BookedBadge({ role }: { role: Pick<SheetRole, "eventId" | "conflicts"> }) {
  const elsewhere = useCopy("schedule.role.booked.elsewhere", "another event");
  const bookings = otherBookings(role);
  if (!bookings.length) return null;
  const line = (booking: (typeof bookings)[number]) =>
    `${booking.eventTitle ?? elsewhere}, ${formatBusinessInstant(booking.startsAt)}–${formatBusinessInstant(booking.endsAt)}`;
  return (
    <span className="unavailable-badge booked-badge" title={bookings.map(line).join("\n")} data-state="off">
      <T id="schedule.role.booked" values={{ event: bookings[0].eventTitle ?? elsewhere }}>{"already booked: {event}"}</T>
    </span>
  );
}

// What a role line saves: its position, person (a staff member by id, or typed
// text; "" is No one yet), time or note.
export type RoleInput = { position?: string; person?: string; assigneeId?: string; time?: string; note?: string };

// A role as the change leaves it, shown at once; the server's row
// then takes its place.
export function roleAfter(role: SheetRole, input: RoleInput, staff: SchedulePerson[]): SheetRole {
  return {
    ...role,
    ...(input.position !== undefined && { position: input.position }),
    ...(input.time !== undefined && { time: input.time }),
    ...(input.note !== undefined && { note: input.note }),
    // Whether the change leaves them booked elsewhere comes with the answer.
    ...((input.person !== undefined || input.assigneeId !== undefined || input.time !== undefined) && { conflicts: [] }),
    // A typed person shows as typed; the server links a matching name.
    ...(input.person !== undefined && { personName: input.person, name: input.person, assigneeId: null }),
    ...(input.assigneeId !== undefined && {
      assigneeId: input.assigneeId, personName: "", name: staff.find((person) => person.id === input.assigneeId)?.name ?? "",
    }),
  };
}

// The position's note in Edit: + Note opens a one-line box under the role; a
// role with a note shows its box, and emptying it removes the note.
function RoleNote({ note, onChange }: { note: string; onChange: (note: string) => void }) {
  const [adding, setAdding] = useState(false);
  const placeholder = useCopy("staffing-sheet.role.note.placeholder", "Note on this position");
  if (!note && !adding) {
    return (
      <button type="button" className="link-button sheet-role-note-add" onClick={() => setAdding(true)}>
        <Plus size={14} aria-hidden="true" /><T id="staffing-sheet.role.note.add">Note</T>
      </button>
    );
  }
  return (
    <span className="sheet-role-note" onFocus={() => setAdding(true)} onBlur={() => setAdding(false)}>
      <input aria-label="Position Note" value={note} autoFocus={adding} maxLength={500} placeholder={placeholder}
        data-copy-id="staffing-sheet.role.note.placeholder" onChange={(event) => onChange(event.target.value)} />
    </span>
  );
}

function RoleLine({ role, positions, roleChars, highlighted, people, error, onChange, onRemove }: {
  role: SheetRole;
  // Who the person picker offers; with availability they
  // come grouped by who can work the role.
  people: { staff: SchedulePerson[]; availability?: AvailabilityData; date: string };
  positions: { value: string; label: string }[];
  // The longest role name, so every role box shows it in full.
  roleChars: number;
  highlighted: boolean;
  error: RowError | null;
  onChange: (input: RoleInput) => void;
  onRemove: () => void;
}) {
  const noOne = useCopy("staffing-sheet.role.no-one", "No one yet");
  const timePlaceholder = useCopy("staffing-sheet.role.time.placeholder", "Time");
  const removeLabel = useCopy("staffing-sheet.role.remove", "Remove Role");
  return (
    <li className={`sheet-role${highlighted ? " is-highlighted" : ""}`} data-role-id={role.id}
      style={{ "--role-chars": Math.max(roleChars, role.position.length) } as CSSProperties}>
      <span className="sheet-role-pick">
        <Dropdown searchable aria-label="Role" value={role.position} onValueChange={(position) => position && onChange({ position })}
          options={[...(positions.some((option) => option.value === role.position) ? [] : [{ value: role.position, label: role.position, text: role.position }]),
            ...positions.map((option) => ({ ...option, text: option.label }))]} />
      </span>
      <PersonPicker className="sheet-person" value={role.name} placeholder={noOne} placeholderId="staffing-sheet.role.no-one"
        people={people.staff} availability={people.availability} date={people.date} time={role.time}
        currentId={role.assigneeId}
        onPick={(choice) => onChange("assigneeId" in choice ? { assigneeId: choice.assigneeId } : { person: choice.person })} />
      {people.availability && <UnavailableBadge availability={people.availability} role={role} date={people.date} />}
      <BookedBadge role={role} />
      <input aria-label="Time" className="sheet-time" value={role.time} maxLength={100} placeholder={timePlaceholder}
        data-copy-id="staffing-sheet.role.time.placeholder" onChange={(event) => onChange({ time: event.target.value })} />
      <button type="button" className="sheet-remove" aria-label={removeLabel} onClick={onRemove}>×</button>
      <RoleNote note={role.note} onChange={(note) => onChange({ note })} />
      {error && <span className="sheet-role-error"><ErrorText message={error.message} /></span>}
    </li>
  );
}

// The chevron at the start of a row's Date cell: pointing down while the row
// is open, right while it is collapsed.
function RowFold({ title, collapsed, onToggle }: { title: string; collapsed: boolean; onToggle: () => void }) {
  const collapse = useCopy("staffing-sheet.row.collapse", "Collapse {title}", { title });
  const expand = useCopy("staffing-sheet.row.expand", "Expand {title}", { title });
  return (
    <button type="button" className="sheet-row-fold" aria-expanded={!collapsed} aria-label={collapsed ? expand : collapse} onClick={onToggle}>
      <ChevronRight size={14} aria-hidden="true" className={collapsed ? undefined : "is-open"} />
    </button>
  );
}

// A collapsed row's Staff and Notes columns as one line: "4 of 5 filled",
// amber while a role has no one, then the event's phases, or Internal. Notes
// are hidden.
function CollapsedSummary({ event }: { event: SheetEvent }) {
  const summary = collapsedRowSummary(event);
  const phases = summary.phases.join(" · ");
  return (
    <td className="sheet-collapsed" colSpan={2}>
      <span className={summary.short ? "sheet-collapsed-filled is-short" : "sheet-collapsed-filled"}>
        <T id="staffing-sheet.collapsed.filled" values={{ filled: summary.filled, total: summary.total }}>{"{filled} of {total} filled"}</T>
      </span>
      {summary.internal
        ? <span className="sheet-collapsed-detail"><T id="staffing-sheet.event.internal">Internal</T></span>
        : phases && <span className="sheet-collapsed-detail" title={phases}>{phases}</span>}
    </td>
  );
}

// Why a row wasn't saved, with what someone else saved in its place.
function RowProblem({ error }: { error: RowError }) {
  return (
    <div className="sheet-row-error">
      <ErrorText message={error.message} />
      {error.theirs && error.theirs.length > 0 && <>
        <p><T id="staffing-sheet.error.theirs">They saved this where you typed something else. Saving again replaces it with yours:</T></p>
        <ul>{error.theirs.map((value, i) => <li key={i}>{value.removed ? <T id="staffing-sheet.error.role-removed" values={{ role: value.text }}>{"{role} (role removed)"}</T> : value.text}</li>)}</ul>
      </>}
    </div>
  );
}

// A row open for editing. Every box writes into the row's draft; the heading's
// Save Changes saves it.
function EditRow({ row, event, saving, roleChars, staff, availability, person, focus, onFocused, collapsed, onFold, rowClass, onChange }: {
  row: RowDraft;
  // The draft, with who on it is already booked.
  event: SheetEvent;
  saving: boolean;
  roleChars: number;
  staff: SchedulePerson[];
  availability: AvailabilityData;
  person: SchedulePerson | null;
  focus: SheetFocus;
  onFocused: () => void;
  collapsed: boolean;
  onFold: () => void;
  rowClass: string;
  onChange: (next: (event: SheetEvent) => SheetEvent) => void;
}) {
  const settings = useBusinessSettings();
  const positions = listOptions(settings.lists.staff_position).map((option) => ({ value: option.label, label: option.label }));
  const phasePlaceholder = useCopy("staffing-sheet.phase.placeholder", "e.g. 7AM–10AM Early load-in");
  const notesPlaceholder = useCopy("staffing-sheet.notes.placeholder", "Notes");
  const removePhase = useCopy("staffing-sheet.phase.remove", "Remove Phase");
  const addRole = useCopy("staffing-sheet.role.add", "Add Role");
  const line = useRef<HTMLTableRowElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  // The phase + Add Phase just added, which takes the keyboard.
  const [addedPhase, setAddedPhase] = useState<number | null>(null);
  const { error } = row;
  useEffect(() => {
    if (focus?.eventId !== row.base.id) return;
    const role = focus.roleId && line.current?.querySelector<HTMLElement>(`[data-role-id="${CSS.escape(focus.roleId)}"] .sheet-time`);
    if (role) role.focus();
    else title.current?.focus();
    if (focus.at === "new-title") title.current?.select();
    onFocused();
  }, [focus, onFocused, row.base.id]);
  const edit = (input: Partial<SheetEvent>) => onChange((current) => ({ ...current, ...input }));
  const setRoles = (next: (roles: SheetRole[]) => SheetRole[]) => onChange((current) => ({ ...current, roles: next(current.roles) }));
  const setInternal = async (internal: boolean) => {
    // Checked, the event's type becomes Internal; cleared, it has no type and is
    // a client event. Each asks as the event page does, unless it only goes back
    // to what is saved.
    if (!row.isNew && internal !== row.base.internal && !(await (internal ? confirmInternalSwitch(event.id) : confirmClientEvent()))) return;
    edit({ internal });
  };
  const filled = event.roles.filter((role) => role.name).length;
  // An edited row always says its day, also when the row above has the same one.
  const dateCell = (
    <td className="sheet-date">
      <span className="sheet-date-line">
        <RowFold title={event.title} collapsed={collapsed} onToggle={onFold} />
        <span className="sheet-day">{formatBusinessWeekdayDate(event.date)}</span>
      </span>
      {!collapsed && <input type="date" aria-label="Date" value={event.date}
        onChange={(change) => change.target.value && edit({ date: change.target.value })} />}
    </td>
  );
  if (collapsed) {
    return (
      <tr className={rowClass} data-event-id={event.id} data-editing="" data-collapsed="">
        {dateCell}
        <td className="sheet-event"><span className="sheet-collapsed-name" title={event.title}>{event.title}</span></td>
        <CollapsedSummary event={event} />
      </tr>
    );
  }
  return (
    // While the row is saved, typing in it would be lost.
    <tr ref={line} className={rowClass} data-event-id={event.id} data-editing="" inert={saving} aria-busy={saving}>
      {dateCell}
      <td className="sheet-event">
        {error && !error.field && !event.roles.some((role) => role.id === error.roleId) && <RowProblem error={error} />}
        <AutoGrowTextarea ref={title} aria-label="Event Name" aria-invalid={error?.field === "title" || undefined} className="sheet-title"
          value={event.title} maxLength={200} onChange={(change) => edit({ title: change.target.value.replace(/\n/g, " ") })} />
        {error?.field === "title" && <ErrorText message={error.message} />}
        <label className="sheet-internal">
          <RoundCheck checked={event.internal} onChange={(change) => void setInternal(change.target.checked)} />
          <T id="staffing-sheet.event.internal">Internal</T>
        </label>
        <ul className="sheet-phases">
          {event.phases.map((phase, i) => (
            <li key={i}>
              <input aria-label="Phase" value={phase} maxLength={200} autoFocus={i === addedPhase} placeholder={phasePlaceholder}
                data-copy-id="staffing-sheet.phase.placeholder"
                onChange={(change) => edit({ phases: event.phases.map((old, j) => (j === i ? change.target.value : old)) })} />
              <button type="button" className="sheet-remove" aria-label={removePhase} onClick={() => edit({ phases: event.phases.filter((_, j) => j !== i) })}>×</button>
            </li>
          ))}
        </ul>
        {event.phases.length < 30 && (
          <button type="button" className="link-button" onClick={() => { setAddedPhase(event.phases.length); edit({ phases: [...event.phases, ""] }); }}>
            <Plus size={16} aria-hidden="true" /><T id="staffing-sheet.phase.add">Add Phase</T>
          </button>
        )}
      </td>
      <td className="sheet-staff">
        <ul className="sheet-roles">
          {event.roles.map((role) => (
            <RoleLine key={role.id} role={role} positions={positions} roleChars={roleChars}
              people={{ staff, availability, date: event.date }}
              highlighted={person !== null && roleIsFor(role, person)}
              error={error?.roleId === role.id ? error : null}
              onChange={(input) => setRoles((roles) => roles.map((each) => (each.id === role.id ? roleAfter(each, input, staff) : each)))}
              onRemove={() => setRoles((roles) => roles.filter((each) => each.id !== role.id))} />
          ))}
        </ul>
        <div className="sheet-role-actions">
          <Dropdown searchable variant="button" aria-label={addRole} value="" placeholder={<><Plus size={16} aria-hidden="true" />{addRole}</>}
            onValueChange={(position) => position && setRoles((roles) => [...roles, newRole(event, position, defaultRoleTime(event.phases))])}
            options={positions.map((option) => ({ ...option, text: option.label }))} />
          <span className="sheet-filled">
            <T id="staffing-sheet.roles.filled" values={{ filled, total: event.roles.length }}>{"{filled} of {total} roles filled"}</T>
          </span>
        </div>
      </td>
      <td className="sheet-notes">
        <AutoGrowTextarea fillRow aria-label="Notes" value={event.notes} maxLength={5000} placeholder={notesPlaceholder} data-copy-id="staffing-sheet.notes.placeholder"
          onChange={(change) => edit({ notes: change.target.value })} />
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// The rows as they read. Text wraps, notes show in full,
// phases are plain lines; events and people linked to a user are bubbles.

// The person stays on one line, cut off with "…" (whole on hover).
export function PersonOnRole({ role }: { role: SheetRole }) {
  if (role.assigneeId) return <RecordBubble kind="person" id={role.assigneeId} oneLine>{role.name}</RecordBubble>;
  if (role.personName) return <span className="sheet-view-typed" title={role.personName}>{role.personName}</span>;
  return <span className="sheet-no-one"><T id="staffing-sheet.role.no-one">No one yet</T></span>;
}

// A position's note in View, a muted line under the role that wraps.
export function RoleNoteLine({ note }: { note: string }) {
  if (!note) return null;
  return <span className="sheet-view-note"><span aria-hidden="true">↳ </span>{note}</span>;
}

// A role's text on one line, cut off with "…" when it doesn't fit;
// the whole text shows on hover and stays in the page for screen readers.
function OneLine({ className, text }: { className: string; text: string }) {
  return <span className={className} title={text || undefined}>{text}</span>;
}

// What makes a row one that a click or Space selects: anywhere on it but its
// links and buttons, and not at the end of marking some of its text. Nothing for
// someone who may not edit the schedule.
export type RowSelection = { selected: boolean; toggle: (range: boolean) => void } | null;
function selectProps(selection: RowSelection) {
  if (!selection) return {};
  return {
    tabIndex: 0,
    "aria-selected": selection.selected,
    // Shift extends the selection of rows, not of text.
    onMouseDown: (event: MouseEvent<HTMLElement>) => { if (event.shiftKey && !fromRowControl(event)) event.preventDefault(); },
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (event.defaultPrevented || fromRowControl(event)) return;
      const marked = window.getSelection();
      if (!event.shiftKey && marked && !marked.isCollapsed && event.currentTarget.contains(marked.anchorNode)) return;
      selection.toggle(event.shiftKey);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== " " || event.target !== event.currentTarget) return;
      event.preventDefault();
      selection.toggle(event.shiftKey);
    },
  };
}
const SelectedMark = ({ selection }: { selection: RowSelection }) =>
  selection?.selected ? <span className="sr-only"><T id="staffing-sheet.row.selected">Selected</T></span> : null;

// A row's day. On the day's later rows it is out of sight on screen, and still
// there for a screen reader and on paper.
function RowDate({ date, first }: { date: string; first: boolean }) {
  return <span className={first ? "sheet-view-date" : "sheet-view-date is-repeated"}>{formatBusinessWeekdayDate(date)}</span>;
}

function ViewRow({ event, firstOfDay, selection, rowClass, collapsed, onFold, availability }: {
  event: SheetEvent; firstOfDay: boolean; selection: RowSelection; rowClass: string;
  collapsed: boolean; onFold: () => void; availability: AvailabilityData;
}) {
  const filled = event.roles.filter((role) => role.name).length;
  const dateCell = (
    <td className="sheet-date">
      <span className="sheet-date-line">
        <RowFold title={event.title} collapsed={collapsed} onToggle={onFold} />
        <RowDate date={event.date} first={firstOfDay} />
        <SelectedMark selection={selection} />
      </span>
    </td>
  );
  if (collapsed) {
    return (
      <tr data-event-id={event.id} data-collapsed="" className={rowClass} {...selectProps(selection)}>
        {dateCell}
        <td className="sheet-event"><RecordBubble kind="event" id={event.id} oneLine>{event.title}</RecordBubble></td>
        <CollapsedSummary event={event} />
      </tr>
    );
  }
  return (
    <tr data-event-id={event.id} className={rowClass} {...selectProps(selection)}>
      {dateCell}
      <td className="sheet-event">
        <RecordBubble kind="event" id={event.id}>{event.title}</RecordBubble>
        {event.internal && <span className="pill pill--neutral sheet-view-internal"><T id="staffing-sheet.event.internal">Internal</T></span>}
        {event.phases.length > 0 && <ul className="sheet-view-phases">{event.phases.map((phase, i) => <li key={`${i}-${phase}`}>{phase}</li>)}</ul>}
      </td>
      <td className="sheet-staff">
        {event.roles.length > 0 && (
          <ul className="sheet-view-roles">
            {event.roles.map((role) => (
              <li key={role.id} className="sheet-view-role" data-role-id={role.id}>
                <OneLine className="sheet-view-position" text={role.position} />
                <span className="sheet-view-person"><PersonOnRole role={role} /><UnavailableBadge availability={availability} role={role} date={event.date} /><BookedBadge role={role} /></span>
                <OneLine className="sheet-view-time" text={role.time} />
                <RoleNoteLine note={role.note} />
              </li>
            ))}
          </ul>
        )}
        <span className="sheet-filled">
          <T id="staffing-sheet.roles.filled" values={{ filled, total: event.roles.length }}>{"{filled} of {total} roles filled"}</T>
        </span>
      </td>
      <td className="sheet-notes"><p className="sheet-view-notes">{event.notes}</p></td>
    </tr>
  );
}

// The Staff column's header names its three parts, Role, Person and
// Time, laid out like the role lines below them.
function StaffHeads() {
  return (
    <span className="sheet-view-role sheet-staff-heads">
      <span className="sheet-view-position"><T id="staffing-sheet.column.role">Role</T></span>
      <span className="sheet-view-person"><T id="staffing-sheet.column.person">Person</T></span>
      <span className="sheet-view-time"><T id="staffing-sheet.column.time">Time</T></span>
    </span>
  );
}

const classes = (...names: (string | false)[]) => names.filter(Boolean).join(" ");

function SheetTable({ rows, focusedId, folds, data, person, editing }: {
  rows: SheetEvent[]; focusedId: string | null; folds: SheetRowFolds; data: Sheet; person: SchedulePerson | null; editing: SheetEditing;
}) {
  const withBookings = useDraftBookings(editing.drafts);
  const first = firstOfDay(rows);
  // Every role box fits the longest role on the sheet.
  const roleChars = Math.max(0, ...rows.flatMap((event) => event.roles.map((role) => role.position.length)));
  return (
    <table className="sheet-table sheet-table--view" aria-label="Staffing Sheet">
      <thead>
        <tr>
          <th><T id="staffing-sheet.column.date">Date</T></th>
          <th><T id="staffing-sheet.column.event">Event</T></th>
          <th><StaffHeads /></th>
          <th><T id="staffing-sheet.column.notes">Notes</T></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((event, index) => {
          const collapsed = folds.collapsed(event.id);
          const onFold = () => folds.set([event.id], !collapsed);
          const row = editing.drafts.find((each) => each.base.id === event.id);
          const selection = selectionOf(editing, event.id);
          const rowClass = classes(event.id === focusedId && "is-focused", collapsed && "is-collapsed", Boolean(row) && "is-editing",
            Boolean(selection?.selected) && "is-selected", first[index + 1] === false && "is-day-continued");
          return row
            ? <EditRow key={event.id} row={row} event={withBookings(row.draft)} saving={editing.saving} roleChars={roleChars} staff={data.staff}
                availability={data} person={person} focus={editing.focus} onFocused={editing.focused} collapsed={collapsed} onFold={onFold}
                rowClass={rowClass} onChange={(next) => editing.change(event.id, next)} />
            : <ViewRow key={event.id} event={event} firstOfDay={first[index]} selection={selection} rowClass={rowClass} availability={data}
                collapsed={collapsed} onFold={onFold} />;
        })}
      </tbody>
    </table>
  );
}
// Rows are selected before editing starts, not during it.
const selectionOf = (editing: SheetEditing, id: string): RowSelection =>
  editing.canEdit && !editing.drafts.length ? { selected: editing.selected.includes(id), toggle: (range) => editing.toggle(id, range) } : null;

// One person's shifts, one row per event they work: Date, Event, their
// Role and time (two roles on one event share the row) and the event's Notes.
// No phases and no other staff.
export function personShifts(events: SheetEvent[], person: SchedulePerson) {
  return events.flatMap((event) => {
    const roles = event.roles.filter((role) => roleIsFor(role, person));
    return roles.length ? [{ event, roles }] : [];
  });
}

function PersonTable({ shifts, editing }: { shifts: ReturnType<typeof personShifts>; editing: SheetEditing }) {
  const first = firstOfDay(shifts.map(({ event }) => event));
  return (
    <table className="sheet-table sheet-table--person" aria-label="Person's Shifts">
      <thead>
        <tr>
          <th><T id="staffing-sheet.column.date">Date</T></th>
          <th><T id="staffing-sheet.column.event">Event</T></th>
          <th><T id="staffing-sheet.column.role-and-time">Role and Time</T></th>
          <th><T id="staffing-sheet.column.notes">Notes</T></th>
        </tr>
      </thead>
      <tbody>
        {shifts.map(({ event, roles }, index) => {
          const selection = selectionOf(editing, event.id);
          return <tr key={event.id} data-event-id={event.id} {...selectProps(selection)}
            className={classes(Boolean(selection?.selected) && "is-selected", first[index + 1] === false && "is-day-continued")}>
            <td className="sheet-date"><RowDate date={event.date} first={first[index]} /><SelectedMark selection={selection} /></td>
            <td className="sheet-event"><RecordBubble kind="event" id={event.id}>{event.title}</RecordBubble></td>
            <td className="sheet-staff">
              <ul className="sheet-view-roles">
                {roles.map((role) => (
                  <li key={role.id} className="sheet-person-role" data-role-id={role.id}>
                    <strong title={role.position}>{role.position}</strong>
                    {role.time && <OneLine className="sheet-view-time" text={role.time} />}
                    <RoleNoteLine note={role.note} />
                  </li>
                ))}
              </ul>
            </td>
            <td className="sheet-notes"><p className="sheet-view-notes">{event.notes}</p></td>
          </tr>;
        })}
      </tbody>
    </table>
  );
}

// What the last save did.
function SaveNotice({ notice }: { notice: SheetNotice }) {
  return (
    <span role="status" className="sheet-saved">
      {notice && (notice.failed.length
        ? <>
          {notice.saved.length > 0 && <><T id="staffing-sheet.saved.some" values={{ events: notice.saved.join(", ") }}>{"Saved: {events}."}</T>{" "}</>}
          <T id="staffing-sheet.saved.not" values={{ events: notice.failed.join(", ") }}>{"Not saved: {events}."}</T>
        </>
        : <T id="staffing-sheet.saved">Saved</T>)}
    </span>
  );
}

// `focusEventId` (the event page's Open in Schedule) scrolls that
// event's row into view and marks it; a past event turns on Show past first.
// `folds` (which rows are collapsed) and `editing` (which are selected or open
// for editing) are shared with the card's heading; the sheet keeps its own
// without them.
export function StaffingSheet({ focusEventId, folds, editing }: { focusEventId?: string; folds?: SheetRowFolds; editing?: SheetEditing }) {
  const ownFolds = useSheetRowFolds();
  const rowFolds = folds ?? ownFolds;
  const ownEditing = useSheetEditing(rowFolds);
  const edits = editing ?? ownEditing;
  const [past, setPast] = useState(false);
  const sheet = useResource(["schedule", "sheet", past], () => scheduleApi.sheet(past));
  const focused = useRef<string | null>(null);
  const [focusedRow, setFocusedRow] = useState<string | null>(null);
  // Opened for one event: the staffing workflow starts (App usage analytics).
  useEffect(() => {
    if (focusEventId && uuidPattern.test(focusEventId)) usageStep("staffing.opened", { kind: "event", id: focusEventId });
  }, [focusEventId]);
  useEffect(() => {
    if (!focusEventId || focused.current === focusEventId || !sheet.data) return;
    if (!sheet.data.events.some((event) => event.id === focusEventId)) {
      if (!past) setPast(true);
      return;
    }
    const row = document.querySelector<HTMLElement>(`.staffing-sheet tr[data-event-id="${CSS.escape(focusEventId)}"]`);
    if (!row) return;
    focused.current = focusEventId;
    row.scrollIntoView({ block: "center" });
    setFocusedRow(focusEventId);
  }, [focusEventId, sheet.data, past]);
  const [personId, setPersonId] = useState(ALL);
  const allStaff = useCopy("staffing-sheet.person-filter.all", "All Staff");
  const data = sheet.data;
  const person = data?.staff.find((member) => member.id === personId) ?? null;
  const { drafts, list: listEditable, focus, focused: onFocused } = edits;
  const rows = !data ? [] : rowsWithDrafts(person ? data.events.filter((event) => event.roles.some((role) => roleIsFor(role, person))) : data.events, drafts);
  // One person's shifts, until a row is opened for editing.
  const mine = data && person && !drafts.length ? personShifts(data.events, person) : null;
  // The rows the heading's fold button acts on: none while one person's
  // shifts show.
  const listedKey = mine ? "" : rows.map((event) => event.id).join(",");
  const listRows = rowFolds.list;
  useEffect(() => {
    listRows(listedKey ? listedKey.split(",") : []);
    return () => listRows([]);
  }, [listRows, listedKey]);
  const loaded = Boolean(data);
  useEffect(() => { if (loaded) listEditable(rows); });
  // After Cancel or Save Changes the keyboard is back on the first of those rows.
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus?.at !== "row") return;
    area.current?.querySelector<HTMLElement>(`tr[data-event-id="${CSS.escape(focus.eventId)}"]`)?.focus({ preventScroll: true });
    onFocused();
  }, [focus, onFocused]);
  if (sheet.error) return <ErrorText message={sheet.error} />;
  if (!data) return <LoadingSkeleton />;
  // With a person: one shift per event they work.
  const shifts = mine ? mine.length
    : person ? rows.flatMap((event) => event.roles).filter((role) => roleIsFor(role, person)).length
    : data.events.reduce((sum, event) => sum + event.roles.length, 0);
  return (
    <div ref={area} className="staffing-sheet" data-mode={drafts.length ? "edit" : "view"}>
      <div className="sheet-toolbar">
        <Dropdown searchable variant="filter" aria-label="Person Filter" value={personId} onValueChange={(value) => setPersonId(value || ALL)}
          options={[{ value: ALL, label: allStaff, text: allStaff }, ...data.staff.map((member) => ({ value: member.id, label: member.name, text: member.name }))]} />
        {person && <RecordBubble kind="person" id={person.id}>{person.name}</RecordBubble>}
        <span className="sheet-count" data-testid="sheet-count">
          {person
            ? <Plural id="staffing-sheet.person-filter.shifts" count={shifts} one="{count} shift" other="{count} shifts" />
            : <Plural id="staffing-sheet.person-filter.roles" count={shifts} one="{count} role" other="{count} roles" />}
        </span>
        <label className="checkbox-filter"><RoundCheck checked={past} onChange={(event) => setPast(event.target.checked)} /><T id="staffing-sheet.show-past">Show Past</T></label>
        <SaveNotice notice={edits.notice} />
      </div>
      <ErrorText message={edits.error} />
      {!rows.length ? (
        <EmptyState icon={CalendarDays} title={person
          ? <T id="staffing-sheet.none-for-person">No events with a role for this person.</T>
          : <T id="staffing-sheet.none">No upcoming events. + Add event adds one.</T>} />
      ) : mine ? (
        <PersonTable shifts={mine} editing={edits} />
      ) : (
        <SheetTable rows={rows} focusedId={focusedRow} folds={rowFolds} data={data} person={person} editing={edits} />
      )}
    </div>
  );
}

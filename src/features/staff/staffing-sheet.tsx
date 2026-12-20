import { CalendarDays, ChevronRight, Plus } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { listOptions } from "../../../shared/settings";
import {
  collapsedRowSummary,
  roleIsFor,
  roleWindow,
  type SchedulePerson,
  type SheetEvent,
  type SheetEventUpdate,
  type SheetRole,
  type StaffingSheet as Sheet,
} from "../../../shared/schedule";
import { workState, type AvailabilityData } from "../../../shared/availability";
import { formatBusinessDate, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { AutoGrowTextarea, confirmDialog, ErrorText, LoadingSkeleton, RecordBubble, EmptyState } from "../../components/shared";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { deletionsApi } from "../../services/deletions";
import { scheduleApi } from "../../services/schedule";
import { useBusinessSettings } from "../../services/settings";
import { queryClient } from "../../app/queryClient";
import { optimistic } from "../../app/optimistic";
import { confirmClientEvent, confirmInternalSwitch } from "../events/record-confirm";
import { PersonPicker } from "./person-picker";
import { useSheetRowFolds, type SheetRowFolds } from "./sheet-row-folds";
import { uuidPattern } from "../../../shared/app-usage";
import { usageStep } from "../../app/usage";

// Staffing › Schedule's List view: one row per event with Date, Event
// (name and phases), Staff (roles: person and time) and Notes. It opens in a
// read-only View where events and people are record bubbles; with a
// person chosen, View shows only their shifts. Edit is today's
// sheet: every change saves on its own, and rows are selected on their date
// cells (click, drag, Shift-click) for Delete rows, which moves the events to
// Deleted records. In both, a row's chevron collapses it to one line (date,
// event, fill count, phases), and the card's Collapse all and Expand all act on
// every listed row.

const today = () => utcToBusinessTime(new Date()).date;
const ALL = "all";

// A text box that saves when it loses focus (or on Enter, for one line). A
// growing box wraps its text and grows instead of cutting it off or
// scrolling; `fillRow` also makes it as tall as its row.
export function SaveOnBlur({ value, onSave, multiline, grow, fillRow, autoFocus, ...props }: {
  value: string;
  onSave: (value: string) => void;
  multiline?: boolean;
  grow?: boolean;
  fillRow?: boolean;
  autoFocus?: boolean;
  "aria-label": string;
  placeholder?: string;
  className?: string;
  "data-copy-id"?: string;
}) {
  const [text, setText] = useState(value);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const growing = useRef<HTMLTextAreaElement>(null);
  // A saved value arriving while the person is typing doesn't overwrite them.
  useEffect(() => {
    if (document.activeElement !== field.current && document.activeElement !== growing.current) setText(value);
  }, [value]);
  const save = () => { if (text.trim() !== value.trim()) onSave(text.trim()); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !multiline) { event.preventDefault(); (event.target as HTMLInputElement).blur(); }
    if (event.key === "Escape") { setText(value); }
  };
  if (grow) {
    return <AutoGrowTextarea {...props} ref={growing} fillRow={fillRow} autoFocus={autoFocus} value={text}
      onFocus={(event) => autoFocus && event.target.select()}
      onChange={(event) => setText(multiline ? event.target.value : event.target.value.replace(/\n/g, " "))} onBlur={save} onKeyDown={onKeyDown} />;
  }
  return multiline
    ? <textarea {...props} ref={field} value={text} rows={3} onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={onKeyDown} />
    : <input {...props} ref={field} autoFocus={autoFocus} onFocus={(event) => autoFocus && event.target.select()} value={text}
      onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={onKeyDown} />;
}

// A role whose person can't work (all or part of) its time.
export function UnavailableBadge({ availability, role, date }: {
  availability: AvailabilityData; role: Pick<SheetRole, "assigneeId" | "time">; date: string;
}) {
  if (!role.assigneeId) return null;
  const { state, hint } = workState(availability, role.assigneeId, date, roleWindow(role.time));
  if (state === "available") return null;
  return <span className="unavailable-badge" title={hint} data-state={state}><T id="schedule.role.unavailable">unavailable</T></span>;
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
    // A typed person shows as typed; the server links a matching name.
    ...(input.person !== undefined && { personName: input.person, name: input.person, assigneeId: null }),
    ...(input.assigneeId !== undefined && {
      assigneeId: input.assigneeId, personName: "", name: staff.find((person) => person.id === input.assigneeId)?.name ?? "",
    }),
  };
}

// The position's note in Edit: + Note opens a one-line box under the
// role, which saves on blur or Enter; a role with a note shows its box, and
// emptying it removes the note.
function RoleNote({ note, onSave }: { note: string; onSave: (note: string) => void }) {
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
    <span className="sheet-role-note" onBlur={() => setAdding(false)}>
      <SaveOnBlur aria-label="Position note" value={note} autoFocus={adding} placeholder={placeholder}
        data-copy-id="staffing-sheet.role.note.placeholder" onSave={onSave} />
    </span>
  );
}

export function RoleLine({ role, positions, roleChars, highlighted, people, onSave, onRemove }: {
  role: SheetRole;
  // Who the person picker offers; with availability they
  // come grouped by who can work the role.
  people: { staff: SchedulePerson[]; availability?: AvailabilityData; date: string };
  positions: { value: string; label: string }[];
  // The longest role name, so every role box shows it in full.
  roleChars: number;
  highlighted: boolean;
  onSave: (input: RoleInput) => void;
  onRemove: () => void;
}) {
  const noOne = useCopy("staffing-sheet.role.no-one", "No one yet");
  const timePlaceholder = useCopy("staffing-sheet.role.time.placeholder", "Time");
  const removeLabel = useCopy("staffing-sheet.role.remove", "Remove role");
  return (
    <li className={`sheet-role${highlighted ? " is-highlighted" : ""}`} data-role-id={role.id}
      style={{ "--role-chars": Math.max(roleChars, role.position.length) } as CSSProperties}>
      <span className="sheet-role-pick">
        <Dropdown searchable aria-label="Role" value={role.position} onValueChange={(position) => position && onSave({ position })}
          options={[...(positions.some((option) => option.value === role.position) ? [] : [{ value: role.position, label: role.position, text: role.position }]),
            ...positions.map((option) => ({ ...option, text: option.label }))]} />
      </span>
      <PersonPicker className="sheet-person" value={role.name} placeholder={noOne} placeholderId="staffing-sheet.role.no-one"
        people={people.staff} availability={people.availability} date={people.date} time={role.time}
        position={role.position} currentId={role.assigneeId}
        onPick={(choice) => onSave("assigneeId" in choice ? { assigneeId: choice.assigneeId } : { person: choice.person })} />
      {people.availability && <UnavailableBadge availability={people.availability} role={role} date={people.date} />}
      <SaveOnBlur aria-label="Time" className="sheet-time" value={role.time} placeholder={timePlaceholder}
        data-copy-id="staffing-sheet.role.time.placeholder" onSave={(time) => onSave({ time })} />
      <button type="button" className="sheet-remove" aria-label={removeLabel} onClick={onRemove}>×</button>
      <RoleNote note={role.note} onSave={(note) => onSave({ note })} />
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

function SheetRow({ event, index, selected, focus, collapsed, onFold, staff, availability, person, roleChars, onSelect, onDragSelect, onChange }: {
  event: SheetEvent;
  index: number;
  selected: boolean;
  focus: boolean;
  collapsed: boolean;
  onFold: () => void;
  staff: SchedulePerson[];
  availability: AvailabilityData;
  person: SchedulePerson | null;
  roleChars: number;
  onSelect: (index: number, event: MouseEvent) => void;
  onDragSelect: (index: number) => void;
  // `shown` is the row as the change leaves it, shown at once.
  onChange: (save: () => Promise<SheetEvent>, shown?: (event: SheetEvent) => SheetEvent) => void;
}) {
  const settings = useBusinessSettings();
  const positions = listOptions(settings.lists.staff_position).map((option) => ({ value: option.label, label: option.label }));
  const [newPhase, setNewPhase] = useState(false);
  const phasePlaceholder = useCopy("staffing-sheet.phase.placeholder", "e.g. 7AM–10AM Early load-in");
  const notesPlaceholder = useCopy("staffing-sheet.notes.placeholder", "Notes");
  const removePhase = useCopy("staffing-sheet.phase.remove", "Remove phase");
  const addRole = useCopy("staffing-sheet.role.add", "Add role");
  const edit = (input: SheetEventUpdate) => onChange(() => scheduleApi.updateEvent(event.id, input), (row) => ({ ...row, ...input }));
  const setPhases = (phases: string[]) => edit({ phases });
  const filled = event.roles.filter((role) => role.name).length;
  // Rows are selected on their date cells, collapsed or not; the date
  // box and the chevron keep their own clicks.
  const dateCell = (
    <td className="sheet-date" onMouseDown={(mouse) => { if (!(mouse.target as HTMLElement).closest("input, button")) onSelect(index, mouse); }}
      onMouseEnter={() => onDragSelect(index)}>
      {/* every row shows its own date, the same rule as View. */}
      <span className="sheet-date-line">
        <RowFold title={event.title} collapsed={collapsed} onToggle={onFold} />
        <span className="sheet-day">{formatBusinessWeekdayDate(event.date)}</span>
      </span>
      {!collapsed && <input type="date" aria-label="Date" value={event.date}
        onChange={(change) => change.target.value && change.target.value !== event.date &&
          edit({ date: change.target.value })} />}
    </td>
  );
  const rowClass = [selected && "is-selected", collapsed && "is-collapsed"].filter(Boolean).join(" ") || undefined;
  if (collapsed) {
    return (
      <tr className={rowClass} data-event-id={event.id} data-collapsed="" aria-selected={selected}>
        {dateCell}
        <td className="sheet-event"><span className="sheet-collapsed-name" title={event.title}>{event.title}</span></td>
        <CollapsedSummary event={event} />
      </tr>
    );
  }
  return (
    <tr className={rowClass} data-event-id={event.id} aria-selected={selected}>
      {dateCell}
      <td className="sheet-event">
        <SaveOnBlur grow aria-label="Event name" className="sheet-title" value={event.title} autoFocus={focus}
          onSave={(title) => title && edit({ title })} />
        <label className="sheet-internal">
          <RoundCheck checked={event.internal} onChange={async (change) => {
            // Checked, the event's type becomes Internal; cleared, it has no
            // type and is a client event. Each asks as the event page does.
            const on = change.target.checked;
            if (on && !(await confirmInternalSwitch(event.id))) return;
            if (!on && !(await confirmClientEvent())) return;
            edit({ internal: on });
          }} />
          <T id="staffing-sheet.event.internal">Internal</T>
        </label>
        <ul className="sheet-phases">
          {event.phases.map((phase, i) => (
            <li key={`${i}-${phase}`}>
              <SaveOnBlur aria-label="Phase" value={phase}
                onSave={(text) => setPhases(text ? event.phases.map((old, j) => (j === i ? text : old)) : event.phases.filter((_, j) => j !== i))} />
              <button type="button" className="sheet-remove" aria-label={removePhase} onClick={() => setPhases(event.phases.filter((_, j) => j !== i))}>×</button>
            </li>
          ))}
          {newPhase && (
            <li><SaveOnBlur aria-label="Phase" value="" autoFocus placeholder={phasePlaceholder} data-copy-id="staffing-sheet.phase.placeholder"
              onSave={(text) => { setNewPhase(false); if (text) setPhases([...event.phases, text]); }} /></li>
          )}
        </ul>
        <button type="button" className="link-button" onClick={() => setNewPhase(true)}><Plus size={16} aria-hidden="true" /><T id="staffing-sheet.phase.add">Add phase</T></button>
      </td>
      <td className="sheet-staff">
        <ul className="sheet-roles">
          {event.roles.map((role) => (
            <RoleLine key={role.id} role={role} positions={positions} roleChars={roleChars}
              people={{ staff, availability, date: event.date }}
              highlighted={person !== null && roleIsFor(role, person)}
              onSave={(input) => onChange(() => scheduleApi.updateRole(role.id, input), (row) => ({
                ...row,
                roles: row.roles.map((each) => each.id !== role.id ? each : roleAfter(each, input, staff)),
              }))}
              onRemove={() => onChange(() => scheduleApi.removeRole(role.id),
                (row) => ({ ...row, roles: row.roles.filter((each) => each.id !== role.id) }))} />
          ))}
        </ul>
        <div className="sheet-role-actions">
          <Dropdown searchable variant="filter" aria-label={addRole} value="" placeholder={<><Plus size={16} aria-hidden="true" />{addRole}</>}
            onValueChange={(position) => position && onChange(() => scheduleApi.addRole(event.id, position))}
            options={positions.map((option) => ({ ...option, text: option.label }))} />
          <span className="sheet-filled">
            <T id="staffing-sheet.roles.filled" values={{ filled, total: event.roles.length }}>{"{filled} of {total} roles filled"}</T>
          </span>
        </div>
      </td>
      <td className="sheet-notes">
        <SaveOnBlur multiline grow fillRow aria-label="Notes" value={event.notes} placeholder={notesPlaceholder} data-copy-id="staffing-sheet.notes.placeholder"
          onSave={(notes) => edit({ notes })} />
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// View: the same rows with no inputs. Text wraps, notes show in full,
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

function ViewRow({ event, focused, collapsed, onFold, availability }: {
  event: SheetEvent; focused: boolean; collapsed: boolean; onFold: () => void; availability: AvailabilityData;
}) {
  const filled = event.roles.filter((role) => role.name).length;
  const rowClass = [focused && "is-focused", collapsed && "is-collapsed"].filter(Boolean).join(" ") || undefined;
  const dateCell = (
    <td className="sheet-date">
      <span className="sheet-date-line">
        <RowFold title={event.title} collapsed={collapsed} onToggle={onFold} />
        <span className="sheet-view-date">{formatBusinessWeekdayDate(event.date)}</span>
      </span>
    </td>
  );
  if (collapsed) {
    return (
      <tr data-event-id={event.id} data-collapsed="" className={rowClass}>
        {dateCell}
        <td className="sheet-event"><RecordBubble kind="event" id={event.id} oneLine>{event.title}</RecordBubble></td>
        <CollapsedSummary event={event} />
      </tr>
    );
  }
  return (
    <tr data-event-id={event.id} className={rowClass}>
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
                <span className="sheet-view-person"><PersonOnRole role={role} /><UnavailableBadge availability={availability} role={role} date={event.date} /></span>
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
// Time, laid out like the role lines below them (`className` is their line's).
function StaffHeads({ className, roleChars }: { className: string; roleChars?: number }) {
  return (
    <span className={`${className} sheet-staff-heads`}>
      {roleChars === undefined
        ? <span className="sheet-view-position"><T id="staffing-sheet.column.role">Role</T></span>
        : <span className="sheet-role-pick" style={{ "--role-chars": roleChars } as CSSProperties}><T id="staffing-sheet.column.role">Role</T></span>}
      <span className={roleChars === undefined ? "sheet-view-person" : "sheet-person"}><T id="staffing-sheet.column.person">Person</T></span>
      <span className={roleChars === undefined ? "sheet-view-time" : "sheet-time"}><T id="staffing-sheet.column.time">Time</T></span>
    </span>
  );
}

function ViewTable({ rows, focusedId, folds, availability }: {
  rows: SheetEvent[]; focusedId: string | null; folds: SheetRowFolds; availability: AvailabilityData;
}) {
  return (
    <table className="sheet-table sheet-table--view" aria-label="Staffing sheet">
      <thead>
        <tr>
          <th><T id="staffing-sheet.column.date">Date</T></th>
          <th><T id="staffing-sheet.column.event">Event</T></th>
          <th><StaffHeads className="sheet-view-role" /></th>
          <th><T id="staffing-sheet.column.notes">Notes</T></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((event) => {
          const collapsed = folds.collapsed(event.id);
          return <ViewRow key={event.id} event={event} focused={event.id === focusedId} availability={availability}
            collapsed={collapsed} onFold={() => folds.set([event.id], !collapsed)} />;
        })}
      </tbody>
    </table>
  );
}

// One person's shifts, one row per event they work: Date, Event, their
// Role and time (two roles on one event share the row) and the event's Notes.
// No phases and no other staff.
export function personShifts(events: SheetEvent[], person: SchedulePerson) {
  return events.flatMap((event) => {
    const roles = event.roles.filter((role) => roleIsFor(role, person));
    return roles.length ? [{ event, roles }] : [];
  });
}

function PersonTable({ shifts }: { shifts: ReturnType<typeof personShifts> }) {
  return (
    <table className="sheet-table sheet-table--person" aria-label="Person's shifts">
      <thead>
        <tr>
          <th><T id="staffing-sheet.column.date">Date</T></th>
          <th><T id="staffing-sheet.column.event">Event</T></th>
          <th><T id="staffing-sheet.column.role-and-time">Role and time</T></th>
          <th><T id="staffing-sheet.column.notes">Notes</T></th>
        </tr>
      </thead>
      <tbody>
        {shifts.map(({ event, roles }) => (
          <tr key={event.id} data-event-id={event.id}>
            <td className="sheet-date"><span className="sheet-view-date">{formatBusinessWeekdayDate(event.date)}</span></td>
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
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// The bar above the sheet while editing, with + Add event and Delete rows.
function EditingBar({ children }: { children: ReactNode }) {
  return (
    <div className="schedule-editing-bar" role="region" aria-label="Editing the schedule">
      <span><strong><T id="staffing-sheet.editing.title">Editing the schedule.</T></strong>{" "}
        <T id="staffing-sheet.editing.body">Every change saves on its own.</T></span>
      <span className="sheet-toolbar-end">{children}</span>
    </div>
  );
}

// `focusEventId` (the event page's Open in Schedule) scrolls that
// event's row into view and marks it; a past event turns on Show past first.
// `folds`: which rows are collapsed, shared with the card's Collapse all and
// Expand all; the sheet keeps its own without it.
export function StaffingSheet({ editing = false, focusEventId, folds }: { editing?: boolean; focusEventId?: string; folds?: SheetRowFolds }) {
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
  const [selected, setSelected] = useState<string[]>([]);
  const anchor = useRef<number | null>(null);
  const dragging = useRef(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const allStaff = useCopy("staffing-sheet.person-filter.all", "All staff");
  const ownFolds = useSheetRowFolds();
  const rowFolds = folds ?? ownFolds;
  const data = sheet.data;
  const person = data?.staff.find((member) => member.id === personId) ?? null;
  const rows = !data ? [] : person ? data.events.filter((event) => event.roles.some((role) => roleIsFor(role, person))) : data.events;
  const mine = data && person && !editing ? personShifts(data.events, person) : null;
  // The rows Collapse all and Expand all act on: none while one person's
  // shifts show.
  const listedKey = mine ? "" : rows.map((event) => event.id).join(",");
  const listRows = rowFolds.list;
  useEffect(() => {
    listRows(listedKey ? listedKey.split(",") : []);
    return () => listRows([]);
  }, [listRows, listedKey]);
  useEffect(() => {
    const stop = () => { dragging.current = false; };
    window.addEventListener("mouseup", stop);
    return () => window.removeEventListener("mouseup", stop);
  }, []);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 1500);
    return () => window.clearTimeout(timer);
  }, [saved]);
  // Leaving Edit drops the row selection.
  useEffect(() => { if (!editing) setSelected([]); }, [editing]);
  if (sheet.error) return <ErrorText message={sheet.error} />;
  if (!data) return <LoadingSkeleton />;
  // Every role box fits the longest role on the sheet.
  const roleChars = Math.max(0, ...data.events.flatMap((event) => event.roles.map((role) => role.position.length)));
  // View with a person: one shift per event they work; Edit: their roles.
  const shifts = mine ? mine.length
    : person ? rows.flatMap((event) => event.roles).filter((role) => roleIsFor(role, person)).length
    : data.events.reduce((sum, event) => sum + event.roles.length, 0);
  // The other schedule screens (My shifts, the Grid) load again when next shown;
  // this sheet already holds the change, so it isn't fetched again.
  const sheetKey = ["schedule", "sheet", past];
  const refresh = () => void queryClient.invalidateQueries({
    queryKey: ["schedule"],
    predicate: (query) => !(query.queryKey[1] === "sheet" && query.queryKey[2] === past),
  });
  const withRow = (cached: unknown, id: string, change: (event: SheetEvent) => SheetEvent) => {
    const current = cached as Sheet;
    return { ...current, events: current.events.map((event) => (event.id === id ? change(event) : event)) };
  };
  // A change shows at once when `shown` says how; the server's row then
  // takes its place. Saves for the same row wait for each other.
  const change = async (id: string, save: () => Promise<SheetEvent>, shown?: (event: SheetEvent) => SheetEvent) => {
    setError("");
    try {
      await optimistic({
        queries: { queryKey: sheetKey, exact: true },
        apply: (cached) => (shown ? withRow(cached, id, shown) : cached),
        save,
        commit: (cached, row) => withRow(cached, row.id, () => row),
        queue: `sheet-event:${id}`,
      });
      setSaved(true);
      refresh();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const range = (from: number, to: number) => rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((event) => event.id);
  const onSelect = (index: number, mouse: MouseEvent) => {
    mouse.preventDefault();
    if (mouse.shiftKey && anchor.current !== null) { setSelected(range(anchor.current, index)); return; }
    anchor.current = index;
    dragging.current = true;
    setSelected([rows[index].id]);
  };
  const onDragSelect = (index: number) => {
    if (dragging.current && anchor.current !== null) setSelected(range(anchor.current, index));
  };
  const addEvent = async () => {
    setError("");
    try {
      const created = await scheduleApi.addEvent({ title: "New event", date: today() });
      sheet.replace({ ...data, events: [...data.events, created].sort((a, b) => a.date.localeCompare(b.date)) });
      setFocusId(created.id);
      refresh();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const deleteRows = async () => {
    const chosen = data.events.filter((event) => selected.includes(event.id));
    const ok = await confirmDialog({
      title: <Plural id="staffing-sheet.delete.title" count={chosen.length} one="Delete {count} row?" other="Delete {count} rows?" />,
      body: <>
        <p><T id="staffing-sheet.delete.body">These events move to Deleted records, where an Admin can restore them.</T></p>
        <ul className="sheet-delete-list">{chosen.map((event) => <li key={event.id}>{formatBusinessDate(event.date)} · {event.title}</li>)}</ul>
      </>,
      confirmLabel: <T id="staffing-sheet.delete.confirm">Delete</T>,
      tone: "danger",
    });
    if (!ok) return;
    try {
      const ids = new Set(chosen.map((event) => event.id));
      setSelected([]);
      await optimistic({
        queries: { queryKey: sheetKey, exact: true },
        apply: (cached) => ({ ...(cached as Sheet), events: (cached as Sheet).events.filter((event) => !ids.has(event.id)) }),
        save: () => deletionsApi.remove("event", [...ids]),
      });
      refresh();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <div className="staffing-sheet" data-mode={editing ? "edit" : "view"}>
      {editing && (
        <EditingBar>
          {saved && <span role="status" className="sheet-saved"><T id="staffing-sheet.saved">Saved</T></span>}
          <Button variant="outline" onClick={() => void addEvent()}><Plus size={16} aria-hidden="true" /><T id="staffing-sheet.add-event">Add event</T></Button>
          <Button variant="destructive" disabled={!selected.length} onClick={() => void deleteRows()}>
            {selected.length
              ? <Plural id="staffing-sheet.delete.button" count={selected.length} one="Delete {count} row" other="Delete {count} rows" />
              : <T id="staffing-sheet.delete.rows">Delete rows</T>}
          </Button>
        </EditingBar>
      )}
      <div className="sheet-toolbar">
        <Dropdown searchable variant="filter" aria-label="Person filter" value={personId} onValueChange={(value) => setPersonId(value || ALL)}
          options={[{ value: ALL, label: allStaff, text: allStaff }, ...data.staff.map((member) => ({ value: member.id, label: member.name, text: member.name }))]} />
        {person && <RecordBubble kind="person" id={person.id}>{person.name}</RecordBubble>}
        <span className="sheet-count" data-testid="sheet-count">
          {person
            ? <Plural id="staffing-sheet.person-filter.shifts" count={shifts} one="{count} shift" other="{count} shifts" />
            : <Plural id="staffing-sheet.person-filter.roles" count={shifts} one="{count} role" other="{count} roles" />}
        </span>
        <label className="checkbox-filter"><RoundCheck checked={past} onChange={(event) => setPast(event.target.checked)} /><T id="staffing-sheet.show-past">Show past</T></label>
      </div>
      <ErrorText message={error} />
      {!rows.length ? (
        <EmptyState icon={CalendarDays} title={person
          ? <T id="staffing-sheet.none-for-person">No events with a role for this person.</T>
          : <T id="staffing-sheet.none">No upcoming events. + Add event adds one.</T>} />
      ) : mine ? (
        <PersonTable shifts={mine} />
      ) : !editing ? (
        <ViewTable rows={rows} focusedId={focusedRow} folds={rowFolds} availability={data} />
      ) : (
        // Named Staffing sheet in Edit too, as in View.
        <table className="sheet-table sheet-table--edit" aria-label="Staffing sheet">
          <thead>
            <tr>
              <th><T id="staffing-sheet.column.date">Date</T></th>
              <th><T id="staffing-sheet.column.event">Event</T></th>
              <th><StaffHeads className="sheet-role" roleChars={roleChars} /></th>
              <th><T id="staffing-sheet.column.notes">Notes</T></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((event, index) => {
              const collapsed = rowFolds.collapsed(event.id);
              return (
                <SheetRow key={event.id} event={event} index={index}
                  selected={selected.includes(event.id)} focus={focusId === event.id}
                  collapsed={collapsed} onFold={() => rowFolds.set([event.id], !collapsed)} staff={data.staff} availability={data}
                  person={person} roleChars={roleChars} onSelect={onSelect} onDragSelect={onDragSelect} onChange={(save, shown) => void change(event.id, save, shown)} />
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

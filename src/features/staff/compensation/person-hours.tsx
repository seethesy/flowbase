import { useRef, useState } from "react";
import { Check, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import type { StaffHours, StaffHoursPerson } from "../../../../shared/compensation";
import { businessToday } from "../../../../shared/time";
import { endsNextDay, hoursText, typedHours, type HoursInput, type HoursRow, type ShownRate } from "../../../../shared/work-hours";
import { T, useCopy } from "../../../app/copy";
import { Button, ErrorText, RecordBubble } from "../../../components/shared";
import { TableScroll } from "../../../components/shared/table-scroll";
import { focusInvalidTime, TimeInput } from "../../../components/shared/time-input";
import { usePhone } from "../../../components/shared/use-phone";
import { staffHoursApi } from "../../../services/compensation";
import { EnterHours } from "./approve-card";
import { ChangeNote, dayText, EventOf, HoursStatusPill, NextDay, None, RowRate, spanText, timeText } from "./parts";
import type { TimeDraft } from "./time-fields";
import { draftProblem, TimeForm, toInput } from "./time-form";

// One person's rows in Staff Hours, open in place. Changes wait here until Save, so
// several of them go out together and the person is told once.
type Line = {
  key: string;
  // The saved row it changes; none for one being added.
  row: HoursRow | null;
  now: TimeDraft;
  position: string;
  eventTitle: string | null;
  // null: worked out once it is saved.
  rate: ShownRate | null | undefined;
  removed: boolean;
};
type Drafts = { changed: Record<string, TimeDraft>; added: TimeDraft[]; removed: string[] };
const NOTHING: Drafts = { changed: {}, added: [], removed: [] };
const draftOf = ({ date, start, end, positionId, eventId }: HoursRow): TimeDraft => ({ date, start, end, positionId, eventId });
const same = (a: TimeDraft, b: TimeDraft) => JSON.stringify([a.date, a.start, a.end, a.positionId, a.eventId]) === JSON.stringify([b.date, b.start, b.end, b.positionId, b.eventId]);

function linesOf(person: StaffHoursPerson, hours: Pick<StaffHours, "positions" | "events">, drafts: Drafts): Line[] {
  const positionName = (id: string | null, else_: string) => hours.positions.find((position) => position.id === id)?.name ?? else_;
  const eventName = (id: string | null, else_: string | null) => (id ? hours.events.find((event) => event.id === id)?.title ?? else_ : null);
  return [
    ...person.rows.map((row): Line => {
      const now = drafts.changed[row.id] ?? draftOf(row);
      return {
        key: row.id, row, now, position: now.positionId === row.positionId ? row.position : positionName(now.positionId, row.position),
        eventTitle: now.eventId === row.eventId ? row.eventTitle : eventName(now.eventId, null),
        rate: now.positionId === row.positionId && now.date === row.date ? row.rate : undefined, removed: drafts.removed.includes(row.id),
      };
    }),
    ...drafts.added.map((now, index): Line => ({
      key: `new-${index}`, row: null, now, position: positionName(now.positionId, ""), eventTitle: eventName(now.eventId, null), rate: undefined, removed: false,
    })),
  ];
}

export function PersonHours({ person, hours, edit, onApprove, onChanged }: {
  person: StaffHoursPerson; hours: StaffHours; edit: boolean; onApprove: (ids: string[]) => Promise<void>; onChanged: () => void;
}) {
  const phone = usePhone();
  const root = useRef<HTMLDivElement>(null);
  const [drafts, setDrafts] = useState(NOTHING);
  const [editing, setEditing] = useState<Line | "new" | null>(null);
  const [entering, setEntering] = useState<StaffHoursPerson["waiting"][number] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lines = linesOf(person, hours, drafts);
  const changed = lines.filter((line) => line.row && !line.removed && !same(line.now, draftOf(line.row)));
  const dirty = changed.length + drafts.added.length + drafts.removed.length > 0;
  const set = (line: Line, change: Partial<TimeDraft>) => {
    setError("");
    setDrafts((current) => (line.row
      ? { ...current, changed: { ...current.changed, [line.key]: { ...(current.changed[line.key] ?? line.now), ...change } } }
      : { ...current, added: current.added.map((each, index) => (`new-${index}` === line.key ? { ...each, ...change } : each)) }));
  };
  const remove = (line: Line) => setDrafts((current) => (line.row
    ? { ...current, removed: line.removed ? current.removed.filter((id) => id !== line.key) : [...current.removed, line.key] }
    : { ...current, added: current.added.filter((_, index) => `new-${index}` !== line.key) }));
  const save = async () => {
    if (root.current && focusInvalidTime(root.current)) return;
    const problem = [...changed, ...lines.filter((line) => !line.row)].map((line) => draftProblem(line.now)).find(Boolean);
    if (problem) return setError(problem);
    setSaving(true); setError("");
    try {
      await staffHoursApi.save({
        userId: person.userId, name: person.name, add: drafts.added.map(toInput),
        change: changed.map((line) => ({ id: line.key, ...toInput(line.now) })), remove: drafts.removed,
      });
      setDrafts(NOTHING);
      onChanged();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };
  const actions: LineActions | null = edit ? { set, remove, edit: setEditing, approve: (line) => void onApprove([line.key]), disabled: saving } : null;
  const period = hours.view!.period;
  const today = businessToday();
  return <div className="pay-open" ref={root} data-person={person.key}>
    {lines.length > 0 && (phone ? <LineCards lines={lines} actions={actions} /> : <LineTable lines={lines} actions={actions} />)}
    {person.waiting.map((card) => <p key={card.cardId} className="pay-waiting__event">
      <span><RecordBubble kind="event" id={card.eventId}>{card.eventTitle}</RecordBubble> <span className="pay-quiet">{dayText(card.date)}</span></span>
      <HoursStatusPill status="to_confirm" />
      {edit && <Button variant="outline" onClick={() => setEntering(card)}><T id="compensation.approve.enter">Enter Hours</T></Button>}
    </p>)}
    <ErrorText message={error} />
    {edit && <div className="pay-open__actions">
      <Button variant="outline" onClick={() => setEditing("new")}><Plus size={16} aria-hidden="true" /><T id="compensation.add-time">Add Time</T></Button>
      {dirty && <>
        <Button variant="outline" disabled={saving} onClick={() => { setDrafts(NOTHING); setError(""); }}><T id="compensation.cancel">Cancel</T></Button>
        <Button disabled={saving} onClick={() => void save()}><T id="compensation.save">Save</T></Button>
      </>}
    </div>}
    {editing && <TimeForm positions={hours.positions} events={hours.events} dates={{ from: hours.from, to: period.end }} onClose={() => setEditing(null)}
      title={editing === "new" ? <T id="compensation.new-time">New Time</T> : <T id="compensation.edit-time">Edit Time</T>}
      saveLabel={editing === "new" ? <T id="compensation.add">Add</T> : <T id="compensation.staff-hours.apply">Apply</T>}
      note={<T id="compensation.staff-hours.not-saved">Press Save under the person's hours to keep it.</T>}
      start={editing === "new" ? { date: today > period.end ? period.end : today < period.start ? period.start : today, start: "", end: "", positionId: person.rows.at(-1)?.positionId ?? null, eventId: null } : editing.now}
      position={editing === "new" ? undefined : editing.position} eventTitle={editing === "new" ? null : editing.eventTitle}
      onSave={async (input: HoursInput) => {
        const draft: TimeDraft = { date: input.date, start: input.start, end: input.end, positionId: input.positionId, eventId: input.eventId ?? null };
        if (editing === "new") setDrafts((current) => ({ ...current, added: [...current.added, draft] })); else set(editing, draft);
        setEditing(null);
      }} />}
    {entering && <EnterHours person={{ cardId: entering.cardId, name: person.name, lines: entering.lines }} positions={hours.positions}
      onClose={() => setEntering(null)} onSaved={() => { setEntering(null); onChanged(); }} />}
  </div>;
}

type LineActions = {
  set: (line: Line, change: Partial<TimeDraft>) => void;
  remove: (line: Line) => void;
  edit: (line: Line) => void;
  approve: (line: Line) => void;
  disabled: boolean;
};
const LineRate = ({ line }: { line: Line }) => (line.rate === undefined ? <None /> : <RowRate rate={line.rate} />);
const LineHours = ({ line: { now } }: { line: Line }) => {
  const hours = typedHours(now.date, now.start, now.end);
  return <strong>{hours === null ? "–" : hoursText(hours)}</strong>;
};

function Actions({ line, actions }: { line: Line; actions: LineActions }) {
  const values = { day: dayText(line.now.date), times: spanText(line.now) };
  const edit = useCopy("compensation.edit-row", "Edit {day}, {times}", values);
  const remove = useCopy("compensation.staff-hours.delete-row", "Delete {day}, {times}", values);
  const keep = useCopy("compensation.staff-hours.keep-row", "Keep {day}, {times}", values);
  const approve = useCopy("compensation.staff-hours.approve-row", "Approve {day}, {times}", values);
  if (line.removed) return <Button variant="ghost" size="icon" aria-label={keep} title={keep} onClick={() => actions.remove(line)}><Undo2 size={16} aria-hidden="true" /></Button>;
  return <span className="pay-decide">
    {line.row && line.row.status !== "approved" && <Button variant="ghost" size="icon" aria-label={approve} title={approve} disabled={actions.disabled} onClick={() => actions.approve(line)}><Check size={16} aria-hidden="true" /></Button>}
    <Button variant="ghost" size="icon" aria-label={edit} title={edit} disabled={actions.disabled} onClick={() => actions.edit(line)}><Pencil size={16} aria-hidden="true" /></Button>
    <Button variant="destructive-ghost" size="icon" aria-label={remove} title={remove} disabled={actions.disabled} onClick={() => actions.remove(line)}><Trash2 size={16} aria-hidden="true" /></Button>
  </span>;
}

function LineTable({ lines, actions }: { lines: Line[]; actions: LineActions | null }) {
  const start = useCopy("compensation.time.in", "In");
  const end = useCopy("compensation.time.out", "Out");
  return <TableScroll className="pay-open__table">
    <table className="pay-table">
      <thead><tr>
        <th><T id="compensation.time.date">Date</T></th>
        <th>{start}</th>
        <th>{end}</th>
        <th data-numeric="true"><T id="compensation.time.hours"># of Hrs</T></th>
        <th><T id="compensation.staff-hours.position-event">Position and Event</T></th>
        <th><T id="compensation.time.rate">Pay Rate</T></th>
        {actions && <th data-actions="true"><span className="sr-only"><T id="compensation.time.edit">Edit</T></span></th>}
      </tr></thead>
      <tbody>{lines.map((line) => <tr key={line.key} data-row={line.key} className={line.removed ? "is-removed" : undefined}>
        <td><span className="pay-open__pair"><span>{dayText(line.now.date)}</span><LineStatus line={line} />{line.row && !line.removed && <ChangeNote row={line.row} />}</span></td>
        {actions && !line.removed ? <>
          <td><TimeInput compact aria-label={`${dayText(line.now.date)} ${start}`} value={line.now.start} disabled={actions.disabled} onChange={(event) => actions.set(line, { start: event.target.value })} /></td>
          <td><TimeInput compact aria-label={`${dayText(line.now.date)} ${end}`} value={line.now.end} disabled={actions.disabled} onChange={(event) => actions.set(line, { end: event.target.value })} />
            {endsNextDay(line.now.start, line.now.end) && <NextDay />}</td>
        </> : <><td>{timeText(line.now.start)}</td><td>{timeText(line.now.end)}{endsNextDay(line.now.start, line.now.end) && <NextDay />}</td></>}
        <td data-numeric="true"><LineHours line={line} /></td>
        <td className="pay-open__position"><span className="pay-open__pair"><span>{line.position}</span>
          {line.now.eventId && <EventOf row={{ eventId: line.now.eventId, eventTitle: line.eventTitle }} />}</span></td>
        <td><LineRate line={line} /></td>
        {actions && <td data-actions="true"><Actions line={line} actions={actions} /></td>}
      </tr>)}</tbody>
    </table>
  </TableScroll>;
}
function LineStatus({ line: { row, removed } }: { line: Line }) {
  if (removed) return <span className="pay-quiet"><T id="compensation.staff-hours.removed">Deleted once saved</T></span>;
  return row ? <HoursStatusPill status={row.status} waits /> : <span className="pay-quiet"><T id="compensation.staff-hours.new">New</T></span>;
}

function LineCards({ lines, actions }: { lines: Line[]; actions: LineActions | null }) {
  return <ul className="pay-rows">{lines.map((line) => <li key={line.key} data-row={line.key} className={line.removed ? "is-removed" : undefined}>
    <span className="pay-rows__line"><strong>{dayText(line.now.date)}</strong><LineStatus line={line} /></span>
    <span className="pay-rows__line"><span>{spanText(line.now)}{endsNextDay(line.now.start, line.now.end) && <> <NextDay /></>}</span><LineHours line={line} /></span>
    <span className="pay-rows__line"><span className="pay-rows__parts"><LineRate line={line} /><span>{line.position}</span>
      {line.now.eventId && <EventOf row={{ eventId: line.now.eventId, eventTitle: line.eventTitle }} />}</span>
      {actions && <Actions line={line} actions={actions} />}</span>
    {line.row && !line.removed && <ChangeNote row={line.row} />}
  </li>)}</ul>;
}

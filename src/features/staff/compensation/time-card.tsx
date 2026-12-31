import { useState } from "react";
import { Clock, Pencil, Plus } from "lucide-react";
import type { MyHours } from "../../../../shared/compensation";
import { weekLabel } from "../../../../shared/pay-periods";
import { businessToday, formatBusinessWeekdayDate } from "../../../../shared/time";
import { hoursText, hoursTotals, rateOnDay, type HoursRow } from "../../../../shared/work-hours";
import { T, useCopy } from "../../../app/copy";
import { Button, created, EmptyState, ErrorText, Section } from "../../../components/shared";
import { TableScroll } from "../../../components/shared/table-scroll";
import { usePhone } from "../../../components/shared/use-phone";
import { hoursApi } from "../../../services/compensation";
import { ChangeNote, dayText, EventOf, HoursStatusPill, NextDay, RowRate, spanText, timeText } from "./parts";
import { TimeFields, type TimeDraft } from "./time-fields";
import { draftProblem, TimeForm, toInput } from "./time-form";

// Time: a person's own hours for the pay period, week by week, with a last row for
// adding more. On a phone each row is a card and Add Time opens the form.
export function TimeCard({ hours, onChanged }: { hours: MyHours & { view: NonNullable<MyHours["view"]> }; onChanged: () => void }) {
  const phone = usePhone();
  const [editing, setEditing] = useState<HoursRow | "new" | null>(null);
  const { period, approved } = hours.view;
  const dates = { from: hours.from, to: period.end };
  const today = businessToday();
  const blank: TimeDraft = {
    date: today < (hours.from ?? period.start) ? period.start : today > period.end ? period.end : today,
    start: "", end: "", positionId: hours.positionId, eventId: null,
  };
  const saved = () => { setEditing(null); onChanged(); };
  const fields = { positions: hours.positions, rates: hours.rates, events: hours.events, dates };
  const groups = groupsOf(hours);
  return <Section title={<T id="compensation.time.title">Time</T>}
    action={phone && !approved ? <Button variant="outline" data-guide="compensation.add-time" onClick={() => setEditing("new")}>
      <Plus size={16} aria-hidden="true" /><T id="compensation.add-time">Add Time</T>
    </Button> : undefined}>
    {approved && <p className="pay-quiet pay-card-note"><T id="compensation.time.approved">Payroll for this pay period is approved, so its hours can't change. Add time you missed in the next pay period.</T></p>}
    {phone
      ? <TimeCards groups={groups} onEdit={approved ? undefined : setEditing} />
      : <TimeTable groups={groups} onEdit={approved ? undefined : setEditing}>
        {!approved && <AddTime key={`${period.start}:${hours.positionId}`} blank={blank} {...fields} onAdded={onChanged} />}
      </TimeTable>}
    {!hours.rows.length && (phone || approved) && <EmptyState icon={Clock} title={<T id="compensation.time.empty">No time in this pay period yet.</T>} />}
    {editing === "new" && <TimeForm {...fields} start={blank} onClose={() => setEditing(null)}
      title={<T id="compensation.new-time">New Time</T>} saveLabel={<T id="compensation.add">Add</T>}
      onSave={async (input) => {
        const row = await hoursApi.add(input);
        return created({ lead: <T id="compensation.time-added">Time added</T>, name: `${dayText(row.date)} · ${hoursText(row.hours)}`, id: row.id, done: saved });
      }} />}
    {editing && editing !== "new" && <TimeForm {...fields} start={editing} position={editing.position} eventTitle={editing.eventTitle} onClose={() => setEditing(null)}
      title={<T id="compensation.edit-time">Edit Time</T>} saveLabel={<T id="compensation.save">Save</T>}
      note={editing.status === "submitted" || editing.status === "approved" ? <T id="compensation.edit-time.again">Saving a change sends these hours for approval again.</T> : undefined}
      onSave={async (input) => { await hoursApi.change(editing.id, input); saved(); }}
      onDelete={async () => { await hoursApi.remove(editing.id); saved(); }} />}
  </Section>;
}

// The rows of each week, after those left from an earlier period.
type Group = { key: string; week: number | null; label: string; hours: number; rows: HoursRow[] };
function groupsOf({ view, rows }: { view: MyHours["view"]; rows: readonly HoursRow[] }): Group[] {
  const { weeks, carried } = hoursTotals(view!.period, rows);
  const earlier = rows.filter((row) => row.carried);
  return [
    ...(earlier.length ? [{ key: "carried", week: null, label: "", hours: carried, rows: earlier }] : []),
    ...weeks.map((week) => ({
      key: week.start, week: week.number, label: weekLabel(week), hours: week.hours,
      rows: rows.filter((row) => !row.carried && week.start <= row.date && row.date <= week.end),
    })),
  ];
}
const GroupName = ({ group }: { group: Group }) => (group.week === null
  ? <T id="compensation.earlier-hours">From an Earlier Pay Period</T>
  : <T id="compensation.week" values={{ number: group.week }}>{"Week {number}"}</T>);
const dayOf = (row: HoursRow) => (row.carried ? formatBusinessWeekdayDate(row.date) : dayText(row.date));

type EditRow = ((row: HoursRow) => void) | undefined;
function EditTime({ row, onEdit }: { row: HoursRow; onEdit: EditRow }) {
  const label = useCopy("compensation.edit-row", "Edit {day}, {times}", { day: dayOf(row), times: spanText(row) });
  return onEdit && !row.paid
    ? <Button variant="ghost" size="icon" aria-label={label} title={label} onClick={() => onEdit(row)}><Pencil size={16} aria-hidden="true" /></Button>
    : null;
}

function TimeTable({ groups, onEdit, children }: { groups: Group[]; onEdit: EditRow; children: React.ReactNode }) {
  return <>
    <TableScroll>
      <table className="pay-table" data-testid="time-table">
        <thead><tr>
          <th><T id="compensation.time.date">Date</T></th>
          <th><T id="compensation.time.in">In</T></th>
          <th><T id="compensation.time.out">Out</T></th>
          <th data-numeric="true"><T id="compensation.time.hours"># of Hrs</T></th>
          <th><T id="compensation.time.position">Position</T></th>
          <th><T id="compensation.time.rate">Pay Rate</T></th>
          <th><T id="compensation.time.event">Event</T></th>
          <th><T id="compensation.time.status">Status</T></th>
          <th data-actions="true"><span className="sr-only"><T id="compensation.time.edit">Edit</T></span></th>
        </tr></thead>
        {groups.map((group) => <tbody key={group.key}>
          <tr className="pay-table__week">
            <th colSpan={3} scope="rowgroup"><strong><GroupName group={group} /></strong> <span className="pay-quiet">{group.label}</span></th>
            <td data-numeric="true"><strong>{hoursText(group.hours)}</strong></td>
            <td colSpan={5} />
          </tr>
          {group.rows.map((row) => <tr key={row.id} data-row={row.id}>
            <td><strong>{dayOf(row)}</strong></td>
            <td>{timeText(row.start)}</td>
            <td>{timeText(row.end)}{row.nextDay && <NextDay />}</td>
            <td data-numeric="true"><strong>{hoursText(row.hours)}</strong></td>
            <td>{row.position}</td>
            <td><RowRate rate={row.rate} /></td>
            <td><EventOf row={row} /></td>
            <td><HoursStatusPill status={row.status} /><ChangeNote row={row} /></td>
            <td data-actions="true"><EditTime row={row} onEdit={onEdit} /></td>
          </tr>)}
        </tbody>)}
      </table>
    </TableScroll>
    {children}
  </>;
}

// The empty line under the table: Position starts as the person's own, and stays
// with the day after each Add.
function AddTime({ blank, positions, rates, events, dates, onAdded }: {
  blank: TimeDraft; positions: MyHours["positions"]; rates: MyHours["rates"]; events: MyHours["events"]; dates: { from: string | null; to: string }; onAdded: () => void;
}) {
  const [draft, setDraft] = useState(blank);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const add = async () => {
    const problem = draftProblem(draft);
    if (problem) return setError(problem);
    setSaving(true); setError("");
    try {
      await hoursApi.add(toInput(draft));
      setDraft({ ...draft, start: "", end: "", eventId: null });
      onAdded();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };
  return <form className="pay-add-time" noValidate data-guide="compensation.add-time" onSubmit={(event) => { event.preventDefault(); void add(); }}>
    <TimeFields name="New Time" value={draft} positions={positions} events={events} dates={dates} rate={rateOnDay(rates, draft.positionId, draft.date)}
      onChange={(change) => { setError(""); setDraft((current) => ({ ...current, ...change })); }}>
      <Button type="submit" variant="outline" className="pay-line__end" disabled={saving}><Plus size={16} aria-hidden="true" /><T id="compensation.add">Add</T></Button>
    </TimeFields>
    <ErrorText message={error} />
  </form>;
}

// A phone's rows, newest first.
function TimeCards({ groups, onEdit }: { groups: Group[]; onEdit: EditRow }) {
  return <>{[...groups].reverse().filter((group) => group.rows.length).map((group) => <section key={group.key} className="pay-week">
    <h3><GroupName group={group} /><span className="pay-quiet"><T id="compensation.hours-short" values={{ hours: hoursText(group.hours) }}>{"{hours} Hrs"}</T></span></h3>
    <ul className="pay-rows">
      {[...group.rows].reverse().map((row) => <li key={row.id} data-row={row.id}>
        <span className="pay-rows__line"><strong>{dayOf(row)}</strong><HoursStatusPill status={row.status} /></span>
        <span className="pay-rows__line"><span>{spanText(row)}{row.nextDay && <> <NextDay /></>}</span><strong>{hoursText(row.hours)}</strong></span>
        <span className="pay-rows__line"><span className="pay-rows__parts"><RowRate rate={row.rate} /><span>{row.position}</span>{row.eventId && <EventOf row={row} />}</span>
          <EditTime row={row} onEdit={onEdit} /></span>
        <ChangeNote row={row} />
      </li>)}
    </ul>
  </section>)}</>;
}

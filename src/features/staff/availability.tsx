import { CalendarCheck, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  ALL_WEEK,
  entryHours,
  usualDayLabel,
  WEEKDAYS,
  type AvailabilityPerson,
  type Unavailable,
  type UsualDay,
} from "../../../shared/availability";
import { formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { ErrorText, FormField, LoadingSkeleton, Section, EmptyState } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { TimeInput } from "../../components/shared/time-input";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { scheduleApi } from "../../services/schedule";
import "./availability.css";

// Availability: a person's usual week and their Unavailable
// entries, on Staffing › Schedule (My availability) and on staff pages
// (Availability). Admin and Sales Manager see and change anyone's, staff with no
// sign-in included; everyone else only their own. An entry counts at once.

const today = () => utcToBusinessTime(new Date()).date;

// Everything that shows availability (the card, the sheet, the Grid) reloads.
const refresh = () => queryClient.invalidateQueries({ queryKey: ["schedule"] });

const whenLabel = (entry: Pick<Unavailable, "from" | "to">) =>
  entry.from === entry.to ? formatBusinessWeekdayDate(entry.from)
    : `${formatBusinessWeekdayDate(entry.from)} – ${formatBusinessWeekdayDate(entry.to)}`;

function Who({ entered, changed }: { entered: string; changed: string | null }) {
  return (
    <small className="availability-who">
      {changed
        ? <T id="availability.changed-by" values={{ name: changed }}>{"Changed by {name}"}</T>
        : entered && <T id="availability.entered-by" values={{ name: entered }}>{"Entered by {name}"}</T>}
    </small>
  );
}

// ---------------------------------------------------------------------------
// Add unavailable / edit an entry. Opens on today and All day
// unless a day is given (the Availability view's cell).

export function UnavailableDialog({ people, userId, date, entry, onClose, onSaved }: {
  // The Who picker (Admin and Sales Manager); empty: the entry is for userId.
  people: AvailabilityPerson[];
  userId?: string;
  date?: string;
  entry?: Unavailable;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [who, setWho] = useState(entry?.userId ?? userId ?? "");
  const [from, setFrom] = useState(entry?.from ?? date ?? today());
  const [to, setTo] = useState(entry?.to ?? date ?? today());
  const [part, setPart] = useState<"all" | "part">(entry && (entry.startTime || entry.endTime) ? "part" : "all");
  const [start, setStart] = useState(entry?.startTime ?? "");
  const [end, setEnd] = useState(entry?.endTime ?? "");
  const [note, setNote] = useState(entry?.note ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const allDay = useCopy("availability.dialog.all-day", "All day");
  const partOfDay = useCopy("availability.dialog.part-of-day", "Part of the day");
  const noSignIn = useCopy("availability.dialog.no-sign-in", "No sign-in");
  const save = async () => {
    setError("");
    if (part === "part" && !start && !end) { setError("Enter when they can't work, or choose All day."); return; }
    setSaving(true);
    const times = part === "part" ? { startTime: start || null, endTime: end || null } : { startTime: null, endTime: null };
    const fields = { from, to: to < from ? from : to, ...times, note: note.trim() };
    try {
      if (entry) await scheduleApi.updateUnavailable(entry.id, fields);
      else await scheduleApi.addUnavailable({ ...(who ? { userId: who } : {}), ...fields });
      void refresh();
      onSaved?.();
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={() => !saving && onClose()} size="md" className="availability-dialog"
      title={entry ? <T id="availability.dialog.edit-title">Edit unavailable</T> : <T id="availability.dialog.add-title">Add unavailable</T>}
      actions={<>
        <Button variant="outline" disabled={saving} onClick={onClose}><T id="availability.dialog.cancel">Cancel</T></Button>
        <Button shortcut="save" disabled={saving} onClick={() => void save()}><T id="availability.dialog.save">Save</T></Button>
      </>}>
      {!entry && people.length > 0 && (
        <FormField label={<T id="availability.dialog.who">Who</T>}>
          <Dropdown searchable aria-label="Who" value={who} onValueChange={setWho}
            options={people.map((person) => ({ value: person.id, text: person.name,
              label: <>{person.name}{!person.hasAccount && <> <span className="availability-tag">{noSignIn}</span></>}</> }))} />
        </FormField>
      )}
      <div className="availability-dates">
        <FormField label={<T id="availability.dialog.from">From</T>}>
          <input type="date" aria-label="Unavailable from" value={from}
            onChange={(event) => { const value = event.target.value; if (value) { setFrom(value); if (to < value) setTo(value); } }} />
        </FormField>
        <FormField label={<T id="availability.dialog.to">To</T>}>
          <input type="date" aria-label="Unavailable to" value={to} min={from} onChange={(event) => event.target.value && setTo(event.target.value)} />
        </FormField>
      </div>
      {/* Not a <label>: clicking a choice inside one would also click the first. */}
      <div className="form-field">
        <span><T id="availability.dialog.hours">Hours</T></span>
        <div className="availability-hours">
          <SegmentedControl label="Hours" value={part} onChange={setPart}
            options={[{ value: "all", label: allDay }, { value: "part", label: partOfDay }]} />
          {part === "part" && <>
            <TimeInput aria-label="Unavailable from time" value={start} onChange={(event) => setStart(event.target.value)} />
            <span><T id="availability.dialog.until">to</T></span>
            <TimeInput aria-label="Unavailable until time" value={end} onChange={(event) => setEnd(event.target.value)} />
          </>}
        </div>
      </div>
      {part === "part" && <p className="settings-hint"><T id="availability.dialog.part-hint">Leave the first time empty for "until", or the second for "from".</T></p>}
      <FormField label={<T id="availability.dialog.note">Note (optional)</T>}>
        <input aria-label="Note" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
      </FormField>
      <ErrorText message={error} />
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Edit usual week: seven rows, each All day, Hours (two times) or Not available.

function UsualWeekDialog({ userId, days: initial, onClose }: { userId: string; days: UsualDay[]; onClose: () => void }) {
  const [days, setDays] = useState<UsualDay[]>(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const allDay = useCopy("availability.week.all-day", "All day");
  const hours = useCopy("availability.week.hours", "Hours");
  const off = useCopy("availability.week.not-available", "Not available");
  const set = (index: number, change: Partial<UsualDay>) => setDays(days.map((day, i) => (i === index ? { ...day, ...change } : day)));
  const save = async () => {
    setError("");
    const missing = days.findIndex((day) => day.mode === "hours" && (!day.from || !day.to || day.from === day.to));
    if (missing >= 0) { setError(`Enter both times for ${WEEKDAYS[missing]}.`); return; }
    setSaving(true);
    try {
      await scheduleApi.setUsualWeek(userId, days);
      void refresh();
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={() => !saving && onClose()} size="md" className="availability-dialog"
      title={<T id="availability.week.title">Usual week</T>}
      actions={<>
        <Button variant="outline" disabled={saving} onClick={onClose}><T id="availability.week.cancel">Cancel</T></Button>
        <Button shortcut="save" disabled={saving} onClick={() => void save()}><T id="availability.week.save">Save</T></Button>
      </>}>
      <div className="usual-week-rows">
        {WEEKDAYS.map((name, i) => (
          <div key={name} className="usual-week-row" data-day={name}>
            <span className="usual-week-day">{name}</span>
            <SegmentedControl label={name} value={days[i].mode}
              onChange={(mode) => set(i, mode === "hours" ? { mode, from: days[i].from ?? "17:00", to: days[i].to ?? "23:00" } : { mode })}
              options={[{ value: "all", label: allDay }, { value: "hours", label: hours }, { value: "off", label: off }]} />
            {days[i].mode === "hours" && <span className="usual-week-times">
              <TimeInput aria-label={`${name} from`} value={days[i].from} onChange={(event) => set(i, { from: event.target.value || null })} />
              <span><T id="availability.week.to">to</T></span>
              <TimeInput aria-label={`${name} until`} value={days[i].to} onChange={(event) => set(i, { to: event.target.value || null })} />
            </span>}
          </div>
        ))}
      </div>
      <p className="settings-hint"><T id="availability.week.hint">Someone who never fills this in counts as available every day.</T></p>
      <ErrorText message={error} />
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// The card: Usual week and Unavailable side by side.

export function AvailabilityCard({ userId, title }: { userId?: string; title: ReactNode }) {
  const data = useResource(["schedule", "availability", userId ?? "mine"], () => scheduleApi.availability(userId));
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Unavailable | null>(null);
  const [week, setWeek] = useState(false);
  const [error, setError] = useState("");
  const remove = async (entry: Unavailable) => {
    setError("");
    try {
      await scheduleApi.removeUnavailable(entry.id);
      void refresh();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const loaded = data.data;
  const days = loaded?.week?.days ?? ALL_WEEK;
  return (
    <div className="availability-card" data-guide="staff.availability">
    <Section title={title}
      action={loaded && <span className="availability-actions">
        <Button variant="outline" onClick={() => setWeek(true)}><T id="availability.edit-week">Edit usual week</T></Button>
        <Button onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /><T id="availability.add">Add unavailable</T></Button>
      </span>}>
      <ErrorText message={error} />
      {data.error ? <ErrorText message={data.error} /> : !loaded ? <LoadingSkeleton /> : (
        <div className="availability-columns">
          <div className="availability-week">
            <h4><T id="availability.week.heading">Usual week</T></h4>
            <table className="availability-table" aria-label="Usual week">
              <thead><tr>
                <th><T id="availability.week.column.day">Day</T></th>
                <th><T id="availability.week.column.usually">Usually</T></th>
                <th><T id="availability.week.column.hours">Hours</T></th>
              </tr></thead>
              <tbody>
                {WEEKDAYS.map((name, i) => (
                  <tr key={name} data-day={name}>
                    <td>{name}</td>
                    <td>{days[i].mode === "off"
                      ? <span className="availability-pill is-off"><T id="availability.week.not-available-pill">Not available</T></span>
                      : <span className="availability-pill"><T id="availability.week.available-pill">Available</T></span>}</td>
                    <td>{usualDayLabel(days[i])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loaded.week && <Who entered={loaded.week.enteredBy} changed={loaded.week.changedBy} />}
          </div>
          <div className="availability-entries">
            <h4><T id="availability.entries.heading">Unavailable</T></h4>
            {loaded.entries.length ? (
              <table className="availability-table" aria-label="Unavailable">
                <thead><tr>
                  <th><T id="availability.entries.column.when">When</T></th>
                  <th><T id="availability.entries.column.hours">Hours</T></th>
                  <th><T id="availability.entries.column.note">Note</T></th>
                  <th><span className="sr-only"><T id="availability.entries.column.actions">Actions</T></span></th>
                </tr></thead>
                <tbody>
                  {loaded.entries.map((entry) => (
                    <tr key={entry.id} data-entry-id={entry.id}>
                      <td>{whenLabel(entry)}</td>
                      <td>{entryHours(entry)}</td>
                      <td>{entry.note || "—"}<Who entered={entry.enteredBy} changed={entry.changedBy} /></td>
                      <td className="availability-row-actions">
                        <button type="button" className="link-button" onClick={() => setEditing(entry)}><T id="availability.entries.edit">Edit</T></button>
                        <button type="button" className="link-button" onClick={() => void remove(entry)}><T id="availability.entries.remove">Remove</T></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <EmptyState compact icon={CalendarCheck} title={<T id="availability.entries.none">Nothing marked. Add the days or hours they can't work.</T>} />
            )}
            <p className="settings-hint"><T id="availability.entries.hint">Past entries hide after their day.</T></p>
          </div>
        </div>
      )}
      {adding && loaded && <UnavailableDialog people={loaded.people} userId={loaded.person.id} onClose={() => setAdding(false)} />}
      {editing && loaded && <UnavailableDialog people={[]} entry={editing} onClose={() => setEditing(null)} />}
      {week && loaded && <UsualWeekDialog userId={loaded.person.id} days={days} onClose={() => setWeek(false)} />}
    </Section>
    </div>
  );
}

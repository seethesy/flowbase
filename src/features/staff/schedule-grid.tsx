import { useState, type DragEvent } from "react";
import { roleWindow, weekStart, type ScheduleWeek, type WeekRole } from "../../../shared/schedule";
import { dayState, freeLabel, groupPeople, type AvailabilityData } from "../../../shared/availability";
import { addLocalDays, formatBusinessWeekdayDate, utcToBusinessTime, wholeTimes } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { queryClient } from "../../app/queryClient";
import { optimistic } from "../../app/optimistic";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton, RecordBubble } from "../../components/shared";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { usePhone } from "../../components/shared/use-phone";
import { scheduleApi } from "../../services/schedule";
import { ScheduleDay } from "./schedule-day";
import { UnavailableBadge } from "./staffing-sheet";

// Staffing › Schedule's Grid view: a week of the same roles as the
// staffing sheet, one row per active person and one column per day, with Open
// shifts on top. Drag a role onto a person's cell to assign it, or click it and
// pick a person; drag it back to Open shifts (or pick Open) to unassign. People
// who can't work that day are greyed, and part of the day shows their free hours.
// The picker groups people by who can work the role; picking
// anyone is allowed, and a role whose person can't work shows "unavailable".
// A phone shows one day of the week at a time (schedule-day.tsx).

const ALL = "all";
const OPEN = "open";
const today = () => utcToBusinessTime(new Date()).date;

// A shift card: the event is a bubble that opens it; a click
// anywhere else on the card (or Enter on its role line) opens the assign picker.
// Text wraps inside the card.
function RoleChip({ role, availability, onPick }: { role: WeekRole; availability: AvailabilityData; onPick: (role: WeekRole) => void }) {
  return (
    <div className={`grid-role${role.assigneeId ? "" : " is-open"}`} draggable data-role-id={role.id}
      onDragStart={(event) => { event.dataTransfer.setData("text/plain", role.id); event.dataTransfer.effectAllowed = "move"; }}
      onClick={(event) => { if (!(event.target as Element).closest("a")) onPick(role); }}>
      <RecordBubble kind="event" id={role.eventId}>{role.eventTitle}</RecordBubble>
      <button type="button" className="grid-role-line">{role.position}{role.time && <> · {wholeTimes(role.time)}</>}</button>
      {!role.assigneeId && role.personName && <em className="grid-typed">{role.personName}</em>}
      <UnavailableBadge availability={availability} role={role} date={role.date} />
    </div>
  );
}

// Who works a role: everyone, grouped by who can, or no one.
function AssignPicker({ role, week, onAssign, onClose }: { role: WeekRole; week: ScheduleWeek; onAssign: (assigneeId: string | null) => void; onClose: () => void }) {
  const openLabel = useCopy("schedule-grid.pick.open", "Open (No One)");
  const pickLabel = useCopy("schedule-grid.pick.label", "Person");
  const groupLabels = {
    available: useCopy("schedule-grid.pick.available", "Available"),
    part: useCopy("schedule-grid.pick.part", "Part of the Day"),
    off: useCopy("schedule-grid.pick.unavailable", "Unavailable"),
  };
  return (
    <div className="grid-pick" role="group" aria-label="Assign Role">
      <span><strong>{role.eventTitle}</strong> · {role.position}</span>
      <Dropdown searchable aria-label={pickLabel} value={role.assigneeId ?? OPEN}
        onValueChange={(value) => onAssign(value && value !== OPEN ? value : null)}
        options={[{ value: OPEN, label: openLabel, text: openLabel },
          ...groupPeople(week.staff, week, role.date, roleWindow(role.time)).map((person) => ({
            value: person.id, text: person.name, group: groupLabels[person.state],
            label: <>{person.name}{person.hint && <> <small className="grid-pick-hint">{person.hint}</small></>}</> }))]} />
      <Button variant="outline" onClick={onClose}><T id="schedule-grid.pick.close">Close</T></Button>
    </div>
  );
}

// `day` is the chosen day (null: today), and the week shown is that day's.
export function ScheduleGrid({ day: chosen, onDay }: { day: string | null; onDay: (day: string | null) => void }) {
  const phone = usePhone();
  const day = chosen ?? today();
  const from = weekStart(day);
  const week = useResource(["schedule", "week", from], () => scheduleApi.week(from), { keepPrevious: true });
  const [position, setPosition] = useState(ALL);
  const [picking, setPicking] = useState<WeekRole | null>(null);
  const [error, setError] = useState("");
  const allRoles = useCopy("schedule-grid.position-filter.all", "All Roles");
  if (week.error) return <ErrorText message={week.error} />;
  if (!week.data) return <LoadingSkeleton />;
  const data: ScheduleWeek = week.data;
  const roles = data.roles.filter((role) => position === ALL || role.position === position);
  const positions = [...new Set(data.roles.map((role) => role.position))].sort();
  const cellRoles = (personId: string | null, day: string) =>
    roles.filter((role) => role.date === day && (personId ? role.assigneeId === personId : !role.assigneeId));

  const assign = async (roleId: string, assigneeId: string | null) => {
    setError("");
    setPicking(null);
    const role = data.roles.find((item) => item.id === roleId);
    if (!role || role.assigneeId === assigneeId) return;
    // The role moves to its new cell at once; the week loads once more
    // after the save (the role's name and the person's other cells come from it).
    const name = assigneeId ? (data.staff.find((each) => each.id === assigneeId)?.name ?? role.name) : "";
    try {
      await optimistic({
        queries: { queryKey: ["schedule", "week", from], exact: true },
        apply: (cached) => ({
          ...(cached as ScheduleWeek),
          roles: (cached as ScheduleWeek).roles.map((each) => each.id === roleId ? { ...each, assigneeId, personName: "", name } : each),
        }),
        save: () => scheduleApi.updateRole(roleId, { assigneeId }),
        reconcile: true,
        queue: `schedule-role:${roleId}`,
      });
      void queryClient.invalidateQueries({ queryKey: ["schedule"], predicate: (query) => !(query.queryKey[1] === "week" && query.queryKey[2] === from) });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const dropOn = (assigneeId: string | null) => ({
    onDragOver: (event: DragEvent) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      const roleId = event.dataTransfer.getData("text/plain");
      if (roleId) void assign(roleId, assigneeId);
    },
  });
  const show = (next: string | null) => { setPicking(null); onDay(next); };
  const picker = picking && <AssignPicker role={picking} week={data} onAssign={(assigneeId) => void assign(picking.id, assigneeId)} onClose={() => setPicking(null)} />;
  return (
    <div className="schedule-grid">
      <div className="sheet-toolbar">
        <Button variant="outline" aria-label="Previous Week" onClick={() => show(addLocalDays(day, -7))}>‹</Button>
        <Button variant="outline" onClick={() => show(null)}><T id="schedule-grid.this-week">This Week</T></Button>
        <Button variant="outline" aria-label="Next Week" onClick={() => show(addLocalDays(day, 7))}>›</Button>
        <span className="grid-week" data-testid="grid-week">
          <T id="schedule-grid.week-of" values={{ date: formatBusinessWeekdayDate(data.from) }}>{"Week of {date}"}</T>
        </span>
        <Dropdown searchable variant="filter" aria-label="Role Filter" value={position} onValueChange={(value) => setPosition(value || ALL)}
          options={[{ value: ALL, label: allRoles, text: allRoles }, ...positions.map((value) => ({ value, label: value, text: value }))]} />
      </div>
      <ErrorText message={error} />
      {phone ? <ScheduleDay week={data.from === from ? data : null} roles={roles} from={from} day={day} today={today()} onDay={show}
        picking={picking} onPick={setPicking} picker={picker} /> : <>
      {picker}
      <div className="grid-scroll">
        <table className="grid-table">
          <thead>
            <tr>
              <th><T id="schedule-grid.column.staff">Staff</T></th>
              {data.days.map((day) => <th key={day}>{formatBusinessWeekdayDate(day)}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr className="grid-open-row" data-person="open">
              <th scope="row"><T id="schedule-grid.open-shifts">Open Shifts</T></th>
              {data.days.map((day) => (
                <td key={day} data-day={day} {...dropOn(null)}>
                  {cellRoles(null, day).map((role) => <RoleChip key={role.id} role={role} availability={data} onPick={setPicking} />)}
                </td>
              ))}
            </tr>
            {data.staff.map((person) => {
              const count = roles.filter((role) => role.assigneeId === person.id).length;
              return (
                <tr key={person.id} data-person={person.id}>
                  <th scope="row">
                    <RecordBubble kind="person" id={person.id}>{person.name}</RecordBubble>{" "}
                    <small className="grid-person-count"><Plural id="schedule-grid.person.roles" count={count} one="{count} role" other="{count} roles" /></small>
                  </th>
                  {data.days.map((day) => {
                    const state = dayState(data.unavailable, data.usualWeeks, person.id, day);
                    return (
                      <td key={day} data-day={day} className={state.state === "off" ? "is-off" : state.state === "part" ? "is-part" : undefined} {...dropOn(person.id)}>
                        {state.state === "off" && <span className="grid-off"><T id="schedule-grid.off">Off</T></span>}
                        {state.state === "part" && <span className="grid-part"><T id="schedule-grid.free" values={{ hours: freeLabel(state.free) }}>{"Free {hours}"}</T></span>}
                        {cellRoles(person.id, day).map((role) => <RoleChip key={role.id} role={role} availability={data} onPick={setPicking} />)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div></>}
    </div>
  );
}

import { useState } from "react";
import { dayState, freeLabel, type DayState } from "../../../shared/availability";
import { weekStart, type ScheduleWeek } from "../../../shared/schedule";
import { addLocalDays, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton, RecordBubble } from "../../components/shared";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { scheduleApi } from "../../services/schedule";
import { UnavailableDialog } from "./availability";

// Staffing › Schedule's Availability view, for Admin and Sales
// Manager: people down the side, the week's days across, and whether each can
// work: Available (green), Part of the day with their free hours (dashed green)
// or Unavailable with a short reason (grey: their usual week or the entry's
// note). This week / ‹ › and a Role filter (people who can work that position)
// as on the Grid. Clicking a cell adds an Unavailable entry for that person and day.

const ALL = "all";
const today = () => utcToBusinessTime(new Date()).date;

function Cell({ state }: { state: DayState }) {
  if (state.state === "available") return <span className="availability-cell-text"><T id="schedule-availability.available">Available</T></span>;
  if (state.state === "part") return (
    <span className="availability-cell-text">
      <T id="schedule-availability.free" values={{ hours: freeLabel(state.free) }}>{"Free {hours}"}</T>
      <small>{state.reasons.join(", ")}</small>
    </span>
  );
  return (
    <span className="availability-cell-text">
      <T id="schedule-availability.unavailable">Unavailable</T>
      <small>{state.reasons.join(", ")}</small>
    </span>
  );
}

export function ScheduleAvailability() {
  const [from, setFrom] = useState(() => weekStart(today()));
  const week = useResource(["schedule", "week", from], () => scheduleApi.week(from), { keepPrevious: true });
  const [position, setPosition] = useState(ALL);
  const [adding, setAdding] = useState<{ userId: string; date: string } | null>(null);
  const allRoles = useCopy("schedule-availability.position-filter.all", "All Roles");
  if (week.error) return <ErrorText message={week.error} />;
  if (!week.data) return <LoadingSkeleton />;
  const data: ScheduleWeek = week.data;
  const positions = [...new Set(data.staff.flatMap((person) => person.positions ?? []))].sort();
  const people = data.staff.filter((person) => position === ALL || (person.positions ?? []).includes(position));
  return (
    <div className="schedule-availability">
      <div className="sheet-toolbar">
        <Button variant="outline" aria-label="Previous Week" onClick={() => setFrom(addLocalDays(data.from, -7))}>‹</Button>
        <Button variant="outline" onClick={() => setFrom(weekStart(today()))}><T id="schedule-availability.this-week">This Week</T></Button>
        <Button variant="outline" aria-label="Next Week" onClick={() => setFrom(addLocalDays(data.from, 7))}>›</Button>
        <span className="grid-week" data-testid="availability-week">
          <T id="schedule-availability.week-of" values={{ date: formatBusinessWeekdayDate(data.from) }}>{"Week of {date}"}</T>
        </span>
        <Dropdown searchable variant="filter" aria-label="Role Filter" value={position} onValueChange={(value) => setPosition(value || ALL)}
          options={[{ value: ALL, label: allRoles, text: allRoles }, ...positions.map((value) => ({ value, label: value, text: value }))]} />
        <span className="availability-legend">
          <span className="availability-swatch is-available" /><T id="schedule-availability.legend.available">Available</T>
          <span className="availability-swatch is-part" /><T id="schedule-availability.legend.part">Part of the Day</T>
          <span className="availability-swatch is-off" /><T id="schedule-availability.legend.unavailable">Unavailable</T>
        </span>
      </div>
      <div className="grid-scroll">
        <table className="grid-table availability-grid" aria-label="Availability">
          <thead>
            <tr>
              <th><T id="schedule-availability.column.staff">Staff</T></th>
              {data.days.map((day) => <th key={day}>{formatBusinessWeekdayDate(day)}</th>)}
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr key={person.id} data-person={person.id}>
                <th scope="row"><RecordBubble kind="person" id={person.id}>{person.name}</RecordBubble></th>
                {data.days.map((day) => {
                  const state = dayState(data.unavailable, data.usualWeeks, person.id, day);
                  return (
                    <td key={day} data-day={day} data-state={state.state}>
                      <button type="button" className={`availability-cell is-${state.state}`}
                        aria-label={`${person.name}, ${formatBusinessWeekdayDate(day)}: Add Unavailable`}
                        onClick={() => setAdding({ userId: person.id, date: day })}>
                        <Cell state={state} />
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && <UnavailableDialog people={[]} userId={adding.userId} date={adding.date} onClose={() => setAdding(null)} />}
    </div>
  );
}

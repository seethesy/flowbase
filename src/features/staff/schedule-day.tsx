import { ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { freeLabel, type AvailabilityData, type DayState } from "../../../shared/availability";
import { weekDays, type ScheduleWeek, type WeekRole } from "../../../shared/schedule";
import { addLocalDays, formatBusinessWeekdayDate, wholeTimes } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { LoadingSkeleton, RecordBubble } from "../../components/shared";
import { dayPlan, swipeDays, type DayPerson } from "./schedule-day-plan";
import { UnavailableBadge } from "./staffing-sheet";
import "./schedule-day.css";

// Staffing › Schedule's Grid on a phone: one day of the week at a time. A strip
// of the week's days, each with its number of shifts, picks the day, and so does
// a swipe to either side. Under it the day's open shifts, then each person with
// a shift that day and their shifts, then the people with none, folded.

const Shifts = ({ count }: { count: number }) =>
  <Plural id="schedule-day.shifts" count={count} one="{count} shift" other="{count} shifts" />;

function DayStrip({ from, day, today, roles, onDay }: {
  from: string; day: string; today: string; roles: readonly WeekRole[] | null; onDay: (day: string) => void;
}) {
  const label = useCopy("schedule-day.strip", "Day");
  const strip = useRef<HTMLDivElement>(null);
  // On a screen too narrow for seven days the strip scrolls: the chosen day is in view.
  useEffect(() => {
    const box = strip.current;
    const chosen = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (box && chosen) box.scrollLeft = chosen.offsetLeft - (box.clientWidth - chosen.offsetWidth) / 2;
  }, [day]);
  return (
    <div className="schedule-strip" role="group" aria-label={label} ref={strip}>
      {weekDays(from).map((each) => {
        const count = roles?.filter((role) => role.date === each).length;
        const date = formatBusinessWeekdayDate(each);
        return (
          <button key={each} type="button" className="schedule-strip__day" data-day={each} aria-pressed={each === day}
            aria-current={each === today ? "date" : undefined} onClick={() => onDay(each)}>
            <span className="sr-only">{date}{count !== undefined && <>, <Shifts count={count} /></>}</span>
            <span aria-hidden="true">{date.split(",")[0]}</span>
            <strong aria-hidden="true">{Number(each.slice(8))}</strong>
            <span aria-hidden="true" className={`schedule-strip__count${count ? " has-shifts" : ""}`}>{count ?? ""}</span>
          </button>
        );
      })}
    </div>
  );
}

// Off, or the hours they are free, as the week Grid marks a person's cell.
function DayMark({ state }: { state: DayState }) {
  if (state.state === "off") return <span className="schedule-day__mark is-off"><T id="schedule-grid.off">Off</T></span>;
  if (state.state === "part") return <span className="schedule-day__mark"><T id="schedule-grid.free" values={{ hours: freeLabel(state.free) }}>{"Free {hours}"}</T></span>;
  return null;
}

type Picking = { picking: WeekRole | null; onPick: (role: WeekRole | null) => void; picker: ReactNode };

function DayShift({ role, availability, picking, onPick, picker }: Picking & { role: WeekRole; availability: AvailabilityData }) {
  const open = picking?.id === role.id;
  return (
    <li className="schedule-day__shift" data-role-id={role.id}>
      <RecordBubble kind="event" id={role.eventId}>{role.eventTitle}</RecordBubble>
      <button type="button" className={`schedule-day__role${role.assigneeId ? "" : " is-open"}`} aria-expanded={open} onClick={() => onPick(open ? null : role)}>
        <span>{role.position}</span>
        {role.time && <small>{wholeTimes(role.time)}</small>}
        {!role.assigneeId && role.personName && <em className="grid-typed">{role.personName}</em>}
      </button>
      <UnavailableBadge availability={availability} role={role} date={role.date} />
      {open && picker}
    </li>
  );
}

const PersonLine = ({ each }: { each: DayPerson }) => (
  <div className="schedule-day__name"><RecordBubble kind="person" id={each.person.id}>{each.person.name}</RecordBubble> <DayMark state={each.state} /></div>
);

function NotScheduled({ people }: { people: DayPerson[] }) {
  const [open, setOpen] = useState(false);
  const list = useId();
  if (!people.length) return null;
  return (
    <div className="schedule-day__rest">
      <button type="button" className="schedule-day__fold" aria-expanded={open} aria-controls={list} onClick={() => setOpen(!open)}>
        <ChevronRight size={16} aria-hidden="true" className={open ? "is-open" : undefined} />
        <T id="schedule-day.not-scheduled">Not Scheduled</T> <span className="schedule-day__count">{people.length}</span>
      </button>
      <ul id={list} hidden={!open}>{open && people.map((each) => <li key={each.person.id} data-person={each.person.id}><PersonLine each={each} /></li>)}</ul>
    </div>
  );
}

// `week` is null while another week loads; `roles` are its shifts that the Role
// Filter leaves.
export function ScheduleDay({ week, roles, from, day, today, onDay, ...pick }: Picking & {
  week: ScheduleWeek | null; roles: readonly WeekRole[]; from: string; day: string; today: string; onDay: (day: string) => void;
}) {
  const touch = useRef<{ x: number; y: number } | null>(null);
  const plan = week && dayPlan(week, roles, day);
  const swipe = {
    onTouchStart: (event: TouchEvent) => {
      const finger = event.touches[0];
      // A second finger is a pinch, and a list opened over the page is not the day.
      touch.current = event.touches.length === 1 && event.currentTarget.contains(event.target as Node) ? { x: finger.clientX, y: finger.clientY } : null;
    },
    onTouchEnd: (event: TouchEvent) => {
      const start = touch.current;
      const finger = event.changedTouches[0];
      touch.current = null;
      const days = start && finger ? swipeDays({ x: finger.clientX - start.x, y: finger.clientY - start.y }) : 0;
      if (days) onDay(addLocalDays(day, days));
    },
    onTouchCancel: () => { touch.current = null; },
  };
  return (
    <div className="schedule-day">
      <DayStrip from={from} day={day} today={today} roles={week && roles} onDay={onDay} />
      <div className="schedule-day__list" data-day={day} {...swipe}>
        <h3 aria-live="polite">{formatBusinessWeekdayDate(day)}{plan && <> <small><Shifts count={roles.filter((role) => role.date === day).length} /></small></>}</h3>
        {!week || !plan ? <LoadingSkeleton /> : <>
          {plan.open.length > 0 && <section className="schedule-day__open" data-person="open">
            <h4><T id="schedule-grid.open-shifts">Open Shifts</T></h4>
            <ul>{plan.open.map((role) => <DayShift key={role.id} role={role} availability={week} {...pick} />)}</ul>
          </section>}
          {plan.scheduled.length > 0 && <ul className="schedule-day__people">
            {plan.scheduled.map((each) => <li key={each.person.id} className="schedule-day__person" data-person={each.person.id}>
              <PersonLine each={each} />
              <ul>{each.roles.map((role) => <DayShift key={role.id} role={role} availability={week} {...pick} />)}</ul>
            </li>)}
          </ul>}
          {!plan.open.length && !plan.scheduled.length && <p className="muted"><T id="schedule-day.none">No shifts on this day.</T></p>}
          <NotScheduled people={plan.notScheduled} />
        </>}
      </div>
    </div>
  );
}

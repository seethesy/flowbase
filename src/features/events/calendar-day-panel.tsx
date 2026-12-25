import { Link } from "react-router-dom";
import { X } from "lucide-react";
import type { EventInput } from "@fullcalendar/react";
import { calendarGroupStatuses, calendarLayerLabels } from "../../../shared/calendar";
import { formatBusinessTime, formatBusinessWeekdayDate } from "../../../shared/time";
import { Button } from "../../components/shared";
import { LabelT, T } from "../../app/copy";
import { EventStatusName } from "../../components/ui/status-pill";
import { dayRows, monthDays, scheduleDays, type DayRow } from "./calendar-days";

// The phone month grid's day panel: a tap on a day selects it and
// lists its entries under the grid, each a real link that opens the entry as
// the grid's chips do (event page, task, Google event in a new tab). The
// Schedule view lists the month's days the same way.

function When({ when }: { when: DayRow["when"] }) {
  if (when.kind === "time") return <>{formatBusinessTime(when.time)}</>;
  if (when.kind === "until")
    return <T id="calendar.day-panel.until" values={{ time: formatBusinessTime(when.time) }}>{"Until {time}"}</T>;
  return <T id="calendar.day-panel.all-day">All day</T>;
}

function Kind({ row }: { row: DayRow }) {
  if (row.group)
    return (
      <span className={`status-pill status-pill--calendar-${row.group}`}>
        <EventStatusName status={calendarGroupStatuses[row.group][0]} />
      </span>
    );
  if (row.layer === "google") return <span className="calendar-day-layer"><T id="calendar.day-panel.google">Google</T></span>;
  if (row.layer)
    return (
      <span className="calendar-day-layer">
        <span className={`calendar-swatch calendar-swatch-${row.layer}`} aria-hidden="true" />
        <LabelT id="labels.calendar-layer" value={row.layer}>{calendarLayerLabels[row.layer]}</LabelT>
      </span>
    );
  return null;
}

function RowBody({ row }: { row: DayRow }) {
  return (
    <>
      <span className="calendar-day-row-time"><When when={row.when} /></span>
      <span className="calendar-day-row-name">{row.title}</span>
      <span className="calendar-day-row-kind"><Kind row={row} /></span>
    </>
  );
}

// A day's rows; also the Schedule view's rows under each day heading.
export function CalendarDayRows({ rows }: { rows: DayRow[] }) {
  return (
    <ul className="calendar-day-rows">
      {rows.map((row) => (
        <li key={row.id}>
          {row.path ? (
            <Link className="calendar-day-row" to={row.path}><RowBody row={row} /></Link>
          ) : row.href ? (
            <a className="calendar-day-row" href={row.href} target="_blank" rel="noopener noreferrer"><RowBody row={row} /></a>
          ) : (
            <span className="calendar-day-row"><RowBody row={row} /></span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function CalendarDayPanel({ day, entries, onClose }: { day: string; entries: readonly EventInput[]; onClose: () => void }) {
  const rows = dayRows(entries, day);
  return (
    // A <div role="region">, not a <section>: in the calendar's block (an
    // organizer) a <section> is taken for the card and stretched to fill it.
    <div role="region" className="calendar-day-panel" aria-labelledby="calendar-day-panel-title" data-testid="calendar-day-panel">
      <div className="calendar-day-panel-head">
        <h3 id="calendar-day-panel-title">{formatBusinessWeekdayDate(day)}</h3>
        <Button variant="ghost" size="icon" aria-label="Close Day" onClick={onClose}>
          <X size={16} />
        </Button>
      </div>
      {rows.length ? (
        <CalendarDayRows rows={rows} />
      ) : (
        <p className="muted"><T id="calendar.day-panel.empty">Nothing on this day</T></p>
      )}
    </div>
  );
}

// The Schedule view: the month's entries (after the filters and layers) under
// a heading per day that has any.
export function CalendarSchedule({ date, entries, ready }: { date: string; entries: readonly EventInput[]; ready: boolean }) {
  const { from, to } = monthDays(date);
  const days = scheduleDays(entries, from, to);
  return (
    <div className="calendar-panel calendar-schedule" data-testid="calendar-schedule">
      {days.map(({ day, rows }) => (
        <section key={day} className="calendar-schedule-day" aria-labelledby={`calendar-schedule-${day}`}>
          <h3 id={`calendar-schedule-${day}`}>{formatBusinessWeekdayDate(day)}</h3>
          <CalendarDayRows rows={rows} />
        </section>
      ))}
      {ready && !days.length && (
        <p className="muted"><T id="calendar.schedule.empty">Nothing this month</T></p>
      )}
    </div>
  );
}

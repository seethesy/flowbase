import { CalendarDays, ClipboardList, UserPlus, Users, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { HomeDashboard } from "../../../shared/home-dashboard";
import { leadPath } from "../../../shared/leads";
import { taskRowState, type TaskSummary } from "../../../shared/tasks";
import { formatBusinessDate, formatBusinessInstant } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { Button, EmptyState, RecordBubble, usePhone } from "../../components/shared";
import { LineTable } from "../../components/shared/line-table";
import { RoundCheck } from "../../components/ui/round-check";
import { StatusPill } from "../../components/ui/status-pill";
import { WarningTriangle } from "../events/record-warnings";

// What the Dashboard's own cards list. A row is a line of its own in a narrow
// card: the name across it, its facts under it. A card with no rows says so in
// one line. `to` adds the way back to the Dashboard to a link.

type Lines<Rows extends keyof HomeDashboard> = { rows: NonNullable<HomeDashboard[Rows]>; to: (path: string) => string };

const day = (value: string | null) => value ? formatBusinessDate(value) : "—";
const Empty = ({ icon, children }: { icon: LucideIcon; children: ReactNode }) => <EmptyState icon={icon} title={children} />;
// A fact with no value has no place in a line.
const unless = (value: unknown) => (value === null || value === undefined || value === "" ? "none" : undefined);

// A card's rows. On a phone the first five, then a link to the page that lists
// all of them.
const PHONE_LINES = 5;
export function FirstLines<Row>({ rows, all, children }: { rows: Row[]; all: string; children: (rows: Row[]) => ReactNode }) {
  const cut = usePhone() && rows.length > PHONE_LINES;
  return <>
    <div className="dashboard-card__scroll">{children(cut ? rows.slice(0, PHONE_LINES) : rows)}</div>
    {cut && <Link className="dashboard-card__all" to={all}><T id="dashboard.home.view-all-count" values={{ count: rows.length }}>{"View All {count}"}</T></Link>}
  </>;
}

export function TaskLines({ rows, toggle, to, pickUp, showAssignee = true }: Lines<"myTasks"> & {
  toggle: (task: TaskSummary) => void; pickUp?: (task: TaskSummary) => void; showAssignee?: boolean;
}) {
  const now = new Date();
  if (!rows.length) return <Empty icon={ClipboardList}><T id="dashboard.home.no-tasks">No tasks here.</T></Empty>;
  return <ul className="dashboard-task-list">{rows.map((task) => <li key={task.id} className={task.status === "done" ? "completed" : ""}>
    <RoundCheck aria-label={`${task.status === "done" ? "Reopen" : "Complete"} ${task.title}`} checked={task.status === "done"} onChange={() => toggle(task)} />
    <span><RecordBubble kind="task" id={task.id} to={to(`/tasks/${task.id}`)}>{task.title}</RecordBubble><small>{showAssignee && <><span className="dashboard-task-who">{task.assignees.map((person) => person.name).join(", ") || <T id="dashboard.home.unassigned">Unassigned</T>}</span><span className="dashboard-task-dot"> · </span></>}{task.eventTitle && task.eventId ? <RecordBubble kind="event" id={task.eventId} to={to(`/events/${task.eventId}`)}>{task.eventTitle}</RecordBubble> : task.eventTitle ?? <T id="dashboard.home.no-event">No event</T>}</small></span>
    {pickUp && task.status !== "done" && task.assignees.length === 0 && <Button variant="outline" aria-label={`Pick Up ${task.title}`} onClick={() => pickUp(task)}><T id="dashboard.home.pick-up">Pick Up</T></Button>}
    {/* an overdue task says so, in the warning colour. */}
    {taskRowState(task, now) === "overdue"
      ? <time className="dashboard-task-due--overdue"><T id="dashboard.home.overdue">Overdue</T> · {day(task.dueAt)}</time>
      : <time>{day(task.dueAt)}</time>}
  </li>)}</ul>;
}

// The Leads table's rules: a triangle and a yellow row for a warning, the
// client as a bubble, else the person as a link, else nothing.
export function LeadLines({ rows, to }: Lines<"myLeads">) {
  return <>
    <LineTable className="dashboard-leads">
      <thead><tr>
        <th className="lead-warning-cell"><span className="sr-only"><T id="dashboard.home.warnings">Warnings</T></span></th>
        <th><T id="dashboard.home.client">Client</T></th>
        <th><T id="dashboard.home.event">Event</T></th>
        <th><T id="dashboard.home.date">Date</T></th>
        <th><T id="dashboard.home.status">Status</T></th>
      </tr></thead>
      <tbody>{rows.map((lead) => <tr key={lead.id} className={lead.warnings?.length ? "lead-needs-review" : undefined}>
        <td className="lead-warning-cell" data-line="mark">{!!lead.warnings?.length && <WarningTriangle warnings={lead.warnings}
          footer={<T id="dashboard.home.open-to-dismiss">Open the record to dismiss.</T>} />}</td>
        <td data-line="name">{lead.clientId ? <RecordBubble kind="client" id={lead.clientId}>{lead.client}</RecordBubble>
          : lead.client ? <RecordBubble kind="lead" id={lead.id} to={to(leadPath(lead.id, lead.eventId))}>{lead.client}</RecordBubble> : null}</td>
        <td data-line={unless(lead.event)}>{lead.event && lead.eventId ? <RecordBubble kind="event" id={lead.eventId} to={to(`/events/${lead.eventId}`)}>{lead.event}</RecordBubble> : lead.event || "—"}</td>
        <td data-line={unless(lead.date)}>{day(lead.date)}</td>
        <td><StatusPill status={lead.status} /></td>
      </tr>)}</tbody>
    </LineTable>
    {!rows.length && <Empty icon={UserPlus}><T id="dashboard.home.no-leads">No open leads assigned to you.</T></Empty>}
  </>;
}

export function EventLines({ rows, to }: Lines<"upcomingEvents">) {
  const guests = useCopy("dashboard.home.guests", "Guests");
  return <>
    <LineTable>
      <thead><tr>
        <th><T id="dashboard.home.event-date">Date</T></th>
        <th><T id="dashboard.home.event-name">Event</T></th>
        <th><T id="dashboard.home.venue">Venue</T></th>
        <th><T id="dashboard.home.guests">Guests</T></th>
      </tr></thead>
      <tbody>{rows.map((event) => <tr key={event.id}>
        <td>{day(event.date)}</td>
        <td data-line="name"><RecordBubble kind="event" id={event.id} to={to(`/events/${event.id}`)}>{event.event}</RecordBubble></td>
        <td data-line={unless(event.venue)}>{event.venue ?? "—"}</td>
        <td data-label={guests} data-line={unless(event.guests)}>{event.guests ?? "—"}</td>
      </tr>)}</tbody>
    </LineTable>
    {!rows.length && <Empty icon={CalendarDays}><T id="dashboard.home.no-upcoming-events">No upcoming events.</T></Empty>}
  </>;
}

export function StaffLines({ rows, to }: Lines<"workingStaff">) {
  const since = useCopy("dashboard.home.since", "Since");
  return <>
    <LineTable>
      <thead><tr>
        <th><T id="dashboard.home.staff-name">Name</T></th>
        <th><T id="dashboard.home.position">Position</T></th>
        <th><T id="dashboard.home.since">Since</T></th>
      </tr></thead>
      <tbody>{rows.map((person, index) => <tr key={`${person.id}:${index}`}>
        <td data-line="name"><RecordBubble kind="person" id={person.id} to={to(`/staff/${person.id}`)}>{person.name}</RecordBubble></td>
        <td>{person.position}</td>
        <td data-label={since}>{formatBusinessInstant(person.since)}</td>
      </tr>)}</tbody>
    </LineTable>
    {!rows.length && <Empty icon={Users}><T id="dashboard.home.no-working-staff">No one is working right now.</T></Empty>}
  </>;
}

import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { activeRoleKeys } from "../../../shared/access";
import { businessDefaultsSchema } from "../../../shared/settings";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { approvalRequests, clients, eventShifts, eventStaffSlots, events, leads, settings, taskAssignees, tasks, users, venues } from "../../db/schema";
import { can, leadScope } from "../../policy";
import { waitingFor } from "../inventory/approvals";
import { inEventsHeading, openableEvents, visibleEvents } from "../events/events";
import { visibleLeads } from "../leads/leads";
import { leadWarnings } from "../leads/lead-warnings";
import { leadsHeadingStatuses } from "../../../shared/leads";
import { leadHasSalesperson } from "../sales/salespeople";
import { getTaskSummaries, visibleTasks } from "../tasks/tasks";
import type { DashboardPart } from "../../../shared/home-dashboard";

// The Dashboard's built-in cards, each its own part so each card loads and
// fills on its own (/api/home/dashboard/<part>).
export const dashboardPartLoaders = {
  leads: dashboardLeads,
  tasks: dashboardTasks,
  events: dashboardEvents,
  staff: dashboardStaff,
  approvals: dashboardApprovals,
} satisfies Record<DashboardPart, (db: DbLike, actor: Actor, now?: Date) => Promise<object>>;

// Every part at once.
export async function homeDashboard(db: DbLike, actor: Actor, now = new Date()) {
  const [leadsPart, tasksPart, eventsPart, staffPart, approvalsPart] = await Promise.all([
    dashboardLeads(db, actor), dashboardTasks(db, actor, now), dashboardEvents(db, actor, now),
    dashboardStaff(db, actor, now), dashboardApprovals(db, actor),
  ]);
  return { ...leadsPart, ...tasksPart, ...eventsPart, ...staffPart, ...approvalsPart };
}

// My Tasks and All Tasks, without tasks done more than the business's
// "hide completed tasks after" days ago.
export async function dashboardTasks(db: DbLike, actor: Actor, now = new Date()) {
  const [setting] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, "defaults"));
  const parsed = businessDefaultsSchema.safeParse(setting?.value ?? {});
  const hideDays = parsed.success ? parsed.data.hideCompletedTasksAfterDays : 7;
  const cutoff = new Date(now.getTime() - hideDays * 86_400_000);
  const keepTask = or(ne(tasks.status, "done"), gte(tasks.completedAt, cutoff));
  const [mineIds, allIds] = await Promise.all([
    db.select({ id: taskAssignees.taskId }).from(taskAssignees)
      .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
      .where(and(eq(taskAssignees.userId, actor.userId), isNull(taskAssignees.archivedAt),
        isNull(tasks.archivedAt), keepTask)).orderBy(asc(tasks.dueAt)),
    // Every role: FT+ see all tasks, the rest their own plus the open unassigned
    // ones (visibleTasks).
    db.select({ id: tasks.id }).from(tasks)
      .where(and(isNull(tasks.archivedAt), keepTask, visibleTasks(actor))).orderBy(asc(tasks.dueAt)),
  ]);
  const [myTasks, allSummaries] = await Promise.all([
    getTaskSummaries(db, actor, mineIds.map((row) => row.id)),
    allIds ? getTaskSummaries(db, actor, allIds.map((row) => row.id)) : Promise.resolve(null),
  ]);
  const assigneeIds = [...new Set((allSummaries ?? []).flatMap((task) => task.assignees.map((person) => person.id)))];
  const roleRows = assigneeIds.length ? await db.select({ id: users.id, role: users.role }).from(users).where(inArray(users.id, assigneeIds)) : [];
  const roleById = new Map(roleRows.map((row) => [row.id, row.role]));
  const allTasks = allSummaries?.map((task) => ({ task,
    assigneeRoles: [...new Set(task.assignees.flatMap((person) => roleById.get(person.id) ?? []))],
  })) ?? null;
  return { myTasks, allTasks, roles: activeRoleKeys(), hideCompletedTasksAfterDays: hideDays };
}

export async function dashboardLeads(db: DbLike, actor: Actor) {
  // The viewer's open leads up to P Sent. The Client cell is the client, else
  // the contact, else empty; the date is the lead's event date when it has
  // one; `eventId` is the lead's event once it has one the viewer can open. Each row carries its
  // warnings for the table's triangle.
  const myLeadRows = leadScope(actor) === "none" ? null : (await db.select({
    lead: leads, clientName: clients.name,
  }).from(leads).leftJoin(clients, eq(clients.id, leads.clientId)).where(and(visibleLeads(actor), or(eq(leads.assignedSalespersonId, actor.userId), leadHasSalesperson(actor.userId)),
    isNull(leads.archivedAt), inArray(leads.status, [...leadsHeadingStatuses, "p_creation", "p_sent"])))
    .orderBy(desc(leads.createdAt), desc(leads.id)));
  const warnings = myLeadRows ? await leadWarnings(db, myLeadRows.map((row) => row.lead)) : null;
  const opens = await openableEvents(db, actor, (myLeadRows ?? []).map((row) => row.lead.eventId));
  const myLeads = myLeadRows?.map(({ lead, clientName }) => ({
    id: lead.id,
    client: clientName?.trim() || lead.name.trim(),
    clientId: clientName ? lead.clientId : null,
    event: lead.eventName,
    eventId: lead.eventId && opens.has(lead.eventId) ? lead.eventId : null,
    date: lead.eventDate ? businessTimeToUtc(lead.eventDate, "12:00").toISOString() : null,
    status: lead.status,
    warnings: warnings?.get(lead.id) ?? [],
  })) ?? null;
  return { myLeads };
}

// Events in the next 31 days.
export async function dashboardEvents(db: DbLike, actor: Actor, now = new Date()) {
  const today = utcToBusinessTime(now).date;
  const from = businessTimeToUtc(today, "00:00");
  const until = businessTimeToUtc(addLocalDays(today, 31), "00:00");
  const upcomingEvents = (await db.select({ id: events.id, date: events.startsAt,
    event: events.title, venue: venues.name, guests: events.guestCount })
    .from(events).leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(visibleEvents(actor), isNull(events.archivedAt), inEventsHeading(), gte(events.startsAt, from), lt(events.startsAt, until)))
    .orderBy(asc(events.startsAt))).map((row) => ({ ...row, date: row.date.toISOString() }));
  return { upcomingEvents };
}

// Staff on a shift right now.
export async function dashboardStaff(db: DbLike, actor: Actor, now = new Date()) {
  const workingStaff = (await db.select({ id: users.id, name: users.name,
    position: eventStaffSlots.position, since: eventShifts.startsAt })
    .from(eventStaffSlots).innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .innerJoin(users, eq(users.id, eventStaffSlots.assigneeId))
    .where(and(visibleEvents(actor), isNull(events.archivedAt), isNull(eventShifts.archivedAt),
      isNull(eventStaffSlots.archivedAt), eq(users.status, "active"),
      lte(eventShifts.startsAt, now), gte(eventShifts.endsAt, now)))
    .orderBy(asc(eventShifts.startsAt))).map((row) => ({ ...row, since: row.since.toISOString() }));
  return { workingStaff };
}

export async function dashboardApprovals(db: DbLike, actor: Actor) {
  // The "Waiting for your approval" card counts what the approvals queue lists.
  const approvalsWaiting = can(actor, "approvals.read")
    ? (await db.select({ n: count() }).from(approvalRequests).where(waitingFor(actor)))[0]?.n ?? 0 : null;

  return { approvalsWaiting };
}

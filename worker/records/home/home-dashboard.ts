import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { activeRoleKeys } from "../../../shared/access";
import { businessDefaultsSchema } from "../../../shared/settings";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { approvalRequests, clients, eventShifts, eventStaffSlots, events, settings, taskAssignees, tasks, users, venues } from "../../db/schema";
import { approvalScope, can, leadScope } from "../../policy";
import { inEventsHeading, visibleEvents } from "../events/events";
import { notInternal, visibleLeads } from "../leads/leads";
import { leadColumns } from "../leads/lead-columns";
import { leadWarnings } from "../leads/lead-warnings";
import { leadsHeadingStatuses } from "../../../shared/leads";
import { hasSalesperson } from "../sales/salespeople";
import { getTaskSummaries, visibleTasks } from "../tasks/tasks";

export async function homeDashboard(db: DbLike, actor: Actor, now = new Date()) {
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

  // A lead is an Events record; its event name opens the record's page,
  // and its date is the record's date unless none was given yet.
  // The Client cell is the client, else the contact, else empty, and
  // each row carries its warnings for the table's triangle. internal
  // events are never leads.
  const myLeadRows = leadScope(actor) === "none" ? null : (await db.select({
    ...leadColumns, clientName: clients.name,
  }).from(events).leftJoin(clients, eq(clients.id, events.clientId)).where(and(visibleLeads(actor), or(eq(events.assignedSalespersonId, actor.userId), hasSalesperson(actor.userId)),
    isNull(events.archivedAt), notInternal, inArray(events.status, [...leadsHeadingStatuses, "p_creation", "p_sent"])))
    .orderBy(desc(events.createdAt), desc(events.id)));
  const warnings = myLeadRows ? await leadWarnings(db, myLeadRows) : null;
  const myLeads = myLeadRows?.map((lead) => ({
    id: lead.id,
    client: lead.clientName?.trim() || lead.name.trim(),
    clientId: lead.clientName ? lead.clientId : null,
    event: lead.eventName,
    eventId: lead.id,
    date: lead.dateTbd ? null : lead.startsAt.toISOString(),
    status: lead.status,
    warnings: warnings?.get(lead.id) ?? [],
  })) ?? null;

  const today = utcToBusinessTime(now).date;
  const from = businessTimeToUtc(today, "00:00");
  const until = businessTimeToUtc(addLocalDays(today, 31), "00:00");
  const upcomingEvents = (await db.select({ id: events.id, date: events.startsAt,
    event: events.title, venue: venues.name, guests: events.guestCount })
    .from(events).leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(visibleEvents(actor), isNull(events.archivedAt), inEventsHeading(), gte(events.startsAt, from), lt(events.startsAt, until)))
    .orderBy(asc(events.startsAt))).map((row) => ({ ...row, date: row.date.toISOString() }));

  const workingStaff = (await db.select({ id: users.id, name: users.name,
    position: eventStaffSlots.position, since: eventShifts.startsAt })
    .from(eventStaffSlots).innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .innerJoin(users, eq(users.id, eventStaffSlots.assigneeId))
    .where(and(visibleEvents(actor), isNull(events.archivedAt), isNull(eventShifts.archivedAt),
      isNull(eventStaffSlots.archivedAt), eq(users.status, "active"),
      lte(eventShifts.startsAt, now), gte(eventShifts.endsAt, now)))
    .orderBy(asc(eventShifts.startsAt))).map((row) => ({ ...row, since: row.since.toISOString() }));

  // The "Waiting for your approval" card counts the pending requests
  // this person decides: their role's, or every one for Admin (the queue's rule).
  const approvalsWaiting = can(actor, "approvals.read") ? (await db.select({ n: count() }).from(approvalRequests)
    .where(and(eq(approvalRequests.status, "pending"),
      approvalScope(actor) === "all" ? undefined : eq(approvalRequests.approverRole, actor.role))))[0]?.n ?? 0 : null;

  return { myLeads, upcomingEvents, workingStaff, myTasks, allTasks, roles: activeRoleKeys(), hideCompletedTasksAfterDays: hideDays, approvalsWaiting };
}

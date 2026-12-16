import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  activityLabels,
  type activitySessionInputSchema,
  type DateRow,
  type RecordRow,
  type TimeReport,
} from "../../../shared/time-tracking";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { Db } from "../../db/client";
import {
  activitySessions,
  beos,
  clients,
  events,
  leads,
  paymentScheduleItems,
  proposals,
  tasks,
  users,
} from "../../db/schema";
import { ApiError } from "../../hono";
import { can, timeReportScope } from "../../policy";
import { canSeePayments } from "../../../shared/visibility";
import { visibleEvents } from "../events/events";
import { visibleClients } from "../sales/clients";
import { visibleLeads } from "../leads/leads";
import { visibleProposals } from "../sales/proposal-lead";
import { visibleTasks } from "../tasks/tasks";
import { salespersonIdsSql } from "../sales/salespeople";

// Automatic activity time tracking. Sessions are always the caller's own:
// the user comes from the sign-in, never from the request body.
type SessionInput = z.output<typeof activitySessionInputSchema>;

// Allows for a browser clock running a little ahead of the Worker's.
const CLOCK_SKEW_MS = 5 * 60_000;

export async function recordSessions(
  db: Db,
  actor: Actor,
  input: SessionInput[],
): Promise<{ recorded: number }> {
  const latest = Date.now() + CLOCK_SKEW_MS;
  if (input.some((session) => Date.parse(session.endedAt) > latest))
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      "A session can't end in the future.",
    );
  // One row per session id; a batch may carry the same open session twice.
  const byId = new Map<string, SessionInput>();
  for (const session of input) {
    const seen = byId.get(session.id);
    if (!seen || Date.parse(session.endedAt) > Date.parse(seen.endedAt))
      byId.set(session.id, session);
  }
  const sessions = [...byId.values()];
  const recordIds = (type: NonNullable<SessionInput["recordType"]>) =>
    [...new Set(sessions.filter((s) => s.recordType === type).map((s) => s.recordId!))];
  const types = ["lead", "client", "event", "proposal", "task", "beo"] as const;
  const found = await Promise.all(types.map(async (type) => {
    const ids = recordIds(type);
    if (!ids.length) return [] as string[];
    if (type === "beo") return (await db.select({ id: beos.id }).from(beos)
      .innerJoin(events, eq(beos.eventId, events.id))
      .where(and(inArray(beos.id, ids), isNull(beos.archivedAt), isNull(events.archivedAt), visibleEvents(actor)))).map((r) => r.id);
    if (type === "lead") return (await db.select({ id: leads.id }).from(leads)
      .where(and(inArray(leads.id, ids), isNull(leads.archivedAt), visibleLeads(actor)))).map((r) => r.id);
    if (type === "client") return (await db.select({ id: clients.id }).from(clients)
      .where(and(inArray(clients.id, ids), isNull(clients.archivedAt), visibleClients(actor)))).map((r) => r.id);
    if (type === "event") return (await db.select({ id: events.id }).from(events)
      .where(and(inArray(events.id, ids), isNull(events.archivedAt), visibleEvents(actor)))).map((r) => r.id);
    if (type === "task") return (await db.select({ id: tasks.id }).from(tasks)
      .where(and(inArray(tasks.id, ids), isNull(tasks.archivedAt), visibleTasks(actor)))).map((r) => r.id);
    return (await db.select({ id: proposals.id }).from(proposals)
      .innerJoin(leads, eq(proposals.leadId, leads.id))
      .where(and(inArray(proposals.id, ids), isNull(proposals.archivedAt), isNull(leads.archivedAt), visibleProposals(actor)))).map((r) => r.id);
  }));
  if (types.some((type, index) => recordIds(type).some((id) => !found[index].includes(id))))
    throw new ApiError(400, "INVALID_REQUEST", "A session refers to a record you can't access.");
  await db
    .insert(activitySessions)
    .values(
      sessions.map((session) => ({
        userId: actor.userId,
        clientSessionId: session.id,
        startedAt: new Date(session.startedAt),
        endedAt: new Date(session.endedAt),
        recordType: session.recordType,
        recordId: session.recordId,
        activity: session.activity,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })),
    )
    // A resent open session only ever grows; its start, record and activity stay.
    .onConflictDoUpdate({
      target: [activitySessions.userId, activitySessions.clientSessionId],
      set: {
        endedAt: sql`greatest(${activitySessions.endedAt}, excluded.ended_at)`,
        updatedBy: actor.userId,
      },
    });
  return { recorded: sessions.length };
}

const seconds = sql<number>`coalesce(sum(extract(epoch from (${activitySessions.endedAt} - ${activitySessions.startedAt}))), 0)::int`;

// The record a session was credited to, when it's that kind of record.
const onRecord = (type: "proposal" | "task" | "beo", id: AnyPgColumn) =>
  and(eq(activitySessions.recordType, type), eq(activitySessions.recordId, id));

// Effort per booking (time per event, counting its proposals, tasks and BEO), time per
// proposal and workload (time per user and activity type) for sessions
// that started between two New York dates, inclusive.
export async function timeReport(
  db: Db,
  actor: Actor,
  filter: { from: string; to: string; userId?: string; userIds?: string[] },
): Promise<TimeReport> {
  const scope = timeReportScope(actor);
  // Admin and Sales Manager narrow to any set of people; everyone else
  // always sees only their own time, whatever the filter says.
  const userIds = scope === "all"
    ? [...new Set([...(filter.userIds ?? []), ...(filter.userId ? [filter.userId] : [])])]
    : [actor.userId];
  const where = and(
    isNull(activitySessions.archivedAt),
    gte(activitySessions.startedAt, businessTimeToUtc(filter.from, "00:00")),
    lt(activitySessions.startedAt, businessTimeToUtc(addLocalDays(filter.to, 1), "00:00")),
    userIds.length ? inArray(activitySessions.userId, userIds) : undefined,
  );
  const people = sql<number>`count(distinct ${activitySessions.userId})::int`;
  const day = sql<string>`to_char(${activitySessions.startedAt} at time zone 'America/New_York', 'YYYY-MM-DD')`;
  // A session with no record groups by its kind of work; one on a record groups
  // by the record whatever the kind of work.
  const context = sql<string | null>`case when ${activitySessions.recordId} is null then ${activitySessions.activity} end`;
  const [effort, proposalEffort, workload, dates, records, days] = await Promise.all([
    db
      .select({
        eventId: events.id,
        title: events.title,
        startsAt: events.startsAt,
        // An event may have no client.
        clientName: sql<string>`coalesce(${clients.name}, '')`,
        assignedSalespersonId: events.assignedSalespersonId,
        // Every salesperson sees the event's booked total.
        salespersonIds: salespersonIdsSql,
        seconds,
        people,
      })
      .from(activitySessions)
      .leftJoin(proposals, onRecord("proposal", proposals.id))
      .leftJoin(tasks, onRecord("task", tasks.id))
      .leftJoin(beos, onRecord("beo", beos.id))
      .innerJoin(
        events,
        sql`${events.id} = case ${activitySessions.recordType}
          when 'event' then ${activitySessions.recordId}
          when 'proposal' then (select e.id from ${events} e where e.lead_id = ${proposals.leadId} limit 1)
          when 'task' then ${tasks.eventId}
          when 'beo' then ${beos.eventId} end`,
      )
      .leftJoin(clients, eq(clients.id, events.clientId))
      // An event the viewer can no longer see drops out of their report.
      .where(and(where, visibleEvents(actor)))
      .groupBy(events.id, events.title, events.startsAt, clients.name, events.assignedSalespersonId)
      .orderBy(desc(seconds), events.title)
      .limit(500),
    // Proposals stay hidden from roles that can't read them.
    can(actor, "proposals.read")
      ? db
          .select({
            proposalId: proposals.id,
            title: proposals.title,
            leadId: leads.id,
            eventId: events.id,
            eventTitle: sql<string>`coalesce(${events.title}, nullif(${leads.eventName}, ''), ${leads.name})`,
            seconds,
            people,
          })
          .from(activitySessions)
          .innerJoin(proposals, onRecord("proposal", proposals.id))
          .innerJoin(leads, eq(leads.id, proposals.leadId))
          .leftJoin(events, eq(events.leadId, leads.id))
          .where(and(where, isNull(proposals.archivedAt), visibleProposals(actor)))
          .groupBy(proposals.id, proposals.title, leads.id, leads.eventName, leads.name, events.id, events.title)
          .orderBy(desc(seconds), proposals.title)
          .limit(500)
      : [],
    db
      .select({
        userId: activitySessions.userId,
        userName: sql<string>`coalesce(nullif(${users.name}, ''), ${users.email}, ${activitySessions.userId}::text)`,
        activity: activitySessions.activity,
        seconds,
      })
      .from(activitySessions)
      .leftJoin(users, eq(users.id, activitySessions.userId))
      .where(where)
      .groupBy(
        activitySessions.userId,
        activitySessions.activity,
        users.name,
        users.email,
      )
      .orderBy(activitySessions.userId, desc(seconds)),
    db
      .select({
        date: day,
        userId: activitySessions.userId,
        userName: sql<string>`coalesce(nullif(${users.name}, ''), nullif(${users.email}, ''), ${activitySessions.userId}::text)`,
        recordType: activitySessions.recordType,
        recordId: activitySessions.recordId,
        activity: sql<DateRow["activity"]>`min(${activitySessions.activity})`,
        seconds,
      })
      .from(activitySessions)
      .leftJoin(users, eq(users.id, activitySessions.userId))
      .where(where)
      .groupBy(day, activitySessions.userId, users.name, users.email, activitySessions.recordType,
        activitySessions.recordId, context)
      .orderBy(desc(day), desc(seconds))
      .limit(2000),
    // The People view's By record and By day splits, whole for the
    // range (no row limit), so they add up to the person's total.
    db
      .select({
        userId: activitySessions.userId,
        recordType: activitySessions.recordType,
        recordId: activitySessions.recordId,
        activity: sql<RecordRow["activity"]>`min(${activitySessions.activity})`,
        seconds,
      })
      .from(activitySessions)
      .where(where)
      .groupBy(activitySessions.userId, activitySessions.recordType, activitySessions.recordId, context)
      .orderBy(activitySessions.userId, desc(seconds)),
    db
      .select({ userId: activitySessions.userId, date: day, seconds })
      .from(activitySessions)
      .where(where)
      .groupBy(activitySessions.userId, day)
      .orderBy(activitySessions.userId, desc(day)),
  ]);
  // The booked total is the event's payment schedule total, shown only
  // where the viewer may see the event's money (the payments visibility rule).
  const shown = effort.filter((row) =>
    canSeePayments(actor, { assignedSalespersonId: row.assignedSalespersonId, salespersonIds: row.salespersonIds }),
  );
  const booked = shown.length
    ? await db
        .select({
          eventId: paymentScheduleItems.eventId,
          total: sql<number>`coalesce(sum(${paymentScheduleItems.amountCents}), 0)::int`,
        })
        .from(paymentScheduleItems)
        .where(
          and(
            inArray(paymentScheduleItems.eventId, shown.map((row) => row.eventId)),
            isNull(paymentScheduleItems.archivedAt),
          ),
        )
        .groupBy(paymentScheduleItems.eventId)
    : [];
  const bookedBy = new Map(booked.map((row) => [row.eventId, row.total]));
  return {
    scope,
    effort: effort.map(({ startsAt, assignedSalespersonId, salespersonIds, ...row }) => ({
      ...row,
      bookedTotalCents: canSeePayments(actor, { assignedSalespersonId, salespersonIds })
        ? (bookedBy.get(row.eventId) ?? null)
        : null,
      date: utcToBusinessTime(startsAt).date,
    })),
    proposals: proposalEffort,
    workload: workload as TimeReport["workload"],
    byDate: await withWhat(db, actor, dates),
    byRecord: await withWhat(db, actor, records),
    byDay: days,
  };
}

// The title of each row's record, looked up with the viewer's own visibility
// rules; a record they can't see (or one since deleted) reads as the kind of work.
async function withWhat<R extends Omit<RecordRow, "what">>(
  db: Db,
  actor: Actor,
  rows: R[],
): Promise<(R & { what: string })[]> {
  const ids = (type: RecordRow["recordType"]) =>
    [...new Set(rows.filter((row) => row.recordType === type && row.recordId).map((row) => row.recordId!))];
  const lookups = {
    event: async (list: string[]) => db.select({ id: events.id, title: events.title }).from(events)
      .where(and(inArray(events.id, list), isNull(events.archivedAt), visibleEvents(actor))),
    lead: async (list: string[]) => db.select({ id: leads.id, title: sql<string>`coalesce(nullif(${leads.eventName}, ''), ${leads.name})` }).from(leads)
      .where(and(inArray(leads.id, list), isNull(leads.archivedAt), visibleLeads(actor))),
    client: async (list: string[]) => db.select({ id: clients.id, title: clients.name }).from(clients)
      .where(and(inArray(clients.id, list), isNull(clients.archivedAt), visibleClients(actor))),
    task: async (list: string[]) => db.select({ id: tasks.id, title: tasks.title }).from(tasks)
      .where(and(inArray(tasks.id, list), isNull(tasks.archivedAt), visibleTasks(actor))),
    proposal: async (list: string[]) => can(actor, "proposals.read")
      ? db.select({ id: proposals.id, title: proposals.title }).from(proposals)
        .where(and(inArray(proposals.id, list), isNull(proposals.archivedAt), visibleProposals(actor)))
      : [],
    beo: async (list: string[]) => db.select({ id: beos.id, title: sql<string>`'BEO: ' || ${events.title}` }).from(beos)
      .innerJoin(events, eq(beos.eventId, events.id))
      .where(and(inArray(beos.id, list), isNull(beos.archivedAt), isNull(events.archivedAt), visibleEvents(actor))),
  } as const;
  const titles = new Map<string, string>();
  await Promise.all(Object.entries(lookups).map(async ([type, lookup]) => {
    const list = ids(type as RecordRow["recordType"]);
    if (!list.length) return;
    for (const row of await lookup(list)) titles.set(`${type}:${row.id}`, row.title);
  }));
  return rows.map((row) => ({
    ...row,
    what: (row.recordType && row.recordId ? titles.get(`${row.recordType}:${row.recordId}`) : undefined)
      ?? activityLabels[row.activity],
  }));
}

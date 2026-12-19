import { and, desc, eq, gte, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  activityLabels,
  type activitySessionInputSchema,
  type RecordRow,
  type TimeRecord,
  type TimeReport,
  type TrackedRecordType,
} from "../../../shared/time-tracking";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { Db } from "../../db/client";
import {
  activitySessions,
  beos,
  clients,
  events,
  leads,
  proposals,
  tasks,
  users,
} from "../../db/schema";
import { ApiError } from "../../hono";
import { can, timeReportScope } from "../../policy";
import { visibleEvents } from "../events/events";
import { visibleClients } from "../sales/clients";
import { visibleLeads } from "../leads/leads";
import { visibleProposals } from "../sales/proposal-lead";
import { visibleTasks } from "../tasks/tasks";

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

// Each session counts in whole seconds, so every way of adding them up (per
// person, per day, per record, per job) gives the same total.
const seconds = sql<number>`coalesce(sum(round(extract(epoch from (${activitySessions.endedAt} - ${activitySessions.startedAt})))), 0)::int`;

// Time for sessions that started between two New York dates, inclusive:
// workload (per user and kind of work), the People view's splits, and the
// entries (per day, user, record and kind of work) that the By date and By
// event views are built from, with each record's title and job.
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
  const day = sql<string>`to_char(${activitySessions.startedAt} at time zone 'America/New_York', 'YYYY-MM-DD')`;
  // A session with no record groups by its kind of work; one on a record groups
  // by the record whatever the kind of work.
  const context = sql<string | null>`case when ${activitySessions.recordId} is null then ${activitySessions.activity} end`;
  const [workload, records, days, entries] = await Promise.all([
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
    // Whole for the range, so By date and By event add up to People's total.
    db
      .select({
        date: day,
        userId: activitySessions.userId,
        recordType: activitySessions.recordType,
        recordId: activitySessions.recordId,
        activity: activitySessions.activity,
        seconds,
      })
      .from(activitySessions)
      .where(where)
      .groupBy(day, activitySessions.userId, activitySessions.recordType, activitySessions.recordId, activitySessions.activity)
      .orderBy(desc(day), desc(seconds)),
  ]);
  const described = await describeRecords(db, actor, entries);
  const titles = new Map(described.map((record) => [`${record.recordType}:${record.recordId}`, record.title]));
  return {
    scope,
    workload: workload as TimeReport["workload"],
    // A record the viewer can't see (or one since deleted) reads as the kind of work.
    byRecord: records.map((row) => ({
      ...row,
      what: (row.recordType && row.recordId ? titles.get(`${row.recordType}:${row.recordId}`) : null)
        ?? activityLabels[row.activity],
    })),
    byDay: days,
    entries: entries as TimeReport["entries"],
    records: described,
  };
}

type Job = Pick<TimeRecord, "jobType" | "jobId" | "jobTitle" | "jobDate">;
const NO_JOB: Job = { jobType: null, jobId: null, jobTitle: null, jobDate: null };
const unique = (ids: (string | null)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))];

// Each record the entries name, looked up with the viewer's own visibility
// rules: its title and its job. An event's BEO and tasks belong to the event; a
// lead, its proposals and the tasks logged on it belong to the lead's event
// once it has one, else to the lead. A record the viewer can't open (or one
// since deleted) has no title; one whose event they can't open has no job.
async function describeRecords(
  db: Db,
  actor: Actor,
  entries: { recordType: TrackedRecordType | null; recordId: string | null }[],
): Promise<TimeRecord[]> {
  const keys = new Map<string, { recordType: TrackedRecordType; recordId: string }>();
  for (const { recordType, recordId } of entries)
    if (recordType && recordId) keys.set(`${recordType}:${recordId}`, { recordType, recordId });
  const idsOf = (type: TrackedRecordType) =>
    [...keys.values()].filter((key) => key.recordType === type).map((key) => key.recordId);
  const when = <T>(ids: string[], load: () => Promise<T[]>) => (ids.length ? load() : Promise.resolve([] as T[]));
  // Events are read whether or not the viewer may open them, so a lead whose
  // event they can't open is never shown as a lead with no event yet.
  const visible = sql<boolean>`coalesce((${visibleEvents(actor) ?? sql`true`}), false)`;
  const eventRows = (condition: SQL) => db
    .select({ id: events.id, title: events.title, startsAt: events.startsAt, leadId: events.leadId, visible })
    .from(events)
    .where(and(condition, isNull(events.archivedAt)));
  const [beoRows, proposalRows, taskRows, clientRows] = await Promise.all([
    when(idsOf("beo"), () => db.select({ id: beos.id, eventId: beos.eventId }).from(beos)
      .where(and(inArray(beos.id, idsOf("beo")), isNull(beos.archivedAt)))),
    can(actor, "proposals.read")
      ? when(idsOf("proposal"), () => db.select({ id: proposals.id, title: proposals.title, leadId: proposals.leadId }).from(proposals)
        .innerJoin(leads, eq(leads.id, proposals.leadId))
        .where(and(inArray(proposals.id, idsOf("proposal")), isNull(proposals.archivedAt), isNull(leads.archivedAt), visibleProposals(actor))))
      : [],
    when(idsOf("task"), () => db.select({ id: tasks.id, title: tasks.title, eventId: tasks.eventId, leadId: tasks.leadId }).from(tasks)
      .where(and(inArray(tasks.id, idsOf("task")), isNull(tasks.archivedAt), visibleTasks(actor)))),
    when(idsOf("client"), () => db.select({ id: clients.id, title: clients.name }).from(clients)
      .where(and(inArray(clients.id, idsOf("client")), isNull(clients.archivedAt), visibleClients(actor)))),
  ]);
  const leadIds = unique([
    ...idsOf("lead"),
    ...proposalRows.map((row) => row.leadId),
    ...taskRows.map((row) => (row.eventId ? null : row.leadId)),
  ]);
  const eventIds = unique([
    ...idsOf("event"),
    ...beoRows.map((row) => row.eventId),
    ...taskRows.map((row) => row.eventId),
  ]);
  const [leadRows, eventsById, eventsByLead] = await Promise.all([
    when(leadIds, () => db.select({
      id: leads.id,
      title: sql<string>`coalesce(nullif(${leads.eventName}, ''), ${leads.name})`,
      date: leads.eventDate,
    }).from(leads).where(and(inArray(leads.id, leadIds), isNull(leads.archivedAt), visibleLeads(actor)))),
    when(eventIds, () => eventRows(inArray(events.id, eventIds))),
    when(leadIds, () => eventRows(inArray(events.leadId, leadIds))),
  ]);
  const event = new Map(eventsById.map((row) => [row.id, row]));
  const leadEvent = new Map(eventsByLead.map((row) => [row.leadId!, row]));
  const lead = new Map(leadRows.map((row) => [row.id, row]));
  const eventJob = (row: { id: string; title: string; startsAt: Date; visible: boolean } | undefined): Job =>
    row?.visible
      ? { jobType: "event", jobId: row.id, jobTitle: row.title, jobDate: utcToBusinessTime(row.startsAt).date }
      : NO_JOB;
  const leadJob = (leadId: string | null): Job => {
    if (!leadId) return NO_JOB;
    if (leadEvent.has(leadId)) return eventJob(leadEvent.get(leadId));
    const row = lead.get(leadId);
    return row ? { jobType: "lead", jobId: row.id, jobTitle: row.title, jobDate: row.date } : NO_JOB;
  };
  const beo = new Map(beoRows.map((row) => [row.id, row]));
  const proposal = new Map(proposalRows.map((row) => [row.id, row]));
  const task = new Map(taskRows.map((row) => [row.id, row]));
  const client = new Map(clientRows.map((row) => [row.id, row]));
  const describe = (type: TrackedRecordType, id: string): { title: string | null } & Job => {
    if (type === "event") {
      const row = event.get(id);
      return row?.visible ? { title: row.title, ...eventJob(row) } : { title: null, ...NO_JOB };
    }
    if (type === "beo") {
      const row = event.get(beo.get(id)?.eventId ?? "");
      return row?.visible ? { title: `BEO: ${row.title}`, ...eventJob(row) } : { title: null, ...NO_JOB };
    }
    if (type === "lead") {
      const row = lead.get(id);
      return row ? { title: row.title, ...leadJob(id) } : { title: null, ...NO_JOB };
    }
    if (type === "proposal") {
      const row = proposal.get(id);
      return row ? { title: row.title, ...leadJob(row.leadId) } : { title: null, ...NO_JOB };
    }
    if (type === "task") {
      const row = task.get(id);
      if (!row) return { title: null, ...NO_JOB };
      return { title: row.title, ...(row.eventId ? eventJob(event.get(row.eventId)) : leadJob(row.leadId)) };
    }
    return { title: client.get(id)?.title ?? null, ...NO_JOB };
  };
  return [...keys.values()].map(({ recordType, recordId }) => ({ recordType, recordId, ...describe(recordType, recordId) }));
}

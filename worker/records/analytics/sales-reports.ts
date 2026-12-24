import { and, asc, desc, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { eventTypeKey, leaves } from "../../../shared/analytics";
import { statusStep, type JourneyStep } from "../../../shared/lead-journey";
import type { LeadStatus } from "../../../shared/leads";
import type { DateRange } from "../../../shared/report-periods";
import {
  journeyStages,
  leadTimeOf,
  leadTimes,
  lostGroups,
  lostTotals,
  lostUnknown,
  MAX_LEFT_OUT,
  replyTimes,
  type journeyQuerySchema,
  type JourneyFact,
  type JourneyReport,
  type leadTimesQuerySchema,
  type LeadTimesReport,
  type LostFact,
  type lostQuerySchema,
  type LostReport,
  type Outcome,
  type replyTimesQuerySchema,
  type ReplyTimesReport,
} from "../../../shared/sales-reports";
import { utcToBusinessTime } from "../../../shared/time";
import { canSeePayments } from "../../../shared/visibility";
import type { DbLike } from "../../db/client";
import { events, leads, leadStatusHistory, proposalMappings, proposals, proposalVersionMappings, proposalVersions } from "../../db/schema";
import { forbidden } from "../../hono";
import { leadTitle } from "../leads/lead-columns";
import { journeyCtes, workingHours } from "../leads/lead-journey";
import { visibleLeads } from "../leads/leads";
import { leadHasAnySalesperson } from "../sales/salespeople";
import { bookedAt, during, stillBooked } from "./facts";
import { leadAccess } from "./figures";

// The leads behind the reports of Analytics › Sales. What each report makes of
// them is worked out in shared/sales-reports.ts.

// Names match whatever their capitals, as a report's filters write them.
const named = (column: SQL, names: readonly string[]) =>
  names.length ? inArray(sql`lower(btrim(${column}))`, names.map(eventTypeKey)) : undefined;
// The event's type once it has one, else the lead's.
const eventType = sql`coalesce(nullif(${events.eventType}, ''), ${leads.eventType})`;
const ofTypes = (types: readonly string[]) => named(eventType, types);

// A past record made by an import: it began at a later status, on the day of the
// import, so neither the day it arrived nor its first response is known.
const pastRecord = (db: DbLike) => exists(db.select({ one: sql`1` }).from(leadStatusHistory)
  .where(and(eq(leadStatusHistory.leadId, leads.id), isNull(leadStatusHistory.fromStatus), sql`${leadStatusHistory.toStatus} <> 'inquiry'`)));

type ReceivedLead = JourneyFact & { status: LeadStatus; source: string };
type ReceivedRow = {
  status: LeadStatus; source: string; past: boolean; arrived_at: number; reply_hours: number | null;
  steps: JourneyFact["steps"] | null;
};
// The leads received in the range, whatever became of them since, and how many
// past records were imported in it. Archived leads (merged ones too) and internal
// events' are in no report.
async function receivedLeads(db: DbLike, range: DateRange, where: SQL | undefined): Promise<{ leads: ReceivedLead[]; pastRecords: { source: string }[] }> {
  const rows = (await db.execute(sql`
    with cohort as (
      select ${leads.id} as id, ${leads.status} as status, btrim(${leads.source}) as source, ${pastRecord(db)} as past,
             ${leads.receivedAt} as received_at, ${leads.firstRespondedAt} as responded_at
        from ${leads} left join ${events} on ${events.leadId} = ${leads.id}
       where ${and(isNull(leads.archivedAt), or(isNull(events.id), eq(events.internal, false)), during(leads.receivedAt, range), where)}
    ), ${journeyCtes}, reached as (
      select lead_id, jsonb_object_agg(step, jsonb_build_object('at', extract(epoch from at) * 1000, 'move', move, 'moved', moved)) as steps
        from steps where ord > 0 group by lead_id
    )
    select c.status, c.source, c.past, (extract(epoch from c.received_at) * 1000)::float8 as arrived_at,
           case when c.responded_at is not null then ${workingHours(sql`c.received_at`, sql`c.responded_at`)}::float8 end as reply_hours, r.steps
      from cohort c left join reached r on r.lead_id = c.id`)) as unknown as ReceivedRow[];
  return {
    leads: rows.filter((row) => !row.past).map((row) => ({
      status: row.status, source: row.source, lost: row.status === "lost", passed: statusStep[row.status] satisfies JourneyStep,
      arrivedAt: row.arrived_at, replyHours: row.reply_hours, steps: row.steps ?? {},
    })),
    pastRecords: rows.filter((row) => row.past),
  };
}

// The sources of these leads, and the rows of the ones asked for (all, with none).
function bySource<T extends { source: string }>(rows: readonly T[], wanted: readonly string[]): T[] {
  const keys = new Set(wanted.map(eventTypeKey));
  return keys.size ? rows.filter((row) => keys.has(eventTypeKey(row.source))) : [...rows];
}
const sourcesOf = (rows: readonly { source: string }[]) =>
  [...new Map(rows.filter((row) => row.source).map((row) => [eventTypeKey(row.source), row.source])).values()].sort((a, b) => a.localeCompare(b));

export async function journeyReport(db: DbLike, actor: Actor, query: z.output<typeof journeyQuerySchema>): Promise<JourneyReport> {
  const { scope, leads: own } = leadAccess(actor);
  const { from, to, types, sources, salespeople } = query;
  const found = await receivedLeads(db, { from, to }, and(own, ofTypes(types),
    salespeople.length ? or(inArray(leads.assignedSalespersonId, salespeople), leadHasAnySalesperson(salespeople)) : undefined));
  const counted = bySource(found.leads, sources);
  return {
    from, to, scope,
    leads: counted.length,
    leftOut: leaves("past_record", bySource(found.pastRecords, sources).length),
    sources: sourcesOf(found.leads),
    stages: journeyStages(counted),
  };
}

const outcomeOf = (status: LeadStatus): Outcome => (status === "closed" ? "booked" : status === "lost" ? "lost" : "open");
// Never answered: still at Inquiry, or lost from it. Any other lead with no first
// response on record was answered at a time the app doesn't have.
const unanswered = (status: LeadStatus) => status === "inquiry" || status === "lost";

export async function replyTimesReport(db: DbLike, actor: Actor, query: z.output<typeof replyTimesQuerySchema>): Promise<ReplyTimesReport> {
  const { scope, leads: own } = leadAccess(actor);
  const { from, to, types, sources } = query;
  const found = await receivedLeads(db, { from, to }, and(own, ofTypes(types)));
  const received = bySource(found.leads, sources);
  const counted = received.filter((lead) => lead.replyHours !== null || unanswered(lead.status));
  return {
    from, to, scope,
    leads: counted.length,
    leftOut: [...leaves("past_record", bySource(found.pastRecords, sources).length), ...leaves("no_reply_time", received.length - counted.length)],
    sources: sourcesOf(found.leads),
    groups: replyTimes(counted.map(({ status, replyHours }) => ({ outcome: outcomeOf(status), replyHours }))),
  };
}

// The day a Lost lead was lost: the last time it moved there. One that started
// out Lost (an imported past record) never moved, so its day isn't known.
const lostAt = sql`(select max(h.created_at) from ${leadStatusHistory} h
  where h.lead_id = ${leads.id} and h.to_status = 'lost' and h.from_status is not null)`;
// What a lost lead was last quoted: the newest version of its proposals finished
// by then, at its price or the total read from its file. Null with no version, or
// one with no total.
const quotedCents = (db: DbLike) => sql<number | null>`${db.select({
  cents: sql`coalesce((${proposalVersions.pricing} ->> 'totalCents')::float8, (${proposalVersionMappings.data} ->> 'totalCents')::float8, (${proposalMappings.data} ->> 'totalCents')::float8)`,
}).from(proposalVersions)
  .innerJoin(proposals, eq(proposals.id, proposalVersions.proposalId))
  .leftJoin(proposalVersionMappings, and(eq(proposalVersionMappings.versionId, proposalVersions.id), isNull(proposalVersionMappings.archivedAt)))
  .leftJoin(proposalMappings, and(eq(proposalMappings.versionId, proposalVersions.id), isNull(proposalMappings.archivedAt)))
  .where(and(
    eq(proposals.leadId, leads.id), isNull(proposals.archivedAt), isNull(proposalVersions.archivedAt),
    eq(proposalVersions.status, "ready"), sql`${proposalVersions.completedAt} <= ${lostAt}`,
  ))
  .orderBy(desc(proposalVersions.completedAt), desc(proposalVersions.number)).limit(1)}`.mapWith((value) => (value === null ? null : Math.round(Number(value))));

// The leads lost in the range and Lost now: one that reopened is in the report
// again only once it is lost again, on the later day.
export async function lostReport(db: DbLike, actor: Actor, query: z.output<typeof lostQuerySchema>): Promise<LostReport> {
  const { scope, leads: own } = leadAccess(actor);
  const { from, to, types, by } = query;
  // Budgets follow the rule for who sees a lead's financials; a salesperson sees their own leads'.
  const budgets = scope === "own" || canSeePayments(actor);
  if (by === "budget" && !budgets) throw forbidden();
  const rows = await db.select({
    known: sql<boolean>`${lostAt} is not null`,
    reason: leads.lostCategory,
    competitor: leads.lostCompetitor,
    budgetCents: leads.lostBudgetCents,
    eventType: sql<string>`${eventType}`,
    quotedCents: quotedCents(db),
  }).from(leads).leftJoin(events, eq(events.leadId, leads.id)).where(and(
    eq(leads.status, "lost"), isNull(leads.archivedAt), or(isNull(events.id), eq(events.internal, false)),
    or(sql`${lostAt} is null`, during(lostAt, { from, to })), own, ofTypes(types),
  )).orderBy(leads.createdAt, leads.id);
  const lost: LostFact[] = rows.filter((row) => row.known).map((row) => ({
    reason: row.reason, competitor: row.competitor, budgetCents: budgets ? row.budgetCents : null, eventType: row.eventType, quotedCents: row.quotedCents,
  }));
  const unknown = lostUnknown(lost);
  return {
    from, to, scope, budgets,
    leftOut: leaves("no_lost_date", rows.length - lost.length),
    totals: lostTotals(lost),
    unknown: { ...unknown, budget: budgets ? unknown.budget : null },
    groups: lostGroups(lost, by),
  };
}

// The bookings of the range, as the Bookings figure counts them, and how long
// before its event each was made. A canceled event's is no booking.
export async function leadTimesReport(db: DbLike, actor: Actor, query: z.output<typeof leadTimesQuerySchema>): Promise<LeadTimesReport> {
  const { scope, leads: own } = leadAccess(actor);
  const { from, to, types, by } = query;
  const rows = await db.select({
    id: leads.id,
    eventName: leads.eventName,
    name: leads.name,
    opens: sql<boolean>`${visibleLeads(actor) ?? sql`true`}`,
    bookedAt,
    eventId: events.id,
    startsAt: events.startsAt,
    dateTbd: events.dateTbd,
    eventDate: leads.eventDate,
    eventType: sql<string>`${eventType}`,
  }).from(leads).leftJoin(events, eq(events.leadId, leads.id))
    .where(and(stillBooked, or(sql`${bookedAt} is null`, during(bookedAt, { from, to })), own, ofTypes(types)))
    .orderBy(asc(bookedAt), leads.createdAt, leads.id);
  const bookings = rows.map((row) => ({
    eventType: row.eventType,
    bookedOn: row.bookedAt && utcToBusinessTime(row.bookedAt).date,
    // The event's own date; the date asked for, on a lead with no event.
    eventOn: !row.eventId ? row.eventDate : row.startsAt && !row.dateTbd ? utcToBusinessTime(row.startsAt).date : null,
  }));
  return {
    from, to, scope,
    ...leadTimes(bookings, by),
    records: rows.flatMap((row, index) => {
      const reason = leadTimeOf(bookings[index]);
      return typeof reason === "string" && row.opens ? [{ id: row.id, name: leadTitle(row.eventName, row.name), reason }] : [];
    }).slice(0, MAX_LEFT_OUT),
  };
}

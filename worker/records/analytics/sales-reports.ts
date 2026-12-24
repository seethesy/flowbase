import { and, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { eventTypeKey, leaves } from "../../../shared/analytics";
import { statusStep, type JourneyStep } from "../../../shared/lead-journey";
import type { LeadStatus } from "../../../shared/leads";
import type { DateRange } from "../../../shared/report-periods";
import {
  journeyStages,
  replyTimes,
  type journeyQuerySchema,
  type JourneyFact,
  type JourneyReport,
  type Outcome,
  type replyTimesQuerySchema,
  type ReplyTimesReport,
} from "../../../shared/sales-reports";
import type { DbLike } from "../../db/client";
import { events, leads, leadStatusHistory } from "../../db/schema";
import { journeyCtes, workingHours } from "../leads/lead-journey";
import { leadHasAnySalesperson } from "../sales/salespeople";
import { during } from "./facts";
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

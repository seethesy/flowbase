import { and, eq, gte, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { noFacts, type Facts } from "../../../shared/analytics";
import { bookedEventStatuses } from "../../../shared/core-records";
import { openLeadStatuses, pastImportLostReason } from "../../../shared/leads";
import { pipelineStatuses } from "../../../shared/pipeline";
import { samePeriodLastYear, type DateRange } from "../../../shared/report-periods";
import { forecastOf, forecastRange, type DecidedLeads, type forecastQuerySchema, type OpenLead, type RevenueForecast } from "../../../shared/revenue-forecast";
import { addLocalDays, businessTimeToUtc, businessToday } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { events, leads, leadStatusHistory } from "../../db/schema";
import { forbidden } from "../../hono";
import { analyticsScope, can } from "../../policy";
import { leadTitle } from "../leads/lead-columns";
import { visibleLeads } from "../leads/leads";
import { proposalCents } from "../sales/event-revenue";
import { eventFacts } from "./facts";

// The records behind the Revenue Forecast; shared/revenue-forecast.ts does the
// arithmetic. It covers the whole company, so someone who reads only their own
// leads in Analytics is refused.
export async function revenueForecast(db: DbLike, actor: Actor, { types }: z.output<typeof forecastQuerySchema>, today = businessToday()): Promise<RevenueForecast> {
  if (analyticsScope(actor) !== "all") throw forbidden();
  const range = forecastRange(today);
  const [ofEvents, ofLeads, decided] = await Promise.all([eventFacts(db, range), forecastLeads(db, actor, range), decidedLeads(db, today)]);
  const booked: Facts = {
    ...noFacts,
    events: [...ofEvents.events, ...ofLeads.booked.events],
    undated: [...ofEvents.undated, ...ofLeads.booked.undated],
  };
  return forecastOf({ today, booked, open: ofLeads.open, decided, types });
}

// The open leads with no booked event (that event is Confirmed already), and the
// Closed ones with no event at all, which count as booked: on the lead's own
// date, at its proposal's total.
async function forecastLeads(db: DbLike, actor: Actor, { from, to }: DateRange): Promise<{ open: OpenLead[]; booked: Pick<Facts, "events" | "undated"> }> {
  const rows = await db.select({
    id: leads.id,
    status: leads.status,
    date: leads.eventDate,
    eventName: leads.eventName,
    name: leads.name,
    leadType: leads.eventType,
    eventType: events.eventType,
    cents: sql<number | null>`${proposalCents(leads.id)}`.mapWith((cents) => Math.round(Number(cents))),
    named: sql<boolean | null>`${can(actor, "leads.read") ? visibleLeads(actor) ?? sql`true` : sql`false`}`,
  }).from(leads)
    // At most one. A Canceled event no longer follows its lead.
    .leftJoin(events, and(eq(events.leadId, leads.id), ne(events.status, "canceled"), isNull(events.archivedAt), eq(events.internal, false)))
    .where(and(
      isNull(leads.archivedAt),
      or(
        and(inArray(leads.status, [...openLeadStatuses]), or(isNull(events.id), notInArray(events.status, [...bookedEventStatuses]))),
        and(
          eq(leads.status, "closed"),
          sql`not exists (select 1 from ${events} e where e.lead_id = ${leads.id})`,
          or(isNull(leads.eventDate), and(gte(leads.eventDate, from), lte(leads.eventDate, to))),
        ),
      ),
    ))
    .orderBy(leads.eventDate, leads.receivedAt);
  const open: OpenLead[] = [];
  const booked = { events: [] as Facts["events"][number][], undated: [] as Facts["undated"][number][] };
  for (const { id, status, date, cents, ...row } of rows) {
    // The event's type once it has one, else the lead's.
    const eventType = row.eventType || row.leadType;
    if (status !== "closed") open.push({ id, status, date, cents, eventType, name: row.named ? leadTitle(row.eventName, row.name) : null });
    else if (date) booked.events.push({ date, eventType, finished: false, revenueCents: cents, costCents: null, costsComplete: false });
    else booked.undated.push({ eventType, finished: false });
  }
  return { open, booked };
}

// The leads decided in the twelve months up to today, counted by the furthest
// stage they reached and whether they booked. A Closed lead was decided when it
// first moved to Closed, a Lost one when it last moved to Lost. One an import
// made has no moves of its own: its history is dated the day it was imported.
// Neither is a past lead's move to Lost as it came in, though what happens to
// that lead afterwards counts.
async function decidedLeads(db: DbLike, today: string): Promise<DecidedLeads[]> {
  const stages = pipelineStatuses.filter((status) => status !== "lost");
  const place = (status: "from_status" | "to_status") =>
    sql`array_position(array[${sql.join(stages.map((stage) => sql`${stage}`), sql`, `)}]::text[], h.${sql.identifier(status)})`;
  const midnight = (date: string) => sql`${businessTimeToUtc(date, "00:00").toISOString()}::timestamptz`;
  const first = addLocalDays(samePeriodLastYear({ from: today, to: today }).from, 1);
  const rows = (await db.execute(sql`
    with moves as (
      select l.status = 'closed' as booked,
             case when l.status = 'closed'
               then min(h.created_at) filter (where h.to_status = 'closed' and h.from_status is not null)
               else max(h.created_at) filter (where h.to_status = 'lost' and h.from_status is not null and h.reason <> ${pastImportLostReason}) end as decided_at,
             max(greatest(${place("from_status")}, ${place("to_status")})) as reached
        from ${leads} l join ${leadStatusHistory} h on h.lead_id = l.id
       where l.status in ('closed', 'lost') and l.archived_at is null and l.channel <> 'import'
       group by l.id
    )
    select reached, booked, count(*)::int as leads from moves
     where decided_at >= ${midnight(first)} and decided_at < ${midnight(addLocalDays(today, 1))}
     group by reached, booked`)) as unknown as { reached: number | null; booked: boolean; leads: number }[];
  // Counted from 1; one that only ever moved to Lost reached Inquiry.
  return rows.map(({ reached, booked, leads }) => ({ reached: stages[(reached ?? 1) - 1], booked, leads: Number(leads) }));
}

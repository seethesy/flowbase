import { and, desc, eq, gte, isNull, lt, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { LeadDashboard, LeadDashboardRow } from "../../../shared/leads";
import { isLocalDate } from "../../../shared/schema-primitives";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { leads, leadSalespeople, proposals, proposalVersions, users } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { leadScope } from "../../policy";
import { visibleLeads } from "./leads";

// Lead dashboard: leads by source, channel, status and salesperson over a
// range of received dates, with conversion, closed value, median first
// response and leads awaiting action. Admin, Technical and the Sales Manager see
// everyone's numbers; a salesperson sees only their own leads (visibleLeads).
// Merged-away leads are archived and not counted twice.
const DEFAULT_DAYS = 30;

// Leads at Closed (paid and signed) count as closed business; a lead is
// converted once it has reached Closing.
const isClosed = sql`${leads.status} = 'closed'`;
const isConverted = sql`${leads.status} in ('closing', 'closed')`;
const count = (condition?: SQL) =>
  condition
    ? sql<number>`(count(*) filter (where ${condition}))::int`
    : sql<number>`count(*)::int`;

// A lead's value is the total of its proposals' current versions (archived ones
// left out), 0 for a Lost lead; a version with no pricing adds 0.
export const proposalTotalCents = sql`(select coalesce(sum((${proposalVersions.pricing} ->> 'totalCents')::bigint), 0)
  from ${proposals} join ${proposalVersions} on ${proposalVersions.id} = ${proposals.currentVersionId}
  where ${proposals.leadId} = ${leads.id} and ${proposals.archivedAt} is null and ${leads.status} <> 'lost')`;

const aggregates = () => ({
  leads: count(),
  // No conversion step; a lead counts as converted once it reached
  // Closing (where conversion used to put it) or later.
  converted: count(isConverted),
  closed: count(isClosed),
  estimatedClosedCents: sql<number>`coalesce(
    (sum(${proposalTotalCents}) filter (where ${isClosed})),
    0)::float8`,
  medianFirstResponseSeconds: sql<number | null>`(percentile_cont(0.5) within group (
    order by extract(epoch from ${leads.firstRespondedAt} - ${leads.receivedAt}))
    filter (where ${leads.firstRespondedAt} is not null))::float8`,
  awaitingAction: count(sql`${leads.status} = 'inquiry'`),
  purchased: count(sql`${leads.purchased}`),
});

type Aggregate = {
  leads: number;
  converted: number;
  closed: number;
  estimatedClosedCents: number;
  medianFirstResponseSeconds: number | null;
  awaitingAction: number;
  purchased: number;
};
const toRow = (row: Aggregate): LeadDashboardRow => ({
  leads: Number(row.leads),
  converted: Number(row.converted),
  conversionRate: Number(row.leads) ? Number(row.converted) / Number(row.leads) : null,
  closed: Number(row.closed),
  estimatedClosedCents: Math.round(Number(row.estimatedClosedCents)),
  medianFirstResponseSeconds:
    row.medianFirstResponseSeconds === null
      ? null
      : Math.round(Number(row.medianFirstResponseSeconds)),
  awaitingAction: Number(row.awaitingAction),
  purchased: Number(row.purchased),
});

// The leads the actor's numbers count over a range of received dates (the last
// DEFAULT_DAYS days when none is given).
function dashboardRange(actor: Actor, range: { from?: string; to?: string }, now: Date) {
  const scope = leadScope(actor);
  if (scope === "none" || scope === "staffed") throw forbidden();
  const invalid = () => new ApiError(400, "INVALID_REQUEST", "Enter a valid date range.");
  const to = range.to ?? utcToBusinessTime(now).date;
  if (!isLocalDate(to)) throw invalid();
  const from = range.from ?? addLocalDays(to, -(DEFAULT_DAYS - 1));
  if (!isLocalDate(from) || from > to) throw invalid();
  const where = and(
    visibleLeads(actor),
    isNull(leads.archivedAt),
    gte(leads.receivedAt, businessTimeToUtc(from, "00:00")),
    lt(leads.receivedAt, businessTimeToUtc(addLocalDays(to, 1), "00:00")),
  );

  return { scope, from, to, where };
}

// Only the totals, in one query (Sales › Overview's conversion tile).
export async function leadDashboardTotals(
  db: DbLike,
  actor: Actor,
  range: { from?: string; to?: string },
  now = new Date(),
): Promise<LeadDashboardRow> {
  const [totals] = await db.select(aggregates()).from(leads).where(dashboardRange(actor, range, now).where);
  return toRow(totals);
}

export async function leadDashboard(
  db: DbLike,
  actor: Actor,
  range: { from?: string; to?: string },
  now = new Date(),
): Promise<LeadDashboard> {
  const { scope, from, to, where } = dashboardRange(actor, range, now);
  const columns = aggregates();
  const totals = await leadDashboardTotals(db, actor, range, now);
  // A blank source ("" or spaces) is one group; the page shows it
  // as "Unknown".
  const source = sql<string>`trim(${leads.source})`;
  const bySource = await db
    .select({
      ...columns,
      source,
      hasPurchased: sql<boolean>`bool_or(${leads.purchased})`,
    })
    .from(leads)
    .where(where)
    .groupBy(source)
    .orderBy(desc(count()), source);
  const byChannel = await db
    .select({ ...columns, channel: leads.channel })
    .from(leads)
    .where(where)
    .groupBy(leads.channel)
    .orderBy(desc(count()));
  // By status is a table with each status's closed value.
  const byStatus = await db
    .select({ status: leads.status, leads: count(), estimatedClosedCents: columns.estimatedClosedCents })
    .from(leads)
    .where(where)
    .groupBy(leads.status);
  // Each salesperson's name, so the page never shows a user id.
  // A record with several salespeople counts in full for each of
  // them (one row per salesperson); the totals above count it once.
  const bySalesperson = await db
    .select({ ...columns, salespersonId: leadSalespeople.userId, salespersonName: users.name })
    .from(leads)
    .leftJoin(leadSalespeople, eq(leadSalespeople.leadId, leads.id))
    .leftJoin(users, eq(users.id, leadSalespeople.userId))
    .where(where)
    .groupBy(leadSalespeople.userId, users.name)
    .orderBy(desc(count()));

  return {
    from,
    to,
    scope,
    totals,
    bySource: bySource.map((row) => ({
      ...toRow(row),
      source: row.source,
      hasPurchased: Boolean(row.hasPurchased),
    })),
    byChannel: byChannel.map((row) => ({ ...toRow(row), channel: row.channel })),
    byStatus: byStatus.map((row) => ({
      status: row.status,
      leads: Number(row.leads),
      estimatedClosedCents: Number(row.estimatedClosedCents),
    })),
    bySalesperson: bySalesperson.map((row) => ({
      ...toRow(row),
      salespersonId: row.salespersonId,
      salespersonName: row.salespersonName?.trim() || null,
    })),
  };
}

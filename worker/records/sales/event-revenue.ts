import { eq, sql, type SQL } from "drizzle-orm";
import { among } from "../../db/among";
import type { DbLike } from "../../db/client";
import { eventFinancials, events, invoices, leads, proposalMappings, proposals, proposalVersions } from "../../db/schema";
import { decidingFirst, leadNotLost } from "./proposal-lead";

// What an event is worth: the revenue typed on its Financials card, else its
// invoice's total once the invoice has lines, else the total of its lead's
// deciding proposal (signed, else Active, else newest). Null while none of them
// gives one. The card and every figure and report read it from here.

// In a query on `events`: its invoice's total.
const invoiceCents = sql`(select i.amount_total from ${invoices} i
  where i.event_id = ${events.id} and i.archived_at is null and not i.needs_lines limit 1)`;

// The total of a lead's deciding proposal: its current version's price, else
// the total read from its file.
export const proposalCents = (leadId: typeof events.leadId | typeof leads.id): SQL => sql`(
  select coalesce((${proposalVersions.pricing} ->> 'totalCents')::float8, (${proposalMappings.data} ->> 'totalCents')::float8)
  from ${proposals}
  join ${proposalVersions} on ${proposalVersions.id} = ${proposals.currentVersionId}
  left join ${proposalMappings} on ${proposalMappings.proposalId} = ${proposals.id}
    and ${proposalMappings.versionId} = ${proposals.currentVersionId} and ${proposalMappings.archivedAt} is null
  where ${proposals.leadId} = ${leadId} and ${proposals.archivedAt} is null and ${leadNotLost}
  order by ${sql.join(decidingFirst, sql`, `)}
  limit 1)`;

const toCents = (value: unknown) => (value === null ? null : Math.round(Number(value)));

// In a query on `events` left joined to `event_financials`.
export const eventRevenueCents = sql<number | null>`coalesce(${eventFinancials.revenueCents}, ${invoiceCents}, ${proposalCents(events.leadId)})`.mapWith(toCents);
// In a query on `leads` left joined to its `events` row and that event's
// `event_financials`: its event's revenue, and for a lead with no event its
// deciding proposal's total.
export const leadRevenueCents = sql<number | null>`coalesce(${eventFinancials.revenueCents}, ${invoiceCents}, ${proposalCents(leads.id)})`.mapWith(toCents);

// What an event's revenue is before anyone types one, and where it comes from.
export async function revenuePrefill(db: DbLike, eventId: string): Promise<{ source: "invoice" | "proposal"; cents: number } | null> {
  const [row] = await db.select({
    // Nested, so a query on one table keeps the columns' table names.
    invoice: sql<number | null>`${invoiceCents}`.mapWith(toCents),
    proposal: sql<number | null>`${proposalCents(events.leadId)}`.mapWith(toCents),
  }).from(events).where(eq(events.id, eventId));
  if (row && row.invoice !== null) return { source: "invoice", cents: row.invoice };
  return row && row.proposal !== null ? { source: "proposal", cents: row.proposal } : null;
}

// The revenue of each of these events.
export async function revenueOfEvents(db: DbLike, eventIds: readonly string[]): Promise<Map<string, number | null>> {
  if (!eventIds.length) return new Map();
  const rows = await db.select({ id: events.id, cents: eventRevenueCents }).from(events)
    .leftJoin(eventFinancials, eq(eventFinancials.eventId, events.id))
    .where(among(events.id, eventIds));
  return new Map(rows.map((row) => [row.id, row.cents]));
}

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { AuditEntity } from "../../../shared/audit";
import type { InternalArchive } from "../../../shared/core-records";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { events, invoices, leads, paymentScheduleItems, payments, proposals } from "../../db/schema";
import { ApiError } from "../../hono";

// An internal event (training, a staff meal, a pickup run) has no
// sales side: no client, lead, proposal, payment schedule, payments or invoice.
// This module holds the checks the sales records make and what turning Internal
// on archives. It imports no record module, so any of them can use it.

// Refuses a sales record on an internal event, with a plain message.
export async function refuseInternal(db: DbLike, eventId: string, message: string) {
  const [row] = await db.select({ internal: events.internal }).from(events).where(eq(events.id, eventId));
  if (row?.internal) throw new ApiError(400, "INTERNAL_EVENT", message);
}

const salesTables = {
  proposals: { table: proposals, entityType: "proposal" },
  invoices: { table: invoices, entityType: "invoice" },
  paymentScheduleItems: { table: paymentScheduleItems, entityType: "payment_schedule_item" },
  payments: { table: payments, entityType: "payment" },
} as const satisfies Record<keyof InternalArchive, { table: unknown; entityType: AuditEntity }>;
type SalesKey = keyof typeof salesTables;
const salesKeys = Object.keys(salesTables) as SalesKey[];

// The event's sales records that aren't archived, by kind. Its proposals are
// those of the lead it was made from.
async function liveSalesRecords(db: DbLike, eventId: string) {
  const entries = await Promise.all(salesKeys.map(async (key) => {
    if (key === "proposals") {
      const rows = await db.select({ id: proposals.id }).from(proposals)
        .where(and(sql`${proposals.leadId} = (select e.lead_id from ${events} e where e.id = ${eventId})`, isNull(proposals.archivedAt)));
      return [key, rows.map((row) => row.id)] as const;
    }
    const { table } = salesTables[key];
    const rows = await db.select({ id: table.id }).from(table)
      .where(and(eq(table.eventId, eventId), isNull(table.archivedAt)));
    return [key, rows.map((row) => row.id)] as const;
  }));
  return Object.fromEntries(entries) as Record<SalesKey, string[]>;
}

const countsOf = (ids: Record<SalesKey, string[]>): InternalArchive => ({
  proposals: ids.proposals.length,
  invoices: ids.invoices.length,
  paymentScheduleItems: ids.paymentScheduleItems.length,
  payments: ids.payments.length,
});

// What turning Internal on would archive (GET /api/events/<id>/internal-archive),
// so the app can name it in its confirm first.
export async function internalArchiveCounts(db: DbLike, eventId: string): Promise<InternalArchive> {
  return countsOf(await liveSalesRecords(db, eventId));
}

// Archives the event's proposals, invoice, payment schedule items and payments
// inside the caller's transaction (the event is locked), each with an audit
// row, and answers how many of each. The lead the event was made from is
// archived with them: an internal event has no lead in the pipeline.
export async function archiveSalesRecords(tx: DbLike, actor: Actor, eventId: string): Promise<InternalArchive> {
  const ids = await liveSalesRecords(tx, eventId);
  const archivedAt = new Date();
  for (const key of salesKeys) {
    if (!ids[key].length) continue;
    const { table, entityType } = salesTables[key];
    await tx.update(table).set({ archivedAt, updatedBy: actor.userId }).where(inArray(table.id, ids[key]));
    for (const id of ids[key])
      await writeAudit(tx, actor, {
        entityType,
        entityId: id,
        action: "archive",
        before: { archivedAt: null },
        after: { archivedAt: archivedAt.toISOString(), reason: "The event was made internal." },
      });
  }
  const [lead] = await tx.update(leads).set({ archivedAt, updatedBy: actor.userId })
    .where(and(sql`${leads.id} = (select e.lead_id from ${events} e where e.id = ${eventId})`, isNull(leads.archivedAt)))
    .returning({ id: leads.id });
  if (lead)
    await writeAudit(tx, actor, {
      entityType: "lead",
      entityId: lead.id,
      action: "archive",
      before: { archivedAt: null },
      after: { archivedAt: archivedAt.toISOString(), reason: "The event was made internal." },
    });
  return countsOf(ids);
}

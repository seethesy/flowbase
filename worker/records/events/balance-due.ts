import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import { canSeePayments } from "../../../shared/visibility";
import type { DbLike } from "../../db/client";
import { events, invoices, payments, paymentScheduleItems } from "../../db/schema";

// What the client still owes on Finished events, closed out or not: the payment
// schedule's total or the invoice's, whichever asks for more, less the payments
// received. It is read from the payments each time, so recording the final
// payment clears it. Zero when nothing is owed (or the client paid too much).
async function balancesOf(db: DbLike, eventIds: string[]): Promise<Map<string, number>> {
  if (!eventIds.length) return new Map();
  const scheduled = db.select({ eventId: paymentScheduleItems.eventId, cents: sql<number>`sum(${paymentScheduleItems.amountCents})`.as("scheduled_cents") })
    .from(paymentScheduleItems)
    .where(and(inArray(paymentScheduleItems.eventId, eventIds), isNull(paymentScheduleItems.archivedAt)))
    .groupBy(paymentScheduleItems.eventId).as("scheduled");
  const received = db.select({ eventId: payments.eventId, cents: sql<number>`sum(${payments.amountCents})`.as("received_cents") })
    .from(payments)
    .where(and(inArray(payments.eventId, eventIds), isNull(payments.archivedAt)))
    .groupBy(payments.eventId).as("received");
  const rows = await db.select({
    id: events.id,
    cents: sql<number>`greatest(greatest(coalesce(${scheduled.cents}, 0), coalesce(${invoices.amountTotal}, 0)) - coalesce(${received.cents}, 0), 0)::float8`,
  }).from(events)
    .leftJoin(scheduled, eq(scheduled.eventId, events.id))
    .leftJoin(received, eq(received.eventId, events.id))
    // An invoice still waiting for its lines asks for nothing yet.
    .leftJoin(invoices, and(eq(invoices.eventId, events.id), isNull(invoices.archivedAt), eq(invoices.needsLines, false)))
    .where(inArray(events.id, eventIds));
  return new Map(rows.map((row) => [row.id, Number(row.cents)]));
}

// Adds each Finished client event's balance, for whoever sees its payments.
// Every other event is left as it is, without the field.
export async function withBalances(db: DbLike, actor: Actor, list: FlowEvent[]): Promise<FlowEvent[]> {
  const shown = list.filter((event) => event.status === "finished" && !event.internal && canSeePayments(actor, {
    assignedSalespersonId: event.assignedSalespersonId,
    salespersonIds: event.salespeople?.map((person) => person.id),
  }));
  const balances = await balancesOf(db, shown.map((event) => event.id));
  return list.map((event) => {
    const balanceDueCents = balances.get(event.id);
    return balanceDueCents === undefined ? event : { ...event, balanceDueCents };
  });
}

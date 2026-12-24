import { and, asc, eq, exists, gte, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { type CashFlowReport, receivedSince, stillOwed } from "../../../shared/cash-flow";
import { businessToday } from "../../../shared/time";
import { canSeePayments } from "../../../shared/visibility";
import type { DbLike } from "../../db/client";
import { events, invoices, payments, paymentScheduleItems } from "../../db/schema";
import { forbidden } from "../../hono";
import { analyticsScope } from "../../policy";
import { groupBy } from "../core/paging";

const live = and(isNull(events.archivedAt), eq(events.internal, false));
// A Pending event's schedule counts, as it does on the Payments list; a canceled
// event's doesn't.
const owing = and(live, ne(events.status, "canceled"));
const cents = sql<number>`sum(${payments.amountCents})`.mapWith(Number);

// What clients still owe, by the day it is due, and what has come in this week
// and this month. For people who read all of Analytics and may see payments.
export async function cashFlowReport(db: DbLike, actor: Actor, today = businessToday()): Promise<CashFlowReport> {
  if (analyticsScope(actor) !== "all" || !canSeePayments(actor)) throw forbidden();
  const [rows, items, paid, received] = await Promise.all([
    // Events with a schedule or an invoice.
    db.select({
      eventId: events.id, eventTitle: events.title,
      invoiceId: invoices.id, number: invoices.number, amountTotal: invoices.amountTotal, needsLines: invoices.needsLines,
    }).from(events)
      .leftJoin(invoices, and(eq(invoices.eventId, events.id), isNull(invoices.archivedAt)))
      .where(and(owing, or(isNotNull(invoices.id), exists(
        db.select({ id: paymentScheduleItems.id }).from(paymentScheduleItems)
          .where(and(eq(paymentScheduleItems.eventId, events.id), isNull(paymentScheduleItems.archivedAt))),
      )))),
    db.select({
      id: paymentScheduleItems.id, eventId: paymentScheduleItems.eventId, kind: paymentScheduleItems.kind,
      label: paymentScheduleItems.label, dueDate: paymentScheduleItems.dueDate, amountCents: paymentScheduleItems.amountCents,
    }).from(paymentScheduleItems)
      .innerJoin(events, eq(events.id, paymentScheduleItems.eventId))
      .where(and(owing, isNull(paymentScheduleItems.archivedAt)))
      .orderBy(asc(paymentScheduleItems.dueDate), asc(paymentScheduleItems.createdAt), asc(paymentScheduleItems.id)),
    db.select({ eventId: payments.eventId, cents }).from(payments)
      .innerJoin(events, eq(events.id, payments.eventId))
      .where(and(owing, isNull(payments.archivedAt)))
      .groupBy(payments.eventId),
    // Money a canceled event brought in was still received.
    db.select({ date: payments.receivedOn, cents }).from(payments)
      .innerJoin(events, eq(events.id, payments.eventId))
      .where(and(live, isNull(payments.archivedAt), gte(payments.receivedOn, receivedSince(today)), lte(payments.receivedOn, today)))
      .groupBy(payments.receivedOn)
      .orderBy(asc(payments.receivedOn)),
  ]);
  const itemsOf = groupBy(items, (item) => item.eventId);
  const paidOf = new Map(paid.map((row) => [row.eventId, row.cents]));
  const undated = { invoices: 0, cents: 0 };
  const installments = rows.flatMap(({ eventId, eventTitle, invoiceId, number, amountTotal, needsLines }) => {
    // An invoice still waiting for its lines asks for nothing yet.
    const owed = stillOwed(itemsOf.get(eventId) ?? [], paidOf.get(eventId) ?? 0, needsLines ? null : amountTotal, today);
    if (owed.undatedCents > 0) {
      undated.invoices += 1;
      undated.cents += owed.undatedCents;
    }
    return owed.installments.map(({ id, kind, label, dueDate, amountCents, remainingCents, overdue }) => ({
      id, eventId, eventTitle, kind, label, dueDate, amountCents, remainingCents, overdue,
      invoice: invoiceId && number ? { id: invoiceId, number } : null,
    }));
  });
  return {
    today,
    installments: installments.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.eventTitle.localeCompare(b.eventTitle)),
    received,
    undated,
  };
}

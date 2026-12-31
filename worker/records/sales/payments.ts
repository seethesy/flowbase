import { eventsWithPayments, syncInvoicePayments } from "./invoices";
import { and, asc, desc, eq, getTableColumns, isNotNull, isNull, lte, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { LIST_PAGE } from "../../../shared/list-pages";
import {
  formatCents,
  parsePaymentLine,
  paymentTotals,
  type EventPayments,
  type PaymentListRow,
  type PaymentSuggestion,
  type paymentInputSchema,
  type scheduleItemInputSchema,
} from "../../../shared/payments";
import type { ProposalMapping } from "../../../shared/proposal-mapping";
import { addLocalDays, formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import { canSeePayments } from "../../../shared/visibility";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import {
  clients,
  events,
  paymentScheduleItems,
  payments,
  proposalMappings,
  proposals,
  users,
} from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { refuseInternal } from "../events/internal-events";
import { emitDomainEvent } from "../../jobs/queue";
import { can } from "../../policy";
import { findVisibleEvent, visibleEvents } from "../events/events";
import { getSettings } from "../settings/settings";
import { leadNotLost, proposalsOfEvents } from "./proposal-lead";
import { keyset, type Page, type PageRequest } from "../core/paging";

// The payment schedule and payment log and the reminders and overdue
// flag that follow them. Money is integer cents. A reference never holds
// a card number (shared/payments.ts). Full-time staff only, and only those who may
// see an event's financials: Admin, Technical, Sales Manager and the event's own
// salesperson. Everyone else gets a 403, so a part-time user never sees an amount

type ItemRow = typeof paymentScheduleItems.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;
type ItemInput = z.output<typeof scheduleItemInputSchema>;
type PaymentInput = z.output<typeof paymentInputSchema>;

const todayOf = (now: Date) => utcToBusinessTime(now).date;

// The order an event's scheduled payments take the money received in: the
// earliest due first, and those due on one day as they were added.
const scheduleOrder = [asc(paymentScheduleItems.dueDate), asc(paymentScheduleItems.createdAt), asc(paymentScheduleItems.id)];
// In a query: what of one scheduled payment is still owed, or 0 or less once it
// is paid. The money received covers the schedule in that order (shared/payments.ts
// allocatePayments), so it is what the event's schedule up to and including the
// payment adds up to past what was received, and never more than its own amount.
// Compared in Postgres, where the times keep their microseconds.
const owedCentsSql = (item: { [column in "id" | "eventId" | "date" | "createdAt" | "amountCents"]: AnyColumn }) =>
  sql<string>`least(${item.amountCents},
    (select sum(earlier.amount_cents) from ${paymentScheduleItems} earlier where earlier.event_id = ${item.eventId} and earlier.archived_at is null
      and (earlier.due_date, earlier.created_at, earlier.id) <= (${item.date}, ${item.createdAt}, ${item.id}))
    - (select coalesce(sum(received.amount_cents), 0) from ${payments} received where received.event_id = ${item.eventId} and received.archived_at is null))`;

async function visibleEventForPayments(db: DbLike, actor: Actor, eventId: string) {
  const event = await findVisibleEvent(db, actor, eventId);
  if (!canSeePayments(actor, event)) throw forbidden();
  return event;
}

function paymentLines(mapping: ProposalMapping) {
  return mapping.paymentSchedule.map((line, index) => ({
    sourceKey: line.sourceBlockId ?? `line-${index}`,
    text: line.value.trim(),
  }));
}

async function paymentsOf(
  db: DbLike,
  actor: Actor,
  eventId: string,
  now = new Date(),
): Promise<EventPayments> {
  const today = todayOf(now);
  const [items, received, settings] = await Promise.all([
    db
      .select()
      .from(paymentScheduleItems)
      .where(
        and(
          eq(paymentScheduleItems.eventId, eventId),
          isNull(paymentScheduleItems.archivedAt),
        ),
      )
      .orderBy(...scheduleOrder),
    db
      .select({
        payment: payments,
        recorderName: users.name,
        recorderEmail: users.email,
      })
      .from(payments)
      .leftJoin(users, eq(users.id, payments.createdBy))
      .where(and(eq(payments.eventId, eventId), isNull(payments.archivedAt)))
      .orderBy(desc(payments.receivedOn), desc(payments.createdAt)),
    getSettings(db),
  ]);
  const receivedCents = received.reduce((sum, r) => sum + r.payment.amountCents, 0);
  const totals = paymentTotals(items, receivedCents, today);
  const itemById = new Map(items.map((i) => [i.id, i]));

  let suggestions: PaymentSuggestion[] = [];
  if (can(actor, "proposals.read")) {
    const mappings = await db
      .select({
        proposalId: proposals.id,
        title: proposals.title,
        data: proposalMappings.data,
      })
      .from(proposals)
      .innerJoin(
        proposalMappings,
        and(
          eq(proposalMappings.proposalId, proposals.id),
          eq(proposalMappings.versionId, proposals.currentVersionId),
          isNull(proposalMappings.archivedAt),
        ),
      )
      .where(
        and(
          proposalsOfEvents([eventId]),
          isNull(proposals.archivedAt),
          leadNotLost,
        ),
      )
      .orderBy(asc(proposals.createdAt));
    // Archived items still count as used, so removing one never re-suggests it
    // unless it is added again on purpose.
    const used = new Set(
      items.filter((i) => i.proposalId && i.sourceKey).map((i) => `${i.proposalId}:${i.sourceKey}`),
    );
    suggestions = mappings.flatMap((m) =>
      paymentLines(m.data)
        .filter((l) => l.text && !used.has(`${m.proposalId}:${l.sourceKey}`))
        .map((l) => ({
          proposalId: m.proposalId,
          proposalTitle: m.title,
          sourceKey: l.sourceKey,
          text: l.text,
          ...parsePaymentLine(l.text),
        })),
    );
  }

  return {
    eventId,
    schedule: totals.allocated.map((item) => {
      const row = itemById.get(item.id)!;
      return {
        id: row.id,
        kind: row.kind,
        label: row.label,
        amountCents: row.amountCents,
        dueDate: row.dueDate,
        paidCents: item.paidCents,
        remainingCents: item.remainingCents,
        overdue: item.overdue,
        fromProposal: row.proposalId !== null,
      };
    }),
    payments: received.map(({ payment, recorderName, recorderEmail }) => ({
      id: payment.id,
      method: payment.method,
      amountCents: payment.amountCents,
      receivedOn: payment.receivedOn,
      reference: payment.reference,
      note: payment.note,
      recordedBy: payment.createdBy
        ? { id: payment.createdBy, name: recorderName || recorderEmail || payment.createdBy }
        : null,
      recordedAt: payment.createdAt.toISOString(),
    })),
    totalCents: totals.totalCents,
    paidCents: totals.paidCents,
    balanceCents: totals.balanceCents,
    overdueCount: totals.overdueCount,
    overdueCents: totals.overdueCents,
    today,
    reminderDays: settings.defaults.paymentReminderDays,
    suggestions,
    canEdit: can(actor, "payments.record"),
  };
}

export async function getEventPayments(db: Db, actor: Actor, eventId: string) {
  await visibleEventForPayments(db, actor, eventId);
  return paymentsOf(db, actor, eventId);
}

// Sales › Payment: the scheduled payments and the payments received of every
// event whose payments the actor may see, a page at a time, the latest day first
// (the day due or the day received). Nobody is refused: who sees no event's
// payments has none. What of a scheduled payment is still owed counts its event's
// whole schedule and every payment.
export async function listPaymentsAcrossEvents(db: Db, actor: Actor, request: PageRequest = {}): Promise<Page<PaymentListRow>> {
  type Row = Pick<PaymentListRow, "id" | "eventId" | "eventTitle" | "clientName" | "kind" | "amountCents" | "balanceCents"> & { date: string; createdAt: Date };
  const pageOf = (row: { [column in "date" | "createdAt" | "id"]: AnyColumn }) => keyset<Row>([
    { column: sql`${row.date}::text`, type: "text", desc: true, of: (each) => each.date },
    { column: row.createdAt, type: "timestamp", desc: true, of: (each) => each.createdAt },
    { column: row.id, type: "uuid", desc: true, of: (each) => each.id },
  ], request, LIST_PAGE.payments);
  // The page's rows are among the first of each of the two.
  const firstOf = (table: typeof paymentScheduleItems | typeof payments, date: typeof paymentScheduleItems.dueDate | typeof payments.receivedOn, kind: SQL) => {
    const page = pageOf({ date, createdAt: table.createdAt, id: table.id });
    return db.select({ id: table.id, eventId: table.eventId, eventTitle: events.title, clientName: clients.name, kind: sql<PaymentListRow["kind"]>`${kind}`.as("scheduled_kind"),
      date, amountCents: table.amountCents, createdAt: table.createdAt })
      .from(table)
      .innerJoin(events, eq(events.id, table.eventId))
      .leftJoin(clients, eq(clients.id, events.clientId))
      .where(and(visibleEvents(actor), eventsWithPayments(actor), isNull(events.archivedAt), isNull(table.archivedAt), page.where))
      .orderBy(...page.orderBy).limit(page.limit);
  };
  const money = unionAll(firstOf(paymentScheduleItems, paymentScheduleItems.dueDate, sql`${paymentScheduleItems.kind}`), firstOf(payments, payments.receivedOn, sql`null`)).as("money");
  const list = pageOf(money);
  const rows: Row[] = await db.select({ id: money.id, eventId: money.eventId, eventTitle: money.eventTitle, clientName: money.clientName,
    kind: money.kind, date: money.date, amountCents: money.amountCents, createdAt: money.createdAt,
    balanceCents: sql<number>`case when ${money.kind} is null then 0 else greatest(${owedCentsSql(money)}, 0) end`.mapWith(Number) })
    .from(money).orderBy(...list.orderBy).limit(list.limit);
  return list.page(rows, (kept) => kept.map(({ id, eventId, eventTitle, clientName, kind, date, amountCents, balanceCents }) => ({
    id, eventId, eventTitle, clientName, type: kind ? "scheduled" as const : "received" as const, kind, dueDate: date,
    amountCents, paidCents: amountCents - balanceCents, balanceCents,
  })));
}

function requireRecord(actor: Actor) {
  if (!can(actor, "payments.record"))
    throw forbidden();
}

const itemSnapshot = (row: ItemRow) => ({
  eventId: row.eventId,
  kind: row.kind,
  label: row.label,
  amountCents: row.amountCents,
  dueDate: row.dueDate,
  proposalId: row.proposalId,
  sourceKey: row.sourceKey,
  archivedAt: row.archivedAt?.toISOString() ?? null,
});

const paymentSnapshot = (row: PaymentRow) => ({
  eventId: row.eventId,
  method: row.method,
  amountCents: row.amountCents,
  receivedOn: row.receivedOn,
  reference: row.reference,
  note: row.note,
  archivedAt: row.archivedAt?.toISOString() ?? null,
});

async function findItem(tx: DbLike, eventId: string, itemId: string) {
  const [row] = await tx
    .select()
    .from(paymentScheduleItems)
    .where(
      and(
        eq(paymentScheduleItems.id, itemId),
        eq(paymentScheduleItems.eventId, eventId),
        isNull(paymentScheduleItems.archivedAt),
      ),
    )
    .for("update");
  if (!row) throw notFound("Schedule item");
  return row;
}

// An item added from a proposal line must name a line the current mapping has.
async function checkSource(tx: DbLike, eventId: string, source: ItemInput["source"]) {
  if (!source) return { proposalId: null, sourceKey: null };
  const [row] = await tx
    .select({ data: proposalMappings.data })
    .from(proposals)
    .innerJoin(
      proposalMappings,
      and(
        eq(proposalMappings.proposalId, proposals.id),
        eq(proposalMappings.versionId, proposals.currentVersionId),
        isNull(proposalMappings.archivedAt),
      ),
    )
    .where(
      and(
        eq(proposals.id, source.proposalId),
        proposalsOfEvents([eventId]),
        isNull(proposals.archivedAt),
      ),
    );
  if (!row || !paymentLines(row.data).some((l) => l.sourceKey === source.sourceKey))
    throw new ApiError(400, "INVALID_REQUEST", "That proposal line is no longer on the proposal.");
  return { proposalId: source.proposalId, sourceKey: source.sourceKey };
}

export async function createScheduleItem(
  db: Db,
  actor: Actor,
  eventId: string,
  input: ItemInput,
) {
  await visibleEventForPayments(db, actor, eventId);
  requireRecord(actor);
  // An internal event has no payment schedule.
  await refuseInternal(db, eventId, "An internal event has no payments.");
  await db.transaction(async (tx) => {
    const source = await checkSource(tx, eventId, input.source);
    const [row] = await tx
      .insert(paymentScheduleItems)
      .values({
        eventId,
        kind: input.kind,
        label: input.label,
        amountCents: input.amountCents,
        dueDate: input.dueDate,
        ...source,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "payment_schedule_item",
      entityId: row.id,
      action: "create",
      before: null,
      after: itemSnapshot(row),
    });
  });
  return paymentsOf(db, actor, eventId);
}

export async function updateScheduleItem(
  db: Db,
  actor: Actor,
  eventId: string,
  itemId: string,
  input: ItemInput,
) {
  await visibleEventForPayments(db, actor, eventId);
  requireRecord(actor);
  await db.transaction(async (tx) => {
    const before = await findItem(tx, eventId, itemId);
    const [after] = await tx
      .update(paymentScheduleItems)
      .set({
        kind: input.kind,
        label: input.label,
        amountCents: input.amountCents,
        dueDate: input.dueDate,
        updatedBy: actor.userId,
      })
      .where(eq(paymentScheduleItems.id, itemId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "payment_schedule_item",
      entityId: itemId,
      action: "update",
      before: itemSnapshot(before),
      after: itemSnapshot(after),
    });
  });
  return paymentsOf(db, actor, eventId);
}

export async function archiveScheduleItem(
  db: Db,
  actor: Actor,
  eventId: string,
  itemId: string,
) {
  await visibleEventForPayments(db, actor, eventId);
  requireRecord(actor);
  await db.transaction(async (tx) => {
    const before = await findItem(tx, eventId, itemId);
    const [after] = await tx
      .update(paymentScheduleItems)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(eq(paymentScheduleItems.id, itemId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "payment_schedule_item",
      entityId: itemId,
      action: "archive",
      before: itemSnapshot(before),
      after: itemSnapshot(after),
    });
  });
  return paymentsOf(db, actor, eventId);
}

// Writes a payment and what follows from it: the one way a payment is recorded.
// The caller has locked the event; actor is null for a payment Square reports.
// payment.recorded, in the same transaction, tells the event's salespeople
// (Payment Received).
export async function insertPayment(tx: DbLike, actor: Actor | null, eventId: string, input: PaymentInput) {
  const [row] = await tx
    .insert(payments)
    .values({
      eventId,
      method: input.method,
      amountCents: input.amountCents,
      receivedOn: input.receivedOn,
      reference: input.reference,
      note: input.note,
      createdBy: actor?.userId ?? null,
      updatedBy: actor?.userId ?? null,
    })
    .returning();
  await writeAudit(tx, actor, {
    entityType: "payment",
    entityId: row.id,
    action: "create",
    before: null,
    after: paymentSnapshot(row),
  });
  await syncInvoicePayments(tx, eventId, input.receivedOn);
  await emitDomainEvent(tx, {
    name: "payment.recorded",
    entityId: row.id,
    data: {
      eventId,
      method: row.method,
      amountCents: row.amountCents,
      receivedOn: row.receivedOn,
    },
    idempotencyKey: `event:payment.recorded:${row.id}`,
  });
}

export async function recordPayment(
  db: Db,
  actor: Actor,
  eventId: string,
  input: PaymentInput,
) {
  await visibleEventForPayments(db, actor, eventId);
  requireRecord(actor);
  // An internal event has no payments.
  await refuseInternal(db, eventId, "An internal event has no payments.");
  await db.transaction(async (tx) => {
    await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for("update");
    await insertPayment(tx, actor, eventId, input);
  });
  return paymentsOf(db, actor, eventId);
}

// A mistaken payment is removed (archived) rather than edited, so the log keeps
// its history in the audit trail.
export async function archivePayment(
  db: Db,
  actor: Actor,
  eventId: string,
  paymentId: string,
) {
  await visibleEventForPayments(db, actor, eventId);
  requireRecord(actor);
  await db.transaction(async (tx) => {
    await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for("update");
    const [before] = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.id, paymentId),
          eq(payments.eventId, eventId),
          isNull(payments.archivedAt),
        ),
      )
      .for("update");
    if (!before) throw notFound("Payment");
    const [after] = await tx
      .update(payments)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(eq(payments.id, paymentId))
      .returning();
    await syncInvoicePayments(tx, eventId);
    await writeAudit(tx, actor, {
      entityType: "payment",
      entityId: paymentId,
      action: "archive",
      before: paymentSnapshot(before),
      after: paymentSnapshot(after),
    });
  });
  return paymentsOf(db, actor, eventId);
}

// The most schedule items one sweep reminds about; the next sweep takes the rest.
export const PAYMENT_REMINDER_BATCH = 200;

// Payment reminders. Run by the cron. For each live event's scheduled item due
// within the reminder window, or already past due, with money still owed, queues
// payment.due (once per item and due date) or payment.overdue (once per item
// and due date) for the event's salesperson. Internal only: the client is never
// told. The notification payload is the generic one (recipientIds, title, body,
// link), so the notification fan-out delivers it unchanged.
//
// The query picks exactly the items to remind about: those with money still owed
// (owedCentsSql) whose reminder isn't queued already.
export async function emitPaymentReminders(db: DbLike, now = new Date()) {
  const today = todayOf(now);
  const { defaults } = await getSettings(db);
  const until = addLocalDays(today, defaults.paymentReminderDays);

  const owedCents = owedCentsSql({ ...getTableColumns(paymentScheduleItems), date: paymentScheduleItems.dueDate });
  // Each reminder goes out once per due date; the item keeps the date it was sent for.
  const notYetReminded = sql`(case when ${paymentScheduleItems.dueDate} < ${today}::date
    then ${paymentScheduleItems.overdueRemindedFor} else ${paymentScheduleItems.dueRemindedFor} end) is distinct from ${paymentScheduleItems.dueDate}`;
  const due = await db
    .select({
      id: paymentScheduleItems.id,
      label: paymentScheduleItems.label,
      dueDate: paymentScheduleItems.dueDate,
      owedCents,
      eventId: events.id,
      eventTitle: events.title,
      salespersonId: events.assignedSalespersonId,
    })
    .from(paymentScheduleItems)
    .innerJoin(events, eq(events.id, paymentScheduleItems.eventId))
    .where(
      and(
        isNull(paymentScheduleItems.archivedAt),
        isNull(events.archivedAt),
        isNotNull(events.assignedSalespersonId),
        lte(paymentScheduleItems.dueDate, until),
        sql`${owedCents} > 0`,
        notYetReminded,
      ),
    )
    .orderBy(asc(paymentScheduleItems.dueDate), asc(paymentScheduleItems.id))
    .limit(PAYMENT_REMINDER_BATCH);

  for (const item of due) {
    const owed = formatCents(Number(item.owedCents));
    const label = item.label ? ` (${item.label})` : "";
    const overdue = item.dueDate < today;
    const name = overdue ? "payment.overdue" : "payment.due";
    await emitDomainEvent(db, {
      name,
      entityId: item.id,
      data: {
        recipientIds: [item.salespersonId],
        title: (overdue ? `Payment overdue: ${item.eventTitle}` : `Payment due ${formatBusinessDate(item.dueDate)}: ${item.eventTitle}`).slice(0, 200),
        body: overdue ? `${owed} was due ${formatBusinessDate(item.dueDate)}${label}.` : `${owed} is still owed${label}.`,
        link: `/events/${item.eventId}`,
      },
      idempotencyKey: `event:${name}:${item.id}:${item.dueDate}`,
    });
    await db
      .update(paymentScheduleItems)
      .set(overdue ? { overdueRemindedFor: item.dueDate } : { dueRemindedFor: item.dueDate })
      .where(eq(paymentScheduleItems.id, item.id));
  }
  return due.length;
}

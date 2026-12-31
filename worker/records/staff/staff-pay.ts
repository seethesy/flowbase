import { and, asc, between, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { PayPerson } from "../../../shared/pay-rates";
import type { PayException, PayExceptionInput, PayExceptionUpdate } from "../../../shared/staff-pay";
import { businessToday } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, hoursEntries, staffPayExceptions, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { rowsOf, userName } from "./hours-rows";
import { mayReadPay, mayWritePay } from "./pay-rates";
import { periodScope, whilePeriodsHold, type PeriodScope } from "./pay-schedule";
import { staffFullName } from "./staff";

// Pay exceptions: a person's pay for one event in place of their usual rate, or
// an amount for a project. Only people with the Staff Pay area reach the
// functions that take an actor; each checks again.

// The day an exception is paid for: the event's, or the one picked for a project.
const exceptionDay = sql<string>`coalesce(${staffPayExceptions.payDate}, (coalesce(${events.startsAt}, ${staffPayExceptions.createdAt}) at time zone 'America/New_York')::date)`;
const live = isNull(staffPayExceptions.archivedAt);
// The most exceptions a list holds.
const EXCEPTIONS = 1000;
export async function loadExceptions(db: DbLike, where?: SQL): Promise<PayException[]> {
  const rows = await db.select({ row: staffPayExceptions, eventTitle: events.title, name: userName, date: sql<string>`${exceptionDay}::text` })
    .from(staffPayExceptions)
    .leftJoin(events, eq(events.id, staffPayExceptions.eventId))
    .leftJoin(users, eq(users.id, staffPayExceptions.userId))
    .where(and(live, where))
    .orderBy(asc(sql`lower(coalesce(${userName}, ${staffPayExceptions.staffFullName}))`), asc(exceptionDay), asc(staffPayExceptions.createdAt), asc(staffPayExceptions.id))
    .limit(EXCEPTIONS);
  return rows.map(({ row, eventTitle, name, date }) => ({
    id: row.id, userId: row.userId, staffFullName: name ?? row.staffFullName, eventId: row.eventId, eventTitle: eventTitle ?? null, project: row.project,
    date, amountCents: row.amountCents, note: row.note, paid: row.payrollId !== null,
  }));
}
// The exceptions a period pays, as hours are (hours-rows.ts): an approved one's
// own, or the unpaid ones of its days and those before it that are paid already.
export const exceptionInScope = (scope: PeriodScope): SQL => scope.payrollId
  ? eq(staffPayExceptions.payrollId, scope.payrollId)
  : and(isNull(staffPayExceptions.payrollId), between(exceptionDay, sql`${scope.carriedFrom}::date`, sql`${scope.period.end}::date`))!;
export const exceptionsOf = (person: PayPerson): SQL => or(
  person.userId ? eq(staffPayExceptions.userId, person.userId) : sql`false`,
  and(isNull(staffPayExceptions.userId), sql`lower(btrim(${staffPayExceptions.staffFullName})) = ${person.name.trim().toLowerCase()}`),
)!;
// Those of events, in whatever period: they replace the hours of those events.
export const exceptionForEvents = (eventIds: readonly string[]): SQL =>
  eventIds.length ? inArray(staffPayExceptions.eventId, [...eventIds]) : sql`false`;

// Payroll's Pay Exceptions table: those of a period, or every one there is.
export async function listPayExceptions(db: DbLike, actor: Actor, period?: string): Promise<PayException[]> {
  mayReadPay(actor);
  if (period === undefined) return loadExceptions(db);
  const scope = await periodScope(db, period);
  return scope ? loadExceptions(db, exceptionInScope(scope)) : [];
}

// Who an exception is for: someone of the directory, or a name that matches no
// one there.
async function personFor(tx: DbLike, input: { userId?: string | null; staffFullName?: string }): Promise<PayPerson> {
  if (input.userId) {
    const [person] = await tx.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, input.userId));
    if (!person) throw new ApiError(400, "INVALID_REQUEST", "Choose someone in the staff directory.", { field: "userId" });
    return { userId: person.id, name: staffFullName(person) };
  }
  const name = (input.staffFullName ?? "").trim();
  const found = await tx.select({ id: users.id }).from(users).where(and(isNull(users.archivedAt), sql`lower(${userName}) = ${name.toLowerCase()}`)).limit(2);
  return { userId: found.length === 1 ? found[0].id : null, name };
}
// An exception for an event replaces that event's hours, so it comes too late
// once a payroll has paid them.
async function assertNotPaid(tx: DbLike, person: PayPerson, eventId: string | null) {
  if (!eventId) return;
  const [paid] = await tx.select({ id: hoursEntries.id }).from(hoursEntries)
    .where(and(rowsOf(person), eq(hoursEntries.eventId, eventId), isNull(hoursEntries.archivedAt), sql`${hoursEntries.payrollId} is not null`)).limit(1);
  if (paid) throw new ApiError(409, "PERIOD_APPROVED", `Payroll already paid ${person.name}'s hours for this event. Reopen that period, or add the amount as a project.`, { field: "eventId" });
}
const assertOpen = (exception: PayException) => {
  if (exception.paid) throw new ApiError(409, "PERIOD_APPROVED", "An approved payroll paid this exception, so it can't change. Reopen that period first.");
};

async function assertEvent(tx: DbLike, eventId: string | null | undefined) {
  if (!eventId) return;
  const [event] = await tx.select({ id: events.id }).from(events).where(and(eq(events.id, eventId), isNull(events.archivedAt)));
  if (!event) throw new ApiError(400, "INVALID_REQUEST", "Choose an event that still exists.");
}

const exceptionById = async (tx: DbLike, id: string) => {
  const [found] = await loadExceptions(tx, eq(staffPayExceptions.id, id));
  if (!found) throw notFound("Pay exception");
  return found;
};

export async function createPayException(db: Db, actor: Actor, input: PayExceptionInput): Promise<PayException> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    await assertEvent(tx, input.eventId);
    const person = await personFor(tx, input);
    await assertNotPaid(tx, person, input.eventId ?? null);
    const [row] = await tx
      .insert(staffPayExceptions)
      .values({
        userId: person.userId,
        staffFullName: person.name,
        eventId: input.eventId ?? null,
        project: input.eventId ? null : (input.project?.trim() ?? null),
        payDate: input.eventId ? null : input.payDate ?? businessToday(),
        amountCents: input.amountCents,
        note: input.note ?? "",
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: staffPayExceptions.id });
    const after = await exceptionById(tx, row.id);
    await writeAudit(tx, actor, { entityType: "staff_pay_exception", entityId: row.id, action: "create", before: null, after });
    return after;
  });
}

export async function updatePayException(db: Db, actor: Actor, id: string, input: PayExceptionUpdate): Promise<PayException> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const before = await exceptionById(tx, id);
    assertOpen(before);
    const eventId = input.eventId !== undefined ? input.eventId : before.eventId;
    const project = input.project !== undefined ? input.project?.trim() || null : before.project;
    // Switching to an event clears the project and the other way round.
    const target: { eventId: string | null; project: string | null } = input.eventId
      ? { eventId: input.eventId, project: null }
      : project && input.project !== undefined
        ? { eventId: null, project }
        : { eventId, project };
    if (Boolean(target.eventId) === Boolean(target.project))
      throw new ApiError(400, "INVALID_REQUEST", "Choose an event or name a project.");
    if (target.eventId !== before.eventId) await assertEvent(tx, target.eventId);
    await assertNotPaid(tx, { userId: before.userId, name: before.staffFullName }, target.eventId);
    await tx
      .update(staffPayExceptions)
      .set({
        ...target,
        payDate: target.eventId ? null : input.payDate ?? before.date,
        ...(input.amountCents !== undefined && { amountCents: input.amountCents }),
        ...(input.note !== undefined && { note: input.note }),
        updatedBy: actor.userId,
      })
      .where(eq(staffPayExceptions.id, id));
    const after = await exceptionById(tx, id);
    await writeAudit(tx, actor, { entityType: "staff_pay_exception", entityId: id, action: "update", before, after });
    return after;
  });
}

export async function archivePayException(db: Db, actor: Actor, id: string) {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const before = await exceptionById(tx, id);
    assertOpen(before);
    await tx
      .update(staffPayExceptions)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(eq(staffPayExceptions.id, id));
    await writeAudit(tx, actor, { entityType: "staff_pay_exception", entityId: id, action: "archive", before, after: before });
    return { archived: id };
  });
}

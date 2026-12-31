import { and, asc, between, eq, inArray, isNull, lte, gte, sql, type SQL } from "drizzle-orm";
import { defaultRateColor, personKey, rateColors, type PayPerson, type RateColor, type ResolvedRate } from "../../../shared/pay-rates";
import type { AssignedSlot } from "../../../shared/event-hours";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import {
  clockTimes, hundredthsOf, overlapMessage, spanOf, spansOverlap, type HoursRow, type HoursSnapshot, type PlainHoursRow, type ShownRate,
} from "../../../shared/work-hours";
import type { DbLike } from "../../db/client";
import { eventHours, events, eventShifts, eventStaffSlots, hoursEntries, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { rateIn, type PayBook } from "./pay-rates";
import type { PeriodScope } from "./pay-schedule";

// The rows of worked hours and the event slots they come from, as every
// Compensation page reads them, and the checks each save makes. Nothing here
// decides who may read or change them: hours.ts, hours-approvals.ts,
// staff-hours.ts and payroll.ts do.

export type HoursRecord = typeof hoursEntries.$inferSelect;
export type LoadedRow = { row: HoursRecord; name: string; eventTitle: string | null };

export const userName = sql<string>`coalesce(nullif(btrim(${users.name}), ''), nullif(${users.email}, ''))`;
const signsIn = sql<boolean>`coalesce(${users.hasAccount} and ${users.status} = 'active' and ${users.archivedAt} is null, false)`;
const nameOf = sql<string>`coalesce(${userName}, ${hoursEntries.personName})`;
export const liveRow = isNull(hoursEntries.archivedAt);
// Someone's rows, or the rows kept by the name of someone without an id.
export const rowsOf = (person: PayPerson): SQL => person.userId
  ? eq(hoursEntries.userId, person.userId)
  : and(isNull(hoursEntries.userId), sql`lower(btrim(${hoursEntries.personName})) = ${person.name.trim().toLowerCase()}`)!;

export async function loadRows(db: DbLike, where: SQL | undefined, limit = 5000): Promise<LoadedRow[]> {
  return db.select({ row: hoursEntries, name: nameOf, eventTitle: events.title }).from(hoursEntries)
    .leftJoin(users, eq(users.id, hoursEntries.userId))
    .leftJoin(events, eq(events.id, hoursEntries.eventId))
    .where(and(liveRow, where))
    .orderBy(asc(hoursEntries.workDate), asc(hoursEntries.startsAt), asc(hoursEntries.id))
    .limit(limit);
}
export const personOf = ({ row, name }: Pick<LoadedRow, "row" | "name">): PayPerson => ({ userId: row.userId, name });

// The rows a period pays: what its payroll paid once that is approved, else the
// rows of its own days and those carried over, none of them paid yet.
export const inScope = (scope: PeriodScope): SQL => scope.payrollId
  ? eq(hoursEntries.payrollId, scope.payrollId)
  : and(isNull(hoursEntries.payrollId), between(hoursEntries.workDate, scope.carriedFrom, scope.period.end))!;
export const dayInScope = (scope: PeriodScope, date: string) =>
  scope.payrollId === null && scope.carriedFrom <= date && date <= scope.period.end;

export const colorOf = (book: Pick<PayBook, "positions">, positionId: string | null): RateColor =>
  book.positions.find((position) => position.id === positionId)?.color ?? (positionId ? defaultRateColor(positionId) : rateColors[0]);
// The rate a row was approved at; until then, the one that counts for its day.
export const rateOf = (book: PayBook, { row, name }: Pick<LoadedRow, "row" | "name">): Pick<ResolvedRate, "payType" | "rateCents" | "scope"> | null =>
  row.rateType && row.rateCents !== null && row.rateScope
    ? { payType: row.rateType, rateCents: row.rateCents, scope: row.rateScope }
    : rateIn(book, { userId: row.userId, name }, row.positionId, row.workDate);
export const shownRate = (book: PayBook, positionId: string | null, rate: Pick<ResolvedRate, "payType" | "rateCents" | "scope"> | null): ShownRate | null =>
  rate && { payType: rate.payType, rateCents: rate.payType === "hourly" ? rate.rateCents : null, color: colorOf(book, positionId), scope: rate.scope };

export function plainRow({ row, eventTitle }: LoadedRow, periodStart?: string): PlainHoursRow {
  const span = { startsAt: row.startsAt, endsAt: row.endsAt };
  const { start, end } = clockTimes(span);
  return {
    id: row.id, date: row.workDate, start, end, nextDay: utcToBusinessTime(row.endsAt).date > row.workDate, hours: hundredthsOf(span),
    positionId: row.positionId, position: row.position, eventId: row.eventId, eventTitle, status: row.status, note: row.note, change: row.lastChange,
    carried: periodStart !== undefined && row.workDate < periodStart, paid: row.payrollId !== null,
  };
}
export const paidRow = (book: PayBook, loaded: LoadedRow, periodStart: string): HoursRow =>
  ({ ...plainRow(loaded, periodStart), rate: shownRate(book, loaded.row.positionId, rateOf(book, loaded)) });

export const snapshotOf = ({ row, eventTitle }: LoadedRow): HoursSnapshot =>
  ({ date: row.workDate, ...clockTimes(row), position: row.position, event: eventTitle });
// What the change history keeps of a row.
export const auditOf = (loaded: LoadedRow) => ({ person: loaded.name, ...snapshotOf(loaded), status: loaded.row.status, note: loaded.row.note });

// One save of someone's hours at a time, so two can't both pass the overlap check.
export const lockPerson = (tx: DbLike, person: PayPerson) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`flowbase.hours:${personKey(person)}`}))`);

export async function rowById(tx: DbLike, id: string): Promise<LoadedRow> {
  const [found] = await loadRows(tx, eq(hoursEntries.id, id), 1);
  if (!found) throw notFound("Hours");
  return found;
}
export const assertUnpaid = ({ row }: Pick<LoadedRow, "row">) => {
  if (row.payrollId) throw new ApiError(409, "PERIOD_APPROVED", "Payroll for these hours is approved, so they can't change. An Admin can reopen it.");
};

// The columns of a row's day, In, Out and position, or the reason they can't be saved.
export function rowTimes(book: Pick<PayBook, "positions">, input: { date: string; start: string; end: string; positionId: string }, before?: HoursRecord, extra: Record<string, unknown> = {}) {
  const position = book.positions.find((each) => each.id === input.positionId);
  if (!position || (position.archived && before?.positionId !== position.id))
    throw new ApiError(400, "INVALID_REQUEST", "Choose a position.", { field: "positionId", ...extra });
  const span = spanOf(input.date, input.start, input.end);
  if ("error" in span) throw new ApiError(400, "INVALID_REQUEST", span.error, { field: span.field, ...extra });
  // A deleted or renamed position keeps the name the row was saved with.
  return { workDate: input.date, ...span, positionId: position.id, position: before?.positionId === position.id ? before.position : position.name };
}

// Refuses rows that overlap another of the same person's, naming it.
export async function assertNoOverlap(tx: DbLike, person: PayPerson, ids: readonly string[]) {
  if (!ids.length) return;
  const changed = await loadRows(tx, inArray(hoursEntries.id, [...ids]));
  const days = changed.map(({ row }) => row.workDate).sort();
  const others = await loadRows(tx, and(rowsOf(person),
    gte(hoursEntries.workDate, addLocalDays(days[0], -1)), lte(hoursEntries.workDate, addLocalDays(days.at(-1)!, 1))));
  for (const each of changed) {
    const other = others.find((one) => one.row.id !== each.row.id && spansOverlap(one.row, each.row));
    if (other)
      throw new ApiError(409, "HOURS_OVERLAP", overlapMessage(snapshotOf(other)), { field: "start", rowId: each.row.id });
  }
}

// The slots people were assigned on events, with their shifts' times.
// signsIn: they have an account they can use, so they confirm their own hours.
export type EventSlot = AssignedSlot & { eventId: string; userId: string | null; name: string; signsIn: boolean };
export async function slotsOf(db: DbLike, eventIds: readonly string[]): Promise<EventSlot[]> {
  if (!eventIds.length) return [];
  const rows = await db.select({
    eventId: eventShifts.eventId, userId: eventStaffSlots.assigneeId, personName: eventStaffSlots.personName, userName,
    position: eventStaffSlots.position, timeText: eventStaffSlots.timeText, startsAt: eventShifts.startsAt, endsAt: eventShifts.endsAt, signsIn,
  }).from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .leftJoin(users, eq(users.id, eventStaffSlots.assigneeId))
    .where(and(inArray(eventShifts.eventId, [...eventIds]), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt),
      sql`(${eventStaffSlots.assigneeId} is not null or btrim(${eventStaffSlots.personName}) <> '')`))
    .orderBy(asc(eventShifts.startsAt), asc(eventStaffSlots.sortOrder), asc(eventStaffSlots.id));
  return rows.map(({ personName, userName: name, ...slot }) => ({ ...slot, name: slot.userId ? name ?? "" : personName.trim() }));
}

export type CardRecord = typeof eventHours.$inferSelect;
export type LoadedCard = {
  card: CardRecord; name: string; signsIn: boolean; eventTitle: string;
  // The day of the event.
  date: string;
};
// The cards of events that weren't canceled or deleted since.
export async function loadCards(db: DbLike, where: SQL | undefined, limit = 500): Promise<LoadedCard[]> {
  const rows = await db.select({
    card: eventHours, name: sql<string>`coalesce(${userName}, ${eventHours.personName})`, eventTitle: events.title, startsAt: events.startsAt, signsIn,
  }).from(eventHours)
    .innerJoin(events, eq(events.id, eventHours.eventId))
    .leftJoin(users, eq(users.id, eventHours.userId))
    .where(and(isNull(eventHours.archivedAt), isNull(events.archivedAt), sql`${events.status} <> 'canceled'`, where))
    .orderBy(asc(events.startsAt), asc(events.id), asc(eventHours.id))
    .limit(limit);
  return rows.map(({ startsAt, ...row }) => ({ ...row, date: utcToBusinessTime(startsAt).date }));
}

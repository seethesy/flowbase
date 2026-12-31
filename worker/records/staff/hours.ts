import { and, asc, between, desc, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { MyHours } from "../../../shared/compensation";
import { positionNamed, type PayPerson } from "../../../shared/pay-rates";
import type { HoursEvent, HoursInput, HoursPosition, HoursRow, PositionRate } from "../../../shared/work-hours";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { Db, DbLike } from "../../db/client";
import { events, eventShifts, eventStaffSlots, hoursEntries, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { can } from "../../policy";
import { inEventsHeading, visibleEvents } from "../events/events";
import { cardInScope, openCards, toCard, toWaiting } from "./event-hours";
import { deleteRow, insertRow, notApproved, sameTimes, updateRow } from "./hours-changes";
import {
  assertNoOverlap, assertUnpaid, inScope, loadRows, lockPerson, paidRow, rowById, rowsOf, rowTimes, shownRate, userName, type LoadedRow,
} from "./hours-rows";
import { payBook, rateIn, type PayBook } from "./pay-rates";
import { periodScope, periodViewOf, requirePeriod, whilePeriodsHold } from "./pay-schedule";

// Compensation › Hours: everyone's own hours. Every function here is about the
// signed-in person's rows and nobody else's, so it needs no permission.

export async function actorPerson(db: DbLike, actor: Pick<Actor, "userId">): Promise<PayPerson & { positions: string[] }> {
  const [row] = await db.select({ name: userName, positions: users.positions }).from(users).where(eq(users.id, actor.userId));
  return { userId: actor.userId, name: row?.name ?? "", positions: row?.positions ?? [] };
}

export const pickablePositions = (book: Pick<PayBook, "positions">): HoursPosition[] =>
  book.positions.filter((position) => !position.archived).map(({ id, name, color }) => ({ id, name, color }));

// What each position pays a person over some days: the rate on the first of them
// and on each day one starts or ends.
export function ratesBetween(book: PayBook, person: PayPerson, from: string, to: string): PositionRate[] {
  const days = [...new Set([from, ...[...book.company, ...book.own].flatMap((rate) => [rate.from, rate.to])])]
    .filter((day): day is string => day !== null && from <= day && day <= to).sort();
  return pickablePositions(book).flatMap(({ id }) => {
    let last = "";
    return days.flatMap((day) => {
      const rate = shownRate(book, id, rateIn(book, person, id, day));
      const same = JSON.stringify(rate);
      if (same === last) return [];
      last = same;
      return [{ positionId: id, from: day, rate }];
    });
  });
}

// The events hours can be logged for: those of the days shown, the ones the
// person is staffed on first. Others only for someone who reads events. In Staff
// Hours (`everyone`) nobody's come first.
const EVENT_CHOICES = 200;
export async function eventChoices(db: DbLike, actor: Actor, from: string, to: string, everyone = false): Promise<HoursEvent[]> {
  const staffed = exists(db.select({ one: sql`1` }).from(eventStaffSlots).innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .where(and(eq(eventShifts.eventId, events.id), eq(eventStaffSlots.assigneeId, actor.userId), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt))));
  const rows = await db.select({ id: events.id, title: events.title, startsAt: events.startsAt, staffed: sql<boolean>`${staffed}` }).from(events)
    .where(and(
      isNull(events.archivedAt), inEventsHeading(), eq(events.dateTbd, false),
      between(events.startsAt, businessTimeToUtc(from, "00:00"), businessTimeToUtc(addLocalDays(to, 1), "00:00")),
      can(actor, "events.read") ? or(staffed, visibleEvents(actor) ?? sql`true`) : staffed,
    ))
    .orderBy(...(everyone ? [] : [desc(sql`${staffed}`)]), asc(events.startsAt), asc(events.id)).limit(EVENT_CHOICES);
  return rows.map(({ startsAt, ...row }) => ({ ...row, date: utcToBusinessTime(startsAt).date }));
}
// The events of the picker, or an event the row has already.
export async function assertEvent(tx: DbLike, actor: Actor, eventId: string | null, before: string | null = null) {
  if (!eventId || eventId === before) return;
  const mayRead: SQL = can(actor, "events.read") ? visibleEvents(actor) ?? sql`true` : sql`false`;
  const [event] = await tx.select({ id: events.id }).from(events).where(and(eq(events.id, eventId), isNull(events.archivedAt), or(mayRead,
    exists(tx.select({ one: sql`1` }).from(eventStaffSlots).innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
      .where(and(eq(eventShifts.eventId, events.id), eq(eventStaffSlots.assigneeId, actor.userId), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt)))))));
  if (!event) throw new ApiError(400, "INVALID_REQUEST", "Choose an event that still exists.", { field: "eventId" });
}

async function lastPosition(db: DbLike, person: PayPerson): Promise<string | null> {
  const [row] = await db.select({ positionId: hoursEntries.positionId }).from(hoursEntries)
    .where(and(rowsOf(person), isNull(hoursEntries.archivedAt))).orderBy(desc(hoursEntries.createdAt)).limit(1);
  return row?.positionId ?? null;
}

export async function getMyHours(db: DbLike, actor: Actor, date?: string): Promise<MyHours> {
  const person = await actorPerson(db, actor);
  const book = await payBook(db, person);
  const scope = await periodScope(db, date);
  const cards = await openCards(db, book.positions, actor.userId);
  const positions = pickablePositions(book);
  const own = person.positions.map((name) => positionNamed(book.positions, name)?.id).find((id) => positions.some((position) => position.id === id));
  const last = own ?? await lastPosition(db, person);
  const rows = scope ? await loadRows(db, and(rowsOf(person), inScope(scope))) : [];
  // The cards can be of a period before or after the one shown, and are there
  // before anyone has set the pay schedule.
  const days = [...(scope ? [scope.carriedFrom, scope.period.end] : []), ...cards.flatMap((card) => card.lines.map((line) => line.date))].sort();
  return {
    view: scope && periodViewOf(scope), from: scope?.carriedFrom ?? null,
    rows: rows.map((row) => paidRow(book, row, scope!.period.start)),
    cards: cards.map((card) => toCard(card, book)),
    waiting: scope ? cards.filter((card) => cardInScope(scope, card)).map(toWaiting) : [],
    positions,
    positionId: positions.some((position) => position.id === last) ? last : null,
    rates: days.length ? ratesBetween(book, person, days[0], days.at(-1)!) : [],
    events: scope ? await eventChoices(db, actor, scope.carriedFrom, scope.period.end) : [],
  };
}

const toRow = async (tx: DbLike, person: PayPerson, loaded: LoadedRow): Promise<HoursRow> =>
  paidRow(await payBook(tx, person), loaded, loaded.row.workDate);
type RowInput = Required<HoursInput>;

export async function addHours(db: Db, actor: Actor, input: RowInput): Promise<HoursRow> {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const person = await actorPerson(tx, actor);
    await lockPerson(tx, person);
    await assertEvent(tx, actor, input.eventId);
    const values = rowTimes(await payBook(tx, person), input);
    const row = await insertRow(tx, actor, person, { ...values, eventId: input.eventId, status: "not_submitted" });
    await assertNoOverlap(tx, person, [row.row.id]);
    return toRow(tx, person, row);
  });
}

// One of the person's own rows, for changing; anyone else's isn't there.
async function ownRow(tx: DbLike, actor: Actor, id: string): Promise<LoadedRow> {
  const row = await rowById(tx, id);
  if (row.row.userId !== actor.userId) throw notFound("Hours");
  assertUnpaid(row);
  return row;
}

// Changing hours that were sent, or approved, sends them for approval again.
export async function updateHours(db: Db, actor: Actor, id: string, input: RowInput): Promise<HoursRow> {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const person = await actorPerson(tx, actor);
    await lockPerson(tx, person);
    const before = await ownRow(tx, actor, id);
    await assertEvent(tx, actor, input.eventId, before.row.eventId);
    const values = { ...rowTimes(await payBook(tx, person), input, before.row), eventId: input.eventId };
    if (sameTimes(before.row, values)) return toRow(tx, person, before);
    const sent = before.row.status === "submitted" || before.row.status === "approved";
    const after = await updateRow(tx, actor, before, {
      ...values, ...notApproved, lastChange: null, ...(sent && { status: "submitted", submittedAt: new Date() }),
    });
    await assertNoOverlap(tx, person, [id]);
    return toRow(tx, person, after);
  });
}

export async function deleteHours(db: Db, actor: Actor, id: string) {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    await lockPerson(tx, await actorPerson(tx, actor));
    await deleteRow(tx, actor, await ownRow(tx, actor, id));
    return { deleted: id };
  });
}

// Sends every row of the period that isn't sent. An event that still waits is
// named first, and `anyway` sends the rest.
export async function submitHours(db: Db, actor: Actor, input: { period: string; anyway: boolean }) {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const person = await actorPerson(tx, actor);
    await lockPerson(tx, person);
    const scope = await requirePeriod(tx, input.period);
    if (scope.approved) throw new ApiError(409, "PERIOD_APPROVED", "Payroll for this period is approved already.");
    const { positions } = await payBook(tx, person);
    const waiting = (await openCards(tx, positions, actor.userId)).filter((card) => cardInScope(scope, card)).map(toWaiting);
    if (waiting.length && !input.anyway)
      throw new ApiError(409, "EVENTS_TO_CONFIRM", `Confirm your hours for ${waiting.map((each) => each.eventTitle).join(", ")} first, or send the rest.`, { waiting });
    const rows = await loadRows(tx, and(rowsOf(person), inScope(scope), inArray(hoursEntries.status, ["not_submitted", "sent_back"])));
    const now = new Date();
    for (const row of rows) await updateRow(tx, actor, row, { status: "submitted", submittedAt: now, note: "" });
    return { submitted: rows.length };
  });
}

import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { lineProblems, slotLines, type EventHoursCard, type EventHoursLine } from "../../../shared/event-hours";
import type { WaitingEvent } from "../../../shared/compensation";
import { personKey, positionNamed, type PayPerson } from "../../../shared/pay-rates";
import { formatBusinessDate } from "../../../shared/time";
import { timesText } from "../../../shared/work-hours";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { eventHours, events, eventShifts, eventStaffSlots } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { deliverNow } from "../../notifications/fanout";
import { approval, insertRow } from "./hours-changes";
import {
  assertNoOverlap, dayInScope, loadCards, lockPerson, rowTimes, shownRate, slotsOf, type EventSlot, type LoadedCard, type LoadedRow,
} from "./hours-rows";
import { payBook, rateIn, type BookPosition, type PayBook } from "./pay-rates";
import { whilePeriodsHold, type PeriodScope } from "./pay-schedule";

// Confirm Your Event Hours: one card per person assigned on an event that has
// ended. Its lines follow the schedule until somebody changes them, and become
// hours when they are confirmed. Nothing here changes the schedule.

export type CardView = LoadedCard & { scheduled: EventHoursLine[]; lines: EventHoursLine[] };
export const cardPerson = ({ card, name }: Pick<LoadedCard, "card" | "name">): PayPerson => ({ userId: card.userId, name });
const isTheirs = (slot: EventSlot, person: PayPerson) => personKey(slot) === personKey(person);

// Cards with their lines. An open one nobody touched, of someone who has been
// taken off the event since, has nothing to ask.
export function viewCards(cards: readonly LoadedCard[], slots: readonly EventSlot[], positions: readonly BookPosition[]): CardView[] {
  return cards.flatMap((each) => {
    const person = cardPerson(each);
    const scheduled = slotLines(slots.filter((slot) => slot.eventId === each.card.eventId && isTheirs(slot, person)), positions);
    const lines = each.card.lines ?? scheduled;
    return each.card.status === "open" && !lines.length ? [] : [{ ...each, scheduled, lines }];
  });
}
export async function openCards(db: DbLike, positions: readonly BookPosition[], userId?: string): Promise<CardView[]> {
  const cards = await loadCards(db, and(eq(eventHours.status, "open"), userId ? eq(eventHours.userId, userId) : undefined));
  return viewCards(cards, await slotsOf(db, [...new Set(cards.map(({ card }) => card.eventId))]), positions);
}

// An event waits in the period of its hours, or of its own day while it has none.
export const cardInScope = (scope: PeriodScope, card: CardView) =>
  (card.lines.length ? card.lines.map((line) => line.date) : [card.date]).some((date) => dayInScope(scope, date));
export const toWaiting = ({ card, eventTitle, date }: CardView): WaitingEvent => ({ cardId: card.id, eventId: card.eventId, eventTitle, date });

export const toCard = (view: CardView, book: PayBook): EventHoursCard => ({
  id: view.card.id, eventId: view.card.eventId, eventTitle: view.eventTitle, date: view.date, scheduled: view.scheduled,
  lines: view.lines.map((line) => ({ ...line, rate: shownRate(book, line.positionId, rateIn(book, cardPerson(view), line.positionId, line.date)) })),
});

const linesText = (lines: readonly EventHoursLine[] | null) =>
  (lines ?? []).map((line) => `${formatBusinessDate(line.date)}, ${timesText(line) || "no time"}, ${line.position}`).join("; ");
const auditCard = (view: LoadedCard) =>
  ({ person: view.name, event: view.eventTitle, status: view.card.status, lines: linesText(view.card.lines) });

// The card for a save, locked. `may` says who can act on it; anyone else is told
// it isn't there.
async function openCard(tx: DbLike, id: string, may: (view: LoadedCard) => boolean | Promise<boolean>): Promise<LoadedCard> {
  await tx.select({ id: eventHours.id }).from(eventHours).where(eq(eventHours.id, id)).for("update");
  const [found] = await loadCards(tx, eq(eventHours.id, id), 1);
  if (!found || !(await may(found))) throw notFound("Event hours");
  if (found.card.status !== "open") throw new ApiError(409, "ALREADY_CONFIRMED", "These hours are confirmed already.");
  return found;
}
async function saveCard(tx: DbLike, actor: Actor, before: LoadedCard, values: Partial<typeof eventHours.$inferInsert>) {
  await tx.update(eventHours).set({ ...values, updatedBy: actor.userId }).where(eq(eventHours.id, before.card.id));
  const [after] = await loadCards(tx, eq(eventHours.id, before.card.id), 1);
  await writeAudit(tx, actor, { entityType: "event_hours", entityId: before.card.id, action: "update", before: auditCard(before), after: auditCard(after) });
}
const own = (actor: Actor) => ({ card }: LoadedCard) => card.userId === actor.userId;

// The names the positions of the list have now, whatever the browser sent.
const named = (positions: readonly BookPosition[], lines: readonly EventHoursLine[]): EventHoursLine[] => lines.map((line) => {
  const position = positions.find((each) => each.id === line.positionId) ?? positionNamed(positions, line.position);
  return { ...line, positionId: position?.id ?? null, position: position?.name ?? line.position };
});

// Keeps what someone typed on their card before they confirm it.
export async function saveCardLines(db: Db, actor: Actor, id: string, lines: readonly EventHoursLine[]) {
  return db.transaction(async (tx) => {
    const before = await openCard(tx, id, own(actor));
    await saveCard(tx, actor, before, { lines: named((await payBook(tx, cardPerson(before))).positions, lines) });
    return { saved: id };
  });
}

// Turns a card into hours. `approve`: an approver enters them, so they need no
// other approval.
export async function confirmLines(tx: DbLike, actor: Actor, before: LoadedCard, input: readonly EventHoursLine[], approve: boolean): Promise<LoadedRow[]> {
  const person = cardPerson(before);
  const book = await payBook(tx, person);
  const lines = named(book.positions, input);
  const [problem] = lineProblems(lines);
  if (problem) throw new ApiError(400, "INVALID_REQUEST", problem.message, { field: problem.field, line: problem.line });
  const now = new Date();
  const rows: LoadedRow[] = [];
  for (const [line, each] of lines.entries()) {
    const values = { ...rowTimes(book, { ...each, positionId: each.positionId! }, undefined, { line }), eventId: before.card.eventId, submittedAt: now };
    rows.push(await insertRow(tx, actor, person, { ...values, status: "submitted", ...(approve ? approval(book, person, values, actor, now) : {}) }));
  }
  await assertNoOverlap(tx, person, rows.map(({ row }) => row.id));
  await saveCard(tx, actor, before, { status: "confirmed", lines, decidedBy: actor.userId, decidedAt: now });
  return rows;
}
export async function withOpenCard<T>(db: Db, id: string, may: (view: LoadedCard, tx: DbLike) => boolean | Promise<boolean>, run: (tx: DbLike, card: LoadedCard) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const card = await openCard(tx, id, (view) => may(view, tx));
    await lockPerson(tx, cardPerson(card));
    return run(tx, card);
  });
}
export const confirmCard = (db: Db, actor: Actor, id: string, lines: readonly EventHoursLine[]) =>
  withOpenCard(db, id, own(actor), async (tx, card) => {
    await confirmLines(tx, actor, card, lines, false);
    return { confirmed: id };
  });
export const didNotWork = (tx: DbLike, actor: Actor, card: LoadedCard) =>
  saveCard(tx, actor, card, { status: "not_worked", decidedBy: actor.userId, decidedAt: new Date() });
export const skipCard = (db: Db, actor: Actor, id: string) =>
  withOpenCard(db, id, own(actor), async (tx, card) => {
    await didNotWork(tx, actor, card);
    return { skipped: id };
  });

// How long after an event someone added to it is still asked, and how many
// people one run asks.
const ASK_DAYS = 60;
export const ASK_BATCH = 200;

// Asks everyone assigned on an event for the hours they worked, once it is
// finished and its last assigned shift is over. It goes by who has no card yet,
// so someone added afterward is asked on the next run and nobody is asked twice.
export async function askForEventHours(db: Db, now = new Date(), limit = ASK_BATCH): Promise<number> {
  const since = new Date(now.getTime() - ASK_DAYS * 86_400_000);
  const theirs = sql`coalesce(${eventStaffSlots.assigneeId}::text, lower(btrim(${eventStaffSlots.personName})))`;
  const people = await db.selectDistinct({
    eventId: eventShifts.eventId, userId: eventStaffSlots.assigneeId, title: events.title,
    name: sql<string>`case when ${eventStaffSlots.assigneeId} is null then btrim(${eventStaffSlots.personName}) else '' end`,
  }).from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(and(
      eq(events.status, "finished"), eq(events.asksHours, true), isNull(events.archivedAt), gt(events.startsAt, since),
      isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt),
      sql`(${eventStaffSlots.assigneeId} is not null or btrim(${eventStaffSlots.personName}) <> '')`,
      sql`not exists (select 1 from ${eventStaffSlots} other join ${eventShifts} later on later.id = other.shift_id
        where later.event_id = ${events.id} and later.ends_at > ${now.toISOString()}::timestamptz and later.archived_at is null and other.archived_at is null
        and (other.assignee_id is not null or btrim(other.person_name) <> ''))`,
      sql`not exists (select 1 from ${eventHours} card where card.event_id = ${events.id} and card.archived_at is null
        and coalesce(card.user_id::text, lower(card.person_name)) = ${theirs})`,
    ))
    .limit(limit);
  if (!people.length) return 0;
  return db.transaction(async (tx) => {
    const created = await tx.insert(eventHours)
      .values(people.map(({ eventId, userId, name }) => ({ eventId, userId, personName: name, status: "open" as const })))
      .onConflictDoNothing()
      .returning({ eventId: eventHours.eventId, userId: eventHours.userId });
    const titles = new Map(people.map((person) => [person.eventId, person.title]));
    for (const { eventId, userId } of created)
      if (userId)
        await deliverNow(tx, "hours_confirm", `hours.confirm:${eventId}:${userId}`, [{
          userId, title: "Confirm Your Event Hours", body: `${titles.get(eventId)} has ended. Check the hours you worked and confirm them.`, link: "/compensation/hours",
        }], now);
    return created.length;
  });
}
export const cardsOf = (eventIds: readonly string[]) => inArray(eventHours.eventId, [...eventIds]);

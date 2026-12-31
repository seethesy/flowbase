import { and, eq, exists, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { actorFor, isAdminRole, type Actor } from "../../../shared/access";
import type { EventHoursLine } from "../../../shared/event-hours";
import { approvesTheRest, mayApprove, onApprovalList, type ApprovalGroup, type Approvals, type ApprovalRow, type LineEdit } from "../../../shared/hours-approvals";
import { positionNamed } from "../../../shared/pay-rates";
import { utcToBusinessTime } from "../../../shared/time";
import type { Db, DbLike } from "../../db/client";
import { eventHours, events, eventShifts, eventStaffSlots, hoursEntries, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { cardPerson, cardsOf, confirmLines, didNotWork, viewCards, withOpenCard, type CardView } from "./event-hours";
import { actorName, approval, changeOf, notApproved, sameTimes, tellPerson, updateRow } from "./hours-changes";
import {
  assertNoOverlap, assertUnpaid, loadCards, loadRows, lockPerson, personOf, plainRow, rowById, rowTimes, slotsOf, snapshotOf, type EventSlot, type LoadedCard, type LoadedRow,
} from "./hours-rows";
import { loadPositions, payBook, type BookPosition } from "./pay-rates";
import { whilePeriodsHold } from "./pay-schedule";

// Approving hours, at the top of Hours: a captain their event's team, Admins and
// Sales Managers what no captain can (shared/hours-approvals.ts). What is sent
// to an approver never holds a rate or an amount.

// The people who can approve each event's hours: staffed on it in a position
// marked Approves Hours, with an account they can sign in to.
export function captainsBy(slots: readonly EventSlot[], positions: readonly BookPosition[]): Map<string, string[]> {
  const captains = new Map<string, string[]>();
  for (const slot of slots)
    if (slot.userId && slot.signsIn && positionNamed(positions, slot.position)?.approvesHours)
      captains.set(slot.eventId, [...new Set([...(captains.get(slot.eventId) ?? []), slot.userId])]);
  return captains;
}
async function captainsFor(tx: DbLike, eventIds: readonly (string | null)[]) {
  const ids = [...new Set(eventIds.filter((id): id is string => id !== null))];
  return captainsBy(await slotsOf(tx, ids), await loadPositions(tx));
}
const lineOf = ({ row }: LoadedRow, captains: Map<string, string[]>) =>
  ({ userId: row.userId, eventId: row.eventId, captains: row.eventId ? captains.get(row.eventId) ?? [] : [] });
const cardLine = ({ card }: LoadedCard, captains: Map<string, string[]>) =>
  ({ userId: card.userId, eventId: card.eventId, captains: captains.get(card.eventId) ?? [] });

const LIST_ROWS = 300;
const LIST_CARDS = 500;
// How long someone who says they didn't work an event stays on its list.
const NOT_WORKED_DAYS = 7;

// The hours and cards that wait for an approver, of everyone or of the events one
// person is staffed on.
async function waitingWork(db: DbLike, staffedOn: string | null) {
  const mine = (eventId: typeof hoursEntries.eventId | typeof eventHours.eventId) => staffedOn === null ? undefined
    : exists(db.select({ one: sql`1` }).from(eventStaffSlots).innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
      .where(and(eq(eventShifts.eventId, eventId), eq(eventStaffSlots.assigneeId, staffedOn), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt))));
  const rows = await loadRows(db, and(eq(hoursEntries.status, "submitted"), isNull(hoursEntries.payrollId), mine(hoursEntries.eventId)), LIST_ROWS + 1);
  const recently = new Date(Date.now() - NOT_WORKED_DAYS * 86_400_000);
  const pending = await loadCards(db, and(mine(eventHours.eventId),
    or(eq(eventHours.status, "open"), and(eq(eventHours.status, "not_worked"), gt(eventHours.decidedAt, recently)))), LIST_CARDS);
  // Everyone's card of those events, for how many have answered.
  const eventIds = [...new Set([...rows.map(({ row }) => row.eventId), ...pending.map(({ card }) => card.eventId)].filter((id): id is string => id !== null))];
  const cards = eventIds.length ? await loadCards(db, cardsOf(eventIds), 2000) : [];
  const slots = await slotsOf(db, eventIds);
  const positions = await loadPositions(db);
  const dates = eventIds.length ? await db.select({ id: events.id, startsAt: events.startsAt, title: events.title }).from(events).where(inArray(events.id, eventIds)) : [];
  return {
    rows: rows.slice(0, LIST_ROWS), more: rows.length > LIST_ROWS, cards: viewCards(cards, slots, positions), captains: captainsBy(slots, positions),
    events: new Map(dates.map((event) => [event.id, { title: event.title, date: utcToBusinessTime(event.startsAt).date }])),
  };
}
type Work = Awaited<ReturnType<typeof waitingWork>>;

// The time the schedule had for a row's position.
function scheduledFor(row: ApprovalRow, card: CardView | undefined) {
  const lines = card?.scheduled.filter((line) => line.positionId !== null && line.positionId === row.positionId) ?? [];
  const line = lines.find((each) => each.date === row.date && each.start === row.start) ?? lines.find((each) => each.date === row.date) ?? lines[0];
  return line && line.start && line.end ? { start: line.start, end: line.end } : null;
}

function listFor(actor: Actor, work: Work): Approvals {
  const groups = new Map<string, ApprovalGroup>();
  const groupOf = (eventId: string | null) => {
    const event = eventId ? work.events.get(eventId) : undefined;
    const cards = work.cards.filter((view) => view.card.eventId === eventId && onApprovalList(actor, cardLine(view, work.captains)));
    const group = groups.get(eventId ?? "") ?? {
      eventId, eventTitle: event?.title ?? null, date: event?.date ?? null,
      captain: eventId !== null && (work.captains.get(eventId) ?? []).includes(actor.userId),
      team: cards.length, confirmed: cards.filter(({ card }) => card.status !== "open").length, rows: [], waiting: [],
    };
    groups.set(eventId ?? "", group);
    return group;
  };
  for (const loaded of work.rows) {
    if (!onApprovalList(actor, lineOf(loaded, work.captains))) continue;
    const row: ApprovalRow = { ...plainRow(loaded), userId: loaded.row.userId, name: loaded.name, scheduled: null };
    const card = work.cards.find((view) => view.card.eventId === row.eventId && view.card.userId === row.userId && view.name === row.name);
    groupOf(row.eventId).rows.push({ ...row, scheduled: scheduledFor(row, card) });
  }
  for (const view of work.cards) {
    if (view.card.status === "confirmed" || !onApprovalList(actor, cardLine(view, work.captains))) continue;
    groupOf(view.card.eventId).waiting.push({
      cardId: view.card.id, userId: view.card.userId, name: view.name, status: view.card.status, canEnter: view.card.status === "open" && !view.signsIn, lines: view.lines,
    });
  }
  for (const group of groups.values()) {
    group.rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name) || a.start.localeCompare(b.start));
    group.waiting.sort((a, b) => a.name.localeCompare(b.name));
  }
  return {
    groups: [...groups.values()].sort((a, b) => Number(b.captain) - Number(a.captain) || ((b.date ?? "") < (a.date ?? "") ? -1 : 1)),
    more: work.more,
  };
}
export const getApprovals = async (db: DbLike, actor: Actor): Promise<Approvals> =>
  listFor(actor, await waitingWork(db, approvesTheRest(actor) ? null : actor.userId));
// Who has hours to approve or to enter, and how many, for the daily notice. Runs
// with the stored roles in force.
export async function approversWaiting(db: DbLike): Promise<{ userId: string; count: number }[]> {
  const work = await waitingWork(db, null);
  if (!work.rows.length && !work.cards.length) return [];
  const captains = new Set([...work.captains.values()].flat());
  const accounts = await db.select({ id: users.id, role: users.role }).from(users)
    .where(and(eq(users.status, "active"), eq(users.hasAccount, true), isNull(users.archivedAt)));
  return accounts.map(({ id, role }) => actorFor(id, role)).filter((actor) => approvesTheRest(actor) || captains.has(actor.userId))
    .map((actor) => ({
      userId: actor.userId,
      count: listFor(actor, work).groups.reduce((sum, group) => sum + group.rows.length + group.waiting.filter((person) => person.canEnter).length, 0),
    }))
    .filter(({ count }) => count > 0);
}

// A row someone may approve, locked. A row they have no say over isn't there, and
// their own is refused by name.
async function approvable(tx: DbLike, actor: Actor, id: string): Promise<LoadedRow> {
  const row = await rowById(tx, id);
  const captains = await captainsFor(tx, [row.row.eventId]);
  if (!mayApprove(actor, lineOf(row, captains))) {
    if (row.row.userId === actor.userId) throw new ApiError(403, "FORBIDDEN", "Someone else approves your own hours.");
    throw notFound("Hours");
  }
  assertUnpaid(row);
  return row;
}
const assertSent = (actor: Actor, { row }: LoadedRow) => {
  if (row.status === "submitted" || isAdminRole(actor.role)) return;
  throw new ApiError(409, "NOT_SUBMITTED", row.status === "approved" ? "These hours are approved already." : "These hours haven't been submitted.");
};

// Approves rows. One another approver got to first is left as it is, so two
// approving at once make one approval.
export async function approveRows(db: Db, actor: Actor, ids: readonly string[]) {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    await tx.select({ id: hoursEntries.id }).from(hoursEntries).where(inArray(hoursEntries.id, [...ids])).orderBy(hoursEntries.id).for("update");
    const rows = await loadRows(tx, inArray(hoursEntries.id, [...ids]));
    if (rows.length < new Set(ids).size) throw notFound("Hours");
    const captains = await captainsFor(tx, rows.map(({ row }) => row.eventId));
    if (rows.some((row) => !mayApprove(actor, lineOf(row, captains)))) {
      if (rows.some(({ row }) => row.userId === actor.userId)) throw new ApiError(403, "FORBIDDEN", "Someone else approves your own hours.");
      throw forbidden();
    }
    const book = await payBook(tx);
    let approved = 0;
    for (const row of rows) {
      if (row.row.status === "approved") continue;
      assertUnpaid(row);
      assertSent(actor, row);
      await updateRow(tx, actor, row, approval(book, personOf(row), row.row, actor));
      approved += 1;
    }
    return { approved };
  });
}

// Corrects a row and approves it as it now is.
export async function editRow(db: Db, actor: Actor, id: string, input: LineEdit) {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const person = personOf(await rowById(tx, id));
    await lockPerson(tx, person);
    const before = await approvable(tx, actor, id);
    assertSent(actor, before);
    const book = await payBook(tx, person);
    const values = { ...rowTimes(book, input, before.row), eventId: before.row.eventId };
    const by = await actorName(tx, actor);
    const changed = !sameTimes(before.row, values);
    const row = { ...values, submittedAt: before.row.submittedAt };
    let after = await updateRow(tx, actor, before, { ...values, ...approval(book, person, row, actor) });
    await assertNoOverlap(tx, person, [id]);
    if (changed && person.userId !== actor.userId) {
      const change = changeOf("changed", by, before, after);
      await tx.update(hoursEntries).set({ lastChange: change }).where(eq(hoursEntries.id, id));
      after = await rowById(tx, id);
      await tellPerson(tx, actor, person, [change]);
    }
    return { approved: after.row.id };
  });
}

// Sends a row back to its owner with what to fix.
export async function sendRowBack(db: Db, actor: Actor, id: string, note: string) {
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    await lockPerson(tx, personOf(await rowById(tx, id)));
    const before = await approvable(tx, actor, id);
    assertSent(actor, before);
    const change = { ...changeOf("sent_back", await actorName(tx, actor), before, null), before: snapshotOf(before) };
    await updateRow(tx, actor, before, { status: "sent_back", note, ...notApproved, lastChange: change });
    await tellPerson(tx, actor, personOf(before), [change], note);
    return { sentBack: id };
  });
}

// An approver's say over someone's card: only for a person who can't confirm
// their own, unless an Admin does it.
const mayEnter = (actor: Actor) => async (view: LoadedCard, tx: DbLike) =>
  (isAdminRole(actor.role) || !view.signsIn) && mayApprove(actor, cardLine(view, await captainsFor(tx, [view.card.eventId])));
export const enterHours = (db: Db, actor: Actor, cardId: string, lines: readonly EventHoursLine[]) =>
  withOpenCard(db, cardId, mayEnter(actor), async (tx, card) => {
    const rows = await confirmLines(tx, actor, card, lines, true);
    const by = await actorName(tx, actor);
    const changes = rows.map((row) => changeOf("added", by, null, row));
    if (card.card.userId !== actor.userId)
      for (const [index, { row }] of rows.entries()) await tx.update(hoursEntries).set({ lastChange: changes[index] }).where(eq(hoursEntries.id, row.id));
    await tellPerson(tx, actor, cardPerson(card), changes);
    return { confirmed: cardId };
  });
export const enterNotWorked = (db: Db, actor: Actor, cardId: string) =>
  withOpenCard(db, cardId, mayEnter(actor), async (tx, card) => {
    await didNotWork(tx, actor, card);
    return { skipped: cardId };
  });

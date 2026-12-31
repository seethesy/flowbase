import { eq, inArray } from "drizzle-orm";
import { isAdminRole, type Actor } from "../../../shared/access";
import type { StaffHours, StaffHoursPerson, StaffHoursSave } from "../../../shared/compensation";
import { isSamePerson, personKey, type PayPerson } from "../../../shared/pay-rates";
import { hoursStatusSchema, type HoursChange, type HoursInput } from "../../../shared/work-hours";
import type { Db, DbLike } from "../../db/client";
import { hoursEntries, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { toWaiting } from "./event-hours";
import { assertEvent, eventChoices, pickablePositions } from "./hours";
import { actorName, approval, changeOf, deleteRow, insertRow, sameTimes, tellPerson, updateRow } from "./hours-changes";
import { assertNoOverlap, assertUnpaid, lockPerson, paidRow, personOf, rowById, rowTimes, userName, type LoadedRow } from "./hours-rows";
import { mayReadPay, mayWritePay, payBook } from "./pay-rates";
import { openPeriodPay, paidRows } from "./pay-run";
import { periodScope, periodViewOf, whilePeriodsHold } from "./pay-schedule";

// Compensation › Staff Hours: everyone's hours for a period, for people with the
// Staff Pay area.

export async function getStaffHours(db: DbLike, actor: Actor, date?: string): Promise<StaffHours> {
  mayReadPay(actor);
  const scope = await periodScope(db, date);
  if (!scope) return { view: null, from: null, people: [], positions: [], events: [] };
  const start = scope.period.start;
  const shared = { view: periodViewOf(scope), from: scope.carriedFrom };
  if (scope.payrollId) {
    const book = await payBook(db);
    const people = new Map<string, StaffHoursPerson>();
    for (const row of await paidRows(db, scope.payrollId)) {
      const person = personOf(row);
      const found = people.get(personKey(person)) ?? { key: personKey(person), ...person, status: hoursStatusSchema.enum.approved, rows: [], waiting: [] };
      found.rows.push(paidRow(book, row, start));
      people.set(found.key, found);
    }
    return { ...shared, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)), positions: pickablePositions(book), events: [] };
  }
  const { book, people } = await openPeriodPay(db, scope);
  return {
    ...shared,
    people: people.flatMap(({ key, person, rows, cards, status }) => (status === null ? [] : [{
      key, ...person, status, rows: rows.map((row) => paidRow(book, row, start)), waiting: cards.map((card) => ({ ...toWaiting(card), lines: card.lines })),
    }])),
    positions: pickablePositions(book),
    events: await eventChoices(db, actor, scope.carriedFrom, scope.period.end, true),
  };
}

// Someone's own hours are approved by somebody else, an Admin's aside.
const assertNotOwn = (actor: Actor, person: PayPerson) => {
  if (person.userId === actor.userId && !isAdminRole(actor.role)) throw new ApiError(403, "FORBIDDEN", "Someone else approves your own hours.");
};

// Several changes to one person's hours in one save. What is added or changed
// here needs no other approval, and the person gets one notice about all of it.
export async function saveStaffHours(db: Db, actor: Actor, input: StaffHoursSave) {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    const person: PayPerson = { userId: input.userId, name: input.name?.trim() ?? "" };
    if (input.userId) {
      const [found] = await tx.select({ name: userName }).from(users).where(eq(users.id, input.userId));
      if (!found) throw notFound("Person");
      person.name = found.name;
    }
    assertNotOwn(actor, person);
    await lockPerson(tx, person);
    const book = await payBook(tx, person);
    const by = await actorName(tx, actor);
    const changes: HoursChange[] = [];
    const touched: string[] = [];
    const theirs = async (id: string): Promise<LoadedRow> => {
      const row = await rowById(tx, id);
      if (!isSamePerson({ userId: row.row.userId, name: row.name }, person)) throw notFound("Hours");
      assertUnpaid(row);
      return row;
    };
    // Kept under the row's status for its owner; never on the Admin's own rows.
    const note = async (change: HoursChange, id: string) => {
      changes.push(change);
      if (person.userId !== actor.userId) await tx.update(hoursEntries).set({ lastChange: change }).where(eq(hoursEntries.id, id));
    };
    const timesOf = async (each: HoursInput, before?: LoadedRow, extra: Record<string, unknown> = {}) => {
      await assertEvent(tx, actor, each.eventId ?? null, before?.row.eventId);
      return { ...rowTimes(book, each, before?.row, extra), eventId: each.eventId ?? null };
    };

    for (const id of input.remove ?? []) {
      const before = await theirs(id);
      await deleteRow(tx, actor, before);
      changes.push(changeOf("deleted", by, before, null));
    }
    for (const { id, ...each } of input.change ?? []) {
      const before = await theirs(id);
      const values = await timesOf(each, before, { rowId: id });
      if (sameTimes(before.row, values)) continue;
      const after = await updateRow(tx, actor, before, { ...values, ...approval(book, person, { ...values, submittedAt: before.row.submittedAt }, actor) });
      touched.push(id);
      await note(changeOf("changed", by, before, after), id);
    }
    for (const [index, each] of (input.add ?? []).entries()) {
      const values = await timesOf(each, undefined, { added: index });
      const after = await insertRow(tx, actor, person, { ...values, ...approval(book, person, { ...values, submittedAt: null }, actor) });
      touched.push(after.row.id);
      await note(changeOf("added", by, null, after), after.row.id);
    }
    await assertNoOverlap(tx, person, touched);
    await tellPerson(tx, actor, person, changes);
    return { saved: changes.length };
  });
}

// Approves rows here whether or not they were sent.
export async function approveStaffHours(db: Db, actor: Actor, ids: readonly string[]) {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await whilePeriodsHold(tx);
    await tx.select({ id: hoursEntries.id }).from(hoursEntries).where(inArray(hoursEntries.id, [...ids])).orderBy(hoursEntries.id).for("update");
    const book = await payBook(tx);
    let approved = 0;
    for (const id of [...ids].sort()) {
      const row = await rowById(tx, id);
      if (row.row.status === "approved") continue;
      assertUnpaid(row);
      assertNotOwn(actor, personOf(row));
      await updateRow(tx, actor, row, approval(book, personOf(row), row.row, actor));
      approved += 1;
    }
    return { approved };
  });
}

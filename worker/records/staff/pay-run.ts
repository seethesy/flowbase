import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { personKey, salaryFor, type PayPerson } from "../../../shared/pay-rates";
import { eventPayKey, payFor, type PayExceptionRow, type PayResult, type PayRow } from "../../../shared/pay-run";
import type { PayException } from "../../../shared/staff-pay";
import { hundredthsOf, overallStatus, type ShownStatus } from "../../../shared/work-hours";
import type { DbLike } from "../../db/client";
import { hoursEntries, paychecks, users } from "../../db/schema";
import { cardInScope, openCards, type CardView } from "./event-hours";
import { colorOf, inScope, liveRow, loadRows, personOf, rateOf, rowsOf, userName, type LoadedRow } from "./hours-rows";
import { payBook, type PayBook } from "./pay-rates";
import type { PeriodScope } from "./pay-schedule";
import { exceptionForEvents, exceptionInScope, exceptionsOf, loadExceptions } from "./staff-pay";

// What a period pays, person by person. Earnings, Staff Hours and Payroll all
// read it here, so a person's page and the payroll can't differ. Callers check
// who may see whose.

export type PersonPeriod = {
  key: string;
  person: PayPerson;
  rows: LoadedRow[];
  // Events of the period they haven't confirmed.
  cards: CardView[];
  // Of their hours; null with neither hours nor an event to confirm.
  status: ShownStatus | null;
  pay: PayResult;
};

const byKey = <T>(items: readonly T[], keyOf: (item: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
};
const exceptionPerson = (exception: PayException): PayPerson => ({ userId: exception.userId, name: exception.staffFullName });

// Everyone of the directory, for the ones a salary pays without any hours.
async function directory(db: DbLike, person?: PayPerson): Promise<PayPerson[]> {
  const rows = await db.select({ userId: users.id, name: userName }).from(users)
    .where(and(isNull(users.archivedAt), ne(users.status, "revoked"), person && (person.userId ? eq(users.id, person.userId) : sql`false`)));
  return rows;
}

// The amounts per event other payrolls have paid of these events, by person.
async function eventsPaid(db: DbLike, eventIds: readonly string[]): Promise<Map<string, Set<string>>> {
  if (!eventIds.length) return new Map();
  const rows = await loadRows(db, and(inArray(hoursEntries.eventId, [...eventIds]), eq(hoursEntries.rateType, "per_event"), isNotNull(hoursEntries.payrollId)));
  return new Map([...byKey(rows, (row) => personKey(personOf(row)))].map(([key, paid]) =>
    [key, new Set(paid.map(({ row }) => eventPayKey({ eventId: row.eventId, positionId: row.positionId, position: row.position, scope: row.rateScope! })))]));
}

const toPayRow = (book: PayBook, loaded: LoadedRow): PayRow => ({
  hours: hundredthsOf(loaded.row), positionId: loaded.row.positionId, position: loaded.row.position, color: colorOf(book, loaded.row.positionId),
  eventId: loaded.row.eventId, eventTitle: loaded.eventTitle, approved: loaded.row.status === "approved", rate: rateOf(book, loaded),
});
const toExceptionRow = ({ id, eventId, eventTitle, project, date, amountCents, note }: PayException): PayExceptionRow =>
  ({ id, eventId, eventTitle, project, date, amountCents, note });

export type PeriodPay = { book: PayBook; people: PersonPeriod[]; exceptions: PayException[] };
// An open period as it stands: everyone's hours, exceptions and salary. `person`:
// only theirs. `approvedOnly`: as its payroll pays it, without what isn't
// approved.
export async function openPeriodPay(db: DbLike, scope: PeriodScope, { person, approvedOnly = false }: { person?: PayPerson; approvedOnly?: boolean } = {}): Promise<PeriodPay> {
  const book = await payBook(db, person);
  const rows = await loadRows(db, and(inScope(scope), person && rowsOf(person), approvedOnly ? eq(hoursEntries.status, "approved") : undefined), 20_000);
  const eventIds = [...new Set(rows.map(({ row }) => row.eventId).filter((id): id is string => id !== null))];
  const exceptions = await loadExceptions(db, and(exceptionInScope(scope), person && exceptionsOf(person)));
  const replaced = byKey(await loadExceptions(db, and(exceptionForEvents(eventIds), person && exceptionsOf(person))), (each) => personKey(exceptionPerson(each)));
  const paid = await eventsPaid(db, eventIds);
  const cards = approvedOnly ? [] : (await openCards(db, book.positions, person?.userId ?? undefined)).filter((card) => cardInScope(scope, card));
  const staff = await directory(db, person);

  const rowsBy = byKey(rows, (row) => personKey(personOf(row)));
  const cardsBy = byKey(cards, (card) => personKey({ userId: card.card.userId, name: card.name }));
  const exceptionsBy = byKey(exceptions, (each) => personKey(exceptionPerson(each)));
  const everyone = new Map<string, PayPerson>();
  for (const each of [...rows.map(personOf), ...cards.map(({ card, name }) => ({ userId: card.userId, name })), ...exceptions.map(exceptionPerson), ...staff])
    if (!everyone.has(personKey(each))) everyone.set(personKey(each), { userId: each.userId, name: each.name });
  const listed = new Set(staff.map(personKey));

  const people = [...everyone].flatMap(([key, each]): PersonPeriod[] => {
    const own = rowsBy.get(key) ?? [];
    const waiting = cardsBy.get(key) ?? [];
    const extra = exceptionsBy.get(key) ?? [];
    const salaryCents = listed.has(key) || own.length ? salaryFor(book.own, each, scope.period.end, own.length > 0) : null;
    if (!person && !own.length && !waiting.length && !extra.length && salaryCents === null) return [];
    return [{
      key, person: each, rows: own, cards: waiting,
      // An event nobody confirmed is hours they haven't sent.
      status: own.length || waiting.length ? overallStatus([...own.map(({ row }) => row.status), ...waiting.map(() => "not_submitted" as const)]) : null,
      pay: payFor({
        rows: own.map((row) => toPayRow(book, row)), exceptions: extra.map(toExceptionRow), salaryCents,
        replacedEvents: new Set((replaced.get(key) ?? []).map((exception) => exception.eventId!)), paidEvents: paid.get(key),
      }),
    }];
  }).sort((a, b) => a.person.name.localeCompare(b.person.name) || a.key.localeCompare(b.key));
  return { book, people, exceptions };
}

// An approved period as it was paid: the copy its payroll kept.
export async function paidPeriodPay(db: DbLike, payrollId: string, person?: PayPerson): Promise<{ key: string; person: PayPerson; pay: PayResult }[]> {
  const rows = await db.select().from(paychecks)
    .where(and(eq(paychecks.payrollId, payrollId), isNull(paychecks.archivedAt), person && (person.userId ? eq(paychecks.userId, person.userId) : sql`false`)))
    .orderBy(asc(sql`lower(${paychecks.staffName})`), asc(paychecks.id)).limit(5000);
  return rows.map((row) => {
    const each = { userId: row.userId, name: row.staffName };
    return { key: personKey(each), person: each, pay: row.detail };
  });
}
export const paidRows = (db: DbLike, payrollId: string) => loadRows(db, and(liveRow, eq(hoursEntries.payrollId, payrollId)), 20_000);

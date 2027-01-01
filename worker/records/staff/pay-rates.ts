import { and, asc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  defaultRateColor,
  resolveRate,
  SALARY_ALL_POSITIONS,
  type CompanyRate,
  type NamedPosition,
  type OwnRate,
  type PayPerson,
  type PayRates,
  type PositionPay,
  type PositionPayUpdate,
  type RateColor,
  type ResolvedRate,
  type StaffRate,
  type StaffRateInput,
  type StaffRateUpdate,
} from "../../../shared/pay-rates";
import type { PayType } from "../../../shared/staff-pay";
import { businessToday } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { listValues, positionPay, positionRates, staffRates, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";

// Pay rates (Company Settings › Setup › Compensation): the company's rate, color and
// Approves Hours of each position, and people's own rates. Only people with the
// Staff Pay area reach the functions that take an actor; each checks again, so
// no caller can leak pay. payBook is for the server's own sums and is never sent.

export const mayReadPay = (actor: Actor) => {
  if (!can(actor, "staff.pay.read")) throw forbidden();
};
export const mayWritePay = (actor: Actor) => {
  if (!can(actor, "staff.pay.write")) throw forbidden();
};
// One change to rates at a time, so two saves can't both close the same rate.
const oneAtATime = (tx: DbLike) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('flowbase.pay-rates'))`);

export type BookPosition = NamedPosition & { color: RateColor; approvesHours: boolean };
export type PayBook = { positions: BookPosition[]; company: CompanyRate[]; own: OwnRate[] };

export async function loadPositions(db: DbLike): Promise<BookPosition[]> {
  const rows = await db.select({ value: listValues, pay: positionPay }).from(listValues)
    .leftJoin(positionPay, eq(positionPay.positionId, listValues.id))
    .where(eq(listValues.listKey, "staff_position"))
    .orderBy(asc(listValues.sortOrder), asc(listValues.label));
  return rows.map(({ value, pay }) => ({
    id: value.id,
    name: value.label,
    archived: value.archivedAt !== null,
    formerNames: pay?.formerNames ?? [],
    color: pay?.color ?? defaultRateColor(value.id),
    approvesHours: pay?.approvesHours ?? false,
  }));
}

const live = isNull(staffRates.archivedAt);
const toOwnRate = (row: typeof staffRates.$inferSelect): OwnRate => ({
  id: row.id, userId: row.userId, staffName: row.staffName, positionId: row.positionId, unplaced: row.unplacedLabel !== null,
  payType: row.payType, rateCents: row.rateCents, from: row.effectiveFrom, to: row.effectiveTo,
});

// Every position and rate, past ones too, for working out what a day's hours
// pay. `person`: only their own rates, for a page about one person.
export async function payBook(db: DbLike, person?: PayPerson): Promise<PayBook> {
  const company = await db.select().from(positionRates).where(isNull(positionRates.archivedAt));
  const own = await db.select().from(staffRates).where(and(live, person && or(
    person.userId ? eq(staffRates.userId, person.userId) : sql`false`,
    and(isNull(staffRates.userId), sql`lower(btrim(${staffRates.staffName})) = ${person.name.trim().toLowerCase()}`),
  )));
  return {
    positions: await loadPositions(db),
    company: company.map((row) => ({ positionId: row.positionId, rateCents: row.rateCents, from: row.effectiveFrom, to: row.effectiveTo })),
    own: own.map(toOwnRate),
  };
}
export const rateIn = (book: PayBook, person: PayPerson, positionId: string | null, date: string): ResolvedRate | null =>
  resolveRate(book, person, positionId, date);

const openCompanyRate = async (tx: DbLike, positionId: string) => (await tx.select().from(positionRates)
  .where(and(eq(positionRates.positionId, positionId), isNull(positionRates.effectiveTo), isNull(positionRates.archivedAt))))[0];

async function positionList(db: DbLike): Promise<PositionPay[]> {
  const rates = await db.select().from(positionRates).where(and(isNull(positionRates.effectiveTo), isNull(positionRates.archivedAt)));
  const byPosition = new Map(rates.map((rate) => [rate.positionId, rate.rateCents]));
  return (await loadPositions(db)).filter((position) => !position.archived)
    .map(({ id, name, color, approvesHours }) => ({ id, name, color, approvesHours, rateCents: byPosition.get(id) ?? null }));
}

const personName = sql<string>`coalesce(nullif(btrim(${users.name}), ''), nullif(${users.email}, ''), ${staffRates.staffName})`;
async function staffRateRows(db: DbLike, where?: SQL): Promise<StaffRate[]> {
  const rows = await db.select({ rate: staffRates, name: personName, position: listValues.label }).from(staffRates)
    .leftJoin(users, eq(users.id, staffRates.userId))
    .leftJoin(listValues, eq(listValues.id, staffRates.positionId))
    .where(and(live, isNull(staffRates.effectiveTo), where))
    .orderBy(asc(sql`lower(${personName})`), asc(sql`${staffRates.positionId} is not null`), asc(listValues.sortOrder), asc(staffRates.id));
  return rows.map(({ rate, name, position }) => ({
    id: rate.id, userId: rate.userId, staffName: name, payType: rate.payType, positionId: rate.positionId, positionName: position,
    unplacedLabel: rate.unplacedLabel, rateCents: rate.rateCents, from: rate.effectiveFrom,
  }));
}

export async function getPayRates(db: DbLike, actor: Actor): Promise<PayRates> {
  mayReadPay(actor);
  return { positions: await positionList(db), staff: await staffRateRows(db) };
}
// The rates people have now, for the directory. Callers check who may read pay.
export const currentStaffRates = (db: DbLike) => staffRateRows(db);

const positionNow = async (tx: DbLike, id: string) => {
  const found = (await positionList(tx)).find((position) => position.id === id);
  if (!found) throw notFound("Position");
  return found;
};
const positionSnapshot = ({ name, rateCents, color, approvesHours }: PositionPay) => ({ position: name, rateCents, color, approvesHours });

// Sets a position's rate, color or Approves Hours. A new rate counts from today;
// the one before it stays for the days it counted.
export async function savePositionPay(db: Db, actor: Actor, id: string, input: PositionPayUpdate, today = businessToday()): Promise<PositionPay> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await oneAtATime(tx);
    const before = await positionNow(tx, id);
    const { rateCents, ...look } = input;
    if (Object.keys(look).length)
      await tx.insert(positionPay).values({ positionId: id, ...look, createdBy: actor.userId, updatedBy: actor.userId })
        .onConflictDoUpdate({ target: positionPay.positionId, set: { ...look, updatedBy: actor.userId } });
    if (rateCents !== undefined && rateCents !== before.rateCents) {
      const open = await openCompanyRate(tx, id);
      if (open && open.effectiveFrom === today)
        await tx.update(positionRates).set({ ...(rateCents === null ? { archivedAt: new Date() } : { rateCents }), updatedBy: actor.userId }).where(eq(positionRates.id, open.id));
      else {
        if (open) await tx.update(positionRates).set({ effectiveTo: today, updatedBy: actor.userId }).where(eq(positionRates.id, open.id));
        if (rateCents !== null)
          await tx.insert(positionRates).values({ positionId: id, rateCents, effectiveFrom: today, createdBy: actor.userId, updatedBy: actor.userId });
      }
    }
    const after = await positionNow(tx, id);
    await writeAudit(tx, actor, { entityType: "position_pay", entityId: id, action: "update", before: positionSnapshot(before), after: positionSnapshot(after) });
    return after;
  });
}

const rateNow = async (tx: DbLike, id: string) => {
  const [found] = await staffRateRows(tx, eq(staffRates.id, id));
  if (!found) throw notFound("Pay rate");
  return found;
};
const rateSnapshot = (rate: StaffRate) => ({
  staffName: rate.staffName, payType: rate.payType,
  position: rate.unplacedLabel !== null ? rate.unplacedLabel || "Choose a Position" : rate.positionName ?? "All Positions",
  rateCents: rate.rateCents,
});

async function assertPosition(tx: DbLike, positionId: string | null) {
  if (positionId === null) return;
  const [position] = await tx.select({ id: listValues.id }).from(listValues)
    .where(and(eq(listValues.id, positionId), eq(listValues.listKey, "staff_position"), isNull(listValues.archivedAt)));
  if (!position) throw new ApiError(400, "INVALID_REQUEST", "Choose a position that's still in the list.", { field: "positionId" });
}
// Someone has one rate for a position, and one for All Positions.
async function assertOnly(tx: DbLike, person: { userId: string | null; staffName: string }, positionId: string | null, exceptId?: string) {
  const rates = await staffRateRows(tx, and(
    isNull(staffRates.unplacedLabel),
    person.userId ? eq(staffRates.userId, person.userId) : and(isNull(staffRates.userId), sql`lower(${staffRates.staffName}) = ${person.staffName.toLowerCase()}`),
    positionId ? eq(staffRates.positionId, positionId) : isNull(staffRates.positionId),
  ));
  const taken = rates.find((rate) => rate.id !== exceptId);
  if (taken)
    throw new ApiError(409, "ALREADY_EXISTS", `${taken.staffName} already has a rate for ${taken.positionName ?? "All Positions"}. Change that one.`, { field: "positionId" });
}

export async function addStaffRate(db: Db, actor: Actor, input: StaffRateInput, today = businessToday()): Promise<StaffRate> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await oneAtATime(tx);
    const [person] = await tx.select().from(users).where(and(eq(users.id, input.userId), isNull(users.archivedAt)));
    if (!person || person.status === "revoked") throw new ApiError(400, "INVALID_REQUEST", "Choose someone in the staff directory.", { field: "userId" });
    await assertPosition(tx, input.positionId);
    await assertOnly(tx, { userId: person.id, staffName: "" }, input.positionId);
    const [row] = await tx.insert(staffRates).values({
      userId: person.id, staffName: (person.name || person.email).trim(), positionId: input.positionId, payType: input.payType, rateCents: input.rateCents,
      effectiveFrom: today, createdBy: actor.userId, updatedBy: actor.userId,
    }).returning({ id: staffRates.id });
    const after = await rateNow(tx, row.id);
    await writeAudit(tx, actor, { entityType: "staff_rate", entityId: row.id, action: "create", before: null, after: rateSnapshot(after) });
    return after;
  });
}

// Changes someone's own rate from today on. The old one stays for the days it
// counted; one set today, and one nobody had picked a position for, counted for
// no other day, so it is changed itself.
export async function updateStaffRate(db: Db, actor: Actor, id: string, input: StaffRateUpdate, today = businessToday()): Promise<StaffRate> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await oneAtATime(tx);
    const before = await rateNow(tx, id);
    const placed = input.positionId !== undefined;
    const next: { payType: PayType; positionId: string | null; unplacedLabel: string | null; rateCents: number | null } = {
      payType: input.payType ?? before.payType,
      positionId: placed ? input.positionId! : before.positionId,
      unplacedLabel: placed ? null : before.unplacedLabel,
      rateCents: input.rateCents ?? before.rateCents,
    };
    if (next.payType === "salary" && (next.positionId || next.unplacedLabel !== null))
      throw new ApiError(400, "INVALID_REQUEST", SALARY_ALL_POSITIONS, { field: placed ? "positionId" : "payType" });
    if (placed && input.positionId !== before.positionId) await assertPosition(tx, next.positionId);
    if (next.unplacedLabel === null) await assertOnly(tx, before, next.positionId, id);
    const same = next.payType === before.payType && next.positionId === before.positionId && next.unplacedLabel === before.unplacedLabel && next.rateCents === before.rateCents;
    if (same) return before;
    let changed = id;
    if (before.from === today || before.unplacedLabel !== null || before.rateCents === null)
      await tx.update(staffRates).set({ ...next, effectiveFrom: today, updatedBy: actor.userId }).where(eq(staffRates.id, id));
    else {
      const [old] = await tx.update(staffRates).set({ effectiveTo: today, updatedBy: actor.userId }).where(eq(staffRates.id, id)).returning();
      const [row] = await tx.insert(staffRates).values({
        userId: old.userId, staffName: old.staffName, ...next, effectiveFrom: today, createdBy: actor.userId, updatedBy: actor.userId,
      }).returning({ id: staffRates.id });
      changed = row.id;
    }
    const after = await rateNow(tx, changed);
    await writeAudit(tx, actor, { entityType: "staff_rate", entityId: changed, action: "update", before: rateSnapshot(before), after: rateSnapshot(after) });
    return after;
  });
}

// Takes someone's own rate away from today on; the days before keep it.
export async function removeStaffRate(db: Db, actor: Actor, id: string, today = businessToday()) {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await oneAtATime(tx);
    const before = await rateNow(tx, id);
    const counted = before.from !== today && before.unplacedLabel === null && before.rateCents !== null;
    await tx.update(staffRates).set({ ...(counted ? { effectiveTo: today } : { archivedAt: new Date() }), updatedBy: actor.userId }).where(eq(staffRates.id, id));
    const last = rateSnapshot(before);
    await writeAudit(tx, actor, { entityType: "staff_rate", entityId: id, action: "archive", before: last, after: { ...last, rateCents: null } });
    return { removed: id };
  });
}

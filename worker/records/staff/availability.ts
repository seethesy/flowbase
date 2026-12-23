import { and, asc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { adminRoles, type Actor } from "../../../shared/access";
import {
  dayState,
  DAY,
  entryHours,
  minutesOf,
  stateDuring,
  usualWeekDaysSchema,
  type AvailabilityPerson,
  type PersonAvailability,
  type Span,
  type Unavailable,
  type UnavailableInput,
  type UnavailableUpdate,
  type UsualDay,
  type UsualWeek,
} from "../../../shared/availability";
import { roleWindow, TIME_OFF_SUBJECT } from "../../../shared/schedule";
import { editsSchedule } from "../../../shared/visibility";
import { businessTimeToUtc, formatBusinessTime, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, eventShifts, eventStaffSlots, staffTimeOff, staffUsualWeeks, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { registerApprovalSubject } from "../inventory/approvals";

// Staff availability: a usual week and Unavailable entries
// (staff_time_off rows of kind "unavailable"), all day or part of the day.
// Admin and Sales Manager read and change anyone's, staff without a sign-in
// included; everyone else only their own. Everything is audited, and a change
// that makes someone unavailable during a role they hold tells Admin and Sales
// Manager.

const today = () => utcToBusinessTime(new Date()).date;

// Time off requests are gone: none is made any more and
// migration 0161 closed the waiting ones. The subject stays registered so past
// requests still open in Approvals.
registerApprovalSubject(TIME_OFF_SUBJECT, { approverRole: "admin" });

const live = and(eq(staffTimeOff.kind, "unavailable"), eq(staffTimeOff.status, "approved"), isNull(staffTimeOff.archivedAt));

async function namesOf(db: DbLike, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((each): each is string => !!each))];
  if (!wanted.length) return new Map<string, string>();
  const rows = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, wanted));
  return new Map(rows.map((row) => [row.id, row.name || row.email]));
}

type EntryRow = typeof staffTimeOff.$inferSelect;
type WeekRow = typeof staffUsualWeeks.$inferSelect;

async function toEntries(db: DbLike, rows: EntryRow[]): Promise<Unavailable[]> {
  const names = await namesOf(db, rows.flatMap((row) => [row.userId, row.createdBy, row.changedBy]));
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    userName: names.get(row.userId) ?? "",
    from: row.fromDate,
    to: row.toDate,
    startTime: row.startTime,
    endTime: row.endTime,
    note: row.note,
    enteredBy: (row.createdBy && names.get(row.createdBy)) || "",
    changedBy: row.changedBy ? (names.get(row.changedBy) ?? "") : null,
  }));
}

async function toWeeks(db: DbLike, rows: WeekRow[]): Promise<UsualWeek[]> {
  const names = await namesOf(db, rows.flatMap((row) => [row.createdBy, row.changedBy]));
  return rows.map((row) => ({
    userId: row.userId,
    days: usualWeekDaysSchema.parse(row.days),
    enteredBy: (row.createdBy && names.get(row.createdBy)) || "",
    changedBy: row.changedBy ? (names.get(row.changedBy) ?? "") : null,
  }));
}

// Everyone's (or one person's) entries touching from..to, earliest first.
export async function unavailableBetween(db: DbLike, from: string, to: string, userId?: string) {
  const rows = await db.select().from(staffTimeOff)
    .where(and(live, lte(staffTimeOff.fromDate, to), gte(staffTimeOff.toDate, from), userId ? eq(staffTimeOff.userId, userId) : undefined))
    .orderBy(asc(staffTimeOff.fromDate), asc(staffTimeOff.startTime), asc(staffTimeOff.createdAt));
  return toEntries(db, rows);
}

export async function usualWeeksOf(db: DbLike, userIds?: string[]) {
  if (userIds && !userIds.length) return [];
  const rows = await db.select().from(staffUsualWeeks)
    .where(and(isNull(staffUsualWeeks.archivedAt), userIds ? inArray(staffUsualWeeks.userId, userIds) : undefined));
  return toWeeks(db, rows);
}

const canManage = (actor: Actor, userId: string) => editsSchedule(actor) || actor.userId === userId;
function requireManage(actor: Actor, userId: string) {
  if (!canManage(actor, userId))
    throw new ApiError(403, "FORBIDDEN", "Only Admins and Sales Managers see or change someone else's availability.");
}

async function personOf(db: DbLike, userId: string): Promise<AvailabilityPerson> {
  const [row] = await db.select({ id: users.id, name: users.name, email: users.email, hasAccount: users.hasAccount })
    .from(users).where(and(eq(users.id, userId), isNull(users.archivedAt)));
  if (!row) throw notFound("Staff member");
  return { id: row.id, name: row.name || row.email, hasAccount: row.hasAccount };
}

// The Who picker: active staff, those without a sign-in included.
async function peopleList(db: DbLike): Promise<AvailabilityPerson[]> {
  const rows = await db.select({ id: users.id, name: users.name, email: users.email, hasAccount: users.hasAccount }).from(users)
    .where(and(eq(users.status, "active"), isNull(users.archivedAt)))
    .orderBy(asc(users.name));
  return rows.map((row) => ({ id: row.id, name: row.name || row.email, hasAccount: row.hasAccount }));
}

// One person's usual week and entries from today on (past ones hide after their day).
export async function getAvailability(db: DbLike, actor: Actor, userId = actor.userId): Promise<PersonAvailability> {
  requireManage(actor, userId);
  const person = await personOf(db, userId);
  const [week] = await usualWeeksOf(db, [userId]);
  return {
    person,
    week: week ?? null,
    entries: await unavailableBetween(db, today(), "9999-12-31", userId),
    people: editsSchedule(actor) ? await peopleList(db) : [],
  };
}

// ---------------------------------------------------------------------------
// A change that makes someone unavailable during a role they already
// hold tells Admin and Sales Manager in one notification, except whoever made it.

type Snapshot = { entries: Unavailable[]; weeks: UsualWeek[] };
const snapshotOf = async (tx: DbLike, userId: string): Promise<Snapshot> => ({
  entries: await unavailableBetween(tx, today(), "9999-12-31", userId),
  weeks: await usualWeeksOf(tx, [userId]),
});

const minutesAt = (instant: Date) => minutesOf(utcToBusinessTime(instant).time);
const clock = (instant: Date) => formatBusinessTime(utcToBusinessTime(instant).time).replace(":00 ", "").replace(" ", "");

async function noticeConflicts(tx: DbLike, actor: Actor, userId: string, before: Snapshot) {
  const roles = await tx.select({ slot: eventStaffSlots, shift: eventShifts, title: events.title })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(and(eq(eventStaffSlots.assigneeId, userId), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt),
      isNull(events.archivedAt), ne(events.status, "canceled"), gte(eventShifts.endsAt, businessTimeToUtc(today(), "00:00"))))
    .orderBy(asc(eventShifts.startsAt));
  if (!roles.length) return;
  const after = await snapshotOf(tx, userId);
  const blocked = (state: Snapshot, date: string, window: Span | null) =>
    stateDuring(dayState(state.entries, state.weeks, userId, date), window) !== "available";
  const lines = roles.flatMap(({ slot, shift, title }) => {
    const date = utcToBusinessTime(shift.startsAt).date;
    const start = minutesAt(shift.startsAt);
    const end = utcToBusinessTime(shift.endsAt).date === date ? minutesAt(shift.endsAt) : DAY;
    // The role's typed time, else its shift's.
    const window = roleWindow(slot.timeText) ?? [start, end > start ? end : DAY];
    if (!blocked(after, date, window) || blocked(before, date, window)) return [];
    const time = slot.timeText || `${clock(shift.startsAt)}–${clock(shift.endsAt)}`;
    return [`${formatBusinessWeekdayDate(date)}: ${title} (${slot.position}, ${time})`];
  });
  if (!lines.length) return;
  const recipients = await tx.select({ id: users.id }).from(users)
    .where(and(inArray(users.role, [...adminRoles, "sales_manager"]), eq(users.status, "active"), isNull(users.archivedAt), ne(users.id, actor.userId)));
  if (!recipients.length) return;
  const { name } = await personOf(tx, userId);
  await emitDomainEvent(tx, {
    name: "staff.unavailable_for_shift",
    entityId: userId,
    data: {
      recipientIds: recipients.map((each) => each.id),
      title: lines.length === 1 ? `${name} is unavailable for a shift` : `${name} is unavailable for ${lines.length} shifts`,
      body: lines.join("\n"),
      link: `/staff/${userId}`,
    },
  });
}

// ---------------------------------------------------------------------------
// Writes.

const weekSnapshot = (days: UsualDay[]) => Object.fromEntries(days.map((day, i) => [String(i), `${day.mode} ${day.from ?? ""}-${day.to ?? ""}`]));

export async function setUsualWeek(db: Db, actor: Actor, userId: string, days: UsualDay[]) {
  requireManage(actor, userId);
  await personOf(db, userId);
  await db.transaction(async (tx) => {
    const before = await snapshotOf(tx, userId);
    const [current] = await tx.select().from(staffUsualWeeks).where(eq(staffUsualWeeks.userId, userId)).for("update");
    const stored = days.map((day) => day.mode === "hours" ? day : { mode: day.mode, from: null, to: null });
    if (current) {
      await tx.update(staffUsualWeeks).set({ days: stored, archivedAt: null, updatedBy: actor.userId, changedBy: actor.userId, changedAt: new Date() })
        .where(eq(staffUsualWeeks.id, current.id));
      await writeAudit(tx, actor, { entityType: "staff_usual_week", entityId: current.id, action: "update",
        before: weekSnapshot(current.days), after: weekSnapshot(stored) });
    } else {
      const [row] = await tx.insert(staffUsualWeeks).values({ userId, days: stored, createdBy: actor.userId, updatedBy: actor.userId }).returning();
      await writeAudit(tx, actor, { entityType: "staff_usual_week", entityId: row.id, action: "create", before: null, after: weekSnapshot(stored) });
    }
    await noticeConflicts(tx, actor, userId, before);
  });
  return getAvailability(db, actor, userId);
}

const entrySnapshot = (row: Pick<EntryRow, "userId" | "fromDate" | "toDate" | "startTime" | "endTime" | "note">) => ({
  userId: row.userId, from: row.fromDate, to: row.toDate, hours: entryHours(row), note: row.note,
});

export async function addUnavailable(db: Db, actor: Actor, input: UnavailableInput & { note: string; startTime: string | null; endTime: string | null }) {
  const userId = input.userId ?? actor.userId;
  requireManage(actor, userId);
  await personOf(db, userId);
  const id = await db.transaction(async (tx) => {
    const before = await snapshotOf(tx, userId);
    const [row] = await tx.insert(staffTimeOff).values({
      userId, kind: "unavailable", status: "approved", fromDate: input.from, toDate: input.to,
      startTime: input.startTime, endTime: input.endTime, note: input.note,
      createdBy: actor.userId, updatedBy: actor.userId,
    }).returning();
    await writeAudit(tx, actor, { entityType: "staff_time_off", entityId: row.id, action: "create", before: null, after: entrySnapshot(row) });
    await noticeConflicts(tx, actor, userId, before);
    return row.id;
  });
  return entryOf(db, id);
}

async function entryOf(db: DbLike, id: string) {
  const [row] = await db.select().from(staffTimeOff).where(eq(staffTimeOff.id, id));
  return (await toEntries(db, [row]))[0];
}

// The entry, locked, when the actor may change it; 404 otherwise (someone
// else's entries aren't shown to Staff, so they aren't there for them either).
async function lockEntry(tx: DbLike, actor: Actor, id: string) {
  const [row] = await tx.select().from(staffTimeOff).where(and(eq(staffTimeOff.id, id), live)).for("update");
  if (!row || !canManage(actor, row.userId)) throw notFound("Unavailable entry");
  return row;
}

export async function updateUnavailable(db: Db, actor: Actor, id: string, input: UnavailableUpdate & { note: string; startTime: string | null; endTime: string | null }) {
  await db.transaction(async (tx) => {
    const current = await lockEntry(tx, actor, id);
    const before = await snapshotOf(tx, current.userId);
    const [row] = await tx.update(staffTimeOff).set({
      fromDate: input.from, toDate: input.to, startTime: input.startTime, endTime: input.endTime, note: input.note,
      updatedBy: actor.userId, changedBy: actor.userId, changedAt: new Date(),
    }).where(eq(staffTimeOff.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "staff_time_off", entityId: id, action: "update", before: entrySnapshot(current), after: entrySnapshot(row) });
    await noticeConflicts(tx, actor, current.userId, before);
  });
  return entryOf(db, id);
}

export async function removeUnavailable(db: Db, actor: Actor, id: string) {
  await db.transaction(async (tx) => {
    const row = await lockEntry(tx, actor, id);
    await tx.update(staffTimeOff).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(eq(staffTimeOff.id, id));
    await writeAudit(tx, actor, { entityType: "staff_time_off", entityId: id, action: "archive",
      before: { ...entrySnapshot(row), archivedAt: null }, after: { ...entrySnapshot(row), archivedAt: new Date().toISOString() } });
  });
}

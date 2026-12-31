import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { can } from "../../../shared/policy";
import { defaultDepartment, overlaps } from "../../../shared/event-staff";
import {
  changeLines,
  changesByPerson,
  defaultRoleTime,
  matchPerson,
  NOTICE_QUIET_MS,
  peopleToNotify,
  otherBookings,
  roleChanges,
  sameSheetRow,
  type RoleState,
  type ScheduleWeek,
  type SchedulePerson,
  type SheetBookings,
  type SheetBookingsInput,
  type SheetEvent,
  type SheetEventUpdate,
  type SheetRole,
  type SheetRoleChanges,
  type SheetRowBase,
  type EventRoleCreate,
  type SheetRoleUpdate,
  type ShiftRow,
  type StaffingSheet,
  type sheetEventCreateSchema,
  type sheetEventUpdateSchema,
} from "../../../shared/schedule";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { editsSchedule } from "../../../shared/visibility";
import { addLocalDays, businessTimeToUtc, formatBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { defaultEventStatus, listedEventStatuses, eventInputSchema, internalEventType, type EventStatus, type FlowEvent } from "../../../shared/core-records";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, eventShifts, eventStaffSlots, users, venues } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { createEvent, getEvent, lockVisibleEvent, makeInternal, updateEvent } from "../events/events";
import { findConflicts, getRoster, workedTime } from "../events/event-staff";
import { assertListLabels } from "../settings/settings";
import { unavailableBetween, usualWeeksOf } from "./availability";
import { staffSkillsByUser } from "./skills";

// Staffing › Schedule. My shifts for everyone; the staffing sheet
// and the week Grid for Admin and Sales Manager, with
// everyone's availability (./availability.ts). Roles are the
// events' roster slots (event_staff_slots), so the event's Staff section, the
// sheet, the Grid and My shifts all show the same assignments. An assignment is
// live once saved: the notice sweep tells each person later.

const startOfDay = (date: string) => businessTimeToUtc(date, "00:00");
const today = () => utcToBusinessTime(new Date()).date;
const dateOf = (instant: Date) => utcToBusinessTime(instant).date;
const clock = (instant: Date) => formatBusinessTime(utcToBusinessTime(instant).time).replace(":00 ", "").replace(" ", "");

// The sheet shows the events the Events lists show (Pending, Confirmed and
// Finished), internal ones included; a Canceled event is left out.
const LISTED: readonly EventStatus[] = listedEventStatuses;
// How far back "Show past" reaches.
const PAST_DAYS = 90;

function requireEditor(actor: Actor) {
  if (!editsSchedule(actor)) throw new ApiError(403, "FORBIDDEN", "Only Admins and Sales Managers edit the schedule.");
}

// ---------------------------------------------------------------------------
// My shifts: the signed-in person's shifts, as assigned now.

async function shiftRows(db: DbLike, where: SQL | undefined, newestFirst = false): Promise<ShiftRow[]> {
  const rows = await db
    .select({
      id: eventStaffSlots.id,
      shiftId: eventShifts.id,
      eventId: events.id,
      eventName: events.title,
      eventStatus: events.status,
      startsAt: eventShifts.startsAt,
      endsAt: eventShifts.endsAt,
      arrivesAt: events.arrivesAt,
      venue: venues.name,
      address: events.address,
      position: eventStaffSlots.position,
      assigneeId: eventStaffSlots.assigneeId,
      assigneeName: users.name,
      time: eventStaffSlots.timeText,
    })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(users, eq(users.id, eventStaffSlots.assigneeId))
    .where(and(isNull(events.archivedAt), isNull(eventShifts.archivedAt), isNull(eventStaffSlots.archivedAt), where))
    .orderBy(newestFirst ? desc(eventShifts.startsAt) : asc(eventShifts.startsAt), asc(events.title), asc(eventStaffSlots.sortOrder));
  return rows.map((row) => ({
    ...row,
    date: dateOf(row.startsAt),
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    arrivesAt: row.arrivesAt?.toISOString() ?? null,
    venue: row.venue ?? "",
    assigneeName: row.assigneeId ? (row.assigneeName ?? "") : null,
  }));
}

// From today on (by when the shift ends), or the past ones, newest first.
export function listMyShifts(db: DbLike, actor: Actor, options: { past?: boolean } = {}) {
  const dayStart = startOfDay(today());
  return shiftRows(
    db,
    and(eq(eventStaffSlots.assigneeId, actor.userId), ne(events.status, "canceled"),
      options.past ? lt(eventShifts.endsAt, dayStart) : gte(eventShifts.endsAt, dayStart)),
    options.past,
  );
}

// ---------------------------------------------------------------------------
// Roles: read, with what their person was last told.

type RoleRow = {
  slot: typeof eventStaffSlots.$inferSelect;
  shift: typeof eventShifts.$inferSelect;
  event: Pick<typeof events.$inferSelect, "id" | "title" | "status" | "archivedAt" | "updatedAt">;
};

const timeLabel = ({ slot, shift }: Pick<RoleRow, "slot" | "shift">) =>
  slot.timeText || `${clock(shift.startsAt)}–${clock(shift.endsAt)}`;

// Who holds the role now, as a notice would tell them; null when no user does
// or the role is gone (removed, its event deleted or Canceled).
export function currentState(row: RoleRow): RoleState {
  const gone = row.slot.archivedAt || row.shift.archivedAt || row.event.archivedAt || row.event.status === "canceled";
  if (gone || !row.slot.assigneeId) return null;
  return { userId: row.slot.assigneeId, detail: { date: dateOf(row.shift.startsAt), position: row.slot.position, time: timeLabel(row), eventTitle: row.event.title } };
}
const toldState = (row: RoleRow): RoleState =>
  row.slot.notifiedAssigneeId && row.slot.notifiedDetail
    ? { userId: row.slot.notifiedAssigneeId, detail: row.slot.notifiedDetail }
    : null;
const isPending = (row: RoleRow) => roleChanges(toldState(row), currentState(row)).length > 0;
// The role's last change: to the role, its shift (times) or its event (name, status).
const changedAt = (row: RoleRow) =>
  new Date(Math.max(row.slot.updatedAt.getTime(), row.shift.updatedAt.getTime(), row.event.updatedAt.getTime()));

const roleSelect = {
  slot: eventStaffSlots,
  shift: eventShifts,
  event: { id: events.id, title: events.title, status: events.status, archivedAt: events.archivedAt, updatedAt: events.updatedAt },
};

async function staffList(db: DbLike): Promise<SchedulePerson[]> {
  const rows = await db.select({ id: users.id, name: users.name, email: users.email, positions: users.positions }).from(users)
    .where(and(eq(users.status, "active"), isNull(users.archivedAt)))
    .orderBy(asc(users.name));
  // Their skill ids, for the person picker's Skill filter.
  const skills = await staffSkillsByUser(db, rows.map((row) => row.id));
  return rows.map((row) => ({ id: row.id, name: row.name || row.email, positions: row.positions,
    skills: (skills.get(row.id) ?? []).map((skill) => skill.id) }));
}

async function namesOf(db: DbLike, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids));
  return new Map(rows.map((row) => [row.id, row.name || row.email]));
}

function toRole(row: RoleRow, names: Map<string, string>, conflicts?: Awaited<ReturnType<typeof findConflicts>>): SheetRole {
  const { slot, shift } = row;
  return {
    id: slot.id,
    eventId: row.event.id,
    position: slot.position,
    assigneeId: slot.assigneeId,
    personName: slot.personName,
    name: slot.assigneeId ? (names.get(slot.assigneeId) ?? "") : slot.personName,
    time: slot.timeText,
    note: slot.note,
    date: dateOf(shift.startsAt),
    ...(conflicts && { conflicts: conflicts.get(slot.id) ?? [] }),
  };
}

// Roles the notice sweep looks at: upcoming ones that someone holds now or was
// last told about.
async function noticeCandidates(db: DbLike, forUpdate = false) {
  const query = db.select(roleSelect).from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(and(
      gte(eventShifts.endsAt, startOfDay(today())),
      or(isNotNull(eventStaffSlots.notifiedAssigneeId),
        and(isNotNull(eventStaffSlots.assigneeId), isNull(eventStaffSlots.archivedAt))),
    ));
  return forUpdate ? query.for("update", { of: eventStaffSlots }) : query;
}

// ---------------------------------------------------------------------------
// The staffing sheet.

export async function staffingSheet(db: DbLike, actor: Actor, options: { past?: boolean } = {}): Promise<StaffingSheet> {
  requireEditor(actor);
  const from = options.past ? addLocalDays(today(), -PAST_DAYS) : today();
  const rows = await db.select({ event: events }).from(events)
    .where(and(isNull(events.archivedAt), inArray(events.status, [...LISTED]), gte(events.startsAt, startOfDay(from))))
    .orderBy(asc(events.startsAt), asc(events.title));
  const eventIds = rows.map((row) => row.event.id);
  const roles = eventIds.length ? await db.select(roleSelect).from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(and(inArray(events.id, eventIds), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt)))
    .orderBy(asc(eventShifts.startsAt), asc(eventStaffSlots.sortOrder), asc(eventStaffSlots.createdAt)) : [];
  const names = await namesOf(db, [...new Set(roles.flatMap((row) => row.slot.assigneeId ? [row.slot.assigneeId] : []))]);
  // Who is already booked at the same time, warned about beside their name.
  const conflicts = await findConflicts(db, actor, [...new Map(roles.map((row) => [row.shift.id, row.shift])).values()], roles.map((row) => row.slot));
  const byEvent = new Map<string, SheetRole[]>();
  for (const row of roles) byEvent.set(row.event.id, [...(byEvent.get(row.event.id) ?? []), toRole(row, names, conflicts)]);
  const shown: SheetEvent[] = rows
    .map(({ event }) => ({
      id: event.id,
      title: event.title,
      date: dateOf(event.startsAt),
      status: event.status,
      internal: event.internal,
      phases: event.staffingPhases,
      notes: event.staffingNotes,
      roles: byEvent.get(event.id) ?? [],
    }));
  const last = shown.at(-1)?.date ?? from;
  return {
    canEdit: can(actor, "events.write"),
    staff: await staffList(db),
    events: shown,
    unavailable: await unavailableBetween(db, from, last),
    usualWeeks: await usualWeeksOf(db),
  };
}

async function sheetEvent(db: Db, actor: Actor, eventId: string): Promise<SheetEvent> {
  const sheet = await staffingSheet(db, actor, { past: true });
  const found = sheet.events.find((event) => event.id === eventId);
  if (found) return found;
  // Older than the past window or not shown: answer with the row anyway.
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw notFound("Event");
  return { id: event.id, title: event.title, date: dateOf(event.startsAt), status: event.status, internal: event.internal,
    phases: event.staffingPhases, notes: event.staffingNotes, roles: [] };
}

// + Add event: a minimal Confirmed event (a booked job, with no lead) with the
// phases, notes and roles written on its row, all saved together. Internal
// shifts are events too.
export async function addSheetEvent(db: Db, actor: Actor, input: z.output<typeof sheetEventCreateSchema>) {
  requireEditor(actor);
  const eventId = await db.transaction(async (tx) => {
    // Internal checked gives the event the Internal type, which makes it internal.
    const created = await createEvent(tx as Db, actor, eventInputSchema.parse({
      title: input.title, date: input.date, startTime: "09:00", status: defaultEventStatus,
      eventType: input.internal ? internalEventType : "",
    }));
    if (input.phases.length || input.notes) await saveSheetFields(tx as Db, actor, created.id, { phases: input.phases, notes: input.notes });
    await saveRowRoles(tx, actor, created.id, { remove: [], update: [], add: input.roles });
    return created.id;
  });
  return sheetEvent(db, actor, eventId);
}

// The event's own form input, so a title or date change goes through the
// ordinary event save (audit, planning, holds).
export function eventInputOf(event: FlowEvent) {
  return {
    title: event.title, date: event.date, startTime: event.startTime, endTime: event.endTime,
    clientId: event.client?.id ?? null, pocContactId: event.pocContactId, venueId: event.venue?.id ?? null,
    address: event.address, areas: event.areas.map((area) => area.name), eventType: event.eventType,
    serviceType: event.serviceType, foodServiceStyle: event.foodServiceStyle, guestCount: event.guestCount,
    servingsCount: event.servingsCount, assignedSalespersonId: event.assignedSalespersonId, dressCode: event.dressCode,
    timeNote: event.timeNote, arrivalTime: event.arrivalTime, paymentMethod: event.paymentMethod, status: event.status, updatedAt: event.updatedAt,
  };
}

// The sheet's own event fields (Internal, phases, Notes), saved with an audit
// entry. The event page's Staffing card saves Notes through it too. Phases and
// Notes aren't fields the page's Edit saves, so an edit already open keeps the
// version it started from.
async function saveSheetFields(db: Db, actor: Actor, eventId: string, input: Pick<SheetEventUpdate, "internal" | "phases" | "notes">) {
  const sheetFields = {
    ...(input.phases !== undefined && { staffingPhases: input.phases }),
    ...(input.notes !== undefined && { staffingNotes: input.notes }),
  };
  if (!Object.keys(sheetFields).length && input.internal === undefined) return;
  await db.transaction(async (tx) => {
    const before = await lockVisibleEvent(tx, actor, eventId);
    // The Internal check changes the event's type: checked, it becomes
    // Internal; cleared, the event has no type and is a client event again.
    const typeChange: { internal?: boolean; eventType?: string } = input.internal !== undefined && input.internal !== before.internal
      ? { internal: input.internal, eventType: input.internal ? internalEventType : "" }
      : {};
    await tx.update(events).set({ ...sheetFields, ...typeChange, updatedBy: actor.userId,
      ...(typeChange.internal === undefined && { updatedAt: sql`${events.updatedAt}` }) }).where(eq(events.id, eventId));
    // Checking it makes the event internal as the event page does: the client
    // is cleared, sales records archived (the sheet asks first) and the status
    // moves to the nearest internal one.
    const made = typeChange.internal ? await makeInternal(tx, actor, eventId) : null;
    await writeAudit(tx, actor, {
      entityType: "event", entityId: eventId, action: "update",
      before: { internal: before.internal, eventType: before.eventType,
        staffingPhases: before.staffingPhases.join("\n"), staffingNotes: before.staffingNotes,
        ...(made?.text && { salesRecordsArchived: null }) },
      after: {
        internal: typeChange.internal ?? before.internal,
        eventType: typeChange.eventType ?? before.eventType,
        staffingPhases: (input.phases ?? before.staffingPhases).join("\n"),
        staffingNotes: input.notes ?? before.staffingNotes,
        ...(made?.text && { salesRecordsArchived: made.text }),
      },
    });
  });
}

const moveDays = (instant: Date, days: number) => {
  const { date, time } = utcToBusinessTime(instant);
  return businessTimeToUtc(addLocalDays(date, days), time);
};
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

// Refuses to save over a row someone else changed since it was opened, and
// answers with the row as it is now.
async function requireSameRow(tx: Db, actor: Actor, eventId: string, base: SheetRowBase) {
  const row = await sheetEvent(tx, actor, eventId);
  if (!sameSheetRow(row, base))
    throw new ApiError(409, STALE_CODE, "Someone else changed this event since you opened it.", { row });
}

// One row's changes: all of them, or none when any is refused.
export async function updateSheetEvent(db: Db, actor: Actor, eventId: string, input: z.output<typeof sheetEventUpdateSchema>) {
  requireEditor(actor);
  await db.transaction(async (transaction) => {
    const tx = transaction as Db;
    await lockVisibleEvent(tx, actor, eventId);
    if (input.base) await requireSameRow(tx, actor, eventId, input.base);
    const current = await getEvent(tx, actor, eventId);
    if ((input.title !== undefined && input.title !== current.title) || (input.date !== undefined && input.date !== current.date)) {
      await updateEvent(tx, actor, eventId, { ...eventInputOf(current), title: input.title ?? current.title, date: input.date ?? current.date });
      // A new date moves the event's shifts by the same number of days, so its
      // roles stay on the event's day.
      if (input.date && input.date !== current.date) {
        const days = daysBetween(current.date, input.date);
        const shifts = await tx.select().from(eventShifts).where(and(eq(eventShifts.eventId, eventId), isNull(eventShifts.archivedAt)));
        for (const shift of shifts)
          await tx.update(eventShifts).set({ startsAt: moveDays(shift.startsAt, days), endsAt: moveDays(shift.endsAt, days), updatedBy: actor.userId })
            .where(eq(eventShifts.id, shift.id));
      }
    }
    await saveSheetFields(tx, actor, eventId, input);
    if (input.roles) await saveRowRoles(tx, actor, eventId, input.roles);
  });
  return sheetEvent(db, actor, eventId);
}

const slotSnapshot = (row: typeof eventStaffSlots.$inferSelect) => ({
  shiftId: row.shiftId,
  position: row.position,
  department: row.department,
  assigneeId: row.assigneeId,
  personName: row.personName,
  timeText: row.timeText,
  note: row.note,
  archivedAt: row.archivedAt?.toISOString() ?? null,
});

// An event's own hours, for one without shifts: from its start to its end, or
// four hours when it has no end.
const eventHours = (event: { startsAt: Date; endsAt: Date | null }) => ({
  startsAt: event.startsAt,
  endsAt: event.endsAt && event.endsAt > event.startsAt ? event.endsAt : new Date(event.startsAt.getTime() + 4 * 3_600_000),
});
const mainShift = <S extends { kind: string }>(shifts: S[]): S | undefined => shifts.find((shift) => shift.kind === "event_day") ?? shifts[0];

// The shift sheet roles go on: the event's event-day shift, else its first; an
// event with none gets an event-day shift from its start to its end (or four
// hours when it has no end).
async function sheetShift(tx: DbLike, actor: Actor, eventId: string) {
  const shifts = await tx.select().from(eventShifts)
    .where(and(eq(eventShifts.eventId, eventId), isNull(eventShifts.archivedAt)))
    .orderBy(asc(eventShifts.startsAt));
  const found = mainShift(shifts);
  if (found) return found;
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  const [shift] = await tx.insert(eventShifts).values({
    eventId, kind: "event_day", ...eventHours(event), createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  await writeAudit(tx, actor, { entityType: "event_shift", entityId: shift.id, action: "create", before: null,
    after: { eventId, kind: shift.kind, startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString() } });
  return shift;
}

// + Add role: an open role whose time runs from the first phase's first time to
// the last phase's last time (blank when none can be read). The event page's
// Staffing card adds it to the day it was asked on.
async function insertRole(tx: DbLike, actor: Actor, eventId: string, position: string, shiftId?: string) {
  const event = await lockVisibleEvent(tx, actor, eventId);
  await assertListLabels(tx, "staff_position", [position]);
  let shift: typeof eventShifts.$inferSelect;
  if (shiftId) {
    const [found] = await tx.select().from(eventShifts)
      .where(and(eq(eventShifts.id, shiftId), eq(eventShifts.eventId, eventId), isNull(eventShifts.archivedAt)));
    if (!found) throw notFound("Shift");
    shift = found;
  } else shift = await sheetShift(tx, actor, eventId);
  const existing = await tx.select({ sortOrder: eventStaffSlots.sortOrder }).from(eventStaffSlots).where(eq(eventStaffSlots.shiftId, shift.id));
  const [row] = await tx.insert(eventStaffSlots).values({
    shiftId: shift.id, position, department: defaultDepartment(position),
    timeText: defaultRoleTime(event.staffingPhases),
    sortOrder: Math.max(-1, ...existing.map((slot) => slot.sortOrder)) + 1,
    createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  await writeAudit(tx, actor, { entityType: "event_staff_slot", entityId: row.id, action: "create", before: null, after: slotSnapshot(row) });
  return row.id;
}

export async function addSheetRole(db: Db, actor: Actor, eventId: string, position: string) {
  requireEditor(actor);
  await db.transaction((tx) => insertRole(tx, actor, eventId, position));
  return sheetEvent(db, actor, eventId);
}

async function lockRole(tx: DbLike, roleId: string) {
  const [row] = await tx.select({ slot: eventStaffSlots, eventId: eventShifts.eventId }).from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .where(and(eq(eventStaffSlots.id, roleId), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt)))
    .for("update", { of: eventStaffSlots });
  if (!row) throw notFound("Role");
  return row;
}

// Edits a role from the sheet, the Grid or the event's Staffing card. Someone
// already booked at that time can still be assigned (the answer warns about it);
// the person hears about it from the notice sweep. `onEvent` keeps the card to its own event's roles.
async function changeRole(tx: DbLike, actor: Actor, roleId: string, input: SheetRoleUpdate, onEvent?: string) {
  const { slot: before, eventId } = await lockRole(tx, roleId);
  if (onEvent && onEvent !== eventId) throw notFound("Role");
  await lockVisibleEvent(tx, actor, eventId);
  const changes: Partial<typeof eventStaffSlots.$inferInsert> = {};
  if (input.position !== undefined && input.position !== before.position) {
    await assertListLabels(tx, "staff_position", [input.position], [before.position]);
    changes.position = input.position;
  }
  if (input.time !== undefined) changes.timeText = input.time;
  if (input.note !== undefined && input.note.trim() !== before.note) changes.note = input.note.trim();
  if (input.person !== undefined) {
    const person = matchPerson(input.person, await staffList(tx));
    changes.assigneeId = person?.id ?? null;
    changes.personName = person ? "" : input.person.trim();
  }
  if (input.assigneeId !== undefined) {
    if (input.assigneeId && !(await staffList(tx)).some((person) => person.id === input.assigneeId))
      throw new ApiError(400, "INVALID_REQUEST", "Choose an active staff member.");
    changes.assigneeId = input.assigneeId;
    // Assigning a user replaces a typed name; opening the role keeps it.
    if (input.assigneeId) changes.personName = "";
  }
  if (!Object.keys(changes).length) return eventId;
  const [after] = await tx.update(eventStaffSlots).set({ ...changes, updatedBy: actor.userId })
    .where(eq(eventStaffSlots.id, roleId)).returning();
  await writeAudit(tx, actor, { entityType: "event_staff_slot", entityId: roleId, action: "update", before: slotSnapshot(before), after: slotSnapshot(after) });
  return eventId;
}

async function archiveRole(tx: DbLike, actor: Actor, roleId: string, onEvent?: string) {
  const { slot: before, eventId } = await lockRole(tx, roleId);
  if (onEvent && onEvent !== eventId) throw notFound("Role");
  await lockVisibleEvent(tx, actor, eventId);
  const [after] = await tx.update(eventStaffSlots).set({ archivedAt: new Date(), updatedBy: actor.userId })
    .where(eq(eventStaffSlots.id, roleId)).returning();
  await writeAudit(tx, actor, { entityType: "event_staff_slot", entityId: roleId, action: "archive", before: slotSnapshot(before), after: slotSnapshot(after) });
  return eventId;
}

// The role changes of one row. A refusal names the role it is about.
async function saveRowRoles(tx: DbLike, actor: Actor, eventId: string, roles: SheetRoleChanges) {
  const about = async (roleId: string, save: () => Promise<unknown>) => {
    try {
      await save();
    } catch (cause) {
      if (cause instanceof ApiError) throw new ApiError(cause.status, cause.code, cause.message, { ...cause.extra, roleId });
      throw cause;
    }
  };
  for (const roleId of roles.remove) await about(roleId, () => archiveRole(tx, actor, roleId, eventId));
  for (const { id, ...changes } of roles.update) await about(id, () => changeRole(tx, actor, id, changes, eventId));
  for (const { id, position, ...details } of roles.add)
    await about(id, async () => changeRole(tx, actor, await insertRole(tx, actor, eventId, position), details, eventId));
}

// Who on rows being edited is already booked at that time, by role: the roles
// as they stand on the screen, against every other event's saved roles and
// against each other.
export async function draftBookings(db: DbLike, actor: Actor, { rows }: SheetBookingsInput): Promise<SheetBookings> {
  requireEditor(actor);
  const eventIds = rows.map((row) => row.id);
  if (!rows.some((row) => row.roles.length)) return {};
  const stored = new Map((await db.select().from(events).where(inArray(events.id, eventIds))).map((event) => [event.id, event]));
  const shifts = await db.select().from(eventShifts)
    .where(and(inArray(eventShifts.eventId, eventIds), isNull(eventShifts.archivedAt))).orderBy(asc(eventShifts.startsAt));
  const slots = shifts.length ? await db.select({ id: eventStaffSlots.id, shiftId: eventStaffSlots.shiftId }).from(eventStaffSlots)
    .where(inArray(eventStaffSlots.shiftId, shifts.map((shift) => shift.id))) : [];
  // Each role with the hours of its day, moved with the row's date.
  const roles = rows.flatMap((row) => {
    const event = stored.get(row.id);
    const own = shifts.filter((shift) => shift.eventId === row.id);
    const days = event ? daysBetween(dateOf(event.startsAt), row.date) : 0;
    return row.roles.map((role) => {
      const shiftId = slots.find((slot) => slot.id === role.id)?.shiftId;
      const hours = own.find((shift) => shift.id === shiftId) ?? mainShift(own)
        ?? eventHours(event ?? { startsAt: businessTimeToUtc(row.date, "09:00"), endsAt: null });
      const shift = { id: role.id, startsAt: moveDays(hours.startsAt, days), endsAt: moveDays(hours.endsAt, days) };
      return { row, role, shift, worked: workedTime(shift, role.time) };
    });
  });
  const saved = await findConflicts(db, actor, roles.map(({ shift }) => shift),
    roles.map(({ role }) => ({ id: role.id, shiftId: role.id, assigneeId: role.assigneeId, timeText: role.time })));
  return Object.fromEntries(roles.flatMap(({ row, role, worked }) => {
    const bookings = [
      // What the edited rows hold in the database no longer counts.
      ...otherBookings({ eventId: row.id, conflicts: saved.get(role.id) }).filter((booking) => !eventIds.includes(booking.eventId)),
      ...roles.filter((other) => other.row.id !== row.id && other.role.assigneeId === role.assigneeId && overlaps(other.worked, worked))
        .map((other) => ({ eventId: other.row.id, eventTitle: other.row.title, shiftKind: "event_day" as const,
          startsAt: other.worked.startsAt.toISOString(), endsAt: other.worked.endsAt.toISOString() })),
    ];
    return bookings.length ? [[role.id, bookings]] : [];
  }));
}

export async function updateRole(db: Db, actor: Actor, roleId: string, input: SheetRoleUpdate) {
  requireEditor(actor);
  const eventId = await db.transaction((tx) => changeRole(tx, actor, roleId, input));
  return sheetEvent(db, actor, eventId);
}

export async function removeRole(db: Db, actor: Actor, roleId: string) {
  requireEditor(actor);
  const eventId = await db.transaction((tx) => archiveRole(tx, actor, roleId));
  return sheetEvent(db, actor, eventId);
}

// ---------------------------------------------------------------------------
// The event page's Staffing card: the same roles and Notes as the
// sheet, edited by anyone who may change the event (the routes require
// events.write). Each answers with the event's roster.

export async function addEventRole(db: Db, actor: Actor, eventId: string, input: EventRoleCreate) {
  await db.transaction(async (tx) => {
    const roleId = await insertRole(tx, actor, eventId, input.position, input.shiftId);
    // The add row's person and note, saved with the role.
    const person = input.person?.trim() ?? "";
    const time = input.time?.trim() ?? "";
    const note = input.note?.trim() ?? "";
    if (person || time || note)
      await changeRole(tx, actor, roleId, { ...(person ? { person } : {}), ...(time ? { time } : {}), ...(note ? { note } : {}) }, eventId);
  });
  return getRoster(db, actor, eventId);
}

export async function updateEventRole(db: Db, actor: Actor, eventId: string, roleId: string, input: SheetRoleUpdate) {
  await db.transaction((tx) => changeRole(tx, actor, roleId, input, eventId));
  return getRoster(db, actor, eventId);
}

export async function removeEventRole(db: Db, actor: Actor, eventId: string, roleId: string) {
  await db.transaction((tx) => archiveRole(tx, actor, roleId, eventId));
  return getRoster(db, actor, eventId);
}

// Undo of a removed role: the same role again, with its person, time and note.
export async function restoreEventRole(db: Db, actor: Actor, eventId: string, roleId: string) {
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    const [row] = await tx.select({ slot: eventStaffSlots, dayRemoved: eventShifts.archivedAt }).from(eventStaffSlots)
      .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
      .where(and(eq(eventStaffSlots.id, roleId), eq(eventShifts.eventId, eventId)))
      .for("update", { of: eventStaffSlots });
    if (!row) throw notFound("Role");
    if (!row.slot.archivedAt) return;
    if (row.dayRemoved) throw new ApiError(409, "CONFLICT", "The role's day was removed, so the role can't be put back.");
    const [after] = await tx.update(eventStaffSlots).set({ archivedAt: null, updatedBy: actor.userId })
      .where(eq(eventStaffSlots.id, roleId)).returning();
    await writeAudit(tx, actor, { entityType: "event_staff_slot", entityId: roleId, action: "restore", before: slotSnapshot(row.slot), after: slotSnapshot(after) });
  });
  return getRoster(db, actor, eventId);
}

export async function setEventStaffingNotes(db: Db, actor: Actor, eventId: string, notes: string) {
  await saveSheetFields(db, actor, eventId, { notes });
  return getRoster(db, actor, eventId);
}

// ---------------------------------------------------------------------------
// The week Grid: Monday to Sunday.

export const weekStart = (date: string) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addLocalDays(date, -((day + 6) % 7));
};

export async function scheduleWeek(db: DbLike, actor: Actor, from?: string): Promise<ScheduleWeek> {
  requireEditor(actor);
  const start = weekStart(from ?? today());
  const days = Array.from({ length: 7 }, (_, i) => addLocalDays(start, i));
  const rows = await db.select(roleSelect).from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(and(isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt), isNull(events.archivedAt), ne(events.status, "canceled"),
      gte(eventShifts.startsAt, startOfDay(start)), lt(eventShifts.startsAt, startOfDay(addLocalDays(start, 7)))))
    .orderBy(asc(eventShifts.startsAt), asc(events.title), asc(eventStaffSlots.sortOrder));
  const names = await namesOf(db, [...new Set(rows.flatMap((row) => row.slot.assigneeId ? [row.slot.assigneeId] : []))]);
  return {
    canEdit: true,
    from: start,
    days,
    staff: await staffList(db),
    roles: rows.map((row) => ({ ...toRole(row, names), eventTitle: row.event.title })),
    unavailable: await unavailableBetween(db, start, days[6]),
    usualWeeks: await usualWeeksOf(db),
  };
}

// ---------------------------------------------------------------------------
// Schedule notices. Run by the cron every 5 minutes: each person
// whose roles changed, and have stayed unchanged for 10 minutes, gets one
// event.staff_assigned listing their new, changed and removed shifts; then what
// they were told is the roles' notified state. A change undone in the meantime
// sends nothing, and free-text people are never told.

export async function sendScheduleNotices(db: Db, now = new Date()) {
  const quiet = (rows: RoleRow[]) => peopleToNotify(
    rows.filter(isPending).map((row) => ({ told: toldState(row), current: currentState(row), changedAt: changedAt(row) })), now, NOTICE_QUIET_MS);
  // Most runs find nobody to tell: check without locks first.
  if (!quiet(await noticeCandidates(db)).size) return 0;
  return db.transaction(async (tx) => {
    const rows = (await noticeCandidates(tx, true)).filter(isPending);
    const due = quiet(rows);
    const told = rows.filter((row) => roleChanges(toldState(row), currentState(row)).some(([userId]) => due.has(userId)));
    const byPerson = changesByPerson(told.map((row) => ({ told: toldState(row), current: currentState(row) })));
    for (const [userId, changes] of byPerson)
      await emitDomainEvent(tx, {
        name: "event.staff_assigned",
        entityId: userId,
        data: { userId, grouped: true, lines: changeLines(changes) },
      });
    for (const row of told) {
      const current = currentState(row);
      // A raw update: telling someone is not a change to the role.
      await tx.execute(sql`update ${eventStaffSlots} set notified_assignee_id = ${current?.userId ?? null},
        notified_detail = ${current ? JSON.stringify(current.detail) : null}::jsonb where id = ${row.slot.id}`);
    }
    return byPerson.size;
  });
}

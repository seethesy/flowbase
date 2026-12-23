import { and, asc, eq, gt, inArray, isNull, lt, max, ne } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  overlaps,
  slotNumbers,
  staffingBreakdown,
  type EventRoster,
  type ShiftConflict,
  type SlotUpdate,
  type shiftInputSchema,
  type slotInputSchema,
} from "../../../shared/event-staff";
import { DAY } from "../../../shared/availability";
import { readTimes, roleWindow } from "../../../shared/schedule";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { editsSchedule } from "../../../shared/visibility";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, eventShifts, eventStaffSlots, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can } from "../../policy";
import { findVisibleEvent, instants, visibleEvents } from "./events";
import { assertListLabels } from "../settings/settings";
import { unavailableBetween, usualWeeksOf } from "../staff/availability";
import { groupBy, indexBy } from "../core/paging";

// The event's staff roster. Anyone who can open the event reads it;
// events.write adds shifts and slots and assigns staff. Assigning someone to a slot
// worked at the same time as another of theirs is allowed, and the roster and the
// Schedule warn about it on both slots. An assignment is live once saved; the schedule
// notice sweep tells each affected person once, 10 quiet minutes later.

type ShiftRow = typeof eventShifts.$inferSelect;
type SlotRow = typeof eventStaffSlots.$inferSelect;
type ShiftInput = z.output<typeof shiftInputSchema>;
type SlotInput = z.output<typeof slotInputSchema>;

// The removal notice ("notify removed staff") goes at once, so the removal is
// told for those slots and the schedule notice sweep doesn't repeat it.
async function removalNotified(tx: DbLike, slotIds: string[]) {
  if (slotIds.length)
    await tx.update(eventStaffSlots).set({ notifiedAssigneeId: null, notifiedDetail: null })
      .where(inArray(eventStaffSlots.id, slotIds));
}

// Slots on shifts of events that still happen (not archived, not lost).
const liveSlot = and(
  isNull(eventStaffSlots.archivedAt),
  isNull(eventShifts.archivedAt),
  isNull(events.archivedAt),
  ne(events.status, "canceled"),
);

// When a slot is worked: its own typed time on the shift's day, else the
// shift's times. A lone start time runs to the shift's end.
function workedTime(shift: Pick<ShiftRow, "startsAt" | "endsAt">, timeText: string) {
  const window = roleWindow(timeText);
  if (!window) return { startsAt: shift.startsAt, endsAt: shift.endsAt };
  const { date } = utcToBusinessTime(shift.startsAt);
  const at = (minutes: number) => minutes >= DAY
    ? businessTimeToUtc(addLocalDays(date, 1), "00:00")
    : businessTimeToUtc(date, `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
  const startsAt = at(window[0]);
  return { startsAt, endsAt: readTimes(timeText).length === 1 && shift.endsAt > startsAt ? shift.endsAt : at(window[1]) };
}
const DAY_MS = 24 * 60 * 60_000;

// For each assigned slot, the person's other slots worked at the same time.
export async function findConflicts(
  db: DbLike,
  actor: Actor,
  shifts: Pick<ShiftRow, "id" | "startsAt" | "endsAt">[],
  slots: Pick<SlotRow, "id" | "shiftId" | "assigneeId" | "timeText">[],
): Promise<Map<string, ShiftConflict[]>> {
  const assigned = slots.filter((slot) => slot.assigneeId);
  const result = new Map<string, ShiftConflict[]>();
  if (!assigned.length) return result;
  const shiftById = new Map(shifts.map((shift) => [shift.id, shift]));
  // A typed time can fall outside its shift's times, so a day more on each side.
  const from = new Date(Math.min(...shifts.map((s) => s.startsAt.getTime())) - DAY_MS);
  const to = new Date(Math.max(...shifts.map((s) => s.endsAt.getTime())) + DAY_MS);
  const others = await db
    .select({
      slotId: eventStaffSlots.id,
      assigneeId: eventStaffSlots.assigneeId,
      eventId: events.id,
      eventTitle: events.title,
      shiftKind: eventShifts.kind,
      startsAt: eventShifts.startsAt,
      endsAt: eventShifts.endsAt,
      timeText: eventStaffSlots.timeText,
    })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(
      and(
        liveSlot,
        inArray(eventStaffSlots.assigneeId, [
          ...new Set(assigned.map((slot) => slot.assigneeId!)),
        ]),
        lt(eventShifts.startsAt, to),
        gt(eventShifts.endsAt, from),
      ),
    );
  // Titles only of events the viewer can open.
  const eventIds = [...new Set(others.map((row) => row.eventId))];
  const visible = new Set(
    eventIds.length
      ? (
          await db
            .select({ id: events.id })
            .from(events)
            .where(and(inArray(events.id, eventIds), visibleEvents(actor)))
        ).map((row) => row.id)
      : [],
  );
  const othersByPerson = groupBy(others.map(({ timeText, ...row }) => ({ ...row, ...workedTime(row, timeText) })), (row) => row.assigneeId);
  for (const slot of assigned) {
    const worked = workedTime(shiftById.get(slot.shiftId)!, slot.timeText);
    const conflicts = (othersByPerson.get(slot.assigneeId) ?? [])
      .filter((row) => row.slotId !== slot.id && overlaps(row, worked))
      .map((row) => ({
        eventId: row.eventId,
        eventTitle: visible.has(row.eventId) ? row.eventTitle : null,
        shiftKind: row.shiftKind,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
      }));
    if (conflicts.length) result.set(slot.id, conflicts);
  }
  return result;
}

async function rosterOf(
  db: DbLike,
  actor: Actor,
  eventId: string,
): Promise<EventRoster> {
  const roster = (await rostersOf(db, actor, [eventId])).get(eventId)!;
  if (!editsSchedule(actor)) return roster;
  // Who can work the roster's days, for whoever may see it on the Schedule.
  const [event] = await db.select({ startsAt: events.startsAt }).from(events).where(eq(events.id, eventId));
  const days = [utcToBusinessTime(event.startsAt).date, ...roster.shifts.map((shift) => shift.date)].sort();
  return {
    ...roster,
    availability: {
      unavailable: await unavailableBetween(db, days[0], days[days.length - 1]),
      usualWeeks: await usualWeeksOf(db),
    },
  };
}

// The rosters of events the caller has already checked the actor may open, by
// event id, in a fixed number of queries.
export async function rostersOf(
  db: DbLike,
  actor: Actor,
  eventIds: string[],
): Promise<Map<string, EventRoster>> {
  if (!eventIds.length) return new Map();
  const eventRows = await db.select().from(events).where(inArray(events.id, eventIds));
  const allShifts = await db
    .select()
    .from(eventShifts)
    .where(and(inArray(eventShifts.eventId, eventIds), isNull(eventShifts.archivedAt)))
    .orderBy(asc(eventShifts.startsAt), asc(eventShifts.createdAt));
  const allSlots = allShifts.length
    ? await db
        .select()
        .from(eventStaffSlots)
        .where(
          and(
            inArray(
              eventStaffSlots.shiftId,
              allShifts.map((shift) => shift.id),
            ),
            isNull(eventStaffSlots.archivedAt),
          ),
        )
        .orderBy(asc(eventStaffSlots.sortOrder), asc(eventStaffSlots.createdAt))
    : [];
  const personIds = [
    ...new Set([
      ...allSlots.flatMap((slot) => (slot.assigneeId ? [slot.assigneeId] : [])),
      ...eventRows.flatMap((event) => [...(event.productionLeadId ? [event.productionLeadId] : []), ...event.assistantLeadIds]),
    ]),
  ];
  const people = personIds.length
    ? await db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(inArray(users.id, personIds))
    : [];
  const names = new Map(
    people.map((person) => [person.id, person.name || person.email]),
  );
  // An older lead may not be a user; the id stands in for the name.
  const person = (id: string) => ({ id, name: names.get(id) ?? id });
  const conflicts = await findConflicts(db, actor, allShifts, allSlots);
  const shiftsByEvent = groupBy(allShifts, (shift) => shift.eventId);
  const shiftById = indexBy(allShifts, (shift) => shift.id);
  const slotsByEvent = groupBy(allSlots, (slot) => shiftById.get(slot.shiftId)!.eventId);
  return new Map(eventRows.map((event) => {
    const shifts = shiftsByEvent.get(event.id) ?? [];
    const slots = slotsByEvent.get(event.id) ?? [];
    return [event.id, {
      eventId: event.id,
      productionLead: event.productionLeadId
        ? person(event.productionLeadId)
        : null,
      assistantLeads: event.assistantLeadIds.map(person),
      shifts: shifts.map((shift) => {
        const mine = slots.filter((slot) => slot.shiftId === shift.id);
        const numbers = slotNumbers(mine);
        const start = utcToBusinessTime(shift.startsAt);
        return {
          id: shift.id,
          kind: shift.kind,
          date: start.date,
          startTime: start.time,
          endTime: utcToBusinessTime(shift.endsAt).time,
          startsAt: shift.startsAt.toISOString(),
          endsAt: shift.endsAt.toISOString(),
          activities: shift.activities,
          slots: mine.map((slot) => ({
            id: slot.id,
            shiftId: slot.shiftId,
            position: slot.position,
            number: numbers.get(slot.id) ?? null,
            department: slot.department,
            assignee: slot.assigneeId ? person(slot.assigneeId) : null,
            personName: slot.personName,
            time: slot.timeText,
            note: slot.note,
            conflicts: conflicts.get(slot.id) ?? [],
          })),
        };
      }),
      breakdown: staffingBreakdown(slots),
      openSlots: slots.filter((slot) => !slot.assigneeId).length,
      notes: event.staffingNotes,
      eventUpdatedAt: event.updatedAt.toISOString(),
      availability: null,
      canEdit: can(actor, "events.write"),
      canNameLeads: can(actor, "events.production_leads"),
    }];
  }));
}

export async function getRoster(db: Db, actor: Actor, eventId: string) {
  await findVisibleEvent(db, actor, eventId);
  return rosterOf(db, actor, eventId);
}

function shiftValues(input: ShiftInput) {
  if (input.endTime === input.startTime)
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      "A shift must end after it starts.",
    );
  const { startsAt, endsAt } = instants(input);
  return {
    kind: input.kind,
    startsAt,
    endsAt: endsAt!,
    activities: input.activities,
  };
}

const shiftSnapshot = (row: ShiftRow) => ({
  eventId: row.eventId,
  kind: row.kind,
  startsAt: row.startsAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
  activities: row.activities,
  archivedAt: row.archivedAt?.toISOString() ?? null,
});
const slotSnapshot = (row: SlotRow) => ({
  shiftId: row.shiftId,
  position: row.position,
  department: row.department,
  assigneeId: row.assigneeId,
  archivedAt: row.archivedAt?.toISOString() ?? null,
});

async function findShift(tx: DbLike, eventId: string, shiftId: string) {
  const [row] = await tx
    .select()
    .from(eventShifts)
    .where(
      and(
        eq(eventShifts.id, shiftId),
        eq(eventShifts.eventId, eventId),
        isNull(eventShifts.archivedAt),
      ),
    );
  if (!row) throw notFound("Shift");
  return row;
}

async function findSlot(tx: DbLike, eventId: string, slotId: string) {
  const [row] = await tx
    .select({ slot: eventStaffSlots })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .where(
      and(
        eq(eventStaffSlots.id, slotId),
        eq(eventShifts.eventId, eventId),
        isNull(eventStaffSlots.archivedAt),
        isNull(eventShifts.archivedAt),
      ),
    )
    .for("update", { of: eventStaffSlots });
  if (!row) throw notFound("Staffing slot");
  return row.slot;
}

export async function createShift(
  db: Db,
  actor: Actor,
  eventId: string,
  input: ShiftInput,
) {
  await findVisibleEvent(db, actor, eventId);
  const values = shiftValues(input);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(eventShifts)
      .values({
        ...values,
        eventId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "event_shift",
      entityId: row.id,
      action: "create",
      before: null,
      after: shiftSnapshot(row),
    });
  });
  return rosterOf(db, actor, eventId);
}

export async function updateShift(
  db: Db,
  actor: Actor,
  eventId: string,
  shiftId: string,
  input: ShiftInput,
) {
  await findVisibleEvent(db, actor, eventId);
  const values = shiftValues(input);
  await db.transaction(async (tx) => {
    const before = await findShift(tx, eventId, shiftId);
    const [after] = await tx
      .update(eventShifts)
      .set({ ...values, updatedBy: actor.userId })
      .where(eq(eventShifts.id, shiftId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "event_shift",
      entityId: shiftId,
      action: "update",
      before: shiftSnapshot(before),
      after: shiftSnapshot(after),
    });
  });
  return rosterOf(db, actor, eventId);
}

// Removes the shift and its slots from the roster.
export async function archiveShift(
  db: Db,
  actor: Actor,
  eventId: string,
  shiftId: string,
  notifyRemovedStaff = false,
) {
  await findVisibleEvent(db, actor, eventId);
  if (notifyRemovedStaff && !can(actor, "events.production_leads"))
    throw new ApiError(403, "FORBIDDEN", "Only an Admin or Sales Manager can notify removed staff.");
  await db.transaction(async (tx) => {
    const before = await findShift(tx, eventId, shiftId);
    const assigned = notifyRemovedStaff
      ? await tx.select().from(eventStaffSlots).where(and(
          eq(eventStaffSlots.shiftId, shiftId), isNull(eventStaffSlots.archivedAt),
        ))
      : [];
    const archivedAt = new Date();
    const [after] = await tx
      .update(eventShifts)
      .set({ archivedAt, updatedBy: actor.userId })
      .where(eq(eventShifts.id, shiftId))
      .returning();
    await tx
      .update(eventStaffSlots)
      .set({ archivedAt, updatedBy: actor.userId })
      .where(
        and(
          eq(eventStaffSlots.shiftId, shiftId),
          isNull(eventStaffSlots.archivedAt),
        ),
      );
    await writeAudit(tx, actor, {
      entityType: "event_shift",
      entityId: shiftId,
      action: "archive",
      before: shiftSnapshot(before),
      after: shiftSnapshot(after),
    });
    await removalNotified(tx, assigned.filter((slot) => slot.assigneeId).map((slot) => slot.id));
    for (const slot of assigned)
      if (slot.assigneeId)
        await emitDomainEvent(tx, {
          name: "event.staff_unassigned",
          entityId: eventId,
          data: { slotId: slot.id, shiftId, position: slot.position,
            userId: null, previousUserId: slot.assigneeId, notifyRemovedStaff: true },
        });
  });
  return rosterOf(db, actor, eventId);
}

// Adds open slots of one position to a shift. Positions come from the
// staff_position list in business settings, so roles are configurable.
export async function addSlots(
  db: Db,
  actor: Actor,
  eventId: string,
  input: SlotInput,
) {
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await findShift(tx, eventId, input.shiftId);
    await assertListLabels(tx, "staff_position", [input.position]);
    const [{ last }] = await tx
      .select({ last: max(eventStaffSlots.sortOrder) })
      .from(eventStaffSlots)
      .where(eq(eventStaffSlots.shiftId, input.shiftId));
    const rows = await tx
      .insert(eventStaffSlots)
      .values(
        Array.from({ length: input.count }, (_, i) => ({
          shiftId: input.shiftId,
          position: input.position,
          department: input.department,
          sortOrder: (last ?? -1) + 1 + i,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })),
      )
      .returning();
    for (const row of rows)
      await writeAudit(tx, actor, {
        entityType: "event_staff_slot",
        entityId: row.id,
        action: "create",
        before: null,
        after: slotSnapshot(row),
      });
  });
  return rosterOf(db, actor, eventId);
}

// Changes a slot's position or department, or assigns it (null opens it again).
export async function updateSlot(
  db: Db,
  actor: Actor,
  eventId: string,
  slotId: string,
  input: SlotUpdate,
) {
  await findVisibleEvent(db, actor, eventId);
  if (input.notifyRemovedStaff && !can(actor, "events.production_leads"))
    throw new ApiError(403, "FORBIDDEN", "Only an Admin or Sales Manager can notify removed staff.");
  await db.transaction(async (tx) => {
    const before = await findSlot(tx, eventId, slotId);
    if (input.position)
      await assertListLabels(tx, "staff_position", [input.position], [
        before.position,
      ]);
    if (input.assigneeId && input.assigneeId !== before.assigneeId) {
      const [assignee] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, input.assigneeId),
            eq(users.status, "active"),
            isNull(users.archivedAt),
          ),
        );
      if (!assignee)
        throw new ApiError(
          400,
          "INVALID_REQUEST",
          "Choose an active staff member.",
        );
    }
    const { notifyRemovedStaff, ...changes } = input;
    const [after] = await tx
      .update(eventStaffSlots)
      .set({ ...changes, updatedBy: actor.userId })
      .where(eq(eventStaffSlots.id, slotId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "event_staff_slot",
      entityId: slotId,
      action: "update",
      before: slotSnapshot(before),
      after: slotSnapshot(after),
    });
    if (after.assigneeId !== before.assigneeId) {
      const data = {
        slotId,
        shiftId: after.shiftId,
        position: after.position,
        userId: after.assigneeId,
        previousUserId: before.assigneeId,
        notifyRemovedStaff: notifyRemovedStaff === true,
      };
      // The schedule notice sweep tells the person later; only the
      // explicit removal notice goes at once.
      if (before.assigneeId && notifyRemovedStaff) {
        await emitDomainEvent(tx, {
          name: "event.staff_unassigned",
          entityId: eventId,
          data,
        });
        await removalNotified(tx, [slotId]);
      }
    }
  });
  return rosterOf(db, actor, eventId);
}

export async function archiveSlot(
  db: Db,
  actor: Actor,
  eventId: string,
  slotId: string,
  notifyRemovedStaff = false,
) {
  await findVisibleEvent(db, actor, eventId);
  if (notifyRemovedStaff && !can(actor, "events.production_leads"))
    throw new ApiError(403, "FORBIDDEN", "Only an Admin or Sales Manager can notify removed staff.");
  await db.transaction(async (tx) => {
    const before = await findSlot(tx, eventId, slotId);
    const [after] = await tx
      .update(eventStaffSlots)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(eq(eventStaffSlots.id, slotId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "event_staff_slot",
      entityId: slotId,
      action: "archive",
      before: slotSnapshot(before),
      after: slotSnapshot(after),
    });
    if (before.assigneeId && notifyRemovedStaff) {
      await emitDomainEvent(tx, {
        name: "event.staff_unassigned",
        entityId: eventId,
        data: {
          slotId,
          shiftId: before.shiftId,
          position: before.position,
          userId: null,
          previousUserId: before.assigneeId,
          notifyRemovedStaff: true,
        },
      });
      await removalNotified(tx, [slotId]);
    }
  });
  return rosterOf(db, actor, eventId);
}

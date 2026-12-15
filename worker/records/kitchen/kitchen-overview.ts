import { and, asc, count, eq, gte, inArray, isNull, lt, max } from "drizzle-orm";
import { roleKeysBasedOn, type Actor } from "../../../shared/access";
import { calendarEventStatuses } from "../../../shared/calendar";
import type { KitchenDisplay } from "../../../shared/kitchen-menu";
import {
  KITCHEN_OVERVIEW_DAYS,
  kitchenDrinks,
  kitchenRoles,
  type KitchenEventMenu,
  type KitchenEventMenus,
  type KitchenLineInput,
  type KitchenOverview,
  type KitchenOverviewRow,
} from "../../../shared/kitchen-overview";
import { mayEditKitchenMenu } from "../../../shared/policy";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, kitchenMenuLineAssignees, kitchenMenuLines, kitchenMenus, recipes, users, venues } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { salespeopleOf, type SalespersonRef } from "../sales/salespeople";

// The Sales manager column names every salesperson of the event.
const salesManagerText = (people: SalespersonRef[] | undefined) =>
  people?.length ? people.map((person) => person.name).join(", ") : null;
import { eventDrinksFor } from "../events/drinks";
import { findVisibleEvent, visibleEvents } from "../events/events";

// Kitchen › Overview: one row per event the viewer may open
// that starts today through the next 14 days (New York time) at Negotiation or
// later, never Lost. Sorted by date, food ready time, event.

// Active Kitchen Lead and Kitchen Staff users, custom roles based on them too
const kitchenStaff = () =>
  and(
    eq(users.status, "active"),
    eq(users.hasAccount, true),
    isNull(users.archivedAt),
    inArray(users.role, roleKeysBasedOn(kitchenRoles)),
  );

export async function getKitchenOverview(db: DbLike, actor: Actor, now = new Date()): Promise<KitchenOverview> {
  const today = utcToBusinessTime(now).date;
  const from = businessTimeToUtc(today, "00:00");
  const until = businessTimeToUtc(addLocalDays(today, KITCHEN_OVERVIEW_DAYS + 1), "00:00");
  const found = await db
    .select({
      eventId: events.id,
      eventTitle: events.title,
      startsAt: events.startsAt,
      leavesKitchenAt: kitchenMenus.leavesKitchenAt,
    })
    .from(events)
    .leftJoin(kitchenMenus, and(eq(kitchenMenus.eventId, events.id), isNull(kitchenMenus.archivedAt)))
    .where(
      and(
        isNull(events.archivedAt),
        inArray(events.status, [...calendarEventStatuses]),
        gte(events.startsAt, from),
        lt(events.startsAt, until),
        visibleEvents(actor),
      ),
    );
  // Every salesperson of the event, in order.
  const salespeople = await salespeopleOf(db, found.map((row) => row.eventId));
  const rows: KitchenOverviewRow[] = found.map((row) => ({
    eventId: row.eventId,
    eventTitle: row.eventTitle,
    date: utcToBusinessTime(row.startsAt).date,
    foodReadyTime: utcToBusinessTime(row.leavesKitchenAt ?? row.startsAt).time,
    salesManager: salesManagerText(salespeople.get(row.eventId)),
    salespeople: salespeople.get(row.eventId) ?? [],
  }));
  // Date, then food ready time, then event.
  rows.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.foodReadyTime.localeCompare(b.foodReadyTime) ||
      a.eventTitle.localeCompare(b.eventTitle) ||
      a.eventId.localeCompare(b.eventId),
  );
  return { today, rows };
}

// Kitchen › Menus' Event menus: every event the viewer may open from
// today on (New York time) at Negotiation or later, never Lost, whose kitchen
// menu has a dish. Sorted by date, then event.
export async function getKitchenEventMenus(db: DbLike, actor: Actor, now = new Date()): Promise<KitchenEventMenus> {
  const from = businessTimeToUtc(utcToBusinessTime(now).date, "00:00");
  const found = await db
    .select({
      eventId: events.id,
      eventTitle: events.title,
      startsAt: events.startsAt,
      menuUpdatedAt: kitchenMenus.updatedAt,
      linesUpdatedAt: max(kitchenMenuLines.updatedAt),
      dishes: count(kitchenMenuLines.id),
    })
    .from(events)
    .innerJoin(kitchenMenus, and(eq(kitchenMenus.eventId, events.id), isNull(kitchenMenus.archivedAt)))
    .innerJoin(kitchenMenuLines, and(eq(kitchenMenuLines.menuId, kitchenMenus.id), isNull(kitchenMenuLines.archivedAt)))
    .where(
      and(
        isNull(events.archivedAt),
        inArray(events.status, [...calendarEventStatuses]),
        gte(events.startsAt, from),
        visibleEvents(actor),
      ),
    )
    .groupBy(events.id, kitchenMenus.id);
  found.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.eventTitle.localeCompare(b.eventTitle) || a.eventId.localeCompare(b.eventId));
  return {
    rows: found.map((row) => {
      const lines = row.linesUpdatedAt ? new Date(row.linesUpdatedAt) : null;
      return {
        eventId: row.eventId,
        eventTitle: row.eventTitle,
        date: utcToBusinessTime(row.startsAt).date,
        dishes: Number(row.dishes),
        updatedAt: (lines && lines > row.menuUpdatedAt ? lines : row.menuUpdatedAt).toISOString(),
      };
    }),
  };
}

// The kitchen menu page of one event: its glance facts, the guests'
// allergies and dietary restrictions, its dishes and its non-alcoholic drinks.
// Anyone who may open the event reads it.
export async function getKitchenEventMenu(db: DbLike, actor: Actor, eventId: string): Promise<KitchenEventMenu> {
  const event = await findVisibleEvent(db, actor, eventId);
  const [[menu], [venue], salespeople] = await Promise.all([
    db.select().from(kitchenMenus).where(and(eq(kitchenMenus.eventId, eventId), isNull(kitchenMenus.archivedAt))),
    event.venueId ? db.select({ name: venues.name }).from(venues).where(eq(venues.id, event.venueId)) : Promise.resolve([]),
    salespeopleOf(db, [eventId]),
  ]);
  const salesperson = { name: salesManagerText(salespeople.get(eventId)) };
  const lines = menu
    ? await db
        .select({ line: kitchenMenuLines, recipe: recipes })
        .from(kitchenMenuLines)
        .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
        .where(and(eq(kitchenMenuLines.menuId, menu.id), isNull(kitchenMenuLines.archivedAt)))
        .orderBy(asc(kitchenMenuLines.course), asc(kitchenMenuLines.createdAt), asc(kitchenMenuLines.id))
    : [];
  const drinks = await eventDrinksFor(db, event);
  return {
    eventId,
    title: event.title,
    date: utcToBusinessTime(event.startsAt).date,
    venue: (venue as { name: string } | undefined)?.name ?? null,
    foodReadyTime: utcToBusinessTime(menu?.leavesKitchenAt ?? event.startsAt).time,
    servings: event.servingsCount ?? event.guestCount ?? null,
    salesManager: salesperson.name,
    // The event's notes block, where the guest allergies now live.
    eventNotes: event.eventNotes ?? null,
    dishes: lines.map(({ line, recipe }) => ({
      id: line.id,
      recipeId: recipe.id,
      name: recipe.name,
      category: recipe.category,
      display: line.display as KitchenDisplay,
      allergens: recipe.allergens,
      dietaryTags: recipe.dietaryTags,
      notes: line.notes,
    })),
    drinks: kitchenDrinks(drinks.packages),
  };
}

// Each line's assignees, in the order they were added.
async function assigneesOf(db: DbLike, lineIds: string[]) {
  const result = new Map<string, string[]>();
  if (!lineIds.length) return result;
  const rows = await db
    .select({ lineId: kitchenMenuLineAssignees.lineId, userId: kitchenMenuLineAssignees.userId })
    .from(kitchenMenuLineAssignees)
    .where(and(inArray(kitchenMenuLineAssignees.lineId, lineIds), isNull(kitchenMenuLineAssignees.archivedAt)))
    .orderBy(asc(kitchenMenuLineAssignees.createdAt), asc(kitchenMenuLineAssignees.userId));
  for (const row of rows) result.set(row.lineId, [...(result.get(row.lineId) ?? []), row.userId]);
  return result;
}

// Changes a menu line's Who, Progress or Notes from Kitchen › Overview;
// anyone who may edit the kitchen menu can. Only kitchen staff can be
// added to Who (someone already on it may stay). Audit-logged.
export async function updateKitchenLine(db: Db, actor: Actor, lineId: string, input: KitchenLineInput) {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  return db.transaction(async (tx) => {
    const [line] = await tx
      .select({ line: kitchenMenuLines, name: recipes.name })
      .from(kitchenMenuLines)
      .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
      .innerJoin(events, eq(events.id, kitchenMenus.eventId))
      .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
      .where(and(eq(kitchenMenuLines.id, lineId), isNull(kitchenMenuLines.archivedAt), visibleEvents(actor)))
      .for("update", { of: kitchenMenuLines });
    if (!line) throw notFound("Menu line");
    const before = (await assigneesOf(tx, [lineId])).get(lineId) ?? [];
    let after = before;
    if (input.assigneeIds) {
      const wanted = [...new Set(input.assigneeIds)];
      const added = wanted.filter((id) => !before.includes(id));
      if (added.length) {
        const found = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, added), kitchenStaff()));
        if (found.length !== added.length)
          throw new ApiError(400, "INVALID_REQUEST", "Choose people on the kitchen staff.");
      }
      const removed = before.filter((id) => !wanted.includes(id));
      if (removed.length)
        await tx
          .delete(kitchenMenuLineAssignees)
          .where(and(eq(kitchenMenuLineAssignees.lineId, lineId), inArray(kitchenMenuLineAssignees.userId, removed)));
      if (added.length)
        await tx
          .insert(kitchenMenuLineAssignees)
          .values(added.map((userId) => ({ lineId, userId, createdBy: actor.userId, updatedBy: actor.userId })))
          .onConflictDoNothing();
      after = [...before.filter((id) => wanted.includes(id)), ...added];
    }
    const progress = input.progress ?? line.line.progress;
    const notes = input.notes !== undefined ? input.notes.trim() : line.line.notes;
    if (progress !== line.line.progress || notes !== line.line.notes)
      await tx
        .update(kitchenMenuLines)
        .set({ progress, notes, updatedBy: actor.userId })
        .where(eq(kitchenMenuLines.id, lineId));
    await writeAudit(tx, actor, {
      entityType: "kitchen_menu_line",
      entityId: lineId,
      action: "update",
      before: { name: line.name, assigneeIds: before, progress: line.line.progress, notes: line.line.notes },
      after: { name: line.name, assigneeIds: after, progress, notes },
    });
    return { lineId, assigneeIds: after, progress, notes };
  });
}

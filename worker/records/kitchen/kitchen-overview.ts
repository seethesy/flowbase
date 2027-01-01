import { and, asc, count, eq, gte, ilike, inArray, isNull, lt, max, notIlike } from "drizzle-orm";
import { roleKeysBasedOn, type Actor } from "../../../shared/access";
import { calendarEventStatuses } from "../../../shared/calendar";
import { kitchenBeoChangesSchema, noKitchenChanges, type KitchenBeoChanges, type KitchenBeoEdits } from "../../../shared/kitchen-beo-changes";
import type { KitchenDisplay } from "../../../shared/kitchen-menu";
import {
  KITCHEN_OVERVIEW_DAYS,
  kitchenDrinks,
  kitchenRoles,
  type KitchenDrinkLine,
  type KitchenEventMenu,
  type KitchenEventMenus,
  type KitchenLineInput,
  type KitchenOverview,
  type KitchenOverviewRow,
} from "../../../shared/kitchen-overview";
import { hasContent } from "../../../shared/beo-document";
import { linePieces } from "../../../shared/pieces";
import { mayEditKitchenMenu } from "../../../shared/policy";
import { beoLineKey, drinkLineKeys } from "../../../shared/structured-beo";
import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import { among } from "../../db/among";
import type { Db, DbLike } from "../../db/client";
import { beos, events, eventShifts, eventStaffSlots, kitchenBeoEdits, kitchenMenuLineAssignees, kitchenMenuLines, kitchenMenus, recipes, users, venues } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { salespeopleOf, type SalespersonRef } from "../sales/salespeople";

// The Sales manager column names every salesperson of the event.
const salesManagerText = (people: SalespersonRef[] | undefined) =>
  people?.length ? people.map((person) => person.name).join(", ") : null;
import { eventDrinksFor } from "../events/drinks";
import { removedTabsOf, tabKept } from "../events/event-tabs";
import { findVisibleEvent, guestRestrictionsOf, visibleEvents } from "../events/events";
import { eventNotesSummary, eventNotesText } from "../notes/record-notes";

// Kitchen › Overview: one row per event the viewer may open that is Pending,
// that is Confirmed or Finished and starts today through the next 14 days (New
// York time). Sorted by date, food ready time, event.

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
    .leftJoin(kitchenMenus, and(eq(kitchenMenus.eventId, events.id), isNull(kitchenMenus.archivedAt), tabKept(kitchenMenus.eventId, "food")))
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
    .innerJoin(kitchenMenus, and(eq(kitchenMenus.eventId, events.id), isNull(kitchenMenus.archivedAt), tabKept(kitchenMenus.eventId, "food")))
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

// The notes the kitchen sheet shows under its dishes, drinks and
// groups: the notes on the BEO's own lines when a proposal gave it its menu
// (only its notes, so a role that can't read BEOs sees nothing else of it), else
// each recipe's BEO note.
type SheetNotes = {
  dish: (recipeId: string) => string;
  drink: (packageId: string, line: KitchenDrinkLine) => string;
  groups: KitchenEventMenu["kitchenNotes"];
};
async function sheetNotes(db: DbLike, eventId: string, recipeIds: string[]): Promise<SheetNotes> {
  const [beo] = await db.select({ document: beos.document }).from(beos).where(and(eq(beos.eventId, eventId), isNull(beos.archivedAt)));
  const parsed = beo?.document ? structuredDocumentSchema.safeParse(beo.document) : null;
  const doc: StructuredDocument | null = parsed?.success && parsed.data.beo ? parsed.data : null;
  if (!doc?.beo || (doc.beo.fromEvent && !doc.beo.builtFrom)) {
    const ids = [...new Set(recipeIds)];
    const rows = ids.length ? await db.select({ id: recipes.id, beoNote: recipes.beoNote }).from(recipes).where(inArray(recipes.id, ids)) : [];
    const byRecipe = new Map(rows.map((row) => [row.id, row.beoNote.trim()]));
    return {
      dish: (recipeId) => byRecipe.get(recipeId) ?? "",
      drink: (_packageId, line) => (line.kind === "menu" ? byRecipe.get(line.recipeId) ?? "" : ""),
      groups: [],
    };
  }
  const { lineNotes, kitchenNotes } = doc.beo;
  const note = (key: string | undefined) => (key ? lineNotes[key]?.trim() ?? "" : "");
  const groupOrder = [...new Set(doc.catering.menuItems.map((item) => item.group))];
  const rank = (group: string) => (groupOrder.includes(group) ? groupOrder.indexOf(group) : groupOrder.length);
  return {
    dish: (recipeId) => doc.catering.menuItems.filter((item) => item.recipeId === recipeId).map((item) => note(beoLineKey.menu(item))).find(Boolean) ?? "",
    drink: (packageId, line) => {
      const pack = doc.drinks.find((one) => one.packageId === packageId || one.id === `drinks-${packageId}`);
      if (!pack) return "";
      const keys = drinkLineKeys(pack);
      const at = pack.lineRefs.findIndex((ref, index) =>
        line.kind === "bar" ? ref === `bar:${line.itemId}` : line.kind === "menu" ? ref === `menu:${line.recipeId}` : ref.startsWith("custom:") && pack.lines[index] === line.name);
      return at < 0 ? "" : note(keys[at]);
    },
    groups: Object.entries(kitchenNotes)
      .filter(([, text]) => hasContent(text))
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([group, text]) => ({
        group,
        note: text.trim(),
        recipeIds: doc.catering.menuItems.filter((item) => item.group === group && item.recipeId).map((item) => item.recipeId as string),
      })),
  };
}

// Who cooks at the event: the people on its Chef positions ("Chef on site"), not
// a sous chef, by name.
async function chefsOf(db: DbLike, eventId: string): Promise<string | null> {
  const slots = await db
    .select({ typed: eventStaffSlots.personName, name: users.name, email: users.email })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .leftJoin(users, eq(users.id, eventStaffSlots.assigneeId))
    .where(and(
      eq(eventShifts.eventId, eventId), isNull(eventShifts.archivedAt), isNull(eventStaffSlots.archivedAt),
      ilike(eventStaffSlots.position, "%chef%"), notIlike(eventStaffSlots.position, "%sous%"),
    ))
    .orderBy(asc(eventShifts.startsAt), asc(eventStaffSlots.sortOrder), asc(eventStaffSlots.createdAt));
  return [...new Set(slots.map((slot) => slot.name || slot.email || slot.typed.trim()).filter(Boolean))].join(", ") || null;
}

// A dish of the recipe book put on the Kitchen BEO by hand has the recipe's tags as
// they are now; once the recipe is gone it keeps the last ones.
export async function withRecipeTags(db: DbLike, changes: KitchenBeoChanges): Promise<KitchenBeoChanges> {
  const ids = [...new Set(changes.added.flatMap((dish) => dish.recipeId ?? []))];
  if (!ids.length) return changes;
  const rows = await db.select({ id: recipes.id, allergens: recipes.allergens, dietaryTags: recipes.dietaryTags }).from(recipes).where(among(recipes.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { ...changes, added: changes.added.map((dish) => {
    const recipe = byId.get(dish.recipeId ?? "");
    return recipe ? { ...dish, allergens: recipe.allergens, dietaryTags: recipe.dietaryTags } : dish;
  }) };
}

// What the kitchen changed on an event's Kitchen BEO by hand, with its version.
async function kitchenEditsOf(db: DbLike, eventId: string): Promise<KitchenBeoEdits> {
  const [row] = await db.select({ changes: kitchenBeoEdits.changes, updatedAt: kitchenBeoEdits.updatedAt }).from(kitchenBeoEdits).where(eq(kitchenBeoEdits.eventId, eventId));
  if (!row) return { changes: noKitchenChanges, updatedAt: null };
  return { changes: await withRecipeTags(db, kitchenBeoChangesSchema.parse(row.changes)), updatedAt: row.updatedAt.toISOString() };
}

// The Kitchen BEO of one event: its facts, the guests' allergies and dietary
// restrictions, its dishes, its non-alcoholic drinks and its notes, all as the event
// has them, and beside them what the kitchen changed by hand. Anyone who may open
// the event reads it.
export async function getKitchenEventMenu(db: DbLike, actor: Actor, eventId: string): Promise<KitchenEventMenu> {
  const event = await findVisibleEvent(db, actor, eventId);
  const [[menu], [venue], salespeople, eventNotes, removed, notesSummary, restrictions, [lead], chef, edits] = await Promise.all([
    db.select().from(kitchenMenus).where(and(eq(kitchenMenus.eventId, eventId), isNull(kitchenMenus.archivedAt), tabKept(kitchenMenus.eventId, "food"))),
    event.venueId ? db.select({ name: venues.name, address: venues.address }).from(venues).where(eq(venues.id, event.venueId)) : Promise.resolve([]),
    salespeopleOf(db, [eventId]),
    eventNotesText(db, [eventId]),
    removedTabsOf(db, eventId),
    eventNotesSummary(db, eventId),
    guestRestrictionsOf(db, event),
    event.productionLeadId ? db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, event.productionLeadId)) : Promise.resolve([]),
    chefsOf(db, eventId),
    kitchenEditsOf(db, eventId),
  ]);
  const lines = menu
    ? await db
        .select({ line: kitchenMenuLines, recipe: recipes })
        .from(kitchenMenuLines)
        .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
        .where(and(eq(kitchenMenuLines.menuId, menu.id), isNull(kitchenMenuLines.archivedAt)))
        .orderBy(asc(kitchenMenuLines.course), asc(kitchenMenuLines.createdAt), asc(kitchenMenuLines.id))
    : [];
  const drinks = await eventDrinksFor(db, event);
  const notes = await sheetNotes(db, eventId, [
    ...lines.map(({ recipe }) => recipe.id),
    ...drinks.packages.flatMap((pack) => pack.menuItems.map((item) => item.recipeId)),
  ]);
  return {
    eventId,
    title: event.title,
    date: utcToBusinessTime(event.startsAt).date,
    venue: venue?.name ?? null,
    address: event.address.trim() || venue?.address.trim() || "",
    foodReadyTime: menu?.leavesKitchenAt ? utcToBusinessTime(menu.leavesKitchenAt).time : null,
    startTime: utcToBusinessTime(event.startsAt).time,
    endTime: event.endsAt ? utcToBusinessTime(event.endsAt).time : null,
    servings: event.servingsCount ?? event.guestCount ?? null,
    captain: lead?.name || lead?.email || null,
    chef,
    salesManager: salesManagerText(salespeople.get(eventId)),
    restrictions,
    eventNotes: eventNotes.get(eventId) ?? null,
    notesSummary,
    dishes: lines.map(({ line, recipe }) => ({
      id: line.id,
      recipeId: recipe.id,
      name: recipe.name,
      course: line.course,
      category: recipe.category,
      display: line.display as KitchenDisplay,
      allergens: recipe.allergens,
      dietaryTags: recipe.dietaryTags,
      servings: line.plannedQuantity,
      pieces: linePieces(recipe.piecesPerGuest, {
        guests: event.guestCount, servings: line.plannedQuantity, plannedGuests: line.plannedGuests, typed: line.pieces,
      }),
      notes: line.notes,
      beoNote: notes.dish(recipe.id),
    })),
    drinks: kitchenDrinks(drinks.packages, notes.drink),
    kitchenNotes: removed.has("food") ? [] : notes.groups,
    edits,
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
      .where(and(eq(kitchenMenuLines.id, lineId), isNull(kitchenMenuLines.archivedAt), tabKept(kitchenMenus.eventId, "food"), visibleEvents(actor)))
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

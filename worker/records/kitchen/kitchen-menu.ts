import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  describeRegeneration,
  planRegeneration,
  type RegenRow,
  type RegeneratePreview,
} from "../../../shared/planning";
import {
  kitchenValueLabel,
  kitchenValueSummary,
  sameKitchenValue,
  type KitchenDisplay,
  type KitchenLine,
  type KitchenLineInput,
  type KitchenLineUpdate,
  type KitchenLineValue,
  type KitchenMenu,
} from "../../../shared/kitchen-menu";
import { linePieces } from "../../../shared/pieces";
import { can, mayEditKitchenMenu } from "../../../shared/policy";
import { businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { convert, type Unit } from "../../../shared/units";
import { writeAudit, writeAuditMany } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import {
  foodPackages,
  kitchenMenuLines,
  kitchenMenus,
  events,
  allInventoryItems,
  inventoryConsumableDetails,
  recipes,
  taskAssignees,
  tasks,
  users,
} from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { findVisibleEvent } from "../events/events";
import { eventProposalLines, eventsProposalVersions } from "../events/pull-list";
import { groupBy, indexBy } from "../core/paging";
import { replaceRequirements, requestEventRecompute } from "../inventory/allocations";
import { scaleRecipeFor } from "./recipes";
import type { RecipeKind } from "../../../shared/recipes";
import { clearPlanningStale } from "../events/planning-stale";
import { removedTabsOf, requireTab, tabKept } from "../events/event-tabs";

// The kitchen menu: the dishes for one event, generated from the mapped
// proposal and planned by the Kitchen Lead. Prep is handed out as kitchen tasks
// linked to the event (the existing tasks module).

type LineRow = typeof kitchenMenuLines.$inferSelect;

const forbidden = () => new ApiError(403, "FORBIDDEN", "You don't have access to this.");

const toValue = (row: LineRow, name: string): KitchenLineValue => ({
  recipeId: row.recipeId,
  name,
  course: row.course,
  plannedQuantity: row.plannedQuantity,
  notes: row.notes,
});

// One entry per menu line of the proposal that is matched to a dish.
export async function generatedKitchenLines(db: DbLike, eventId: string) {
  const [event] = await db.select({ guests: events.guestCount, servings: events.servingsCount })
    .from(events).where(eq(events.id, eventId));
  const lines = ((await eventProposalLines(db, eventId)) ?? []).filter(
    (line) => line.kind === "menu" && line.catalogId && !line.notTracked,
  );
  if (!lines.length) return [];
  const found = await db
    .select({ id: recipes.id, name: recipes.name, category: recipes.category })
    .from(recipes)
    .where(inArray(recipes.id, lines.map((line) => line.catalogId!)));
  const byId = new Map(found.map((recipe) => [recipe.id, recipe]));
  return lines.flatMap((line) => {
    const recipe = byId.get(line.catalogId!);
    if (!recipe) return [];
    return [
      {
        sourceKey: `line:${line.id}`,
        value: {
          recipeId: recipe.id,
          name: recipe.name,
          course: line.section.trim() || recipe.category,
          plannedQuantity: event?.servings ?? event?.guests ?? null,
          notes: line.notes,
        } satisfies KitchenLineValue,
      },
    ];
  });
}

// Menu requirements are a single source-scoped set. Scaling uses the recipe's
// purchase units, exactly as the recipe scaling screen does. A dish without a
// yield stays on the kitchen menu but contributes no inventory requirement, and
// an event whose Food tab is removed needs nothing.
export async function syncKitchenRequirements(tx: DbLike, actor: Actor | null, eventId: string) {
  const rows = await tx.select({ recipeId: kitchenMenuLines.recipeId, quantity: kitchenMenuLines.plannedQuantity })
    .from(kitchenMenuLines)
    .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
    .where(and(eq(kitchenMenus.eventId, eventId), isNull(kitchenMenuLines.archivedAt), tabKept(kitchenMenus.eventId, "food")));
  const purchase = new Map<string, { quantity: number; unit: Unit }>();
  for (const row of rows) {
    if (row.quantity === null || row.quantity === 0) continue;
    const scaled = await scaleRecipeFor(tx, row.recipeId, row.quantity);
    if (!scaled.ok) continue;
    for (const line of scaled.totals) {
      const current = purchase.get(line.itemId);
      purchase.set(line.itemId, { quantity: Math.round(((current?.quantity ?? 0) + line.quantity) * 10_000) / 10_000, unit: line.unit });
    }
  }
  const details = purchase.size ? await tx.select({ id: allInventoryItems.id, unit: allInventoryItems.unit,
    packCount: inventoryConsumableDetails.packCount,
    eachSizeQuantity: inventoryConsumableDetails.eachSizeQuantity,
    eachSizeUnit: inventoryConsumableDetails.eachSizeUnit,
  }).from(allInventoryItems)
    .innerJoin(inventoryConsumableDetails, eq(inventoryConsumableDetails.itemId, allInventoryItems.id))
    .where(inArray(allInventoryItems.id, [...purchase.keys()])) : [];
  const totals = new Map<string, number>();
  for (const item of details) {
    const need = purchase.get(item.id)!;
    const converted = convert(need.quantity, need.unit, item.unit as Unit, {
      packCount: item.packCount,
      eachSize: item.eachSizeQuantity !== null && item.eachSizeUnit
        ? { quantity: item.eachSizeQuantity, unit: item.eachSizeUnit as Unit } : null,
    });
    if (converted.ok) totals.set(item.id, Math.round(converted.value * 10_000) / 10_000);
  }
  await replaceRequirements(tx, actor, eventId, "menu", [...totals].map(([itemId, quantity]) => ({ itemId, quantity, basis: "fixed" })));
  await requestEventRecompute(tx, eventId);
}

const guestsOf = async (tx: DbLike, eventId: string) =>
  (await tx.select({ guests: events.guestCount }).from(events).where(eq(events.id, eventId)))[0]?.guests ?? null;

async function generatedRows(db: DbLike, menuId: string) {
  const rows = await db
    .select({ line: kitchenMenuLines, name: recipes.name })
    .from(kitchenMenuLines)
    .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
    .where(and(eq(kitchenMenuLines.menuId, menuId), isNotNull(kitchenMenuLines.sourceKey)));
  return rows.map(
    ({ line, name }): RegenRow<KitchenLineValue> => ({
      id: line.id,
      sourceKey: line.sourceKey!,
      edited: line.edited,
      removed: line.archivedAt !== null,
      value: toValue(line, name),
    }),
  );
}

type RegenMode = { discardEdits: boolean; restoreRemoved?: boolean };

async function planFor(db: DbLike, eventId: string, mode: RegenMode) {
  const generated = await generatedKitchenLines(db, eventId);
  const [menu] = await db.select().from(kitchenMenus).where(eq(kitchenMenus.eventId, eventId));
  const existing = menu ? await generatedRows(db, menu.id) : [];
  return planRegeneration(existing, generated, sameKitchenValue, mode.discardEdits, mode.restoreRemoved);
}

export async function previewKitchenRegeneration(
  db: Db,
  actor: Actor,
  eventId: string,
  mode: RegenMode,
): Promise<RegeneratePreview> {
  await findVisibleEvent(db, actor, eventId);
  return describeRegeneration(
    await planFor(db, eventId, mode),
    kitchenValueLabel,
    kitchenValueSummary,
  );
}

async function ensureMenu(tx: DbLike, actor: Actor | null, eventId: string) {
  const by = actor?.userId ?? null;
  await tx
    .insert(kitchenMenus)
    .values({ eventId, createdBy: by, updatedBy: by })
    .onConflictDoNothing({ target: kitchenMenus.eventId });
  const [menu] = await tx.select().from(kitchenMenus).where(eq(kitchenMenus.eventId, eventId));
  return menu;
}

const snapshot = (row: LineRow, name: string) => ({
  recipe: name,
  course: row.course,
  plannedQuantity: row.plannedQuantity,
  pieces: row.pieces,
  notes: row.notes,
  display: row.display,
  removed: row.archivedAt !== null,
});

export type KitchenGenerationSummary = { added: number; changed: number; removed: number; kept: number };

// Builds or rebuilds the menu inside the caller's transaction. Safe to repeat.
// restoreRemoved brings back generated dishes someone removed. An event whose Food
// tab is removed is left as it is.
export async function generateKitchenMenu(
  tx: DbLike,
  actor: Actor | null,
  eventId: string,
  discardEdits = false,
  restoreRemoved = false,
): Promise<KitchenGenerationSummary> {
  if ((await removedTabsOf(tx, eventId)).has("food")) return { added: 0, changed: 0, removed: 0, kept: 0 };
  const menu = await ensureMenu(tx, actor, eventId);
  const generated = await generatedKitchenLines(tx, eventId);
  const plannedGuests = await guestsOf(tx, eventId);
  const plan = planRegeneration(
    await generatedRows(tx, menu.id),
    generated,
    sameKitchenValue,
    discardEdits,
    restoreRemoved,
  );
  const by = actor?.userId ?? null;
  const now = new Date();
  const audits: Parameters<typeof writeAuditMany>[2] = [];
  const set = (value: KitchenLineValue) => ({
    recipeId: value.recipeId,
    course: value.course,
    plannedQuantity: value.plannedQuantity,
    plannedGuests,
    notes: value.notes,
  });

  const addedRows = plan.add.length ? await tx.insert(kitchenMenuLines)
    .values(plan.add.map((line) => ({ menuId: menu.id, ...set(line.value),
      sourceKey: line.sourceKey, createdBy: by, updatedBy: by }))).returning() : [];
  for (const [index, row] of addedRows.entries()) {
    audits.push({
      entityType: "kitchen_menu_line",
      entityId: row.id,
      action: "create",
      before: null,
      after: snapshot(row, plan.add[index].value.name),
    });
  }
  for (const line of plan.update) {
    const [row] = await tx
      .update(kitchenMenuLines)
      .set({ ...set(line.value), archivedAt: null, edited: false, updatedBy: by })
      .where(eq(kitchenMenuLines.id, line.id))
      .returning();
    audits.push({
      entityType: "kitchen_menu_line",
      entityId: row.id,
      action: "update",
      before: {
        recipe: line.before.name,
        course: line.before.course,
        plannedQuantity: line.before.plannedQuantity,
        notes: line.before.notes,
        removed: line.restore,
      },
      after: snapshot(row, line.value.name),
    });
  }
  if (plan.remove.length) {
    const ids = plan.remove.map((line) => line.id);
    const beforeById = new Map(plan.remove.map((line) => [line.id, line.before]));
    const removedRows = await tx.update(kitchenMenuLines)
      .set({ archivedAt: now, sourceKey: null, updatedBy: by })
      .where(inArray(kitchenMenuLines.id, ids)).returning();
    for (const row of removedRows) {
    const before = beforeById.get(row.id)!;
    audits.push({
      entityType: "kitchen_menu_line",
      entityId: row.id,
      action: "archive",
      before: snapshot({ ...row, archivedAt: null }, before.name),
      after: snapshot(row, before.name),
    });
    }
  }
  await writeAuditMany(tx, actor, audits);
  await tx.update(kitchenMenus).set({ generatedAt: now, updatedBy: by }).where(eq(kitchenMenus.id, menu.id));
  await syncKitchenRequirements(tx, actor, eventId);
  return {
    added: plan.add.length,
    changed: plan.update.length,
    removed: plan.remove.length,
    kept: plan.kept.length,
  };
}

export async function regenerateKitchenMenu(
  db: Db,
  actor: Actor,
  eventId: string,
  mode: RegenMode,
) {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await requireTab(tx, eventId, "food");
    await generateKitchenMenu(tx, actor, eventId, mode.discardEdits, mode.restoreRemoved);
    await clearPlanningStale(tx, eventId, "kitchen_menu");
  });
  return getKitchenMenu(db, actor, eventId);
}

// --- Reading --------------------------------------------------------------------

export async function getKitchenMenu(db: Db, actor: Actor, eventId: string): Promise<KitchenMenu> {
  const event = await findVisibleEvent(db, actor, eventId);
  return (await kitchenMenusOf(db, actor, [event])).get(eventId)!;
}

type MenuEvent = Pick<typeof events.$inferSelect, "id" | "servingsCount" | "guestCount" | "arrivesAt" | "foodServiceStyle">;

// The kitchen menus of events the caller has already checked the actor may
// open, by event id, in a fixed number of queries.
export async function kitchenMenusOf(db: DbLike, actor: Actor, menuEvents: MenuEvent[]): Promise<Map<string, KitchenMenu>> {
  if (!menuEvents.length) return new Map();
  const eventIds = menuEvents.map((event) => event.id);
  const canEdit = mayEditKitchenMenu(actor);
  // The Kitchen Lead and managers hand out prep tasks.
  const canAssign = canEdit;
  // An event whose Food tab is removed has no menu.
  const menuRows = await db.select().from(kitchenMenus).where(and(inArray(kitchenMenus.eventId, eventIds), tabKept(kitchenMenus.eventId, "food")));

  const taskRows = await db
    .select({ id: tasks.id, eventId: tasks.eventId, title: tasks.title, status: tasks.status })
    .from(tasks)
    .where(and(inArray(tasks.eventId, eventIds), eq(tasks.type, "kitchen"), isNull(tasks.archivedAt)))
    .orderBy(desc(tasks.createdAt));
  const assignees = taskRows.length
    ? await db
        .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
        .from(taskAssignees)
        .innerJoin(users, eq(users.id, taskAssignees.userId))
        .where(
          and(
            inArray(taskAssignees.taskId, taskRows.map((task) => task.id)),
            isNull(taskAssignees.archivedAt),
          ),
        )
    : [];
  // The Menu card's "From proposal vN".
  const proposalVersions = await eventsProposalVersions(db, eventIds);
  const allRows = menuRows.length
    ? await db
        .select({ line: kitchenMenuLines, recipe: recipes, addedBy: users.name,
          menuOrder: sql<number>`row_number() over (partition by ${kitchenMenuLines.menuId} order by ${kitchenMenuLines.createdAt}, ${kitchenMenuLines.id})`.mapWith(Number) })
        .from(kitchenMenuLines)
        .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
        .leftJoin(users, eq(users.id, kitchenMenuLines.createdBy))
        .where(and(inArray(kitchenMenuLines.menuId, menuRows.map((menu) => menu.id)), isNull(kitchenMenuLines.archivedAt)))
        .orderBy(asc(kitchenMenuLines.course), asc(kitchenMenuLines.createdAt))
    : [];
  const menuByEvent = indexBy(menuRows, (menu) => menu.eventId);
  const tasksByEvent = groupBy(taskRows, (task) => task.eventId);
  const assigneesByTask = groupBy(assignees, (row) => row.taskId);
  const rowsByMenu = groupBy(allRows, (row) => row.line.menuId);
  return new Map(menuEvents.map((event) => [event.id, menuView(event)]));

  function menuView(event: MenuEvent): KitchenMenu {
    const menu = menuByEvent.get(event.id);
    const kitchenTasks = (tasksByEvent.get(event.id) ?? []).map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      assignees: (assigneesByTask.get(task.id) ?? []).map((row) => ({ id: row.id, name: row.name })),
    }));

    const leaves = menu?.leavesKitchenAt ?? null;
    const base = {
      eventId: event.id,
      servings: event.servingsCount ?? event.guestCount ?? null,
      leavesKitchenAt: leaves?.toISOString() ?? null,
      leavesKitchenTime: leaves ? utcToBusinessTime(leaves).time : null,
      venueArrivalAt: event.arrivesAt?.toISOString() ?? null,
      tasks: kitchenTasks,
      proposalVersion: proposalVersions.get(event.id) ?? null,
      // The Service style the Kitchen's view shows.
      serviceStyle: event.foodServiceStyle,
      canEdit,
      canAssign,
    };
    if (!menu) return { ...base, exists: false, courses: [], generatedAt: null };

    const rows = rowsByMenu.get(menu.id) ?? [];
    const courses: KitchenMenu["courses"] = [];
    for (const { line, recipe, addedBy, menuOrder } of rows) {
      const entry: KitchenLine = {
        menuOrder,
        id: line.id,
        recipeId: recipe.id,
        kind: recipe.kind as RecipeKind,
        name: recipe.name,
        course: line.course,
        plannedQuantity: line.plannedQuantity,
        tbd: line.plannedQuantity === null,
        pieces: linePieces(recipe.piecesPerGuest, {
          guests: event.guestCount, servings: line.plannedQuantity, plannedGuests: line.plannedGuests, typed: line.pieces,
        }),
        notes: line.notes,
        display: line.display as KitchenDisplay,
        allergens: recipe.allergens,
        dietaryTags: recipe.dietaryTags,
        scalable: recipe.yieldServings !== null && recipe.yieldServings > 0,
        generated: line.sourceKey !== null,
        edited: line.edited,
        addedBy: line.sourceKey === null ? (addedBy ?? null) : null,
      };
      const course = courses.find((group) => group.course === line.course);
      if (course) course.lines.push(entry);
      else courses.push({ course: line.course, lines: [entry] });
    }
    return { ...base, exists: true, courses, generatedAt: menu.generatedAt?.toISOString() ?? null };
  }
}

// --- Editing --------------------------------------------------------------------

async function findLine(tx: DbLike, eventId: string, lineId: string) {
  const [row] = await tx
    .select({ line: kitchenMenuLines, name: recipes.name })
    .from(kitchenMenuLines)
    .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
    .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
    .where(
      and(
        eq(kitchenMenuLines.id, lineId),
        eq(kitchenMenus.eventId, eventId),
        isNull(kitchenMenuLines.archivedAt),
      ),
    )
    .for("update", { of: kitchenMenuLines });
  if (!row) throw notFound("Menu line");
  return row;
}

export async function addKitchenLine(db: Db, actor: Actor, eventId: string, input: KitchenLineInput) {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await requireTab(tx, eventId, "food");
    const [event] = await tx.select({ guests: events.guestCount, servings: events.servingsCount })
      .from(events).where(eq(events.id, eventId));
    const menu = await ensureMenu(tx, actor, eventId);
    await tx.select({ id: kitchenMenus.id }).from(kitchenMenus).where(eq(kitchenMenus.id, menu.id)).for("update");
    let ids: string[];
    const single = "recipeId" in input ? input : null;
    if ("packageId" in input) {
      if (!can(actor, "events.write") && !can(actor, "settings.manage")) throw forbidden();
      const [pack] = await tx.select().from(foodPackages)
        .where(and(eq(foodPackages.id, input.packageId), isNull(foodPackages.archivedAt)));
      if (!pack) throw notFound("Food package");
      const existing = await tx.select({ id: kitchenMenuLines.recipeId }).from(kitchenMenuLines)
        .where(and(eq(kitchenMenuLines.menuId, menu.id), isNull(kitchenMenuLines.archivedAt)));
      const used = new Set(existing.map((row) => row.id));
      ids = pack.menuItems.filter((id) => !used.has(id));
      if (!ids.length) return;
    } else ids = [input.recipeId];
    const dishes = await tx.select({ id: recipes.id, name: recipes.name, category: recipes.category }).from(recipes)
      .where(and(inArray(recipes.id, ids), eq(recipes.active, true), isNull(recipes.archivedAt)));
    const byId = new Map(dishes.map((dish) => [dish.id, dish]));
    const rows = await tx.insert(kitchenMenuLines).values(ids.map((recipeId, index) => {
      const recipe = byId.get(recipeId);
      if (!recipe) throw new ApiError(400, "INVALID_REQUEST", "Choose a dish that exists.");
      return {
        menuId: menu.id, recipeId,
        course: single?.course?.trim() || recipe.category,
        plannedQuantity: single?.plannedQuantity === undefined ? (event?.servings ?? event?.guests ?? null) : single.plannedQuantity,
        plannedGuests: event?.guests ?? null,
        notes: single?.notes ?? "",
        // Postgres now() is constant in a transaction. Keep the package order.
        createdAt: sql`statement_timestamp() + ${index} * interval '1 microsecond'`,
        createdBy: actor.userId, updatedBy: actor.userId,
      };
    })).returning();
    await writeAuditMany(tx, actor, rows.map((row) => ({
      entityType: "kitchen_menu_line", entityId: row.id, action: "create", before: null,
      after: snapshot(row, byId.get(row.recipeId)!.name),
    })));
    await syncKitchenRequirements(tx, actor, eventId);
  });
  return getKitchenMenu(db, actor, eventId);
}

// Display is how the dish is served, and typed pieces stand beside the line's
// servings, so neither alone marks a generated line edited: Regenerate keeps both.
const planningChange = (input: KitchenLineUpdate) =>
  Object.keys(input).some((key) => key !== "display" && key !== "pieces");

export async function updateKitchenLine(
  db: Db,
  actor: Actor,
  eventId: string,
  lineId: string,
  input: KitchenLineUpdate,
) {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await requireTab(tx, eventId, "food");
    const { line: before, name } = await findLine(tx, eventId, lineId);
    const [row] = await tx
      .update(kitchenMenuLines)
      .set({ ...input, ...(input.plannedQuantity !== undefined && { plannedGuests: await guestsOf(tx, eventId) }), edited: before.sourceKey !== null && planningChange(input) ? true : before.edited, updatedBy: actor.userId })
      .where(eq(kitchenMenuLines.id, lineId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "kitchen_menu_line",
      entityId: lineId,
      action: "update",
      before: snapshot(before, name),
      after: snapshot(row, name),
    });
    await syncKitchenRequirements(tx, actor, eventId);
  });
  return getKitchenMenu(db, actor, eventId);
}

export async function removeKitchenLine(db: Db, actor: Actor, eventId: string, lineId: string) {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await requireTab(tx, eventId, "food");
    const { line: before, name } = await findLine(tx, eventId, lineId);
    const [row] = await tx
      .update(kitchenMenuLines)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(eq(kitchenMenuLines.id, lineId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "kitchen_menu_line",
      entityId: lineId,
      action: "archive",
      before: snapshot(before, name),
      after: snapshot(row, name),
    });
    await syncKitchenRequirements(tx, actor, eventId);
  });
  return getKitchenMenu(db, actor, eventId);
}

// Undo after removing a dish puts the same line back. A line that is
// already on the menu (Regenerate brought it back) is left as it is.
export async function restoreKitchenLine(db: Db, actor: Actor, eventId: string, lineId: string) {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await requireTab(tx, eventId, "food");
    const [found] = await tx
      .select({ line: kitchenMenuLines, name: recipes.name })
      .from(kitchenMenuLines)
      .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
      .innerJoin(recipes, eq(recipes.id, kitchenMenuLines.recipeId))
      .where(and(eq(kitchenMenuLines.id, lineId), eq(kitchenMenus.eventId, eventId)))
      .for("update", { of: kitchenMenuLines });
    if (!found) throw notFound("Menu line");
    if (found.line.archivedAt === null) return;
    const [row] = await tx
      .update(kitchenMenuLines)
      .set({ archivedAt: null, updatedBy: actor.userId })
      .where(eq(kitchenMenuLines.id, lineId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "kitchen_menu_line",
      entityId: lineId,
      action: "restore",
      before: snapshot(found.line, found.name),
      after: snapshot(row, found.name),
    });
    await syncKitchenRequirements(tx, actor, eventId);
  });
  return getKitchenMenu(db, actor, eventId);
}

// The event's one time for when food leaves the kitchen, on the event date in New
// York time, written in the caller's transaction. `seen` is the time the person
// saw: when it isn't the time any more, nothing is written and the answer is false.
export async function writeLeavesKitchen(
  tx: DbLike,
  actor: Actor,
  event: { id: string; startsAt: Date },
  time: string | null,
  seen?: string | null,
): Promise<boolean> {
  let leavesKitchenAt: Date | null = null;
  if (time !== null) {
    try {
      leavesKitchenAt = businessTimeToUtc(utcToBusinessTime(event.startsAt).date, time);
    } catch {
      throw new ApiError(400, "INVALID_REQUEST", "That time doesn't exist on the event date.");
    }
  }
  const { id } = await ensureMenu(tx, actor, event.id);
  const [menu] = await tx.select().from(kitchenMenus).where(eq(kitchenMenus.id, id)).for("update");
  if (seen !== undefined && (menu.leavesKitchenAt ? utcToBusinessTime(menu.leavesKitchenAt).time : null) !== seen) return false;
  const [row] = await tx
    .update(kitchenMenus)
    .set({ leavesKitchenAt, updatedBy: actor.userId })
    .where(eq(kitchenMenus.id, id))
    .returning();
  await writeAudit(tx, actor, {
    entityType: "kitchen_menu",
    entityId: id,
    action: "update",
    before: { leavesKitchenAt: menu.leavesKitchenAt?.toISOString() ?? null },
    after: { leavesKitchenAt: row.leavesKitchenAt?.toISOString() ?? null },
  });
  return true;
}

export async function setLeavesKitchen(
  db: Db,
  actor: Actor,
  eventId: string,
  time: string | null,
) {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  const event = await findVisibleEvent(db, actor, eventId);
  await db.transaction((tx) => writeLeavesKitchen(tx, actor, event, time));
  return getKitchenMenu(db, actor, eventId);
}

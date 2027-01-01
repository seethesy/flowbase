import { and, eq, exists, gte, isNull, notInArray } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { Recipe } from "../../../shared/recipes";
import type { RecipeSwitch } from "../../../shared/recipe-switch";
import { businessTimeToUtc, businessToday } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, kitchenMenuLines, kitchenMenus, recipeLines, recipes } from "../../db/schema";
import { requireVersion } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { syncKitchenRequirements } from "./kitchen-menu";
import { getRecipe, lockRecipe, recipeSnapshot } from "./recipes";

// Switches a row between Recipe and Menu Item. What only the old type holds is
// deleted (shared/recipe-switch.ts says what); everything else, its id and its
// history stay, and so does every menu line that uses it.

// The events the switch changes: those that start today or later with the dish
// on their menu. A past, finished or canceled event keeps the needs it had.
async function upcomingEventsWith(tx: DbLike, recipeId: string) {
  const rows = await tx.select({ id: events.id }).from(events).where(and(
    isNull(events.archivedAt),
    notInArray(events.status, ["finished", "canceled"]),
    gte(events.startsAt, businessTimeToUtc(businessToday(), "00:00")),
    exists(tx.select({ id: kitchenMenuLines.id }).from(kitchenMenuLines)
      .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
      .where(and(eq(kitchenMenus.eventId, events.id), eq(kitchenMenuLines.recipeId, recipeId), isNull(kitchenMenuLines.archivedAt)))),
  )).orderBy(events.id);
  return rows.map((row) => row.id);
}

export async function switchRecipeKind(db: Db, actor: Actor, id: string, input: RecipeSwitch): Promise<Recipe> {
  await db.transaction(async (tx) => {
    const current = await lockRecipe(tx, id);
    // Someone else already switched it: nothing left to do.
    if (current.kind === input.kind) return;
    requireVersion(current.updatedAt, input.updatedAt, current.kind === "menu_item" ? "menu item" : "recipe");
    const before = await recipeSnapshot(tx, id);
    if (input.kind === "menu_item")
      await tx.update(recipeLines).set({ archivedAt: new Date(), updatedBy: actor.userId })
        .where(and(eq(recipeLines.recipeId, id), isNull(recipeLines.archivedAt)));
    await tx.update(recipes).set({
      kind: input.kind,
      ...(input.kind === "menu_item"
        ? { steps: [], yieldServings: null, portionSize: "" }
        : { stockItemId: null, costEachCents: null }),
      updatedBy: actor.userId,
    }).where(eq(recipes.id, id));
    await writeAudit(tx, actor, { entityType: "recipe", entityId: id, action: "update", before, after: await recipeSnapshot(tx, id) });
    await emitDomainEvent(tx, { name: "recipe.updated", entityId: id });
    for (const eventId of await upcomingEventsWith(tx, id)) await syncKitchenRequirements(tx, actor, eventId);
  });
  return getRecipe(db, actor, id);
}

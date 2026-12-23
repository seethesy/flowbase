import { asc, eq, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { FoodPackage, FoodPackageInput } from "../../../shared/food-packages";
import { can } from "../../../shared/policy";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { foodPackages } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { setArchived } from "../settings/archive";
import { recipesById } from "./drink-packages";

type Row = typeof foodPackages.$inferSelect;

async function expand(db: DbLike, rows: Row[]): Promise<FoodPackage[]> {
  const recipes = await recipesById(db, rows.flatMap((row) => row.menuItems));
  return rows.map(({ id, name, clientDescription, mode, priceCents, menuItems, archivedAt }) => ({
    id, name, clientDescription, mode, priceCents, archived: archivedAt !== null,
    menuItems: menuItems.map((recipeId) => ({
      recipeId, ...(recipes.get(recipeId) ?? { name: "Removed menu item", archived: true }),
    })),
  }));
}

export async function listFoodPackages(db: DbLike, actor: Actor) {
  const manage = can(actor, "settings.manage");
  if (!manage && !can(actor, "events.write")) throw forbidden();
  return expand(db, await db.select().from(foodPackages)
    .where(manage ? undefined : isNull(foodPackages.archivedAt))
    .orderBy(sql`${foodPackages.archivedAt} is not null`, asc(foodPackages.name)));
}

async function findPackage(db: DbLike, id: string) {
  const [row] = await db.select().from(foodPackages).where(eq(foodPackages.id, id));
  if (!row) throw notFound("Food package");
  return (await expand(db, [row]))[0];
}

export async function saveFoodPackage(db: Db, actor: Actor, input: FoodPackageInput, id?: string) {
  if (!can(actor, "settings.manage")) throw forbidden();
  return db.transaction(async (tx) => {
    if (id) await tx.select({ id: foodPackages.id }).from(foodPackages).where(eq(foodPackages.id, id)).for("update");
    const before = id ? await findPackage(tx, id) : null;
    const kept = new Set(before?.menuItems.map((item) => item.recipeId));
    const dishes = await recipesById(tx, input.menuItems);
    if (input.menuItems.some((key) => !kept.has(key) && dishes.get(key)?.archived !== false))
      throw new ApiError(400, "INVALID_REQUEST", "Choose current menu items from the recipe book.");
    const values = { ...input, updatedBy: actor.userId };
    const [row] = id
      ? await tx.update(foodPackages).set(values).where(eq(foodPackages.id, id)).returning()
      : await tx.insert(foodPackages).values({ ...values, createdBy: actor.userId }).returning();
    const [after] = await expand(tx, [row]);
    await writeAudit(tx, actor, { entityType: "food_package", entityId: row.id, action: id ? "update" : "create", before, after });
    return after;
  });
}

export async function setFoodPackageArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  if (!can(actor, "settings.manage")) throw forbidden();
  await setArchived(db, actor, id, archived, {
    update: (tx, change) => tx.update(foodPackages).set(change).where(eq(foodPackages.id, id)),
    audit: { entityType: "food_package", snapshot: findPackage },
  });
  return findPackage(db, id);
}

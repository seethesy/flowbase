import { canSeeField } from "../../../shared/visibility";
import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  lineCost,
  clientRecipe,
  recipeCost,
  recipeKindProblem,
  scaleRecipe,
  type MenuCategory,
  type Recipe,
  type RecipeCounts,
  type RecipeIngredient,
  type RecipeInputParsed,
  type RecipeKind,
  type ScaledRecipe,
} from "../../../shared/recipes";
import type { InventoryItem } from "../../../shared/inventory";
import type { Unit } from "../../../shared/units";
import { fullView, hideFields, listHistory, maskField, writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { attachments, allInventoryItems, events, kitchenMenuLines, kitchenMenus, recipeLines, recipes } from "../../db/schema";
import { fileStorage } from "../../attachments/storage";
import type { Bindings } from "../../bindings";
import { ApiError, forbidden, notFound } from "../../hono";
import { emitDomainEvent, type JobRegistry } from "../../jobs/queue";
import { setArchived } from "../settings/archive";
import { assertListLabels } from "../settings/settings";
import { toItems } from "../inventory/inventory-items";
import { syncChildren } from "../core/sync";
import { notDeleted } from "../settings/deleted";

// Recipe book. Every signed-in user can read recipes; recipes.write
// changes them. Costs and scaled quantities are worked out
// from the ingredients on every read, so a new ingredient cost shows at once on
// every dish that uses it; allergens and dietary tags are set on the
// dish. Costs, including entered line costs and a menu item's cost each, are
// FT+ only. A menu item (kind menu_item) has no lines, yield or steps; its
// stock item's name, on-hand amount and unit cost are read on every read too.
type RecipeRow = typeof recipes.$inferSelect;
type LineRow = typeof recipeLines.$inferSelect;

async function liveLines(db: DbLike, recipeIds: string[]) {
  if (!recipeIds.length) return [];
  return db
    .select()
    .from(recipeLines)
    .where(
      and(
        inArray(recipeLines.recipeId, recipeIds),
        isNull(recipeLines.archivedAt),
      ),
    )
    .orderBy(asc(recipeLines.sortOrder));
}

// The catalog items the lines use, archived ones included, with every field: the
// calculations need the costs even when the caller may not see them.
async function ingredientsOf(
  db: DbLike,
  lines: LineRow[],
): Promise<Map<string, RecipeIngredient & { archived: boolean }>> {
  const ids = [...new Set(lines.map((line) => line.itemId))];
  if (!ids.length) return new Map();
  const rows = await db
    .select()
    .from(allInventoryItems)
    .where(inArray(allInventoryItems.id, ids));
  const items = await toItems(db, fullView, rows);
  return new Map(
    items.map((item) => [item.id, { ...item, archived: !!item.archivedAt }]),
  );
}

// The stock items menu items link to, archived ones included, with every
// field (the cost each needs the unit cost even when the caller can't see it).
async function stockItemsOf(db: DbLike, rows: RecipeRow[]) {
  const ids = [...new Set(rows.flatMap((row) => (row.stockItemId ? [row.stockItemId] : [])))];
  if (!ids.length) return new Map<string, InventoryItem>();
  const found = await db.select().from(allInventoryItems).where(inArray(allInventoryItems.id, ids));
  return new Map((await toItems(db, fullView, found)).map((item) => [item.id, item]));
}

// Other live recipes with the same name in the same category.
async function duplicatesOf(db: DbLike, rows: RecipeRow[]) {
  const names = [...new Set(rows.map((row) => row.name.toLowerCase()))];
  if (!names.length) return [];
  return db
    .select({ id: recipes.id, name: recipes.name, category: recipes.category })
    .from(recipes)
    .where(
      and(
        isNull(recipes.archivedAt),
        inArray(sql`lower(${recipes.name})`, names),
      ),
    );
}

async function toRecipes(
  db: DbLike,
  actor: Actor,
  rows: RecipeRow[],
): Promise<Recipe[]> {
  if (!rows.length) return [];
  const lines = await liveLines(
    db,
    rows.map((row) => row.id),
  );
  const [ingredients, sameNames, stockItems] = await Promise.all([
    ingredientsOf(db, lines),
    duplicatesOf(db, rows),
    stockItemsOf(db, rows),
  ]);
  const showCost = canSeeField(actor, "internal_cost", { view: "internal_recipe" });
  return rows.map((row): Recipe => {
    const own = lines.filter((line) => line.recipeId === row.id);
    const costs = own.map((line) =>
      lineCost(
        {
          quantity: line.quantity,
          unit: line.unit as Unit | null,
          enteredCostCents: line.enteredCostCents,
        },
        ingredients.get(line.itemId),
      ),
    );
    // A linked stock item that is gone or archived reads as not linked.
    const stockItem = row.kind === "menu_item" && row.stockItemId ? stockItems.get(row.stockItemId) : undefined;
    const stock = stockItem && !stockItem.archivedAt ? stockItem : undefined;
    const costEachCents = row.kind !== "menu_item" ? null
      : stock ? (stock.consumable?.unitCostCents ?? null) : row.costEachCents;
    return {
      id: row.id,
      kind: row.kind as RecipeKind,
      name: row.name,
      category: row.category,
      subcategory: row.subcategory,
      otherCategories: row.otherCategories,
      description: row.description,
      lines: own.map((line, index) => {
        const ingredient = ingredients.get(line.itemId);
        return {
          id: line.id,
          itemId: line.itemId,
          ingredientName: ingredient?.name ?? "Unknown ingredient",
          ingredientArchived: ingredient?.archived ?? false,
          quantity: line.quantity,
          unit: line.unit as Unit | null,
          prepNote: line.prepNote,
          enteredCostCents: showCost ? line.enteredCostCents : null,
          cost: showCost ? costs[index] : null,
        };
      }),
      steps: row.steps,
      finishingNote: row.finishingNote,
      beoNote: row.beoNote,
      yield:
        row.yieldServings === null
          ? null
          : { servings: row.yieldServings, portionSize: row.portionSize },
      piecesPerGuest: row.piecesPerGuest,
      allergens: row.allergens,
      allergenNote: row.allergenNote,
      dietaryTags: row.dietaryTags,
      stock: stock ? { itemId: stock.id, name: stock.name, onHand: stock.totalQuantity, unit: stock.unit } : null,
      costEachCents: showCost ? costEachCents : null,
      cost: showCost ? recipeCost(costs, row.yieldServings) : null,
      costHidden: !showCost,
      duplicates: sameNames
        .filter(
          (other) =>
            other.id !== row.id &&
            other.category === row.category &&
            other.name.toLowerCase() === row.name.toLowerCase(),
        )
        .map(({ id, name }) => ({ id, name })),
      active: row.active,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

export type RecipeFilter = {
  kind?: RecipeKind;
  archived?: boolean;
  category?: string;
  subcategory?: string;
  search?: string;
  allergen?: string;
  dietaryTag?: string;
};

// Every filter but the type: the list and its per-type counts share them.
const recipeWhere = (filter: RecipeFilter) =>
  and(
    filter.archived
      ? and(isNotNull(recipes.archivedAt), notDeleted("recipe", recipes.id))
      : isNull(recipes.archivedAt),
    // A dish listed under several menu categories shows under each.
    filter.category ? or(eq(recipes.category, filter.category),
      sql`${recipes.otherCategories} @> ${JSON.stringify([{ category: filter.category }])}::jsonb`) : undefined,
    filter.subcategory ? or(eq(recipes.subcategory, filter.subcategory),
      sql`${recipes.otherCategories} @> ${JSON.stringify([{ subcategory: filter.subcategory }])}::jsonb`) : undefined,
    filter.search ? or(
      ilike(recipes.name, `%${filter.search}%`),
      sql`exists (select 1 from ${recipeLines} inner join ${allInventoryItems} on ${allInventoryItems.id} = ${recipeLines.itemId} where ${recipeLines.recipeId} = ${recipes.id} and ${recipeLines.archivedAt} is null and ${allInventoryItems.name} ilike ${`%${filter.search}%`})`,
    ) : undefined,
    filter.allergen ? sql`${recipes.allergens} @> ${JSON.stringify([filter.allergen])}::jsonb` : undefined,
    filter.dietaryTag ? sql`${recipes.dietaryTags} @> ${JSON.stringify([filter.dietaryTag])}::jsonb` : undefined,
  );

export async function listRecipes(
  db: Db,
  actor: Actor,
  filter: RecipeFilter,
): Promise<Recipe[]> {
  const rows = await db
    .select()
    .from(recipes)
    .where(and(recipeWhere(filter), filter.kind ? eq(recipes.kind, filter.kind) : undefined))
    .orderBy(asc(recipes.category), asc(recipes.name))
    .limit(2000);
  return toRecipes(db, actor, rows);
}

// How many rows of each type the list's other filters match.
export async function countRecipes(db: Db, filter: RecipeFilter): Promise<RecipeCounts> {
  const rows = await db
    .select({ kind: recipes.kind, count: sql<number>`count(*)::int` })
    .from(recipes)
    .where(recipeWhere(filter))
    .groupBy(recipes.kind);
  const of = (kind: RecipeKind) => rows.find((row) => row.kind === kind)?.count ?? 0;
  return { recipe: of("recipe"), menuItem: of("menu_item"), total: of("recipe") + of("menu_item") };
}

// Signed-in staff only. Project on the server as well as using a separate UI:
// a salesperson showing this screen never downloads internal recipe fields.
// Recipes only: a menu item has nothing to cook from, so recipe books leave it out.
export async function listClientRecipes(db: Db, actor: Actor, env: Partial<Bindings>, filter: RecipeFilter) {
  const dishes = (await listRecipes(db, actor, { ...filter, kind: "recipe", archived: false }))
    .filter((dish) => dish.active);
  if (!dishes.length) return [];
  const photos = await db.select().from(attachments).where(and(
    eq(attachments.recordType, "recipe"), eq(attachments.status, "ready"),
    isNull(attachments.archivedAt), inArray(attachments.recordId, dishes.map((dish) => dish.id)),
  )).orderBy(asc(attachments.sortOrder), asc(attachments.createdAt));
  const now = new Date();
  return Promise.all(dishes.map(async (dish) => {
    const photo = photos.find((row) => row.recordId === dish.id && row.variants.some((variant) => variant.name === "display"));
    const display = photo?.variants.find((variant) => variant.name === "display");
    return clientRecipe(dish, display ? await fileStorage(env).downloadUrl(display.key, 300, now) : null);
  }));
}

export async function findRecipe(db: DbLike, id: string) {
  const [row] = await db.select().from(recipes).where(eq(recipes.id, id));
  if (!row) throw notFound("Recipe");
  return row;
}

// The row, held until the transaction ends: a save and a switch of the type
// (recipe-kind.ts) wait for each other, so each works from what the other left.
export async function lockRecipe(tx: DbLike, id: string) {
  const [row] = await tx.select().from(recipes).where(eq(recipes.id, id)).for("update");
  if (!row) throw notFound("Recipe");
  return row;
}

export async function getRecipe(db: DbLike, actor: Actor, id: string) {
  const [recipe] = await toRecipes(db, actor, [await findRecipe(db, id)]);
  return recipe;
}

// Several dishes with their costs, in a fixed number of queries. An id that is no
// dish is left out.
export async function getRecipes(db: DbLike, actor: Actor, ids: readonly string[]) {
  return ids.length ? toRecipes(db, actor, await db.select().from(recipes).where(inArray(recipes.id, [...ids]))) : [];
}

// Recalculate from current catalog data, never the event's old price.
// Costs remain derived on reads; the resulting domain events record
// the background calculation without introducing a second, stale cost cache.
export function registerRecipeCostChanges(registry: JobRegistry) {
  registry.register("event:inventory_item.cost_changed", async (job, { db }) => {
    const payload = job.payload as { entityId?: string };
    if (!payload.entityId) throw new Error("Cost change needs an item id.");
    await db.transaction(async (tx) => {
      const affected = await tx.selectDistinct({ id: recipeLines.recipeId })
        .from(recipeLines).where(and(eq(recipeLines.itemId, payload.entityId!), isNull(recipeLines.archivedAt)));
      if (!affected.length) return;
      const rows = await tx.select().from(recipes).where(inArray(recipes.id, affected.map((row) => row.id)));
      for (const dish of await toRecipes(tx, fullView, rows)) {
        await emitDomainEvent(tx, {
          name: "recipe.cost_recalculated", entityId: dish.id,
          data: { itemId: payload.entityId, costChangeJobId: job.id, cost: dish.cost },
          idempotencyKey: `recipe-cost:${job.id}:${dish.id}`,
        });
      }
    });
  });
}

// The recipe as an audit snapshot: what was entered, not what is worked
// out from the ingredients, so an ingredient's new cost isn't a recipe change.
export async function recipeSnapshot(db: DbLike, id: string) {
  const row = await findRecipe(db, id);
  const lines = await liveLines(db, [id]);
  const ingredients = await ingredientsOf(db, lines);
  return {
    kind: row.kind,
    stockItemId: row.stockItemId,
    costEachCents: row.costEachCents,
    name: row.name,
    category: row.category,
    subcategory: row.subcategory,
    otherCategories: row.otherCategories,
    description: row.description,
    lines: lines.map((line) => ({
      id: line.id,
      itemId: line.itemId,
      ingredientName: ingredients.get(line.itemId)?.name ?? "",
      quantity: line.quantity,
      unit: line.unit,
      prepNote: line.prepNote,
      enteredCostCents: line.enteredCostCents,
    })),
    steps: row.steps,
    finishingNote: row.finishingNote,
    beoNote: row.beoNote,
    yield:
      row.yieldServings === null
        ? null
        : { servings: row.yieldServings, portionSize: row.portionSize },
    piecesPerGuest: row.piecesPerGuest,
    allergens: row.allergens,
    allergenNote: row.allergenNote,
    dietaryTags: row.dietaryTags,
    active: row.active,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

// History hides entered line costs and a menu item's cost each from callers
// who can't see costs.
export async function recipeHistory(db: DbLike, actor: Actor, id: string) {
  await findRecipe(db, id);
  const showCost = canSeeField(actor, "internal_cost", { view: "internal_recipe" });
  return listHistory(db, "recipe", id, (changes) =>
    showCost
      ? changes
      : maskField("lines", (value) =>
          Array.isArray(value)
            ? value.map((line: Record<string, unknown>) => ({
                ...line,
                enteredCostCents: null,
              }))
            : value,
        )(hideFields("costEachCents")(changes)),
  );
}

const invalid = (message: string) =>
  new ApiError(400, "INVALID_REQUEST", message);

// Every line uses a catalog consumable: kitchen, bar or supply. An archived one can stay
// on a line that already had it but can't be added.
async function requireIngredients(
  tx: DbLike,
  input: RecipeInputParsed,
  stored: LineRow[],
) {
  const ids = [...new Set(input.lines.map((line) => line.itemId))];
  if (!ids.length) return;
  const rows = await tx
    .select()
    .from(allInventoryItems)
    .where(inArray(allInventoryItems.id, ids));
  for (const line of input.lines) {
    const item = rows.find((row) => row.id === line.itemId);
    if (!item || item.kind !== "consumable")
      throw invalid("Every line needs an ingredient from the catalog.");
    const kept = stored.some(
      (row) => row.id === line.id && row.itemId === line.itemId,
    );
    if (item.archivedAt && !kept)
      throw invalid(`${item.name} is archived; pick another ingredient.`);
  }
}

async function saveLines(
  tx: DbLike,
  actor: Actor,
  recipeId: string,
  input: RecipeInputParsed,
) {
  const showCost = canSeeField(actor, "internal_cost", { view: "internal_recipe" });
  if (
    !showCost &&
    input.lines.some((line) => line.enteredCostCents !== undefined)
  )
    throw forbidden();
  const stored = await liveLines(tx, [recipeId]);
  await requireIngredients(tx, input, stored);
  const values = (line: RecipeInputParsed["lines"][number], sortOrder: number) => ({
    itemId: line.itemId,
    quantity: line.quantity,
    unit: line.quantity === null ? null : line.unit,
    prepNote: line.prepNote,
    sortOrder,
    updatedBy: actor.userId,
    // Omitted keeps the stored cost (a part-time user's edit never clears it).
    ...(line.enteredCostCents !== undefined && {
      enteredCostCents: line.enteredCostCents,
    }),
  });
  await syncChildren(
    stored,
    input.lines,
    values,
    {
      insert: (rows) =>
        tx.insert(recipeLines).values(rows.map(({ input: line, sortOrder }) => ({
          recipeId, ...values(line, sortOrder), createdBy: actor.userId,
        }))),
      update: (id, line, sortOrder) =>
        tx
          .update(recipeLines)
          .set(values(line, sortOrder))
          .where(eq(recipeLines.id, id)),
      archive: (ids) =>
        tx
          .update(recipeLines)
          .set({ archivedAt: new Date(), updatedBy: actor.userId })
          .where(inArray(recipeLines.id, ids)),
    },
  );
}

// A menu item's stock item: any live consumable, kitchen, bar or supply. The
// link it already has stays valid (an archived one was unlinked when it was
// archived).
async function requireStockItem(tx: DbLike, input: RecipeInputParsed, storedId: string | null) {
  if (!input.stockItemId || input.stockItemId === storedId) return;
  const [item] = await tx.select().from(allInventoryItems).where(eq(allInventoryItems.id, input.stockItemId));
  if (!item || item.kind !== "consumable")
    throw invalid("Link a stock item from Inventory: an ingredient, bar stock or a supply.");
  if (item.archivedAt) throw invalid(`${item.name} is archived; pick another stock item.`);
}

// The type rules and the stock link, before a save. A typed cost each is
// FT+ only, like entered line costs.
async function checkKind(tx: DbLike, actor: Actor, kind: RecipeKind, input: RecipeInputParsed, storedStockId: string | null) {
  const problem = recipeKindProblem(kind, input);
  if (problem) throw invalid(problem);
  if (input.costEachCents !== undefined && !canSeeField(actor, "internal_cost", { view: "internal_recipe" }))
    throw forbidden();
  await requireStockItem(tx, input, storedStockId);
}

const recipeValues = (input: RecipeInputParsed, actor: Actor) => ({
  name: input.name,
  category: input.category,
  subcategory: input.subcategory,
  otherCategories: input.otherCategories,
  description: input.description,
  steps: input.steps,
  finishingNote: input.finishingNote,
  ...(input.beoNote !== undefined && { beoNote: input.beoNote }),
  yieldServings: input.yield?.servings ?? null,
  portionSize: input.yield?.portionSize ?? "",
  ...(input.piecesPerGuest !== undefined && { piecesPerGuest: input.piecesPerGuest }),
  allergens: input.allergens,
  allergenNote: input.allergenNote,
  dietaryTags: input.dietaryTags,
  active: input.active,
  // Left out, the stored link and typed cost each stay.
  ...(input.stockItemId !== undefined && { stockItemId: input.stockItemId }),
  ...(input.costEachCents !== undefined && { costEachCents: input.costEachCents }),
  updatedBy: actor.userId,
});

// Category, allergens and dietary tags come from the settings lists. A
// dish may newly take only active values; ones it already has stay valid when
// archived since.
async function assertRecipeLists(
  tx: DbLike,
  input: RecipeInputParsed,
  current?: { category: string; otherCategories: MenuCategory[]; allergens: string[]; dietaryTags: string[] },
) {
  await assertListLabels(tx, "recipe_category",
    [input.category, ...input.otherCategories.map((entry) => entry.category)],
    current ? [current.category, ...current.otherCategories.map((entry) => entry.category)] : []);
  await assertListLabels(tx, "allergen", input.allergens, current?.allergens);
  await assertListLabels(tx, "dietary_tag", input.dietaryTags, current?.dietaryTags);
}

export async function createRecipe(
  db: Db,
  actor: Actor,
  input: RecipeInputParsed,
): Promise<Recipe> {
  const kind = input.kind ?? "recipe";
  const id = await db.transaction(async (tx) => {
    await checkKind(tx, actor, kind, input, null);
    await assertRecipeLists(tx, input);
    const [row] = await tx
      .insert(recipes)
      .values({ ...recipeValues(input, actor), kind, createdBy: actor.userId })
      .returning({ id: recipes.id });
    await saveLines(tx, actor, row.id, input);
    await writeAudit(tx, actor, {
      entityType: "recipe",
      entityId: row.id,
      action: "create",
      before: null,
      after: await recipeSnapshot(tx, row.id),
    });
    await emitDomainEvent(tx, { name: "recipe.created", entityId: row.id });
    return row.id;
  });
  return getRecipe(db, actor, id);
}

export async function updateRecipe(
  db: Db,
  actor: Actor,
  id: string,
  input: RecipeInputParsed,
): Promise<Recipe> {
  await db.transaction(async (tx) => {
    const current = await lockRecipe(tx, id);
    const kind = current.kind as RecipeKind;
    // A save never changes the type: it was made for the type it names.
    if (input.kind && input.kind !== kind)
      throw invalid(`This is a ${kind === "menu_item" ? "menu item" : "recipe"} now. Load it again and make your changes there.`);
    await checkKind(tx, actor, kind, input, current.stockItemId);
    await assertRecipeLists(tx, input, current);
    const before = await recipeSnapshot(tx, id);
    await tx
      .update(recipes)
      .set(recipeValues(input, actor))
      .where(eq(recipes.id, id));
    await saveLines(tx, actor, id, input);
    await writeAudit(tx, actor, {
      entityType: "recipe",
      entityId: id,
      action: "update",
      before,
      after: await recipeSnapshot(tx, id),
    });
    await emitDomainEvent(tx, { name: "recipe.updated", entityId: id });
  });
  return getRecipe(db, actor, id);
}

// A recipe on the menu of an upcoming event can't be deleted. Upcoming
// means the event isn't Finished (or Canceled, or deleted) yet. Returns the reason,
// naming the events, or null.
export async function recipeDeleteBlocked(db: DbLike, _actor: Actor, id: string): Promise<string | null> {
  const rows = await db.selectDistinct({ title: events.title })
    .from(kitchenMenuLines)
    .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
    .innerJoin(events, eq(events.id, kitchenMenus.eventId))
    .where(and(eq(kitchenMenuLines.recipeId, id), isNull(kitchenMenuLines.archivedAt),
      isNull(kitchenMenus.archivedAt), isNull(events.archivedAt),
      sql`${events.status} not in ('finished', 'canceled')`))
    .orderBy(asc(events.title))
    .limit(4);
  if (!rows.length) return null;
  const names = rows.slice(0, 3).map((row) => row.title).join(", ");
  return `is on the menu of an upcoming event (${names}${rows.length > 3 ? ", …" : ""})`;
}

export async function setRecipeArchived(
  db: Db,
  actor: Actor,
  id: string,
  archived: boolean,
): Promise<Recipe> {
  await findRecipe(db, id);
  if (archived) {
    const reason = await recipeDeleteBlocked(db, actor, id);
    if (reason)
      throw new ApiError(409, "RECIPE_ON_UPCOMING_MENU", `This recipe can't be deleted: it ${reason}.`);
  }
  await setArchived(db, actor, id, archived, {
    update: (tx, values) =>
      tx.update(recipes).set(values).where(eq(recipes.id, id)),
    audit: { entityType: "recipe", snapshot: recipeSnapshot },
    event: "recipe",
  });
  return getRecipe(db, actor, id);
}

// The dish for `servings`. Without a yield it answers "no yield" rather
// than quantities.
export async function scaleRecipeFor(
  db: DbLike,
  id: string,
  servings: number,
): Promise<ScaledRecipe> {
  const row = await findRecipe(db, id);
  const lines = await liveLines(db, [id]);
  const ingredients = await ingredientsOf(db, lines);
  return scaleRecipe(
    {
      yield: row.yieldServings === null ? null : { servings: row.yieldServings },
      lines: lines.map((line) => ({
        id: line.id,
        itemId: line.itemId,
        quantity: line.quantity,
        unit: line.unit as Unit | null,
        prepNote: line.prepNote,
      })),
    },
    [...ingredients.values()],
    servings,
  );
}


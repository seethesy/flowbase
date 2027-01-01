import { Hono } from "hono";
import { associatedItemsInputSchema } from "../../../shared/associated-items";
import { getAssociatedItems, putAssociatedItems } from "../../records/inventory/associated-items";
import {
  clientRecipeBookInputSchema,
  recipeInputSchema,
  recipeKindSchema,
  scaleQuerySchema,
} from "../../../shared/recipes";
import { recipeSwitchSchema } from "../../../shared/recipe-switch";
import { saveClientRecipeBook } from "../../records/kitchen/recipe-book-pdf";
import { switchRecipeKind } from "../../records/kitchen/recipe-kind";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import {
  ApiError,
  archiveRoutes,
  idParam,
  parseBody,
  queryParam,
  recordRunner,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  countRecipes,
  createRecipe,
  getRecipe,
  listRecipes,
  listClientRecipes,
  recipeHistory,
  scaleRecipeFor,
  setRecipeArchived,
  updateRecipe,
} from "../../records/kitchen/recipes";

// Recipe book API, mounted at /api/recipes. Every signed-in user
// can read recipes; recipes.write creates, edits and archives them. Costs come back
// null for callers who can't see costs.
export function recipeRoutes(options: {
  withDb?: RunWithDb;
  resolveActor?: ResolveActor;
}) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));

  const filters = (c: AppContext) => {
    const kind = queryParam(c, "kind");
    const parsedKind = kind === undefined ? undefined : recipeKindSchema.safeParse(kind);
    if (parsedKind && !parsedKind.success)
      throw new ApiError(400, "INVALID_REQUEST", "Filter by type recipe or menu_item.");
    return {
      // Recipe or Menu item; both when left out.
      kind: parsedKind?.data,
      archived: c.req.query("archived") === "true",
      category: queryParam(c, "category"),
      subcategory: queryParam(c, "subcategory"),
      search: queryParam(c, "search"),
      allergen: queryParam(c, "allergen"),
      dietaryTag: queryParam(c, "dietaryTag"),
    };
  };
  routes.get("/client", requirePermission("recipes.read"), async (c) =>
    c.json(await record(c, (db, actor) => listClientRecipes(db, actor, c.env ?? {}, filters(c)))),
  );
  // The client recipe book, stored as a PDF on Kitchen › Menus.
  routes.post("/client-book", requirePermission("recipes.read"), async (c) => {
    const input = await parseBody(c, clientRecipeBookInputSchema);
    return c.json(await record(c, (db, actor) => saveClientRecipeBook(db, actor, c.env ?? {}, input)), 201);
  });
  // How many rows of each type the same filters (all but the type) match.
  routes.get("/counts", requirePermission("recipes.read"), async (c) =>
    c.json(await record(c, (db) => countRecipes(db, filters(c)))),
  );
  routes.get("/", requirePermission("recipes.read"), async (c) => {
    return c.json(
      await record(c, (db, actor) =>
        listRecipes(db, actor, filters(c)),
      ),
    );
  });
  routes.get("/:id", requirePermission("recipes.read"), async (c) => {
    const id = idParam(c, "Recipe");
    return c.json(await record(c, (db, actor) => getRecipe(db, actor, id)));
  });
  routes.get("/:id/associated-items", requirePermission("recipes.read"), async (c) =>
    c.json(await record(c, (db) => getAssociatedItems(db, "recipe", idParam(c, "Recipe")))),
  );
  routes.put("/:id/associated-items", requirePermission("recipes.write"), async (c) => {
    const id = idParam(c, "Recipe");
    const input = await parseBody(c, associatedItemsInputSchema);
    return c.json(await record(c, (db, actor) => putAssociatedItems(db, actor, "recipe", id, input)));
  });
  // Record history: read-only, like the core records'.
  routes.get("/:id/history", requirePermission("recipes.read"), async (c) => {
    const id = idParam(c, "Recipe");
    return c.json(
      await record(c, (db, actor) => recipeHistory(db, actor, id)),
    );
  });
  // GET /api/recipes/<id>/scale?servings=120.
  routes.get("/:id/scale", requirePermission("recipes.read"), async (c) => {
    const id = idParam(c, "Recipe");
    const servings = scaleQuerySchema.safeParse(c.req.query("servings"));
    if (!servings.success)
      throw new ApiError(
        400,
        "INVALID_REQUEST",
        servings.error.issues[0]?.message ?? "Enter servings above zero.",
      );
    return c.json(
      await record(c, (db) => scaleRecipeFor(db, id, servings.data)),
    );
  });
  routes.post("/", requirePermission("recipes.write"), async (c) => {
    const input = await parseBody(c, recipeInputSchema);
    return c.json(
      await record(c, (db, actor) => createRecipe(db, actor, input)),
      201,
    );
  });
  routes.put("/:id", requirePermission("recipes.write"), async (c) => {
    const id = idParam(c, "Recipe");
    const input = await parseBody(c, recipeInputSchema);
    return c.json(
      await record(c, (db, actor) => updateRecipe(db, actor, id, input)),
    );
  });
  // Recipe to Menu Item or back, deleting what the new type can't hold.
  routes.post("/:id/kind", requirePermission("recipes.write"), async (c) => {
    const id = idParam(c, "Recipe");
    const input = await parseBody(c, recipeSwitchSchema);
    return c.json(await record(c, (db, actor) => switchRecipeKind(db, actor, id, input)));
  });
  archiveRoutes(routes, record, { path: "/:id", what: "Recipe", guard: requirePermission("recipes.write"), set: setRecipeArchived });
  return routes;
}

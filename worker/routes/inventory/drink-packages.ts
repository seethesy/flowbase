import { Hono } from "hono";
import { drinkPackageInputSchema } from "../../../shared/drinks";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { archiveRoutes, idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import {
  createDrinkPackage,
  listDrinkPackages,
  setDrinkPackageArchived,
  updateDrinkPackage,
} from "../../records/inventory/drink-packages";

// Company settings › Records › Drink packages, mounted at /api/drink-packages.
// Event planners (events.write) read them; the Admin (settings.manage) keeps them.
export function drinkPackageRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  const manage = requirePermission("settings.manage");

  // Event planners pick packages on the Drinks card; the Admin has Events write too.
  routes.get("/", requirePermission("events.write"), async (c) =>
    c.json(await record(c, (db, actor) => listDrinkPackages(db, actor))));
  routes.post("/", manage, async (c) => {
    const input = await parseBody(c, drinkPackageInputSchema);
    return c.json(await record(c, (db, actor) => createDrinkPackage(db, actor, input)), 201);
  });
  routes.put("/:id", manage, async (c) => {
    const id = idParam(c, "Drink package");
    const input = await parseBody(c, drinkPackageInputSchema);
    return c.json(await record(c, (db, actor) => updateDrinkPackage(db, actor, id, input)));
  });
  archiveRoutes(routes, record, { path: "/:id", what: "Drink package", guard: manage, set: setDrinkPackageArchived });
  return routes;
}

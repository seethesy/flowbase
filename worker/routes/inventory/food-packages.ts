import { Hono } from "hono";
import { foodPackageInputSchema } from "../../../shared/food-packages";
import { requireActor, requireAnyPermission, requirePermission, type ResolveActor } from "../../auth";
import { archiveRoutes, idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import {
  saveFoodPackage,
  listFoodPackages,
  setFoodPackageArchived,
} from "../../records/inventory/food-packages";

export function foodPackageRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  const manage = requirePermission("settings.manage");

  routes.get("/", requireAnyPermission("events.write", "settings.manage"), async (c) =>
    c.json(await record(c, (db, actor) => listFoodPackages(db, actor))));
  routes.post("/", manage, async (c) => {
    const input = await parseBody(c, foodPackageInputSchema);
    return c.json(await record(c, (db, actor) => saveFoodPackage(db, actor, input)), 201);
  });
  routes.put("/:id", manage, async (c) => {
    const id = idParam(c, "Food package");
    const input = await parseBody(c, foodPackageInputSchema);
    return c.json(await record(c, (db, actor) => saveFoodPackage(db, actor, input, id)));
  });
  archiveRoutes(routes, record, { path: "/:id", what: "Food package", guard: manage, set: setFoodPackageArchived });
  return routes;
}

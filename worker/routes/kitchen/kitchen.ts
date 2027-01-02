import { Hono } from "hono";
import { kitchenBeoInputSchema } from "../../../shared/kitchen-beo-changes";
import { kitchenLineInputSchema } from "../../../shared/kitchen-overview";
import { requirePermission } from "../../auth";
import { idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { saveKitchenBeo } from "../../records/kitchen/kitchen-beo";
import { getKitchenEventMenu, getKitchenEventMenus, getKitchenOverview, updateKitchenLine } from "../../records/kitchen/kitchen-overview";

// Kitchen › Overview, mounted at /api/kitchen:
// the upcoming events, Kitchen › Menus' event menus and each event's Kitchen BEO.
// Reading follows event visibility; saving the Kitchen BEO, or a line's Who,
// Progress or Notes, also needs kitchen menu edit rights (checked in records).
export function kitchenRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/overview", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => getKitchenOverview(db, actor))),
  );
  // Kitchen › Menus' Event menus.
  routes.get("/menus", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => getKitchenEventMenus(db, actor))),
  );
  routes.get("/events/:id", requirePermission("events.read"), async (c) => {
    const eventId = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getKitchenEventMenu(db, actor, eventId)));
  });
  // What the kitchen changed by hand on an event's Kitchen BEO.
  routes.put("/events/:id", requirePermission("events.read"), async (c) => {
    const eventId = idParam(c, "Event");
    const input = await parseBody(c, kitchenBeoInputSchema);
    return c.json(await record(c, (db, actor) => saveKitchenBeo(db, actor, eventId, input)));
  });
  routes.patch("/lines/:id", requirePermission("events.read"), async (c) => {
    const menuLineId = idParam(c, "Menu line");
    const input = await parseBody(c, kitchenLineInputSchema);
    return c.json(await record(c, (db, actor) => updateKitchenLine(db, actor, menuLineId, input)));
  });
  return routes;
}

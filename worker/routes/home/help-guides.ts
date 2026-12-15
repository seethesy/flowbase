import { Hono } from "hono";
import { guideInputSchema, guideOrderSchema, guideUpdateSchema } from "../../../shared/help-guides";
import { requirePermission } from "../../auth";
import { archiveRoutes, forbidden, idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { can } from "../../policy";
import {
  createGuide,
  getGuide,
  listGuides,
  reorderGuides,
  setGuideArchived,
  updateGuide,
} from "../../records/home/help-guides";

// Help guides: everyone signed in reads the guides they may see;
// only Admins (help.manage) create, edit, reorder, publish and delete.
export function helpGuideRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const manage = requirePermission("help.manage");
  // ?all=true is Manage guides' list, drafts included.
  routes.get("/", requirePermission("auth.read"), async (c) => {
    const all = c.req.query("all") === "true";
    if (all && !can(c.get("actor"), "help.manage")) throw forbidden();
    return c.json(await record(c, (db, actor) => listGuides(db, actor, { all })));
  });
  routes.post("/reorder", manage, async (c) => {
    const input = await parseBody(c, guideOrderSchema);
    return c.json(await record(c, (db, actor) => reorderGuides(db, actor, input.ids)));
  });
  routes.get("/:id", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => getGuide(db, actor, c.env ?? {}, idParam(c, "Guide")))));
  routes.post("/", manage, async (c) => {
    const input = await parseBody(c, guideInputSchema);
    return c.json(await record(c, (db, actor) => createGuide(db, actor, c.env ?? {}, input)), 201);
  });
  routes.put("/:id", manage, async (c) => {
    const input = await parseBody(c, guideUpdateSchema);
    return c.json(await record(c, (db, actor) => updateGuide(db, actor, c.env ?? {}, idParam(c, "Guide"), input)));
  });
  archiveRoutes(routes, record, { path: "/:id", what: "Guide", guard: manage, set: setGuideArchived });
  return routes;
}

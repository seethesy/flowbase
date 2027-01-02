import { Hono } from "hono";
import { z } from "zod";
import { isAdminRole } from "../../../shared/access";
import { id as uuid } from "../../../shared/schema-primitives";
import {
  businessDefaultsSchema,
  companyProfileInputSchema,
  listKeySchema,
  listValueInputSchema,
  listValueUpdateSchema,
} from "../../../shared/settings";
import { recentChangeKindSchema } from "../../../shared/recent-changes";
import { requirePermission } from "../../auth";
import { fieldAvailabilitySchema } from "../../../shared/field-availability";
import { loadFieldAvailability, saveFieldAvailability } from "../../records/settings/field-availability";
import {
  archiveRoutes,
  forbidden,
  idParam,
  notFound,
  pageRequest,
  parseBody,
  queryParam,
  recordRunner,
  sendPage,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  addListValue,
  deleteArchivedListValues,
  deleteListValue,
  getCachedSettings,
  getSettings,
  orderListValues,
  renameListValue,
  setListValueArchived,
  updateSetting,
} from "../../records/settings/settings";
import { recentChanges } from "../../records/settings/recent-changes";

const orderSchema = z.object({ ids: z.array(uuid).max(1000) });

// Business settings and configurable lists, mounted at /api/settings.
export function settingsRoutes(options: { withDb?: RunWithDb; isolateCaches?: boolean }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const listKey = (c: AppContext) => {
    const parsed = listKeySchema.safeParse(c.req.param("key"));
    if (!parsed.success) throw notFound("List");
    return parsed.data;
  };

  // Deployed Workers serve the isolate's copy; without Hyperdrive
  // (tests, local runs) or with isolateCaches off, every read goes to the
  // database, like the matrix.
  const cached = (c: AppContext) => options.isolateCaches ?? Boolean(c.env?.HYPERDRIVE);
  routes.get("/", requirePermission("settings.read"), async (c) =>
    c.json(await record(c, (db) => cached(c) ? getCachedSettings(db) : getSettings(db))),
  );
  // Company settings › Setup › Events › Fields: everyone signed in reads which fields each
  // record type offers, because the browser applies it; only an Admin saves.
  routes.get("/fields", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db) => loadFieldAvailability(db))),
  );
  routes.put("/fields", requirePermission("settings.manage"), async (c) => {
    if (!isAdminRole(c.get("actor").role)) throw forbidden();
    const input = await parseBody(c, fieldAvailabilitySchema);
    return c.json(await record(c, (db, actor) => saveFieldAvailability(db, actor, input)));
  });
  routes.get("/history", requirePermission("settings.manage"), async (c) =>
    sendPage(c, await record(c, (db, actor) =>
      recentChanges(db, actor, { kind: recentChangeKindSchema.safeParse(c.req.query("kind")).data, search: queryParam(c, "search") }, pageRequest(c)))),
  );
  routes.put("/company", requirePermission("settings.manage"), async (c) => {
    const input = await parseBody(c, companyProfileInputSchema);
    return c.json(
      await record(c, (db, actor) =>
        updateSetting(db, actor, "company", input),
      ),
    );
  });
  routes.put("/defaults", requirePermission("settings.manage"), async (c) => {
    const input = await parseBody(c, businessDefaultsSchema);
    return c.json(
      await record(c, (db, actor) =>
        updateSetting(db, actor, "defaults", input),
      ),
    );
  });
  routes.post(
    "/lists/:key",
    requirePermission("settings.manage"),
    async (c) => {
      const key = listKey(c);
      const { label } = await parseBody(c, listValueInputSchema);
      return c.json(
        await record(c, (db, actor) => addListValue(db, actor, key, label)),
        201,
      );
    },
  );
  routes.put(
    "/lists/:key/order",
    requirePermission("settings.manage"),
    async (c) => {
      const key = listKey(c);
      const { ids } = await parseBody(c, orderSchema);
      return c.json(
        await record(c, (db, actor) => orderListValues(db, actor, key, ids)),
      );
    },
  );
  routes.patch(
    "/values/:id",
    requirePermission("settings.manage"),
    async (c) => {
      const id = idParam(c, "List value");
      const { label } = await parseBody(c, listValueUpdateSchema);
      return c.json(
        await record(c, (db, actor) => renameListValue(db, actor, id, label)),
      );
    },
  );
  // Delete for good: archived values only.
  routes.delete("/values/:id", requirePermission("settings.manage"), async (c) => {
    const id = idParam(c, "List value");
    await record(c, (db, actor) => deleteListValue(db, actor, id));
    return c.json(null);
  });
  routes.delete("/lists/:key/archived", requirePermission("settings.manage"), async (c) => {
    const key = listKey(c);
    return c.json(await record(c, (db, actor) => deleteArchivedListValues(db, actor, key)));
  });
  archiveRoutes(routes, record, { path: "/values/:id", what: "List value", guard: requirePermission("settings.manage"), set: setListValueArchived });
  return routes;
}

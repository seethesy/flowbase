import { Hono } from "hono";
import { z } from "zod";
import { deletableEntities, deletePermission, MAX_BULK_DELETE } from "../../../shared/deletions";
import { id } from "../../../shared/schema-primitives";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { parseBody, recordRunner, sendLimited, type AppEnv, type RunWithDb } from "../../hono";
import { clearDeleted, countDeleted, deleteRecords, listDeleted, purgeRecords, restoreRecords } from "../../records/settings/deletions";

// Bulk delete and restore for every table, mounted at /api/deletions:
// POST /:entityType and /:entityType/restore with { ids } (at most 100; a restore
// may add swap, for a BEO whose event has another one), each guarded by that
// record type's write permission (anyone who can edit it can delete it). GET / lists deleted records for the Admin's Company settings › History and
// GET /count counts them all;
// POST /:entityType/purge deletes some permanently and POST /clear all of them
// (Clear history), each answering what went and what was skipped.
const idsSchema = z.object({ ids: z.array(id).min(1).max(MAX_BULK_DELETE) });
const restoreSchema = idsSchema.extend({ swap: z.boolean().optional() });
export function deletionRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  routes.get("/", requirePermission("settings.manage"), async (c) =>
    sendLimited(c, await record(c, (db, actor) => listDeleted(db, actor))),
  );
  routes.get("/count", requirePermission("settings.manage"), async (c) =>
    c.json(await record(c, (db, actor) => countDeleted(db, actor))),
  );
  routes.post("/clear", requirePermission("settings.manage"), async (c) =>
    c.json(await record(c, (db, actor) => clearDeleted(db, actor, c.env ?? {}))),
  );
  for (const entityType of deletableEntities) {
    routes.post(`/${entityType}`, requirePermission(deletePermission[entityType]), async (c) => {
      const { ids } = await parseBody(c, idsSchema);
      return c.json(await record(c, (db, actor) => deleteRecords(db, actor, { entityType, ids })));
    });
    routes.post(`/${entityType}/restore`, requirePermission(deletePermission[entityType]), async (c) => {
      const { ids, swap } = await parseBody(c, restoreSchema);
      return c.json(await record(c, (db, actor) => restoreRecords(db, actor, { entityType, ids, swap })));
    });
  }
  // Delete permanently from Company settings › History (Admin).
  for (const entityType of deletableEntities)
    routes.post(`/${entityType}/purge`, requirePermission("settings.manage"), async (c) => {
      const { ids } = await parseBody(c, idsSchema);
      return c.json(await record(c, (db, actor) => purgeRecords(db, actor, c.env ?? {}, { entityType, ids })));
    });
  return routes;
}

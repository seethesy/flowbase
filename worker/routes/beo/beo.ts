import { Hono } from "hono";
import {
  beoAreaInputSchema,
  beoAreaUpdateSchema,
  beoSceneInputSchema,
  checkItemInputSchema,
  cleanupInputSchema,
  layoutCopyInputSchema,
} from "../../../shared/beo";
import { beoListQuerySchema } from "../../../shared/beo-list";
import { beoImportInputSchema } from "../../../shared/beo-import";
import { importBeo } from "../../records/beo/beo-import";
import { requirePermission } from "../../auth";
import { ApiError, idParam, parseBody, recordRunner, sendLimited, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { listBeos } from "../../records/beo/beo-list";
import { offlineBeos } from "../../records/beo/beo-offline";
import { offlineBeosInputSchema } from "../../../shared/offline-beos";
import { createBeo, getBeo } from "../../records/beo/beo";
import { beoTemplate, beoTemplateChoices } from "../../records/beo/beo-templates";
import { beoCreateSchema } from "../../../shared/document-template";
import { getStructuredBeo, resyncStructuredBeo, saveStructuredBeo } from "../../records/beo/beo-structured";
import { structuredBeoSaveSchema } from "../../../shared/structured-beo";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { proposalEditLockInputSchema } from "../../../shared/proposals";
import { releaseBeoEditLock, takeBeoEditLock } from "../../records/beo/beo-edit-locks";
import { z } from "zod";
import {
  archiveArea,
  checkCleanupItem,
  copyLayout,
  createArea,
  getAreaScene,
  saveAreaScene,
  saveCleanup,
  updateArea,
} from "../../records/beo/beo-edit";

// The banquet event order (144, 148), mounted at /api/events. Anyone who
// can open the event reads the BEO, as projectBeo allows their role; an event they
// can't open answers 404. The records check who may generate and edit.
// Areas, layouts and the cleanup checklist are edited through the routes below.
export function beoRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const eventId = (c: AppContext) => idParam(c, "Event");
  const read = requirePermission("beos.read");

  routes.get("/:id/beo", read, async (c) => {
    const id = eventId(c);
    return c.json(await record(c, (db, actor) => getBeo(db, actor, id)));
  });
  // The BEO's document for its page and editor, Review changes (a newer
  // proposal version; nothing written) and Save.
  routes.get("/:id/beo/structured", read, async (c) => {
    const id = eventId(c);
    return c.json(await record(c, (db, actor) => getStructuredBeo(db, actor, c.env ?? {}, id)));
  });
  routes.post("/:id/beo/structured/resync", read, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, z.object({ document: structuredDocumentSchema }).strict());
    return c.json(await record(c, (db, actor) => resyncStructuredBeo(db, actor, id, input.document)));
  });
  routes.post("/:id/beo/structured/save", read, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, structuredBeoSaveSchema);
    return c.json(await record(c, (db, actor) => saveStructuredBeo(db, actor, c.env ?? {}, id, input)));
  });
  // The BEO editor's lock, one editor at a time (events.write edits).
  routes.post("/:id/beo/structured/edit-lock", read, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, proposalEditLockInputSchema);
    return c.json(await record(c, (db, actor) => takeBeoEditLock(db, actor, id, input)));
  });
  routes.delete("/:id/beo/structured/edit-lock", read, async (c) => {
    const id = eventId(c);
    return c.json(await record(c, (db, actor) => releaseBeoEditLock(db, actor, id)));
  });
  // The templates it can have, and one of them as published.
  routes.get("/:id/beo/templates", read, async (c) => {
    const id = eventId(c);
    return c.json(await record(c, (db, actor) => beoTemplateChoices(db, actor, id)));
  });
  routes.get("/:id/beo/templates/:templateId", read, async (c) => {
    const id = eventId(c);
    const templateId = idParam(c, "Template", "templateId");
    return c.json(await record(c, (db, actor) => beoTemplate(db, actor, c.env ?? {}, id, templateId)));
  });
  routes.post("/:id/beo", read, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, beoCreateSchema.default({}));
    return c.json(await record(c, (db, actor) => createBeo(db, actor, id, input)), 201);
  });

  // Setup and layout areas (147).
  routes.post("/:id/beo/areas", read, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, beoAreaInputSchema);
    return c.json(await record(c, (db, actor) => createArea(db, actor, id, input)), 201);
  });
  routes.patch("/:id/beo/areas/:areaId", read, async (c) => {
    const id = eventId(c);
    const areaId = idParam(c, "Area", "areaId");
    const input = await parseBody(c, beoAreaUpdateSchema);
    return c.json(await record(c, (db, actor) => updateArea(db, actor, id, areaId, input)));
  });
  routes.delete("/:id/beo/areas/:areaId", read, async (c) => {
    const id = eventId(c);
    const areaId = idParam(c, "Area", "areaId");
    return c.json(await record(c, (db, actor) => archiveArea(db, actor, id, areaId)));
  });
  routes.get("/:id/beo/areas/:areaId/scene", read, async (c) => {
    const id = eventId(c);
    const areaId = idParam(c, "Area", "areaId");
    return c.json(await record(c, (db, actor) => getAreaScene(db, actor, id, areaId)));
  });
  routes.put("/:id/beo/areas/:areaId/scene", read, async (c) => {
    const id = eventId(c);
    const areaId = idParam(c, "Area", "areaId");
    const input = await parseBody(c, beoSceneInputSchema);
    return c.json(await record(c, (db, actor) => saveAreaScene(db, actor, id, areaId, input)));
  });
  routes.post("/:id/beo/layout/copy", read, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, layoutCopyInputSchema);
    return c.json(await record(c, (db, actor) => copyLayout(db, actor, c.env, id, input)));
  });

  // Cleanup checklist.
  routes.put("/:id/beo/cleanup", read, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, cleanupInputSchema);
    return c.json(await record(c, (db, actor) => saveCleanup(db, actor, id, input)));
  });
  routes.patch("/:id/beo/cleanup/:itemId", read, async (c) => {
    const id = eventId(c);
    const itemId = idParam(c, "Checklist item", "itemId");
    const input = await parseBody(c, checkItemInputSchema);
    return c.json(await record(c, (db, actor) => checkCleanupItem(db, actor, id, itemId, input.checked)));
  });
  return routes;
}

// The BEOs a person chose to keep on their device, mounted at /api/offline-beos.
// Asking is a POST, to carry the ids; it writes nothing.
export function offlineBeoRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.post("/", requirePermission("beos.read"), async (c) => {
    const { beoIds } = await parseBody(c, offlineBeosInputSchema);
    return c.json(await record(c, (db, actor) => offlineBeos(db, actor, c.env ?? {}, beoIds)));
  });
  return routes;
}

// The BEOs tab, mounted at /api/beos: every BEO of an event the viewer
// may open, filtered by when and owner.
export function beoListRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/", requirePermission("beos.read"), async (c) => {
    const query = beoListQuerySchema.safeParse(c.req.query());
    if (!query.success)
      throw new ApiError(400, "INVALID_REQUEST", query.error.issues[0]?.message ?? "Invalid BEO filter.");
    return sendLimited(c, await record(c, (db, actor) => listBeos(db, actor, query.data)));
  });
  // Import BEO: the values reviewed in the browser, saved to the
  // event's BEO, in place of the one it has when asked (and the event created
  // from the file when asked).
  routes.post("/import", requirePermission("events.write"), async (c) => {
    const input = await parseBody(c, beoImportInputSchema);
    return c.json(await record(c, (db, actor) => importBeo(db, actor, input)), 201);
  });
  return routes;
}

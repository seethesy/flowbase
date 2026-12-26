import { Hono } from "hono";
import {
  albumIdSchema,
  contentMoveSchema,
  contentStatusChangeSchema,
  contentStatusSchema,
  contentUploadAction,
  contentUploadRequestSchema,
  eventContentChangeSchema,
} from "../../../shared/content";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, idParam, pageRequest, parseBody, queryParam, recordRunner, sendPage, type AppEnv, type RunWithDb } from "../../hono";
import {
  completeMediaUpload,
  listContentToReview,
  listItems,
  moveItems,
  setStatus,
  startMediaUpload,
} from "../../records/documents/content";
import { getAlbum, listAlbums } from "../../records/documents/content-albums";
import { archiveEventContent, listEventContent, renameEventContent } from "../../records/documents/event-content";

// /api/content: the content library. Every signed-in user lists,
// downloads and uploads; marketing.write sets statuses and moves items. Delete
// is POST /api/photos/:id/archive (marketing.write).
export function contentRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  routes.get("/albums", requirePermission("auth.read"), async (c) =>
    sendPage(c, await record(c, (db, actor) => listAlbums(db, actor, c.env ?? {}, pageRequest(c)))));
  routes.get("/albums/:id", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => getAlbum(db, actor, c.env ?? {}, c.req.param("id")))));
  // Marketing › Overview's "Content to review" card: the New items.
  routes.get("/review", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => listContentToReview(db, actor, c.env ?? {}))));
  routes.get("/items", requirePermission("auth.read"), async (c) => {
    const album = albumIdSchema.safeParse(queryParam(c, "album") ?? "");
    if (!album.success) throw new ApiError(400, "INVALID_FILTER", "Unknown album.");
    const status = queryParam(c, "status");
    const parsedStatus = status ? contentStatusSchema.safeParse(status) : undefined;
    if (parsedStatus && !parsedStatus.success) throw new ApiError(400, "INVALID_FILTER", "Unknown status.");
    return sendPage(c, await record(c, (db, actor) => listItems(db, actor, c.env ?? {}, album.data, parsedStatus?.data, pageRequest(c))));
  });
  routes.post("/uploads", requirePermission(contentUploadAction), async (c) => {
    const input = await parseBody(c, contentUploadRequestSchema);
    return c.json(await record(c, (db, actor) => startMediaUpload(db, actor, c.env ?? {}, input)), 201);
  });
  routes.post("/uploads/:id/complete", requirePermission(contentUploadAction), async (c) =>
    c.json(await record(c, (db, actor) => completeMediaUpload(db, actor, c.env ?? {}, idParam(c, "Upload")))));
  routes.post("/status", requirePermission("marketing.write"), async (c) => {
    const { ids, status } = await parseBody(c, contentStatusChangeSchema);
    return c.json(await record(c, (db, actor) => setStatus(db, actor, ids, status)));
  });
  routes.post("/move", requirePermission("marketing.write"), async (c) => {
    const { ids, album } = await parseBody(c, contentMoveSchema);
    return c.json(await record(c, (db, actor) => moveItems(db, actor, ids, album)));
  });
  // An event's Operations page: its photos and videos (the event's album) with
  // its other files. Each item's own rules decide who may change it.
  routes.get("/events/:id", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => listEventContent(db, actor, c.env ?? {}, idParam(c, "Event"), pageRequest(c)))));
  routes.patch("/events/:id/items/:itemId", requirePermission("events.read"), async (c) => {
    const { name } = await parseBody(c, eventContentChangeSchema);
    return c.json(await record(c, (db, actor) => renameEventContent(db, actor, c.env ?? {}, idParam(c, "Event"), idParam(c, "File", "itemId"), name)));
  });
  for (const action of ["archive", "restore"] as const)
    routes.post(`/events/:id/items/:itemId/${action}`, requirePermission("events.read"), async (c) =>
      c.json(await record(c, (db, actor) => archiveEventContent(db, actor, idParam(c, "Event"), idParam(c, "File", "itemId"), action === "restore"))));
  return routes;
}

import { Hono } from "hono";
import {
  albumIdSchema,
  contentMoveSchema,
  contentStatusChangeSchema,
  contentStatusSchema,
  contentUploadAction,
  contentUploadRequestSchema,
} from "../../../shared/content";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, idParam, parseBody, queryParam, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import {
  completeMediaUpload,
  listAlbums,
  listContentToReview,
  listItems,
  moveItems,
  setStatus,
  startMediaUpload,
} from "../../records/documents/content";

// /api/content: the content library. Every signed-in user lists,
// downloads and uploads; marketing.write sets statuses and moves items. Delete
// is POST /api/photos/:id/archive (marketing.write).
export function contentRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  routes.get("/albums", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => listAlbums(db, actor, c.env ?? {}))));
  // Marketing › Overview's "Content to review" card: the New items.
  routes.get("/review", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => listContentToReview(db, actor, c.env ?? {}))));
  routes.get("/items", requirePermission("auth.read"), async (c) => {
    const album = albumIdSchema.safeParse(queryParam(c, "album") ?? "");
    if (!album.success) throw new ApiError(400, "INVALID_FILTER", "Unknown album.");
    const status = queryParam(c, "status");
    const parsedStatus = status ? contentStatusSchema.safeParse(status) : undefined;
    if (parsedStatus && !parsedStatus.success) throw new ApiError(400, "INVALID_FILTER", "Unknown status.");
    return c.json(await record(c, (db, actor) => listItems(db, actor, c.env ?? {}, album.data, parsedStatus?.data)));
  });
  routes.post("/uploads", requirePermission(contentUploadAction), async (c) => {
    const input = await parseBody(c, contentUploadRequestSchema);
    return c.json(await record(c, (db, actor) => startMediaUpload(db, actor, c.env ?? {}, input)), 201);
  });
  routes.post("/uploads/:id/complete", requirePermission(contentUploadAction), async (c) =>
    c.json(await record(c, (db, actor) => completeMediaUpload(db, actor, c.env ?? {}, idParam(c, "Upload")))));
  routes.post("/status", requirePermission("marketing.write"), async (c) => {
    const { ids, status } = await parseBody(c, contentStatusChangeSchema);
    return c.json(await record(c, (db, actor) => setStatus(db, actor, c.env ?? {}, ids, status)));
  });
  routes.post("/move", requirePermission("marketing.write"), async (c) => {
    const { ids, album } = await parseBody(c, contentMoveSchema);
    return c.json(await record(c, (db, actor) => moveItems(db, actor, c.env ?? {}, ids, album)));
  });
  return routes;
}

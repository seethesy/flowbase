import { Hono } from "hono";
import { contentUploadAction } from "../../../shared/content";
import { photoMarkupInputSchema } from "../../../shared/photo-markup";
import { galleryAreaSchema, photoChangeSchema, photoFolderInputSchema } from "../../../shared/photos";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, archiveRoutes, idParam, pageRequest, parseBody, recordRunner, sendPage, type AppEnv, type RunWithDb } from "../../hono";
import { archivePhoto, changePhoto, createPhotoFolder, deletePhotoFolder, listPhotoFolders, listPhotos, renamePhotoFolder } from "../../records/documents/photos";
import { loadMarkup, saveMarkup } from "../../records/documents/photo-markup";

// /api/photos. Each gallery checks its own area (Kitchen, Inventory, Bar) in
// worker/records/documents/photos.ts, so the route guard is only the signed-in
// check every user passes. The folders are the content
// library's own albums: whoever uploads there makes, renames and deletes them.
export function photoRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  routes.get("/folders", requirePermission("marketing.read"), async (c) =>
    c.json(await record(c, (db, actor) => listPhotoFolders(db, actor))));
  routes.post("/folders", requirePermission(contentUploadAction), async (c) => {
    const { name } = await parseBody(c, photoFolderInputSchema);
    return c.json(await record(c, (db, actor) => createPhotoFolder(db, actor, name)), 201);
  });
  routes.patch("/folders/:id", requirePermission(contentUploadAction), async (c) => {
    const { name } = await parseBody(c, photoFolderInputSchema);
    return c.json(await record(c, (db, actor) => renamePhotoFolder(db, actor, idParam(c, "Photo folder"), name)));
  });
  routes.delete("/folders/:id", requirePermission(contentUploadAction), async (c) =>
    c.json(await record(c, (db, actor) => deletePhotoFolder(db, actor, idParam(c, "Photo folder")))));
  routes.get("/", requirePermission("auth.read"), async (c) => {
    const area = galleryAreaSchema.safeParse(c.req.query("area"));
    if (!area.success) throw new ApiError(400, "INVALID_FILTER", "Invalid photo gallery.");
    return sendPage(c, await record(c, (db, actor) => listPhotos(db, actor, c.env ?? {}, area.data, pageRequest(c))));
  });
  routes.patch("/:id", requirePermission("auth.read"), async (c) => {
    const change = await parseBody(c, photoChangeSchema);
    return c.json(await record(c, (db, actor) => changePhoto(db, actor, c.env ?? {}, idParam(c, "Photo"), change)));
  });
  // The drawing over a photo: the whole layer, saved against the version it
  // started from.
  routes.get("/:id/markup", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => loadMarkup(db, actor, idParam(c, "Photo")))));
  routes.put("/:id/markup", requirePermission("auth.read"), async (c) => {
    const input = await parseBody(c, photoMarkupInputSchema);
    return c.json(await record(c, (db, actor) => saveMarkup(db, actor, c.env ?? {}, idParam(c, "Photo"), input)));
  });
  archiveRoutes(routes, record, {
    path: "/:id", what: "Photo", guard: requirePermission("auth.read"),
    set: (db, actor, id, archived) => archivePhoto(db, actor, id, !archived),
  });
  return routes;
}

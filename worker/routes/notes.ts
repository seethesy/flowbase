import { Hono } from "hono";
import { noteCreateSchema, noteRenameSchema, noteSaveSchema, noteSourceSchema } from "../../shared/notes";
import { versionRestoreSchema } from "../../shared/version-history";
import { requirePermission } from "../auth";
import { idParam, parseBody, queryParam, recordRunner, sendPage, type AppEnv, type RunWithDb } from "../hono";
import {
  createNote,
  ensureSourceNote,
  getNote,
  getPinnedNote,
  listNotes,
  noteHistory,
  noteVersion,
  renameNote,
  restoreNoteVersion,
  saveNote,
  setNoteArchived,
  setNotePinned,
} from "../records/notes/notes-docs";

// Notes docs. Everyone signed in reads them (a Note shows to
// whoever can see its page); every write checks the doc's edit roles.
export function notesRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const signedIn = requirePermission("auth.read");
  routes.get("/", signedIn, async (c) => c.json(await record(c, (db, actor) => listNotes(db, actor))));
  routes.get("/pinned", signedIn, async (c) => c.json(await record(c, (db, actor) => getPinnedNote(db, actor))));
  routes.post("/", signedIn, async (c) => {
    const input = await parseBody(c, noteCreateSchema);
    return c.json(await record(c, (db, actor) => createNote(db, actor, input)), 201);
  });
  routes.post("/source", signedIn, async (c) => {
    const input = await parseBody(c, noteSourceSchema);
    return c.json(await record(c, (db, actor) => ensureSourceNote(db, actor, input)));
  });
  routes.get("/:id", signedIn, async (c) => {
    const id = idParam(c, "Note");
    return c.json(await record(c, (db, actor) => getNote(db, actor, id)));
  });
  routes.put("/:id", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const input = await parseBody(c, noteSaveSchema);
    return c.json(await record(c, (db, actor) => saveNote(db, actor, id, input)));
  });
  routes.patch("/:id", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const input = await parseBody(c, noteRenameSchema);
    return c.json(await record(c, (db, actor) => renameNote(db, actor, id, input)));
  });
  for (const [action, value] of [["archive", true], ["restore", false]] as const)
    routes.post(`/:id/${action}`, signedIn, async (c) => {
      const id = idParam(c, "Note");
      return c.json(await record(c, (db, actor) => setNoteArchived(db, actor, id, value)));
    });
  for (const [action, value] of [["pin", true], ["unpin", false]] as const)
    routes.post(`/:id/${action}`, signedIn, async (c) => {
      const id = idParam(c, "Note");
      return c.json(await record(c, (db, actor) => setNotePinned(db, actor, id, value)));
    });
  // History: saved versions grouped into sittings, 20 entries a
  // page; a version's text; Restore (the doc's edit roles, 403 otherwise).
  routes.get("/:id/history", signedIn, async (c) => {
    const id = idParam(c, "Note");
    return sendPage(c, await record(c, (db) => noteHistory(db, id, queryParam(c, "cursor"))));
  });
  routes.get("/:id/versions/:versionId", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const versionId = idParam(c, "Version", "versionId");
    return c.json(await record(c, (db) => noteVersion(db, id, versionId)));
  });
  routes.post("/:id/versions/:versionId/restore", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const versionId = idParam(c, "Version", "versionId");
    const input = await parseBody(c, versionRestoreSchema);
    return c.json(await record(c, (db, actor) => restoreNoteVersion(db, actor, id, versionId, input)));
  });
  return routes;
}

import { Hono } from "hono";
import type { Context } from "hono";
import { noteCreateSchema, notePlaceSchema, noteRenameSchema, noteSaveSchema, noteSourceSchema, type NoteDocSummary } from "../../shared/notes";
import { versionRestoreSchema } from "../../shared/version-history";
import { requirePermission } from "../auth";
import { idParam, notFound, parseBody, queryParam, recordRunner, sendPage, type AppEnv, type RunWithDb } from "../hono";
import { onlyFor, touches, unchanged } from "../realtime";
import {
  createNote,
  ensureSourceNote,
  getNote,
  getPinnedNote,
  listPlaceNotes,
  noteHistory,
  noteVersion,
  renameNote,
  restoreNoteVersion,
  saveNote,
  setNoteArchived,
  setNotePinned,
  tabNoteCounts,
} from "../records/notes/notes-docs";

// Notes. The routes ask only for a signed-in person: who may know of a note,
// and who may change it, is checked against the note and its place
// (worker/records/notes/notes-docs.ts).
export function notesRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const signedIn = requirePermission("auth.read");
  // Answers a change to a note. A personal note's is announced to its author
  // alone; a record's notes also show in its lists and menus.
  const changed = <T extends NoteDocSummary>(c: Context<AppEnv>, note: T, status: 200 | 201 = 200) => {
    if (note.space === "personal") onlyFor(c, c.get("actor").userId);
    else if (note.place.kind !== "page") touches(c, "record-notes");
    return c.json(note, status);
  };
  routes.get("/places/:kind/:key", signedIn, async (c) => {
    const place = notePlaceSchema.safeParse({ kind: c.req.param("kind"), key: c.req.param("key") });
    if (!place.success) throw notFound("Page");
    return c.json(await record(c, (db, actor) => listPlaceNotes(db, actor, place.data)));
  });
  routes.get("/tabs", signedIn, async (c) => c.json(await record(c, (db, actor) => tabNoteCounts(db, actor))));
  routes.get("/pinned", signedIn, async (c) => c.json(await record(c, (db, actor) => getPinnedNote(db, actor))));
  routes.post("/", signedIn, async (c) => {
    const input = await parseBody(c, noteCreateSchema);
    return changed(c, await record(c, (db, actor) => createNote(db, actor, input)), 201);
  });
  routes.post("/source", signedIn, async (c) => {
    const input = await parseBody(c, noteSourceSchema);
    // A read: at most it gives an older Note its doc, with the text it showed.
    unchanged(c);
    return c.json(await record(c, (db, actor) => ensureSourceNote(db, actor, input)));
  });
  routes.get("/:id", signedIn, async (c) => {
    const id = idParam(c, "Note");
    return c.json(await record(c, (db, actor) => getNote(db, actor, id)));
  });
  routes.put("/:id", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const input = await parseBody(c, noteSaveSchema);
    return changed(c, await record(c, (db, actor) => saveNote(db, actor, id, input)));
  });
  routes.patch("/:id", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const input = await parseBody(c, noteRenameSchema);
    return changed(c, await record(c, (db, actor) => renameNote(db, actor, id, input)));
  });
  for (const [action, value] of [["archive", true], ["restore", false]] as const)
    routes.post(`/:id/${action}`, signedIn, async (c) => {
      const id = idParam(c, "Note");
      return changed(c, await record(c, (db, actor) => setNoteArchived(db, actor, id, value)));
    });
  for (const [action, value] of [["pin", true], ["unpin", false]] as const)
    routes.post(`/:id/${action}`, signedIn, async (c) => {
      const id = idParam(c, "Note");
      return changed(c, await record(c, (db, actor) => setNotePinned(db, actor, id, value)));
    });
  // History: saved versions grouped into sittings, 20 entries a page; a
  // version's text; Restore (whoever may change the note, 403 otherwise).
  routes.get("/:id/history", signedIn, async (c) => {
    const id = idParam(c, "Note");
    return sendPage(c, await record(c, (db, actor) => noteHistory(db, actor, id, queryParam(c, "cursor"))));
  });
  routes.get("/:id/versions/:versionId", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const versionId = idParam(c, "Version", "versionId");
    return c.json(await record(c, (db, actor) => noteVersion(db, actor, id, versionId)));
  });
  routes.post("/:id/versions/:versionId/restore", signedIn, async (c) => {
    const id = idParam(c, "Note");
    const versionId = idParam(c, "Version", "versionId");
    const input = await parseBody(c, versionRestoreSchema);
    return changed(c, await record(c, (db, actor) => restoreNoteVersion(db, actor, id, versionId, input)));
  });
  return routes;
}

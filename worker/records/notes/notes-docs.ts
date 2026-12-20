import { and, asc, desc, eq, inArray, isNull, like, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { asLatest } from "../../../shared/page-grid";
import type { LayoutDoc } from "../../../shared/layout";
import {
  layoutNotes,
  mayEditNote,
  noteFromText,
  emptyNote,
  noteSourceKey,
  type NoteDoc,
  type NoteDocSummary,
  type NoteSave,
  type NoteSource,
  defaultNoteEditRoles,
  mayChangeNoteAccess,
} from "../../../shared/notes";
import type { VersionContent, VersionEntry, VersionRestore } from "../../../shared/version-history";
import { writeAudit } from "../../audit/log";
import { listVersions, readVersion, type VersionSource } from "../../audit/versions";
import type { Db, DbLike } from "../../db/client";
import { notesDocs, uiLayout, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import type { Page } from "../core/paging";

// Notes docs. Everyone signed in who can see the page reads a
// doc; its edit roles say who may change it, checked here on every write
// (403 otherwise). Admin may always edit. Creates, saves, renames, pins and
// deletes are audit-logged.

type Row = typeof notesDocs.$inferSelect;

const canEditNote = (actor: Actor, row: Pick<Row, "editRoles">) => mayEditNote(actor, row.editRoles);

const snapshot = (row: Row) => ({
  title: row.title, pinned: row.pinned, editRoles: row.editRoles, source: row.source,
  content: row.content, archivedAt: row.archivedAt?.toISOString() ?? null,
});

async function editorNames(db: DbLike, rows: Row[]) {
  const ids = [...new Set(rows.map((row) => row.updatedBy ?? row.createdBy).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map<string, string>();
  const found = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids));
  return new Map(found.map((user) => [user.id, user.name || user.email]));
}

const summary = (actor: Actor, row: Row, names: Map<string, string>): NoteDocSummary => {
  const editor = row.updatedBy ?? row.createdBy;
  return {
    id: row.id, title: row.title, pinned: row.pinned, editRoles: row.editRoles, source: row.source,
    updatedAt: row.updatedAt.toISOString(), updatedBy: editor ? (names.get(editor) ?? null) : null,
    canEdit: canEditNote(actor, row),
  };
};

async function toDoc(db: DbLike, actor: Actor, row: Row): Promise<NoteDoc> {
  return { ...summary(actor, row, await editorNames(db, [row])), content: row.content };
}

async function lockNote(tx: DbLike, id: string, live = true) {
  const [row] = await tx.select().from(notesDocs)
    .where(and(eq(notesDocs.id, id), live ? isNull(notesDocs.archivedAt) : undefined)).for("update");
  if (!row) throw notFound("Note");
  return row;
}

const requireEdit = (actor: Actor, row: Row) => {
  if (!canEditNote(actor, row)) throw forbidden();
};

// The Notes tab's list: every live doc, the pinned one first.
export async function listNotes(db: DbLike, actor: Actor): Promise<NoteDocSummary[]> {
  const rows = await db.select().from(notesDocs).where(isNull(notesDocs.archivedAt))
    .orderBy(desc(notesDocs.pinned), asc(sql`lower(${notesDocs.title})`), asc(notesDocs.id)).limit(500);
  const names = await editorNames(db, rows);
  return rows.map((row) => summary(actor, row, names));
}

export async function getNote(db: DbLike, actor: Actor, id: string): Promise<NoteDoc> {
  const [row] = await db.select().from(notesDocs).where(and(eq(notesDocs.id, id), isNull(notesDocs.archivedAt)));
  if (!row) throw notFound("Note");
  return toDoc(db, actor, row);
}

// The doc the Notes cards show; null with none pinned.
export async function getPinnedNote(db: DbLike, actor: Actor): Promise<NoteDoc | null> {
  const [row] = await db.select().from(notesDocs).where(and(eq(notesDocs.pinned, true), isNull(notesDocs.archivedAt)));
  return row ? toDoc(db, actor, row) : null;
}

// A new doc from a Notes tab: Admin, Technical and Sales Manager may edit it
// until an Admin changes that.
export async function createNote(db: Db, actor: Actor, input: { title: string }): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(notesDocs)
      .values({ title: input.title, content: emptyNote(), editRoles: [...defaultNoteEditRoles], createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "notes_doc", entityId: created.id, action: "create", before: null, after: snapshot(created) });
    return created;
  });
  return toDoc(db, actor, row);
}

// A body save (autosave, Ctrl/Cmd+S). A save made from an older version is
// refused with 409 STALE unless the person chose to overwrite.
const refuseStale = (current: Row, input: { updatedAt: string; force?: boolean }) => {
  if (!input.force && current.updatedAt.getTime() !== Date.parse(input.updatedAt))
    throw new ApiError(409, "STALE", "Someone else saved this note since you opened it. Reload it, or overwrite it with your version.");
};

export async function saveNote(db: Db, actor: Actor, id: string, input: NoteSave): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockNote(tx, id);
    requireEdit(actor, current);
    refuseStale(current, input);
    const [updated] = await tx.update(notesDocs)
      .set({ content: input.content, updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(eq(notesDocs.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "notes_doc", entityId: id, action: "update", before: snapshot(current), after: snapshot(updated) });
    return updated;
  });
  return toDoc(db, actor, row);
}

// History: the doc's saved versions grouped into sittings, with its
// renames, pins and deletes, read from its audit rows. Anyone who can read the
// doc sees it; only its edit roles restore.
const versionSource = (id: string): VersionSource => ({ entityType: "notes_doc", entityId: id, field: "content", restoredKey: "restoredFrom" });

async function readableNote(db: DbLike, id: string) {
  const [row] = await db.select({ id: notesDocs.id }).from(notesDocs).where(and(eq(notesDocs.id, id), isNull(notesDocs.archivedAt)));
  if (!row) throw notFound("Note");
}

export async function noteHistory(db: DbLike, id: string, cursor?: string): Promise<Page<VersionEntry>> {
  await readableNote(db, id);
  return listVersions(db, versionSource(id), cursor);
}

export async function noteVersion(db: DbLike, id: string, versionId: string): Promise<VersionContent> {
  await readableNote(db, id);
  return readVersion(db, versionSource(id), versionId);
}

// Restore saves the chosen version as a new save, version-checked like any
// save, and records which version it brought back (`restoredFrom`), so the
// text it replaced stays in the history and can be restored in turn.
export async function restoreNoteVersion(db: Db, actor: Actor, id: string, versionId: string, input: VersionRestore): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockNote(tx, id);
    requireEdit(actor, current);
    refuseStale(current, input);
    const version = await readVersion(tx, versionSource(id), versionId);
    const content = version.content ?? emptyNote();
    const [updated] = await tx.update(notesDocs)
      .set({ content, updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(eq(notesDocs.id, id)).returning();
    await writeAudit(tx, actor, {
      entityType: "notes_doc", entityId: id, action: "update",
      before: { ...snapshot(current), restoredFrom: null }, after: { ...snapshot(updated), restoredFrom: version.at },
    });
    return updated;
  });
  return toDoc(db, actor, row);
}

export async function renameNote(db: Db, actor: Actor, id: string, input: { title: string }): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockNote(tx, id);
    requireEdit(actor, current);
    const [updated] = await tx.update(notesDocs).set({ title: input.title, updatedBy: actor.userId })
      .where(eq(notesDocs.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "notes_doc", entityId: id, action: "update", before: snapshot(current), after: snapshot(updated) });
    return updated;
  });
  return toDoc(db, actor, row);
}

// Delete (archive) and Undo (restore) from a Notes tab. A deleted doc is no
// longer pinned, so it leaves the Notes cards.
export async function setNoteArchived(db: Db, actor: Actor, id: string, archived: boolean): Promise<NoteDocSummary> {
  const row = await db.transaction(async (tx) => {
    const current = await lockNote(tx, id, false);
    if (archived === Boolean(current.archivedAt)) throw notFound("Note");
    requireEdit(actor, current);
    const [updated] = await tx.update(notesDocs)
      .set({ archivedAt: archived ? new Date() : null, pinned: false, updatedBy: actor.userId })
      .where(eq(notesDocs.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "notes_doc", entityId: id, action: archived ? "archive" : "restore", before: snapshot(current), after: snapshot(updated) });
    return updated;
  });
  return summary(actor, row, await editorNames(db, [row]));
}

// Pin: pinning one unpins the current pinned doc; the database
// keeps at most one pinned (notes_docs_one_pinned_idx).
export async function setNotePinned(db: Db, actor: Actor, id: string, pinned: boolean): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockNote(tx, id);
    requireEdit(actor, current);
    if (pinned) {
      const previous = await tx.update(notesDocs).set({ pinned: false, updatedBy: actor.userId })
        .where(and(eq(notesDocs.pinned, true), sql`${notesDocs.id} <> ${id}`)).returning();
      for (const old of previous)
        await writeAudit(tx, actor, { entityType: "notes_doc", entityId: old.id, action: "update", before: { pinned: true }, after: { pinned: false } });
    }
    if (current.pinned === pinned) return current;
    const [updated] = await tx.update(notesDocs).set({ pinned, updatedBy: actor.userId })
      .where(eq(notesDocs.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "notes_doc", entityId: id, action: "update", before: { pinned: current.pinned }, after: { pinned } });
    return updated;
  });
  return toDoc(db, actor, row);
}

// A Note on a page: its doc, made on first read from the saved layout's
// Note when it has none yet, so an older static note keeps its
// text. Such a doc is editable by Admin only until the Admin changes that.
export async function ensureSourceNote(db: Db, actor: Actor, input: NoteSource): Promise<NoteDoc> {
  const source = noteSourceKey(input.pageKey, input.itemId);
  const [existing] = await db.select().from(notesDocs).where(and(eq(notesDocs.source, source), isNull(notesDocs.archivedAt)));
  if (existing) return toDoc(db, actor, existing);
  const [layout] = await db.select().from(uiLayout).where(eq(uiLayout.pageKey, input.pageKey));
  const note = layout ? layoutNotes(asLatest(layout.layout)).find((each) => each.itemId === input.itemId && !each.gone) : undefined;
  if (!note) throw notFound("Note");
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(notesDocs)
      .values({
        title: note.title || "Note", content: noteFromText(note.text), editRoles: note.editRoles === undefined ? ["admin"] : note.editRoles,
        source, createdBy: actor.userId, updatedBy: actor.userId,
      })
      .onConflictDoNothing({ target: notesDocs.source })
      .returning();
    if (created)
      await writeAudit(tx, actor, { entityType: "notes_doc", entityId: created.id, action: "create", before: null, after: snapshot(created) });
    return created;
  });
  if (row) return toDoc(db, actor, row);
  const [raced] = await db.select().from(notesDocs).where(eq(notesDocs.source, source));
  if (!raced || raced.archivedAt) throw notFound("Note");
  return toDoc(db, actor, raced);
}

// A Note added in live edit: Admin's choice of who can edit (an older
// Note has none: Admin only); anyone else's gets the default roles.
const newNoteEditRoles = (actor: Actor, chosen: string[] | null | undefined): string[] | null =>
  !mayChangeNoteAccess(actor) ? [...defaultNoteEditRoles] : chosen === undefined ? ["admin"] : chosen;

// Saving a page layout keeps its Notes' docs in step, in the same
// transaction: a new Note gets its doc, a Note's title and Who can edit are
// copied to its doc, and deleting a Note archives its doc (restoring the Note
// from Deleted items restores it).
export async function syncLayoutNotes(tx: DbLike, actor: Actor, pageKey: string, layout: LayoutDoc | null) {
  const notes = layout ? layoutNotes(layout) : [];
  const rows = await tx.select().from(notesDocs).where(like(notesDocs.source, `${pageKey.replace(/[\\%_]/g, "\\$&")}:%`)).for("update");
  const bySource = new Map(rows.map((row) => [row.source!, row]));
  const placed = new Set<string>();
  for (const note of notes) {
    const source = noteSourceKey(pageKey, note.itemId);
    placed.add(source);
    const row = bySource.get(source);
    if (!row) {
      if (note.gone) continue;
      const [created] = await tx.insert(notesDocs).values({
        title: note.title || "Note", content: noteFromText(note.text), editRoles: newNoteEditRoles(actor, note.editRoles),
        source, createdBy: actor.userId, updatedBy: actor.userId,
      }).returning();
      await writeAudit(tx, actor, { entityType: "notes_doc", entityId: created.id, action: "create", before: null, after: snapshot(created) });
      continue;
    }
    const changes: Partial<typeof notesDocs.$inferInsert> = {};
    if (note.gone !== Boolean(row.archivedAt)) {
      changes.archivedAt = note.gone ? new Date() : null;
      if (note.gone) changes.pinned = false;
    }
    if (note.title && note.title !== row.title) changes.title = note.title;
    // Only an Admin changes who can edit.
    if (mayChangeNoteAccess(actor) && note.editRoles !== undefined && JSON.stringify(note.editRoles) !== JSON.stringify(row.editRoles)) changes.editRoles = note.editRoles;
    if (!Object.keys(changes).length) continue;
    const [updated] = await tx.update(notesDocs).set({ ...changes, updatedBy: actor.userId }).where(eq(notesDocs.id, row.id)).returning();
    await writeAudit(tx, actor, {
      entityType: "notes_doc", entityId: row.id,
      action: changes.archivedAt !== undefined ? (changes.archivedAt ? "archive" : "restore") : "update",
      before: snapshot(row), after: snapshot(updated),
    });
  }
  // A Note purged from the layout (or the page reset) archives its doc.
  for (const row of rows)
    if (!placed.has(row.source!) && !row.archivedAt) {
      const [updated] = await tx.update(notesDocs).set({ archivedAt: new Date(), pinned: false, updatedBy: actor.userId })
        .where(eq(notesDocs.id, row.id)).returning();
      await writeAudit(tx, actor, { entityType: "notes_doc", entityId: row.id, action: "archive", before: snapshot(row), after: snapshot(updated) });
    }
}

import { and, asc, desc, eq, getTableColumns, inArray, isNull, like, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { asLatest } from "../../../shared/page-grid";
import type { LayoutDoc } from "../../../shared/layout";
import {
  layoutNotes,
  mayEditNote,
  noteFromText,
  emptyNote,
  noteSourceKey,
  type NoteCreate,
  type NoteDoc,
  type NoteDocSummary,
  type NotePlace,
  type NoteRecordKind,
  type NoteSave,
  type NoteSource,
  type PlaceNotes,
  defaultNoteEditRoles,
  mayChangeNoteAccess,
} from "../../../shared/notes";
import type { VersionContent, VersionEntry, VersionRestore } from "../../../shared/version-history";
import { seesContacts } from "../../../shared/visibility";
import { auditVersionRows, pageVersions, readAuditVersion } from "../../audit/versions";
import type { Db, DbLike } from "../../db/client";
import { notesDocs, uiLayout, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can, type Action } from "../../policy";
import type { Page } from "../core/paging";
import { findVisibleEvent } from "../events/events";
import { findVisibleLead } from "../leads/leads";
import { findVisibleProposal } from "../sales/proposals";
import { findListedStaff } from "../staff/staff";
import { recordNoteChange, type NoteRow } from "./note-store";
import { personalVersionRows, readPersonalVersion } from "./personal-versions";

// The notes API's reads and writes. Every one of them starts from who may know
// the note exists, checked here:
//
// - A personal note: its author. Anyone else, Admin included, gets the 404 a
//   missing note gives.
// - A Company note on a page: everyone signed in. Its edit roles say who may
//   change it (403 otherwise), Admin always.
// - A Company note on an event, a lead or a proposal: whoever may open the record (404
//   otherwise). Whoever may edit the record may change it.
// - A Company note about a person, on their profile: whoever reads Contact
//   details (404 otherwise, for the person themselves too). Whoever manages
//   users may change it.
//
// Nothing here changes a note's space or place.

// A record's own rules, which its Company notes follow.
const records: Record<NoteRecordKind, {
  name: string; read: Action; write: Action; column: "eventId" | "leadId" | "proposalId" | "staffId";
  // Who reads its Company notes, when not everyone who opens it does.
  readCompany?: (actor: Actor) => boolean;
  find: (db: DbLike, actor: Actor, id: string) => Promise<unknown>;
}> = {
  event: { name: "Event", read: "events.read", write: "events.write", column: "eventId", find: findVisibleEvent },
  lead: { name: "Lead", read: "leads.read", write: "leads.update", column: "leadId", find: findVisibleLead },
  proposal: { name: "Proposal", read: "proposals.read", write: "proposals.write", column: "proposalId", find: findVisibleProposal },
  staff: { name: "Staff member", read: "staff.read", write: "users.manage", column: "staffId", readCompany: seesContacts, find: (db, _actor, id) => findListedStaff(db, id) },
};
const readsCompany = (actor: Actor, kind: NoteRecordKind) => records[kind].readCompany?.(actor) ?? true;
const writesCompany = (actor: Actor, kind: NoteRecordKind) => readsCompany(actor, kind) && can(actor, records[kind].write);
async function openRecord(db: DbLike, actor: Actor, kind: NoteRecordKind, id: string) {
  if (!can(actor, records[kind].read)) throw notFound(records[kind].name);
  await records[kind].find(db, actor, id);
}

type ListedNote = Omit<NoteRow, "content">;
// A list leaves the text out.
const { content: _content, ...listedColumns } = getTableColumns(notesDocs);
void _content;

const placeOf = (row: ListedNote): NoteDocSummary["place"] =>
  row.eventId ? { kind: "event", key: row.eventId }
    : row.leadId ? { kind: "lead", key: row.leadId }
      : row.proposalId ? { kind: "proposal", key: row.proposalId }
        : row.staffId ? { kind: "staff", key: row.staffId }
          : { kind: "page", key: row.page };

// Whether the actor may change a note they may read.
function mayChange(actor: Actor, row: ListedNote): boolean {
  if (row.space === "personal") return true;
  const { kind } = placeOf(row);
  return kind === "page" ? mayEditNote(actor, row.editRoles) : writesCompany(actor, kind);
}

async function requireReadable(db: DbLike, actor: Actor, row: ListedNote | undefined) {
  if (!row) throw notFound("Note");
  if (row.space === "personal") {
    if (row.ownerId !== actor.userId) throw notFound("Note");
    return;
  }
  const { kind, key } = placeOf(row);
  if (kind === "page") return;
  if (!readsCompany(actor, kind)) throw notFound("Note");
  try {
    await openRecord(db, actor, kind, key!);
  } catch (error) {
    // A record they can't open says nothing about its notes.
    if (error instanceof ApiError) throw notFound("Note");
    throw error;
  }
}

async function readable(db: DbLike, actor: Actor, id: string): Promise<NoteRow> {
  const [row] = await db.select().from(notesDocs).where(and(eq(notesDocs.id, id), isNull(notesDocs.archivedAt)));
  await requireReadable(db, actor, row);
  return row;
}

// The note locked for a change, which the actor may make.
async function lockForChange(tx: DbLike, actor: Actor, id: string, { deleted = false } = {}): Promise<NoteRow> {
  const [row] = await tx.select().from(notesDocs)
    .where(and(eq(notesDocs.id, id), deleted ? undefined : isNull(notesDocs.archivedAt))).for("update");
  await requireReadable(tx, actor, row);
  if (!mayChange(actor, row)) throw forbidden();
  return row;
}

async function namesOf(db: DbLike, rows: ListedNote[]) {
  const ids = [...new Set(rows.flatMap((row) => [row.createdBy, row.updatedBy]).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map<string, string>();
  const found = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids));
  return new Map(found.map((user) => [user.id, user.name || user.email]));
}

const summary = (actor: Actor, row: ListedNote, names: Map<string, string>): NoteDocSummary => {
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  return {
    id: row.id, title: row.title, space: row.space, place: placeOf(row), pinned: row.pinned, editRoles: row.editRoles,
    // A record's first note keeps its marker to itself: it isn't a page's Note.
    source: placeOf(row).kind === "page" ? row.source : null,
    createdBy: nameOf(row.createdBy), updatedAt: row.updatedAt.toISOString(), updatedBy: nameOf(row.updatedBy ?? row.createdBy),
    canEdit: mayChange(actor, row),
  };
};

async function toDoc(db: DbLike, actor: Actor, row: NoteRow): Promise<NoteDoc> {
  return { ...summary(actor, row, await namesOf(db, [row])), content: row.content };
}

// A place's notes, each space on its own: the Company notes of whoever may read
// them there, and the reader's own. A record's newest change comes first;
// the pages' Company notes, which every Notes tab lists alike, are by title,
// the pinned one first.
export async function listPlaceNotes(db: DbLike, actor: Actor, place: NotePlace): Promise<PlaceNotes> {
  if (place.kind !== "page") await openRecord(db, actor, place.kind, place.key);
  const at = place.kind === "page" ? null : eq(notesDocs[records[place.kind].column], place.key);
  const newest = [desc(notesDocs.updatedAt), desc(notesDocs.id)];
  const list = (where: ReturnType<typeof and>, order: typeof newest) =>
    db.select(listedColumns).from(notesDocs).where(and(isNull(notesDocs.archivedAt), where)).orderBy(...order).limit(500);
  const mayRead = place.kind === "page" || readsCompany(actor, place.kind);
  const company = !mayRead ? [] : await list(
    and(eq(notesDocs.space, "company"), at ?? and(...Object.values(records).map(({ column }) => isNull(notesDocs[column])))),
    at ? newest : [desc(notesDocs.pinned), asc(sql`lower(${notesDocs.title})`), asc(notesDocs.id)],
  );
  const personal = await list(
    and(eq(notesDocs.space, "personal"), eq(notesDocs.ownerId, actor.userId), at ?? (place.kind === "page" ? eq(notesDocs.page, place.key) : undefined)),
    newest,
  );
  const names = await namesOf(db, [...company, ...personal]);
  const listed = (rows: ListedNote[]) => ({ count: rows.length, notes: rows.map((row) => summary(actor, row, names)) });
  return {
    canAdd: place.kind === "page" || writesCompany(actor, place.kind),
    readsCompany: mayRead,
    company: listed(company),
    personal: listed(personal),
  };
}

export async function getNote(db: DbLike, actor: Actor, id: string): Promise<NoteDoc> {
  return toDoc(db, actor, await readable(db, actor, id));
}

// The note the Notes cards show; null with none pinned. The database lets only
// a page's Company note be pinned.
export async function getPinnedNote(db: DbLike, actor: Actor): Promise<NoteDoc | null> {
  const [row] = await db.select().from(notesDocs)
    .where(and(eq(notesDocs.pinned, true), eq(notesDocs.space, "company"), isNull(notesDocs.archivedAt)));
  return row ? toDoc(db, actor, row) : null;
}

// A new note in one of a place's spaces. A page's Company note is edited by
// Admin, Technical and Sales Manager until an Admin changes that.
export async function createNote(db: Db, actor: Actor, { title, space, place }: NoteCreate): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    if (place.kind !== "page") {
      await openRecord(tx, actor, place.kind, place.key);
      if (space === "company" && !writesCompany(actor, place.kind)) throw forbidden();
    }
    const [created] = await tx.insert(notesDocs)
      .values({
        title, space, content: emptyNote(), createdBy: actor.userId, updatedBy: actor.userId,
        ...(place.kind !== "page" && { [records[place.kind].column]: place.key }),
        ...(space === "personal" && { ownerId: actor.userId, ...(place.kind === "page" && { page: place.key }) }),
        ...(space === "company" && place.kind === "page" && { editRoles: [...defaultNoteEditRoles] }),
      })
      .returning();
    await recordNoteChange(tx, actor, { before: null, after: created, kind: "create" });
    return created;
  });
  return toDoc(db, actor, row);
}

// A save made from an older version is refused with 409 STALE unless the person
// chose to overwrite.
const refuseStale = (current: NoteRow, input: { updatedAt: string; force?: boolean }) => {
  if (!input.force && current.updatedAt.getTime() !== Date.parse(input.updatedAt))
    throw new ApiError(409, "STALE", "Someone else saved this note since you opened it. Reload it, or overwrite it with your version.");
};

export async function saveNote(db: Db, actor: Actor, id: string, input: NoteSave): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockForChange(tx, actor, id);
    refuseStale(current, input);
    const [updated] = await tx.update(notesDocs)
      .set({ content: input.content, updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(eq(notesDocs.id, id)).returning();
    await recordNoteChange(tx, actor, { before: current, after: updated, kind: "edit" });
    return updated;
  });
  return toDoc(db, actor, row);
}

// History: the note's saved versions grouped into sittings. Whoever reads the
// note sees it; whoever may change the note restores.
export async function noteHistory(db: DbLike, actor: Actor, id: string, cursor?: string): Promise<Page<VersionEntry>> {
  const note = await readable(db, actor, id);
  return pageVersions(note.space === "personal" ? personalVersionRows(db, id) : auditVersionRows(db, id), cursor);
}

const readVersionOf = (db: DbLike, note: NoteRow, versionId: string): Promise<VersionContent> =>
  note.space === "personal" ? readPersonalVersion(db, note.id, versionId) : readAuditVersion(db, note.id, versionId);

export async function noteVersion(db: DbLike, actor: Actor, id: string, versionId: string): Promise<VersionContent> {
  return readVersionOf(db, await readable(db, actor, id), versionId);
}

// Restore saves the chosen version as a new save, version-checked like any
// save, and records which version it brought back, so the text it replaced
// stays in the history and can be restored in turn.
export async function restoreNoteVersion(db: Db, actor: Actor, id: string, versionId: string, input: VersionRestore): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockForChange(tx, actor, id);
    refuseStale(current, input);
    const version = await readVersionOf(tx, current, versionId);
    const content = (version.content as NoteRow["content"] | null) ?? emptyNote();
    const [updated] = await tx.update(notesDocs)
      .set({ content, updatedBy: actor.userId, updatedAt: sql`now()` })
      .where(eq(notesDocs.id, id)).returning();
    await recordNoteChange(tx, actor, { before: current, after: updated, kind: "restore", restoredFrom: version.at });
    return updated;
  });
  return toDoc(db, actor, row);
}

export async function renameNote(db: Db, actor: Actor, id: string, input: { title: string }): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockForChange(tx, actor, id);
    if (current.title === input.title) return current;
    const [updated] = await tx.update(notesDocs).set({ title: input.title, updatedBy: actor.userId })
      .where(eq(notesDocs.id, id)).returning();
    await recordNoteChange(tx, actor, { before: current, after: updated, kind: "settings" });
    return updated;
  });
  return toDoc(db, actor, row);
}

// Delete (archive) and Undo (restore). A deleted note is no longer pinned, so
// it leaves the Notes cards.
export async function setNoteArchived(db: Db, actor: Actor, id: string, archived: boolean): Promise<NoteDocSummary> {
  const row = await db.transaction(async (tx) => {
    const current = await lockForChange(tx, actor, id, { deleted: true });
    if (archived === Boolean(current.archivedAt)) throw notFound("Note");
    const [updated] = await tx.update(notesDocs)
      .set({ archivedAt: archived ? new Date() : null, pinned: false, updatedBy: actor.userId })
      .where(eq(notesDocs.id, id)).returning();
    await recordNoteChange(tx, actor, { before: current, after: updated, kind: archived ? "archive" : "unarchive" });
    return updated;
  });
  return summary(actor, row, await namesOf(db, [row]));
}

// Pin: pinning a note unpins the one pinned before; the database keeps at most
// one (notes_docs_one_pinned_idx). Only a page's Company note can be pinned.
export async function setNotePinned(db: Db, actor: Actor, id: string, pinned: boolean): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const current = await lockForChange(tx, actor, id);
    if (current.space === "personal" || placeOf(current).kind !== "page")
      throw new ApiError(400, "INVALID_REQUEST", "Only a Company note on a page can be pinned.");
    if (pinned) {
      const previous = await tx.update(notesDocs).set({ pinned: false, updatedBy: actor.userId })
        .where(and(eq(notesDocs.pinned, true), sql`${notesDocs.id} <> ${id}`)).returning();
      for (const old of previous)
        await recordNoteChange(tx, actor, { before: { ...old, pinned: true }, after: old, kind: "settings" });
    }
    if (current.pinned === pinned) return current;
    const [updated] = await tx.update(notesDocs).set({ pinned, updatedBy: actor.userId })
      .where(eq(notesDocs.id, id)).returning();
    await recordNoteChange(tx, actor, { before: current, after: updated, kind: "settings" });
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
      await recordNoteChange(tx, actor, { before: null, after: created, kind: "create" });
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
      await recordNoteChange(tx, actor, { before: null, after: created, kind: "create" });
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
    await recordNoteChange(tx, actor, {
      before: row, after: updated,
      kind: changes.archivedAt === undefined ? "settings" : changes.archivedAt ? "archive" : "unarchive",
    });
  }
  // A Note purged from the layout (or the page reset) archives its doc.
  for (const row of rows)
    if (!placed.has(row.source!) && !row.archivedAt) {
      const [updated] = await tx.update(notesDocs).set({ archivedAt: new Date(), pinned: false, updatedBy: actor.userId })
        .where(eq(notesDocs.id, row.id)).returning();
      await recordNoteChange(tx, actor, { before: row, after: updated, kind: "archive" });
    }
}

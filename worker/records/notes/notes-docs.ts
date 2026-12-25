import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, like, or, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { areaNoteKeys } from "../../../shared/area-notes";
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
  type TabNoteCount,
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
import { stopAt, type Limited, type Page } from "../core/paging";
import { findVisibleEvent } from "../events/events";
import { mayWriteInfluencerNotes } from "../home/influencers";
import { mayWriteItemNotes } from "../inventory/inventory-items";
import { mayWriteVendorNotes } from "../inventory/vendors";
import { findVisibleLead } from "../leads/leads";
import { findVisibleClient } from "../sales/clients";
import { findVisibleProposal } from "../sales/proposals";
import { findListedStaff } from "../staff/staff";
import { mayWriteTaskNotes } from "../tasks/tasks";
import { recordNoteChange, type NoteRow } from "./note-store";
import { personalVersionRows, readPersonalVersion } from "./personal-versions";

// The notes API's reads and writes. Every one of them starts from who may know
// the note exists, checked here:
//
// - A personal note: its author. Anyone else, Admin included, gets the 404 a
//   missing note gives.
// - A Company note on a page: everyone signed in. Its edit roles say who may
//   change it (403 otherwise), Admin always.
// - A Company note on a record (an event, a lead, a proposal, a task, an
//   influencer, a client, a vendor or an inventory item): whoever may open the
//   record (404 otherwise). Whoever may edit the record may change it; a
//   task's notes are also its assignees' to change.
// - A Company note about a person, on their profile: whoever reads Contact
//   details (404 otherwise, for the person themselves too). Whoever manages
//   users may change it.
// - A Company note on a Marketing tab: everyone who sees Marketing reads and
//   changes it.
//
// Nothing here changes a note's space or place.

// A place's own rules, which its Company notes follow: `open` throws the
// place's 404 for someone who may not open it at all, and answers whether the
// reader may edit it.
type PlaceRule = {
  name: string;
  column: "eventId" | "leadId" | "proposalId" | "staffId" | "taskId" | "influencerId" | "clientId" | "vendorId" | "itemId" | "tab";
  open: (db: DbLike, actor: Actor, key: string) => Promise<boolean>;
  // Who reads its Company notes, when not everyone who opens it does.
  readCompany?: (actor: Actor) => boolean;
};
// A place opened by one permission and a finder, and edited by another.
const guarded = (name: string, read: Action, write: Action, find: (db: DbLike, actor: Actor, key: string) => Promise<unknown>) =>
  async (db: DbLike, actor: Actor, key: string) => {
    if (!can(actor, read)) throw notFound(name);
    await find(db, actor, key);
    return can(actor, write);
  };
// A place whose own module answers who writes its notes.
const readBy = (name: string, read: Action, mayWrite: (db: DbLike, actor: Actor, key: string) => Promise<boolean>) =>
  async (db: DbLike, actor: Actor, key: string) => {
    if (!can(actor, read)) throw notFound(name);
    return mayWrite(db, actor, key);
  };
const records: Record<NoteRecordKind, PlaceRule> = {
  event: { name: "Event", column: "eventId", open: guarded("Event", "events.read", "events.write", findVisibleEvent) },
  lead: { name: "Lead", column: "leadId", open: guarded("Lead", "leads.read", "leads.update", findVisibleLead) },
  proposal: { name: "Proposal", column: "proposalId", open: guarded("Proposal", "proposals.read", "proposals.write", findVisibleProposal) },
  staff: {
    name: "Staff member", column: "staffId", readCompany: seesContacts,
    open: guarded("Staff member", "staff.read", "users.manage", (db, _actor, id) => findListedStaff(db, id)),
  },
  task: { name: "Task", column: "taskId", open: readBy("Task", "tasks.read", mayWriteTaskNotes) },
  influencer: { name: "Influencer", column: "influencerId", open: readBy("Influencer", "marketing.read", mayWriteInfluencerNotes) },
  client: { name: "Client", column: "clientId", open: guarded("Client", "clients.read", "clients.write", findVisibleClient) },
  vendor: { name: "Vendor", column: "vendorId", open: readBy("Vendor", "vendors.read", mayWriteVendorNotes) },
  // The item's list names its own read permission.
  item: { name: "Item", column: "itemId", open: mayWriteItemNotes },
  // A Marketing tab's notes are typed by everyone who sees Marketing.
  tab: { name: "Page", column: "tab", open: guarded("Page", "marketing.read", "marketing.read", async () => undefined) },
};
const readsCompany = (actor: Actor, kind: NoteRecordKind) => records[kind].readCompany?.(actor) ?? true;
// Opens the place (its 404 for someone who may not), and answers whether the
// reader may change its Company notes: whoever reads them and may edit it.
async function openRecord(db: DbLike, actor: Actor, kind: NoteRecordKind, key: string) {
  const edits = await records[kind].open(db, actor, key);
  return edits && readsCompany(actor, kind);
}

type ListedNote = Omit<NoteRow, "content">;
// A list leaves the text out.
const { content: _content, ...listedColumns } = getTableColumns(notesDocs);
void _content;

const recordKinds = Object.keys(records) as NoteRecordKind[];
const placeOf = (row: ListedNote): NoteDocSummary["place"] => {
  const kind = recordKinds.find((each) => row[records[each].column] !== null);
  return kind ? { kind, key: row[records[kind].column] } : { kind: "page", key: row.page };
};
// The pages' notes: on no record, no person's profile and no Marketing tab.
const onNoRecord = and(...recordKinds.map((kind) => isNull(notesDocs[records[kind].column])));
// A record's first note is marked "<kind>:<id>" in `source`, where a page's
// Note is marked "<page key>:<item id>". A kind is therefore no page key: no
// page's Notes are looked up or kept in step under one, so a record's notes
// are reached only through the record's own rules.
const isRecordKind = (pageKey: string) => (recordKinds as string[]).includes(pageKey);

// A note the actor may read, and whether they may change it. Anyone else gets
// the 404 a missing note gives.
async function requireReadable(db: DbLike, actor: Actor, row: ListedNote | undefined): Promise<boolean> {
  if (!row) throw notFound("Note");
  if (row.space === "personal") {
    if (row.ownerId !== actor.userId) throw notFound("Note");
    return true;
  }
  const { kind, key } = placeOf(row);
  if (kind === "page") return mayEditNote(actor, row.editRoles);
  if (!readsCompany(actor, kind)) throw notFound("Note");
  try {
    return await openRecord(db, actor, kind, key!);
  } catch (error) {
    // A record they can't open says nothing about its notes.
    if (error instanceof ApiError) throw notFound("Note");
    throw error;
  }
}

type Read = { row: NoteRow; canEdit: boolean };
async function readable(db: DbLike, actor: Actor, id: string): Promise<Read> {
  const [row] = await db.select().from(notesDocs).where(and(eq(notesDocs.id, id), isNull(notesDocs.archivedAt)));
  return { row, canEdit: await requireReadable(db, actor, row) };
}

// The note locked for a change, which the actor may make.
async function lockForChange(tx: DbLike, actor: Actor, id: string, { deleted = false } = {}): Promise<NoteRow> {
  const [row] = await tx.select().from(notesDocs)
    .where(and(eq(notesDocs.id, id), deleted ? undefined : isNull(notesDocs.archivedAt))).for("update");
  if (!(await requireReadable(tx, actor, row))) throw forbidden();
  return row;
}

async function namesOf(db: DbLike, rows: ListedNote[]) {
  const ids = [...new Set(rows.flatMap((row) => [row.createdBy, row.updatedBy]).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map<string, string>();
  const found = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids));
  return new Map(found.map((user) => [user.id, user.name || user.email]));
}

const summary = (row: ListedNote, names: Map<string, string>, canEdit: boolean): NoteDocSummary => {
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  return {
    id: row.id, title: row.title, space: row.space, place: placeOf(row), pinned: row.pinned, editRoles: row.editRoles,
    // A record's first note keeps its marker to itself: it isn't a page's Note.
    source: placeOf(row).kind === "page" ? row.source : null,
    createdBy: nameOf(row.createdBy), updatedAt: row.updatedAt.toISOString(), updatedBy: nameOf(row.updatedBy ?? row.createdBy),
    canEdit,
  };
};

async function toDoc(db: DbLike, row: NoteRow, canEdit: boolean): Promise<NoteDoc> {
  return { ...summary(row, await namesOf(db, [row]), canEdit), content: row.content };
}
// A page's Company note: its edit roles say who may change it.
const pageDoc = (db: DbLike, actor: Actor, row: NoteRow) => toDoc(db, row, mayEditNote(actor, row.editRoles));

// A place's notes, each space on its own: the Company notes of whoever may read
// them there, and the reader's own. A record's newest change comes first;
// the pages' Company notes, which every Notes tab lists alike, are by title,
// the pinned one first.
const MAX_LISTED = 500;
export async function listPlaceNotes(db: DbLike, actor: Actor, place: NotePlace): Promise<PlaceNotes> {
  const mayWrite = place.kind === "page" || await openRecord(db, actor, place.kind, place.key);
  const at = place.kind === "page" ? null : eq(notesDocs[records[place.kind].column], place.key);
  const newest = [desc(notesDocs.updatedAt), desc(notesDocs.id)];
  const list = async (where: ReturnType<typeof and>, order: typeof newest) => stopAt(
    await db.select(listedColumns).from(notesDocs).where(and(isNull(notesDocs.archivedAt), where)).orderBy(...order).limit(MAX_LISTED + 1),
    MAX_LISTED,
  );
  const mayRead = place.kind === "page" || readsCompany(actor, place.kind);
  const company = !mayRead ? { rows: [], more: false } : await list(
    and(eq(notesDocs.space, "company"), at ?? onNoRecord),
    at ? newest : [desc(notesDocs.pinned), asc(sql`lower(${notesDocs.title})`), asc(notesDocs.id)],
  );
  const personal = await list(
    and(eq(notesDocs.space, "personal"), eq(notesDocs.ownerId, actor.userId), at ?? (place.kind === "page" ? eq(notesDocs.page, place.key) : undefined)),
    newest,
  );
  const names = await namesOf(db, [...company.rows, ...personal.rows]);
  const listed = ({ rows, more }: Limited<ListedNote>, canEdit: (row: ListedNote) => boolean) =>
    ({ count: rows.length, more, notes: rows.map((row) => summary(row, names, canEdit(row))) });
  return {
    canAdd: mayWrite,
    readsCompany: mayRead,
    company: listed(company, (row) => (place.kind === "page" ? mayEditNote(actor, row.editRoles) : mayWrite)),
    personal: listed(personal, () => true),
  };
}

// Marketing › Notes' Tab notes: how many notes each Marketing tab holds for
// the reader, the Company ones and their own, in the tabs' order. A tab with
// none is left out.
export async function tabNoteCounts(db: DbLike, actor: Actor): Promise<TabNoteCount[]> {
  if (!can(actor, "marketing.read")) throw notFound("Page");
  const rows = await db
    .select({ tab: notesDocs.tab, space: notesDocs.space, count: sql<number>`count(*)::int` })
    .from(notesDocs)
    .where(and(isNotNull(notesDocs.tab), isNull(notesDocs.archivedAt), or(eq(notesDocs.space, "company"), eq(notesDocs.ownerId, actor.userId))))
    .groupBy(notesDocs.tab, notesDocs.space);
  const count = (key: string, space: string) => rows.find((row) => row.tab === key && row.space === space)?.count ?? 0;
  return areaNoteKeys
    .map((key) => ({ key, company: count(key, "company"), personal: count(key, "personal") }))
    .filter((tab) => tab.company + tab.personal > 0);
}

export async function getNote(db: DbLike, actor: Actor, id: string): Promise<NoteDoc> {
  const { row, canEdit } = await readable(db, actor, id);
  return toDoc(db, row, canEdit);
}

// The note the Notes cards show; null with none pinned. The database lets only
// a page's Company note be pinned.
export async function getPinnedNote(db: DbLike, actor: Actor): Promise<NoteDoc | null> {
  const [row] = await db.select().from(notesDocs)
    .where(and(eq(notesDocs.pinned, true), eq(notesDocs.space, "company"), isNull(notesDocs.archivedAt)));
  return row ? pageDoc(db, actor, row) : null;
}

// A new note in one of a place's spaces. A page's Company note is edited by
// Admin, Technical and Sales Manager until an Admin changes that.
export async function createNote(db: Db, actor: Actor, { title, space, place }: NoteCreate): Promise<NoteDoc> {
  const row = await db.transaction(async (tx) => {
    const mayWrite = place.kind === "page" || await openRecord(tx, actor, place.kind, place.key);
    if (space === "company" && !mayWrite) throw forbidden();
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
  // Whoever made a personal note or a record's Company note may change it; a
  // page's Company note is its edit roles', which may leave its author out.
  return space === "company" && place.kind === "page" ? pageDoc(db, actor, row) : toDoc(db, row, true);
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
  return toDoc(db, row, true);
}

// History: the note's saved versions grouped into sittings. Whoever reads the
// note sees it; whoever may change the note restores.
export async function noteHistory(db: DbLike, actor: Actor, id: string, cursor?: string): Promise<Page<VersionEntry>> {
  const { row: note } = await readable(db, actor, id);
  return pageVersions(note.space === "personal" ? personalVersionRows(db, id) : auditVersionRows(db, id), cursor);
}

const readVersionOf = (db: DbLike, note: NoteRow, versionId: string): Promise<VersionContent> =>
  note.space === "personal" ? readPersonalVersion(db, note.id, versionId) : readAuditVersion(db, note.id, versionId);

export async function noteVersion(db: DbLike, actor: Actor, id: string, versionId: string): Promise<VersionContent> {
  return readVersionOf(db, (await readable(db, actor, id)).row, versionId);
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
  return toDoc(db, row, true);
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
  return toDoc(db, row, true);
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
  return summary(row, await namesOf(db, [row]), true);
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
  return toDoc(db, row, true);
}

// A Note on a page: its doc, made on first read from the saved layout's
// Note when it has none yet, so an older static note keeps its
// text. Such a doc is editable by Admin only until the Admin changes that.
export async function ensureSourceNote(db: Db, actor: Actor, input: NoteSource): Promise<NoteDoc> {
  if (isRecordKind(input.pageKey)) throw notFound("Note");
  const source = noteSourceKey(input.pageKey, input.itemId);
  // Only a page's note answers here: one that belongs to a record is not found.
  const [existing] = await db.select().from(notesDocs).where(and(eq(notesDocs.source, source), isNull(notesDocs.archivedAt), onNoRecord));
  if (existing) return pageDoc(db, actor, existing);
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
  if (row) return pageDoc(db, actor, row);
  const [raced] = await db.select().from(notesDocs).where(and(eq(notesDocs.source, source), onNoRecord));
  if (!raced || raced.archivedAt) throw notFound("Note");
  return pageDoc(db, actor, raced);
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
  // A layout saved under a record kind's name has no Notes docs, and never
  // touches the records' notes, whose sources start the same way.
  if (isRecordKind(pageKey)) return;
  const notes = layout ? layoutNotes(layout) : [];
  const rows = await tx.select().from(notesDocs)
    .where(and(like(notesDocs.source, `${pageKey.replace(/[\\%_]/g, "\\$&")}:%`), onNoRecord)).for("update");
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

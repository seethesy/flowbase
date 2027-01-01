import { and, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../shared/access";
import { ANNOTATED_GROUP } from "../../shared/beo";
import { isVideoType } from "../../shared/content";
import { FILE_BATCH_MINUTES, type FileKind } from "../../shared/file-history";
import { isPhotoArea, type PhotoArea } from "../../shared/photos";
import { writeAudit } from "../audit/log";
import type { Db, DbLike } from "../db/client";
import {
  allInventoryItems, attachments, auditLog, beoAreas, clients, events, helpGuides, leads, recipes, sops, tasks, vendors, venues,
} from "../db/schema";
import { leadTitle } from "../records/leads/lead-columns";

// The history of files. Every change a person makes to a file writes one audit
// row in the change's own transaction, for the document (all its versions), with
// the file as it was then: `file` holds its name, kind and record, and `on` the
// event or lead whose History shows it. Files the app makes are left out.
type Row = typeof attachments.$inferSelect;

// Where a file was, for as long as its entry lives.
export type FileFacts = {
  name: string;
  kind: FileKind;
  docType: string;
  group: string;
  recordType: string;
  recordId: string;
  // For a file linked to no record, the library it is in.
  recordName: string;
  on: string[];
};
export type FilePlace = Pick<FileFacts, "group" | "recordType" | "recordId" | "recordName">;

// Proposals keep their own history; BEO and invoice PDFs, and the picture of a
// layout's annotations, are made again by the app each time they change.
const madeByApp = (row: Row) =>
  row.protected || row.docType === "proposal" || row.group === "generated" || row.group === ANNOTATED_GROUP;

const ownName = (row: Row) => row.displayName || row.fileName;
const shownName = (row: Row) => row.caption || ownName(row);
const kindOf = (row: Row): FileKind =>
  row.docType !== "photo" ? "document"
    : isVideoType(row.variants.find((variant) => variant.name === "original")?.contentType ?? "") ? "video" : "photo";

// The record's name, "" for a file linked to none, or null once it is gone.
export async function recordNameOf(db: DbLike, recordType: string, recordId: string): Promise<string | null> {
  const first = async (rows: Promise<{ name: string }[]>) => (await rows)[0]?.name ?? null;
  switch (recordType) {
    case "client": return first(db.select({ name: clients.name }).from(clients).where(eq(clients.id, recordId)));
    case "vendor": return first(db.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, recordId)));
    case "venue": return first(db.select({ name: venues.name }).from(venues).where(eq(venues.id, recordId)));
    case "event": return first(db.select({ name: events.title }).from(events).where(eq(events.id, recordId)));
    case "beo_area": return first(db.select({ name: events.title }).from(beoAreas)
      .innerJoin(events, eq(events.id, beoAreas.eventId)).where(eq(beoAreas.id, recordId)));
    case "inventory_item": return first(db.select({ name: allInventoryItems.name }).from(allInventoryItems).where(eq(allInventoryItems.id, recordId)));
    case "recipe": return first(db.select({ name: recipes.name }).from(recipes).where(eq(recipes.id, recordId)));
    case "task": return first(db.select({ name: tasks.title }).from(tasks).where(eq(tasks.id, recordId)));
    case "sop": return first(db.select({ name: sops.title }).from(sops).where(eq(sops.id, recordId)));
    case "help_guide": return first(db.select({ name: helpGuides.title }).from(helpGuides).where(eq(helpGuides.id, recordId)));
    case "lead": {
      const [lead] = await db.select({ name: leads.name, eventName: leads.eventName }).from(leads).where(eq(leads.id, recordId));
      return lead ? leadTitle(lead.eventName, lead.name) : null;
    }
    default: return "";
  }
}

// The History that shows a file: its event's, for what the Content and Files
// card lists (worker/records/documents/event-content.ts), or its lead's.
async function shownOn(db: DbLike, row: Row): Promise<string[]> {
  if (row.recordType === "lead") return [row.recordId];
  if (row.recordType === "event") return row.docType === "photo" || row.group === "" ? [row.recordId] : [];
  if (row.recordType !== "beo_area" || row.docType !== "photo") return [];
  const [area] = await db.select({ eventId: beoAreas.eventId }).from(beoAreas).where(eq(beoAreas.id, row.recordId));
  return area ? [area.eventId] : [];
}
const libraries: Record<PhotoArea, string> = { marketing: "Content", kitchen: "Kitchen Photos", inventory: "Inventory Photos", bar: "Bar Inventory Photos" };
const placeOf = async (db: DbLike, row: Row): Promise<FilePlace> => ({
  group: row.group, recordType: row.recordType, recordId: row.recordId,
  recordName: row.recordType !== "document" ? (await recordNameOf(db, row.recordType, row.recordId)) ?? ""
    : isPhotoArea(row.group) ? libraries[row.group] : "Documents",
});

export const fileField = (field: keyof FileFacts) => sql`(${auditLog.changes}->'file'->'after'->>${sql.raw(`'${field}'`)})`;

// The batch a file added now belongs to: the one of the file the same person
// last added to the record, if that was no more than ten minutes ago. The lock
// makes files that arrive together wait for each other.
async function batchOf(tx: DbLike, actor: Pick<Actor, "userId">, recordId: string): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`file-batch:${actor.userId}:${recordId}`}, 0))`);
  const [last] = await tx.select({ batch: sql<string | null>`${auditLog.changes}->'batch'->>'after'` }).from(auditLog)
    .where(and(eq(auditLog.entityType, "attachment"), eq(auditLog.action, "create"), eq(fileField("recordId"), recordId),
      eq(auditLog.createdBy, actor.userId), sql`${auditLog.createdAt} >= now() - make_interval(mins => ${FILE_BATCH_MINUTES})`))
    .orderBy(desc(auditLog.createdAt)).limit(1);
  return last?.batch ?? crypto.randomUUID();
}

// Writes what changed about a file, if anything a person did: `before` is null
// for a new one, and the version it replaces for a new version. actor is null
// for a file the app added.
export async function writeFileHistory(tx: DbLike, actor: Pick<Actor, "userId"> | null, before: Row | null, after: Row) {
  if (madeByApp(after) || (before && madeByApp(before))) return;
  const place = await placeOf(tx, after);
  const on = await shownOn(tx, after);
  const facts: FileFacts = { name: shownName(after), kind: kindOf(after), docType: after.docType, ...place, on };
  const write = (action: "create" | "update" | "archive" | "restore", changes: Record<string, { before: unknown; after: unknown }> = {}, file = facts) =>
    writeAudit(tx, actor, {
      entityType: "attachment", entityId: after.documentId ?? after.id, action,
      before: Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.before])),
      after: { file, ...Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.after])) },
    });
  if (!before)
    return write("create", { batch: { before: null, after: actor ? await batchOf(tx, actor, after.recordId) : crypto.randomUUID() } });
  if (before.id !== after.id)
    return write("update", { version: { before: before.versionNumber, after: after.versionNumber } });
  // A renamed photo that has a caption takes the new name there too.
  if (ownName(before) !== ownName(after)) {
    const both = before.caption !== after.caption;
    await write("update", { name: { before: both ? shownName(before) : ownName(before), after: ownName(after) } });
  } else if (before.caption !== after.caption)
    await write("update", { caption: { before: before.caption, after: after.caption } }, { ...facts, name: ownName(after) });
  if (before.recordType !== after.recordType || before.recordId !== after.recordId)
    await write("update", { place: { before: await placeOf(tx, before), after: place } },
      { ...facts, on: [...new Set([...(await shownOn(tx, before)), ...on])] });
  if (!before.archivedAt !== !after.archivedAt) await write(after.archivedAt ? "archive" : "restore");
}

export const ofDocument = (id: string) => or(eq(attachments.documentId, id), and(isNull(attachments.documentId), eq(attachments.id, id)))!;

// Changes a file's rows, whichever versions `where` picks, with its history in
// one transaction. The history compares its newest version before and after.
export function changeFileRows(db: Db, actor: Actor, where: SQL, set: Partial<Row>): Promise<Row | undefined> {
  return db.transaction((tx) => changeFileRowsIn(tx, actor, where, set));
}
// The same inside a transaction that changes more than one file.
export async function changeFileRowsIn(tx: DbLike, actor: Actor, where: SQL, set: Partial<Row>): Promise<Row | undefined> {
  const rows = await tx.select().from(attachments).where(where).orderBy(desc(attachments.versionNumber)).for("update");
  const ready = rows.filter((row) => row.status === "ready");
  const before = ready.find((row) => !row.archivedAt) ?? ready[0];
  const changed = await tx.update(attachments).set({ ...set, updatedBy: actor.userId }).where(where).returning();
  const after = changed.find((row) => row.id === before?.id);
  if (before && after) await writeFileHistory(tx, actor, before, after);
  return after ?? changed[0];
}

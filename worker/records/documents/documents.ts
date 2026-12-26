import { and, eq, gte, inArray, isNull, max, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOCUMENT_TYPES, DOWNLOAD_URL_SECONDS, IMAGE_TYPES } from "../../../shared/attachments";
import type { Document, DocumentRow, MadeDocuments, documentChangeSchema, documentUploadSchema } from "../../../shared/documents";
import type { z } from "zod";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, beos, events, invoices, proposals, users, type AttachmentVariant } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can, canChangeProtectedDocumentType } from "../../policy";
import { extensions, requireFileWrite, requireParent } from "../../attachments/records";
import { changeFileRows, writeFileHistory } from "../../attachments/file-history";
import { MAX_SIGNED_LINKS } from "../../attachments/link-count";
import { fileStorage } from "../../attachments/storage";
import { newestVersion, versionOrder, visibleFiles } from "../../attachments/visible-files";
import { countBeos } from "../beo/beo-list";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { visibleEvents } from "../events/events";
import { countProposals } from "../sales/proposals";
import { deleteRecord, restoreRecords } from "../settings/deletions";

type Row = typeof attachments.$inferSelect;
const accepted = [...DOCUMENT_TYPES, ...IMAGE_TYPES];

// A document's uploaded versions, newest first. An upload that never reached
// storage stays pending and is not a version.
async function rowsFor(db: DbLike, id: string) {
  const rows = await db.select().from(attachments)
    .where(and(eq(attachments.documentId, id), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
    .orderBy(...versionOrder);
  if (!rows.length) throw notFound("Document");
  return rows;
}

async function authorize(db: DbLike, actor: Actor, row: Row, write: boolean) {
  try {
    if (write) await requireFileWrite(db, actor, row);
    else await requireParent(db, actor, row.recordType as Parameters<typeof requireParent>[2], row.recordId, false, row.group);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) throw notFound("Document");
    throw error;
  }
}

// Which of these documents are proposals (a proposal's versions are
// kept on its event's Documents under the proposal's id).
async function proposalIds(db: DbLike, rows: Row[]) {
  const ids = [...new Set(rows.filter((row) => row.docType === "proposal" && row.documentId).map((row) => row.documentId!))];
  if (!ids.length) return new Set<string>();
  return new Set((await db.select({ id: proposals.id }).from(proposals).where(inArray(proposals.id, ids))).map((row) => row.id));
}

// What a list of documents shows beside their files, read once for all of them:
// which are proposals, who uploaded each file and each invoice's status.
async function around(db: DbLike, rows: Row[]) {
  const people = [...new Set(rows.map((row) => row.createdBy).filter((id): id is string => Boolean(id)))];
  const billed = [...new Set(rows.filter((row) => row.docType === "invoice").map((row) => row.documentId ?? row.id))];
  const isProposal = await proposalIds(db, rows);
  const names = new Map((people.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, people)) : [])
    .map((person) => [person.id, person.name]));
  const invoiceStatus = new Map((billed.length
    ? await db.select({ id: invoices.documentId, status: invoices.status }).from(invoices).where(inArray(invoices.documentId, billed)) : [])
    .map((invoice) => [invoice.id, invoice.status]));
  return { isProposal, names, invoiceStatus };
}

type Around = Awaited<ReturnType<typeof around>>;

// Without storage a document still shows; it only can't be opened.
function storageOrNone(env: Partial<Bindings>) {
  try { return fileStorage(env); }
  catch (error) { if (error instanceof ApiError && error.code === "STORAGE_NOT_CONFIGURED") return undefined; throw error; }
}

const documentIdOf = (row: Row) => row.documentId ?? row.id;
const mainVariant = (row: Row) => row.variants.find((item) => item.name === "original") ?? row.variants.find((item) => item.name === "display") ?? row.variants[0];

// Opened inline (view), or downloaded under the stored file name.
async function signedLink(storage: ReturnType<typeof storageOrNone>, row: Row, mode: "view" | "download", now: Date) {
  const variant = mainVariant(row);
  return storage && variant
    ? storage.downloadUrl(variant.key, DOWNLOAD_URL_SECONDS, now, { fileName: row.fileName, contentType: variant.contentType, mode })
    : null;
}

// What a list and the document's page both show, from its newest version.
function describe(latest: Row, { isProposal, invoiceStatus }: Around) {
  const id = documentIdOf(latest);
  return {
    id,
    name: latest.displayName ?? latest.fileName,
    docType: latest.docType as Document["docType"],
    recordType: latest.recordType as Document["recordType"],
    recordId: latest.recordId,
    group: latest.group,
    protected: latest.protected,
    updatedAt: latest.updatedAt.toISOString(),
    proposalId: isProposal.has(id) ? id : null,
    invoiceStatus: latest.docType === "invoice" ? invoiceStatus.get(id) ?? null : null,
  };
}
function describeFile(row: Row, { names }: Around) {
  const variant = mainVariant(row);
  return {
    id: row.id, number: row.versionNumber, fileName: row.fileName,
    size: variant?.size ?? 0, contentType: variant?.contentType ?? "",
    createdAt: row.createdAt.toISOString(), uploadedBy: row.createdBy,
    uploaderName: row.createdBy ? names.get(row.createdBy) ?? null : null,
  };
}

async function toDocument(env: Partial<Bindings>, rows: Row[], beside: Around): Promise<Document> {
  const storage = storageOrNone(env);
  const now = new Date();
  return {
    ...describe(rows[0], beside),
    versions: await Promise.all(rows.map(async (row) => ({
      ...describeFile(row, beside),
      url: await signedLink(storage, row, "view", now), downloadUrl: await signedLink(storage, row, "download", now),
    }))),
  };
}

// The events of these BEO files that have a BEO made here the person may open.
async function eventsWithBeo(db: DbLike, actor: Actor, rows: Row[]) {
  const ids = [...new Set(rows.filter((row) => row.docType === "beo" && row.recordType === "event").map((row) => row.recordId))];
  if (!ids.length || !can(actor, "beos.read")) return new Set<string>();
  return new Set((await db.select({ id: beos.eventId }).from(beos).innerJoin(events, eq(events.id, beos.eventId))
    .where(and(inArray(beos.eventId, ids), isNull(beos.archivedAt), isNull(events.archivedAt), visibleEvents(actor)))).map((row) => row.id));
}

// The documents the person may open, one page at a time, the latest change
// first: each with its newest version, whose place and gallery decide who may
// see it. A list of the menus also carries the link that opens each.
export async function listDocuments(db: Db, actor: Actor, env: Partial<Bindings>, filter: {
  search?: string; docType?: string; recordType?: string; uploadedBy?: string; since?: Date;
} = {}, request: PageRequest = {}): Promise<Page<DocumentRow>> {
  const list = keyset<Row>([
    { column: attachments.updatedAt, type: "timestamp", desc: true, of: (row) => row.updatedAt },
    { column: attachments.id, type: "uuid", desc: true, of: (row) => row.id },
  ], request, filter.docType === "menu" ? MAX_SIGNED_LINKS : undefined);
  const words = sql`lower(concat(coalesce(${attachments.displayName}, ${attachments.fileName}), ' ', ${attachments.fileName}))`;
  const rows = await db.select().from(attachments)
    // A help guide's screenshots live on the guide, not in the library.
    .where(and(eq(attachments.status, "ready"), isNull(attachments.archivedAt), ne(attachments.recordType, "help_guide"),
      newestVersion, visibleFiles(db, actor),
      filter.docType ? eq(attachments.docType, filter.docType) : undefined,
      filter.recordType ? eq(attachments.recordType, filter.recordType) : undefined,
      filter.uploadedBy ? eq(attachments.createdBy, filter.uploadedBy) : undefined,
      filter.since ? gte(attachments.updatedAt, filter.since) : undefined,
      filter.search ? sql`strpos(${words}, ${filter.search.toLowerCase()}) > 0` : undefined,
      list.where))
    .orderBy(...list.orderBy).limit(list.limit);
  return list.page(rows, async (kept) => {
    const [beside, withBeo] = await Promise.all([around(db, kept), eventsWithBeo(db, actor, kept)]);
    const storage = filter.docType === "menu" ? storageOrNone(env) : undefined;
    const now = new Date();
    return Promise.all(kept.map(async (row): Promise<DocumentRow> => ({
      ...describe(row, beside),
      file: describeFile(row, beside),
      madeBeo: row.docType === "beo" && row.recordType === "event" && withBeo.has(row.recordId),
      url: await signedLink(storage, row, "view", now),
      urlsExpireAt: storage ? new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString() : null,
    })));
  });
}

// How many proposals and BEOs made here the person may open, which the library
// counts beside its files.
export async function countMade(db: DbLike, actor: Actor): Promise<MadeDocuments> {
  const [proposalCount, beoCount] = await Promise.all([
    can(actor, "proposals.read") ? countProposals(db, actor) : null,
    can(actor, "beos.read") ? countBeos(db, actor) : null,
  ]);
  return { proposals: proposalCount, beos: beoCount };
}

export async function getDocument(db: Db, actor: Actor, env: Partial<Bindings>, id: string) {
  const rows = await rowsFor(db, id);
  await authorize(db, actor, rows[0], false);
  return toDocument(env, rows, await around(db, rows));
}

export async function startDocumentUpload(db: Db, actor: Actor, env: Partial<Bindings>, input: z.output<typeof documentUploadSchema>) {
  if (!accepted.includes(input.contentType)) throw new ApiError(400, "FILE_TYPE", "This file type is not supported.");
  if (input.recordType === "document" && !can(actor, "attachments.write")) throw forbidden();
  // A Proposal is a proposal on an event, uploaded through
  // /api/proposals (the Documents upload makes one there), never a loose file.
  if (input.docType === "proposal" || (input.documentId && (await proposalIds(db, await rowsFor(db, input.documentId))).size))
    throw new ApiError(400, "PROPOSAL_UPLOAD", "Upload a proposal to its event's proposal.");
  const storage = fileStorage(env);
  const documentId = input.documentId ?? crypto.randomUUID();
  const existing = input.documentId ? await rowsFor(db, input.documentId) : [];
  if (existing.length) {
    await authorize(db, actor, existing[0], true);
    if (existing[0].protected) throw new ApiError(409, "PROTECTED_DOCUMENT", "This file is made automatically, so it can't be changed or deleted here.");
  }
  const recordType = existing[0]?.recordType ?? input.recordType;
  const recordId = existing[0]?.recordId ?? (input.recordType === "document" ? documentId : input.recordId);
  if (!recordId) throw new ApiError(400, "LINK_REQUIRED", "Pick a linked record or an unlinked document.");
  if (!existing.length) await requireParent(db, actor, recordType as Parameters<typeof requireParent>[2], recordId, true);
  const id = crypto.randomUUID();
  // The key's extension follows the checked content type, never the file name.
  const key = `documents/${documentId}/${id}/original.${extensions[input.contentType] ?? "bin"}`;
  const variants: AttachmentVariant[] = [{ name: "original", key, contentType: input.contentType, size: input.size }];
  await db.transaction(async (tx) => {
    // Numbered one at a time, counting the uploads still on their way, so no two
    // versions of a document share a number.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`document:${documentId}`}, 0))`);
    const [numbered] = await tx.select({ last: max(attachments.versionNumber) }).from(attachments).where(eq(attachments.documentId, documentId));
    // The version before this one, read after the lock: a new version is the same
    // photo or library item, so it keeps its gallery, folder, label, tags, date
    // and library status.
    const [before] = existing.length ? await rowsFor(tx, documentId) : [];
    await tx.insert(attachments).values({
      id, documentId, recordType, recordId, fileName: input.fileName,
      displayName: before?.displayName ?? input.name, docType: before?.docType ?? input.docType,
      ...(before && {
        group: before.group, photoFolderId: before.photoFolderId, caption: before.caption, tags: before.tags, photoDate: before.photoDate,
        contentStatus: before.contentStatus, contentStatusAt: before.contentStatusAt, contentStatusBy: before.contentStatusBy,
      }),
      versionNumber: (numbered?.last ?? 0) + 1, variants, createdBy: actor.userId, updatedBy: actor.userId,
    });
  });
  return { id, url: await storage.uploadUrl(key, input.contentType, input.size, 300, new Date()),
    headers: { "Content-Type": input.contentType } };
}

export async function completeDocumentUpload(db: Db, actor: Actor, env: Partial<Bindings>, id: string) {
  const [row] = await db.select().from(attachments).where(and(eq(attachments.id, id), isNull(attachments.archivedAt)));
  if (!row || !row.documentId) throw notFound("Document upload");
  await authorize(db, actor, row, true);
  if (row.status !== "pending") throw new ApiError(409, "ALREADY_COMPLETE", "This upload is already complete.");
  if (!env.FILES) throw new ApiError(503, "STORAGE_NOT_CONFIGURED", "File storage is not configured.");
  for (const variant of row.variants) {
    const object = await env.FILES.head(variant.key);
    if (object?.size !== variant.size) throw new ApiError(400, "FILE_MISSING", "The uploaded file is missing or has the wrong size.");
  }
  const documentId = row.documentId;
  await db.transaction(async (tx) => {
    const [replaced] = await tx.select().from(attachments)
      .where(and(eq(attachments.documentId, documentId), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
      .orderBy(...versionOrder).limit(1);
    const [added] = await tx.update(attachments).set({ status: "ready", updatedBy: actor.userId })
      .where(and(eq(attachments.id, id), eq(attachments.status, "pending"))).returning();
    if (!added) throw new ApiError(409, "ALREADY_COMPLETE", "This upload is already complete.");
    await writeFileHistory(tx, actor, replaced ?? null, added);
  });
  return getDocument(db, actor, env, row.documentId);
}

// The browser couldn't upload the file: the pending upload is
// removed, so no half-created document or version is left behind.
export async function cancelDocumentUpload(db: Db, actor: Actor, env: Partial<Bindings>, id: string) {
  const [row] = await db.select().from(attachments).where(and(eq(attachments.id, id), isNull(attachments.archivedAt)));
  if (!row || !row.documentId || row.createdBy !== actor.userId) throw notFound("Document upload");
  if (row.status !== "pending") throw new ApiError(409, "ALREADY_COMPLETE", "This upload is already complete.");
  // A partly arrived object; the cleanup cron also removes it if this fails.
  try {
    await env.FILES?.delete(row.variants.map((variant) => variant.key));
  } catch {
    // Left for the cleanup cron.
  }
  await db.delete(attachments).where(and(eq(attachments.id, id), eq(attachments.status, "pending")));
  return { id, cancelled: true as const };
}

export async function changeDocument(db: Db, actor: Actor, env: Partial<Bindings>, id: string, change: z.output<typeof documentChangeSchema>) {
  const rows = await rowsFor(db, id);
  const current = rows[0];
  await authorize(db, actor, current, true);
  if (current.protected && change.docType && !canChangeProtectedDocumentType(actor)) throw forbidden();
  // A proposal stays a Proposal, and only a proposal is one.
  if (change.docType && change.docType !== current.docType && (change.docType === "proposal" || current.docType === "proposal"))
    throw new ApiError(400, "PROPOSAL_TYPE", "A proposal's type can't be changed, and a file becomes a proposal by uploading it to an event's proposal.");
  if ((await proposalIds(db, rows)).size && (change.recordType || change.recordId))
    throw new ApiError(400, "PROPOSAL_LINK", "A proposal stays linked to its event.");
  const recordType = change.recordType ?? current.recordType;
  const recordId = change.recordId ?? current.recordId;
  if (recordType !== current.recordType || recordId !== current.recordId)
    await requireParent(db, actor, recordType as Parameters<typeof requireParent>[2], recordId, true);
  await changeFileRows(db, actor, eq(attachments.documentId, id), {
    ...(change.name !== undefined && { displayName: change.name }),
    ...(change.docType !== undefined && { docType: change.docType }),
    recordType, recordId,
  });
  return getDocument(db, actor, env, id);
}

export async function archiveDocument(db: Db, actor: Actor, id: string, restore = false) {
  // Deleting a proposal's file deletes the proposal (with its
  // permissions and restorable), and Undo restores it.
  const [proposal] = await db.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, id));
  if (proposal) {
    if (restore) await restoreRecords(db, actor, { entityType: "proposal", ids: [id] });
    else await deleteRecord(db, actor, "proposal", id);
    return { id, restored: restore };
  }
  const rows = restore ? await db.select().from(attachments).where(eq(attachments.documentId, id)) : await rowsFor(db, id);
  if (!rows.length) throw notFound("Document");
  await authorize(db, actor, rows[0], true);
  if (rows[0].protected) throw new ApiError(409, "PROTECTED_DOCUMENT", "This file is made automatically, so it can't be changed or deleted here.");
  await changeFileRows(db, actor, eq(attachments.documentId, id), { archivedAt: restore ? null : new Date() });
  return { id, restored: restore };
}

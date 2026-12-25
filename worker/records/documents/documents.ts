import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOCUMENT_TYPES, IMAGE_TYPES } from "../../../shared/attachments";
import type { Document, documentChangeSchema, documentUploadSchema } from "../../../shared/documents";
import type { z } from "zod";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, invoices, proposals, users, type AttachmentVariant } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can, canChangeProtectedDocumentType } from "../../policy";
import { extensions, requireFileWrite, requireParent } from "../../attachments/records";
import { changeFileRows, writeFileHistory } from "../../attachments/file-history";
import { fileStorage } from "../../attachments/storage";
import { deleteRecord, restoreRecords } from "../settings/deletions";

type Row = typeof attachments.$inferSelect;
const accepted = [...DOCUMENT_TYPES, ...IMAGE_TYPES];

// A document's uploaded versions, newest first. An upload that never reached
// storage stays pending and is not a version.
async function rowsFor(db: DbLike, id: string) {
  const rows = await db.select().from(attachments)
    .where(and(eq(attachments.documentId, id), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
    .orderBy(desc(attachments.versionNumber));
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

async function toDocument(db: DbLike, env: Partial<Bindings>, rows: Row[], isProposal?: boolean): Promise<Document> {
  const latest = rows[0];
  const id = latest.documentId ?? latest.id;
  const proposal = isProposal ?? (await proposalIds(db, [latest])).has(id);
  const ids = [...new Set(rows.map((row) => row.createdBy).filter((id): id is string => Boolean(id)))];
  const people = ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : [];
  const names = new Map(people.map((person) => [person.id, person.name]));
  let storage: ReturnType<typeof fileStorage> | undefined;
  try { storage = fileStorage(env); }
  catch (error) { if (!(error instanceof ApiError && error.code === "STORAGE_NOT_CONFIGURED")) throw error; }
  return {
    id,
    name: latest.displayName ?? latest.fileName,
    docType: latest.docType as Document["docType"],
    recordType: latest.recordType as Document["recordType"],
    recordId: latest.recordId,
    group: latest.group,
    protected: latest.protected,
    updatedAt: latest.updatedAt.toISOString(),
    proposalId: proposal ? id : null,
    invoiceStatus: latest.docType === "invoice" ? (await db.select({ status: invoices.status }).from(invoices).where(eq(invoices.documentId, id)))[0]?.status ?? null : null,
    versions: await Promise.all(rows.map(async (row) => {
      const variant = row.variants.find((item) => item.name === "original") ?? row.variants.find((item) => item.name === "display") ?? row.variants[0];
      // Opened inline, downloaded under the stored file name.
      const signed = (mode: "view" | "download") => storage && variant
        ? storage.downloadUrl(variant.key, 300, new Date(), { fileName: row.fileName, contentType: variant.contentType, mode })
        : null;
      return {
        id: row.id, number: row.versionNumber, fileName: row.fileName,
        size: variant?.size ?? 0, contentType: variant?.contentType ?? "",
        url: await signed("view"), downloadUrl: await signed("download"),
        createdAt: row.createdAt.toISOString(), uploadedBy: row.createdBy,
        uploaderName: row.createdBy ? names.get(row.createdBy) ?? null : null,
      };
    })),
  };
}

export async function listDocuments(db: Db, actor: Actor, env: Partial<Bindings>, filter: {
  search?: string; docType?: string; recordType?: string; uploadedBy?: string; since?: Date;
} = {}) {
  const rows = await db.select().from(attachments)
    // A help guide's screenshots live on the guide, not in the library.
    .where(and(eq(attachments.status, "ready"), isNull(attachments.archivedAt), ne(attachments.recordType, "help_guide")))
    .orderBy(desc(attachments.updatedAt));
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const id = row.documentId ?? row.id;
    groups.set(id, [...(groups.get(id) ?? []), row]);
  }
  const result: Document[] = [];
  const isProposal = await proposalIds(db, rows);
  for (const versions of groups.values()) {
    const latest = versions.sort((a, b) => b.versionNumber - a.versionNumber)[0];
    try { await authorize(db, actor, latest, false); }
    catch (error) { if (error instanceof ApiError && error.status === 404) continue; throw error; }
    if (filter.docType && latest.docType !== filter.docType) continue;
    if (filter.recordType && latest.recordType !== filter.recordType) continue;
    if (filter.uploadedBy && latest.createdBy !== filter.uploadedBy) continue;
    if (filter.since && latest.updatedAt < filter.since) continue;
    if (filter.search && !`${latest.displayName ?? latest.fileName} ${latest.fileName}`.toLowerCase().includes(filter.search.toLowerCase())) continue;
    result.push(await toDocument(db, env, versions, isProposal.has(latest.documentId ?? latest.id)));
  }
  return result;
}

export async function getDocument(db: Db, actor: Actor, env: Partial<Bindings>, id: string) {
  const rows = await rowsFor(db, id);
  await authorize(db, actor, rows[0], false);
  return toDocument(db, env, rows);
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
  const versionNumber = existing.length ? Math.max(...existing.map((row) => row.versionNumber)) + 1 : 1;
  const id = crypto.randomUUID();
  // The key's extension follows the checked content type, never the file name.
  const key = `documents/${documentId}/${id}/original.${extensions[input.contentType] ?? "bin"}`;
  const variants: AttachmentVariant[] = [{ name: "original", key, contentType: input.contentType, size: input.size }];
  await db.insert(attachments).values({
    id, documentId, recordType, recordId, group: "", fileName: input.fileName,
    displayName: existing[0]?.displayName ?? input.name, docType: existing[0]?.docType ?? input.docType,
    versionNumber, variants, createdBy: actor.userId, updatedBy: actor.userId,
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
      .orderBy(desc(attachments.versionNumber)).limit(1);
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

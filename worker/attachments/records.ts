import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../shared/access";
import {
  DOWNLOAD_URL_SECONDS,
  UPLOAD_URL_SECONDS,
  type Attachment,
  type AttachmentCovers,
  type AttachmentName,
  type AttachmentRecordType,
  type UploadTicket,
  type uploadRequestSchema,
} from "../../shared/attachments";
import type { Bindings } from "../bindings";
import type { Db, DbLike } from "../db/client";
import { attachments, beoAreas, photoFolders, type AttachmentVariant } from "../db/schema";
import { ApiError, forbidden, notFound } from "../hono";
import { can, attachmentWriteActions, type Action } from "../policy";
import { requestBeoPdf } from "../records/beo/beo-documents";
import { supabaseStorageTarget } from "./s3";
import { fileStorage } from "./storage";
import { changeFileRows, writeFileHistory } from "./file-history";
import { requireVisibleParent, visibleFiles } from "./visible-files";
import { isPhotoArea, photoAreaActions } from "../../shared/photos";

type AttachmentRow = typeof attachments.$inferSelect;
type UploadRequest = z.output<typeof uploadRequestSchema>;

// Which permission edits each kind of record's files. Who may see them is
// visible-files.ts.
const writeActions: Record<AttachmentRecordType, Action> = attachmentWriteActions;

// Anyone who can open the event adds the "actual" photos of a setup area on the
// day, part-time staff included; every other file
// needs the record's own write permission.
const isActualSetupPhoto = (recordType: string, group: string) =>
  recordType === "beo_area" && group === "actual";

export async function requireParent(
  db: DbLike,
  actor: Actor,
  recordType: AttachmentRecordType,
  recordId: string,
  write: boolean,
  group = "",
) {
  await requireVisibleParent(db, actor, recordType, recordId, group);
  if (!write) return;
  // A photo uploaded straight to a gallery is changed by whoever writes its area.
  if (recordType === "document" && isPhotoArea(group)) {
    if (!can(actor, photoAreaActions[group].write)) throw forbidden();
    return;
  }
  // Edit the Pending invoice, never its generated file.
  if (recordType === "event" && group === "invoice") throw forbidden();
  if (!isActualSetupPhoto(recordType, group) && (!can(actor, "attachments.write") || !can(actor, writeActions[recordType]))) throw forbidden();
}

// Whether someone who can open a file's record may change the file.
export const mayChangeFile = (actor: Actor, row: Pick<AttachmentRow, "recordType" | "group" | "createdBy">) =>
  isActualSetupPhoto(row.recordType, row.group)
    ? row.createdBy === actor.userId || can(actor, attachmentWriteActions.beo_area)
    : can(actor, "attachments.write") && can(actor, writeActions[row.recordType as AttachmentRecordType]);

// Changing a stored file (its caption, name, order, upload or archive): the
// parent's write permission, except that an "actual" setup photo, once added,
// is its uploader's, or anyone's with the event's write permission.
export async function requireFileWrite(
  db: DbLike,
  actor: Actor,
  row: Pick<AttachmentRow, "recordType" | "recordId" | "group" | "createdBy">,
) {
  await requireParent(db, actor, row.recordType as AttachmentRecordType, row.recordId, true, row.group);
  if (isActualSetupPhoto(row.recordType, row.group) && !mayChangeFile(actor, row)) throw forbidden();
}

export async function toAttachment(
  row: AttachmentRow,
  env: Partial<Bindings>,
  now: Date,
): Promise<Attachment> {
  const storage = row.status === "ready" ? fileStorage(env) : undefined;
  const urls: Attachment["urls"] = {};
  if (storage)
    for (const variant of row.variants)
      // A document opens in the browser under its own name; photo
      // sizes are shown as images and served as stored.
      urls[variant.name] = await storage.downloadUrl(
        variant.key,
        DOWNLOAD_URL_SECONDS,
        now,
        variant.name === "original" ? { fileName: row.fileName, contentType: variant.contentType, mode: "view" } : undefined,
      );
  return {
    id: row.id,
    recordType: row.recordType as AttachmentRecordType,
    recordId: row.recordId,
    group: row.group,
    fileName: row.fileName,
    caption: row.caption,
    // A content library item keeps its original beside the
    // resized copies and is still a photo.
    kind: row.variants.some((variant) => variant.name === "thumb") ? "photo" : "document",
    urls,
    urlsExpireAt: storage
      ? new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString()
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  // Content library videos.
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/msword": "doc",
  "application/vnd.ms-excel": "xls",
};

// Records the attachment as pending and returns signed PUT URLs for each variant.
// Object keys are generated here; user file names never become storage paths.
export async function startUpload(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  input: UploadRequest,
  now = new Date(),
): Promise<UploadTicket> {
  const storage = fileStorage(env);
  await requireParent(db, actor, input.recordType, input.recordId, true, input.group);
  if (input.photoFolderId) {
    if (input.group !== "marketing" || input.recordType !== "document" ||
        !input.variants.some((variant) => variant.name === "thumb"))
      throw new ApiError(400, "INVALID_FOLDER", "A folder can only contain Marketing photos.");
    const [folder] = await db.select({ id: photoFolders.id }).from(photoFolders)
      .where(and(eq(photoFolders.id, input.photoFolderId), isNull(photoFolders.archivedAt)));
    if (!folder) throw notFound("Photo folder");
  }
  const id = crypto.randomUUID();
  const variants: AttachmentVariant[] = input.variants.map((variant) => ({
    name: variant.name,
    key: `${input.recordType}/${input.recordId}/${id}/${variant.name}.${extensions[variant.contentType] ?? "bin"}`,
    contentType: variant.contentType,
    size: variant.size,
  }));
  const [row] = await db
    .insert(attachments)
    .values({
      id,
      documentId: id,
      displayName: input.fileName,
      docType: input.recordType === "sop" ? "sop" : input.group === "menu" ? "menu" : input.variants.some((variant) => variant.name === "thumb") ? "photo" : "other",
      recordType: input.recordType,
      recordId: input.recordId,
      group: input.group,
      fileName: input.fileName,
      caption: input.caption,
      photoDate: input.photoDate ?? null,
      photoFolderId: input.photoFolderId ?? null,
      variants,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    })
    .returning();
  return {
    attachment: await toAttachment(row, env, now),
    uploads: await Promise.all(
      variants.map(async (variant) => ({
        name: variant.name,
        url: await storage.uploadUrl(
          variant.key,
          variant.contentType,
          variant.size,
          UPLOAD_URL_SECONDS,
          now,
        ),
        headers: { "Content-Type": variant.contentType },
      })),
    ),
    expiresAt: new Date(now.getTime() + UPLOAD_URL_SECONDS * 1000).toISOString(),
  };
}

async function findAttachment(db: DbLike, actor: Actor, id: string, write: boolean) {
  const [row] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, id), isNull(attachments.archivedAt)));
  if (!row) throw notFound("Attachment");
  await (write
    ? requireFileWrite(db, actor, row)
    : requireParent(db, actor, row.recordType as AttachmentRecordType, row.recordId, false, row.group)
  ).catch((error) => {
    // A record the actor can't see hides its files too.
    throw error instanceof ApiError && error.status === 404
      ? notFound("Attachment")
      : error;
  });
  return row;
}

// Marks a pending upload ready, once the file store confirms each object
// exists at its declared size. A ready file is never completed again, so its
// row is left as it is.
export async function completeUpload(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  now = new Date(),
): Promise<Attachment> {
  const row = await findAttachment(db, actor, id, true);
  if (row.status !== "pending") throw alreadyComplete();
  if (!env.FILES) throw new ApiError(503, "STORAGE_NOT_CONFIGURED", "File storage is not configured.");
  for (const variant of row.variants) {
    const object = await env.FILES.head(variant.key);
    if (object?.size !== variant.size)
      throw notFound(`Uploaded file ${variant.name}`);
  }
  const ready = await db.transaction(async (tx) => {
    const [added] = await tx
      .update(attachments)
      .set({ status: "ready", updatedBy: actor.userId })
      .where(and(eq(attachments.id, id), eq(attachments.status, "pending")))
      .returning();
    if (!added) throw alreadyComplete();
    await writeFileHistory(tx, actor, null, added);
    return added;
  });
  await areaPhotosChanged(db, ready);
  return toAttachment(ready, env, now);
}
// The pictures of a BEO's areas are on its PDF in Documents.
export async function areaPhotosChanged(db: DbLike, row: Pick<AttachmentRow, "recordType" | "recordId">) {
  if (row.recordType !== "beo_area") return;
  const [area] = await db.select({ beoId: beoAreas.beoId }).from(beoAreas).where(eq(beoAreas.id, row.recordId));
  if (area) await requestBeoPdf(db, area.beoId);
}
const alreadyComplete = () => new ApiError(409, "ALREADY_COMPLETE", "This upload is already complete.");

// The files of a record that may be listed there.
const filesOf = (db: Db, actor: Actor, recordType: AttachmentRecordType, recordId: string) =>
  and(
    eq(attachments.recordType, recordType),
    eq(attachments.recordId, recordId),
    eq(attachments.status, "ready"),
    isNull(attachments.archivedAt),
    // An event's invoices and a gallery's photos have rules of their own.
    visibleFiles(db, actor),
  );
const fileOrder = [asc(attachments.sortOrder), asc(attachments.createdAt)];

// GET /api/attachments/names: the same files by name alone, with no link.
export async function listAttachmentNames(db: Db, actor: Actor, recordType: AttachmentRecordType, recordId: string): Promise<AttachmentName[]> {
  await requireParent(db, actor, recordType, recordId, false);
  return db.select({ id: attachments.id, fileName: attachments.fileName }).from(attachments)
    .where(filesOf(db, actor, recordType, recordId)).orderBy(...fileOrder);
}

// GET /api/attachments/covers: the first photo of each record as its smallest
// size, one link a record. A record the actor can't open, or without a photo, is
// left out; without file storage there are no links.
export async function listCovers(db: Db, actor: Actor, env: Partial<Bindings>, recordType: AttachmentRecordType, ids: string[], now = new Date()): Promise<AttachmentCovers> {
  if (!supabaseStorageTarget(env)) return { urls: {}, urlsExpireAt: null };
  const storage = fileStorage(env);
  const rows = await db
    .selectDistinctOn([attachments.recordId], { recordId: attachments.recordId, variants: attachments.variants })
    .from(attachments)
    .where(and(
      eq(attachments.recordType, recordType),
      inArray(attachments.recordId, ids),
      eq(attachments.status, "ready"),
      isNull(attachments.archivedAt),
      sql`${attachments.variants} @> '[{"name":"thumb"}]'::jsonb`,
      visibleFiles(db, actor),
    ))
    .orderBy(attachments.recordId, ...fileOrder);
  const urls: AttachmentCovers["urls"] = {};
  for (const { recordId, variants } of rows) {
    const thumb = variants.find((variant) => variant.name === "thumb");
    if (thumb) urls[recordId] = await storage.downloadUrl(thumb.key, DOWNLOAD_URL_SECONDS, now);
  }
  return { urls, urlsExpireAt: new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString() };
}

// GET /api/attachments/:id: one file with its links.
export async function getAttachment(db: Db, actor: Actor, env: Partial<Bindings>, id: string, now = new Date()): Promise<Attachment> {
  const row = await findAttachment(db, actor, id, false);
  // An upload that never finished has nothing to open.
  if (row.status !== "ready") throw notFound("Attachment");
  return toAttachment(row, env, now);
}

export async function listAttachments(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  recordType: AttachmentRecordType,
  recordId: string,
  now = new Date(),
): Promise<Attachment[]> {
  await requireParent(db, actor, recordType, recordId, false);
  const rows = await db
    .select()
    .from(attachments)
    .where(filesOf(db, actor, recordType, recordId))
    .orderBy(...fileOrder);
  return Promise.all(rows.map((row) => toAttachment(row, env, now)));
}

export async function updateAttachment(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  id: string,
  change: { caption?: string; sortOrder?: number; archived?: boolean },
  now = new Date(),
): Promise<Attachment> {
  const current = await findAttachment(db, actor, id, true);
  if (change.archived && current.protected)
    throw new ApiError(409, "PROTECTED_DOCUMENT", "This file is made automatically, so it can't be changed or deleted here.");
  const row = await changeFileRows(db, actor, eq(attachments.id, id), {
    ...(change.caption !== undefined && { caption: change.caption }),
    ...(change.sortOrder !== undefined && { sortOrder: change.sortOrder }),
    ...(change.archived && { archivedAt: now }),
  });
  if (!row) throw notFound("Attachment");
  await areaPhotosChanged(db, row);
  return toAttachment(row, env, now);
}

// Short-lived links to pictures by attachment id (a template's
// logo and watermark, a structured proposal's photos), the display size where
// there is one. Ids that aren't ready pictures are left out; without file
// storage there are no links. A picture on a record the viewer can't open is
// left out too.
export async function pictureUrls(db: DbLike, actor: Actor, env: Partial<Bindings>, ids: string[], now = new Date()) {
  const urls: Record<string, string> = {};
  const wanted = [...new Set(ids)];
  if (!wanted.length) return urls;
  let storage: ReturnType<typeof fileStorage>;
  try {
    storage = fileStorage(env);
  } catch {
    return urls;
  }
  const rows = await db.select().from(attachments)
    .where(and(inArray(attachments.id, wanted), eq(attachments.status, "ready"), isNull(attachments.archivedAt), visibleFiles(db, actor)));
  for (const row of rows) {
    const variant = row.variants.find((one) => one.name === "display") ?? row.variants.find((one) => one.name === "original");
    if (variant?.contentType.startsWith("image/"))
      urls[row.id] = await storage.downloadUrl(variant.key, DOWNLOAD_URL_SECONDS, now);
  }
  return urls;
}

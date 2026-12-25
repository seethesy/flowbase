import { canSeePayments } from "../../shared/visibility";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../shared/access";
import {
  DOWNLOAD_URL_SECONDS,
  UPLOAD_URL_SECONDS,
  type Attachment,
  type AttachmentRecordType,
  type UploadTicket,
  type uploadRequestSchema,
} from "../../shared/attachments";
import type { Bindings } from "../bindings";
import type { Db, DbLike } from "../db/client";
import { attachments, beoAreas, photoFolders, type AttachmentVariant } from "../db/schema";
import { ApiError, forbidden, notFound } from "../hono";
import { can, attachmentWriteActions, type Action } from "../policy";
import { findVisibleClient } from "../records/sales/clients";
import { findVisibleEvent } from "../records/events/events";
import { findItem } from "../records/inventory/inventory";
import { findRecipe } from "../records/kitchen/recipes";
import { findVisibleTask } from "../records/tasks/tasks";
import { findSop } from "../records/tasks/sops";
import { findBeoArea } from "../records/beo/beo-edit";
import { requestBeoPdf } from "../records/beo/beo-documents";
import { findVenue } from "../records/sales/venues";
import { findVisibleLead } from "../records/leads/leads";
import { findVendor } from "../records/inventory/vendors";
import { findVisibleGuide } from "../records/home/help-guides";
import { fileStorage } from "./storage";
import { changeFileRows, writeFileHistory } from "./file-history";
import { isPhotoArea, photoAreaActions } from "../../shared/photos";

type AttachmentRow = typeof attachments.$inferSelect;
type UploadRequest = z.output<typeof uploadRequestSchema>;

// Each record type an attachment can belong to: who may see the record, and
// which permission edits its files. New record types register here. Some of the
// modules that find a record load this one too, so an arrow function names a
// `const` finder and is only run once every module is loaded.
const parents: Record<
  AttachmentRecordType,
  {
    find: (db: DbLike, actor: Actor, id: string) => Promise<unknown>;
    write: Action;
  }
> = {
  client: { find: findVisibleClient, write: attachmentWriteActions.client },
  lead: { find: findVisibleLead, write: "leads.update" },
  vendor: { find: (db, _actor, id) => findVendor(db, id), write: attachmentWriteActions.vendor },
  document: { find: async () => true, write: "attachments.write" },
  venue: { find: (db, _actor, id) => findVenue(db, id), write: attachmentWriteActions.venue },
  event: { find: findVisibleEvent, write: attachmentWriteActions.event },
  // Item photos.
  inventory_item: {
    find: (db, _actor, id) => findItem(db, id),
    write: attachmentWriteActions.inventory_item,
  },
  // Dish photos.
  recipe: {
    find: (db, _actor, id) => findRecipe(db, id),
    write: attachmentWriteActions.recipe,
  },
  // Task attachments: anyone who can see the task.
  task: { find: (db, actor, id) => findVisibleTask(db, actor, id), write: attachmentWriteActions.task },
  sop: { find: (db, _actor, id) => findSop(db, id), write: attachmentWriteActions.sop },
  // Setup and layout area photos (147): anyone who can open the event.
  beo_area: { find: findBeoArea, write: attachmentWriteActions.beo_area },
  // A help guide's step screenshots: whoever reads the guide.
  help_guide: { find: findVisibleGuide, write: attachmentWriteActions.help_guide },
};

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
  // A photo uploaded straight to a gallery follows that
  // gallery's area: anyone who reads it sees the photo, anyone who writes it
  // uploads, edits and deletes.
  if (recordType === "document" && isPhotoArea(group)) {
    const area = photoAreaActions[group];
    if (!can(actor, area.read)) throw notFound("Document");
    if (write && !can(actor, area.write)) throw forbidden();
    return;
  }
  if (recordType === "event" && group === "invoice") {
    const event = await findVisibleEvent(db, actor, recordId);
    if (!can(actor, "payments.record") || !canSeePayments(actor, event)) throw notFound("Document");
    if (write) throw forbidden(); // Edit the Pending invoice, never its generated file.
  }
  const parent = parents[recordType];
  await parent.find(db, actor, recordId);
  if (write && !isActualSetupPhoto(recordType, group)) {
    if (!can(actor, "attachments.write") || !can(actor, parent.write)) throw forbidden();
  }
}

// Whether someone who can open a file's record may change the file.
export const mayChangeFile = (actor: Actor, row: Pick<AttachmentRow, "recordType" | "group" | "createdBy">) =>
  isActualSetupPhoto(row.recordType, row.group)
    ? row.createdBy === actor.userId || can(actor, attachmentWriteActions.beo_area)
    : can(actor, "attachments.write") && can(actor, parents[row.recordType as AttachmentRecordType].write);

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
    .where(
      and(
        eq(attachments.recordType, recordType),
        eq(attachments.recordId, recordId),
        eq(attachments.status, "ready"),
        isNull(attachments.archivedAt),
      ),
    )
    .orderBy(asc(attachments.sortOrder), asc(attachments.createdAt));
  const visible = [];
  for (const row of rows) {
    if (row.group === "invoice") {
      try { await requireParent(db, actor, recordType, recordId, false, row.group); }
      catch (error) { if (error instanceof ApiError && error.status === 404) continue; throw error; }
    }
    visible.push(row);
  }
  return Promise.all(visible.map((row) => toAttachment(row, env, now)));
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

// Whether the actor may see the record an attachment belongs to (the same check
// as requireParent, read only), memoized so each record is checked once however
// many of its files are asked about.
export function parentVisibility(db: DbLike, actor: Actor) {
  const seen = new Map<string, Promise<boolean>>();
  return (row: Pick<AttachmentRow, "recordType" | "recordId" | "group">) => {
    const key = `${row.recordType}:${row.recordId}:${row.group}`;
    if (!seen.has(key))
      seen.set(
        key,
        requireParent(db, actor, row.recordType as AttachmentRecordType, row.recordId, false, row.group).then(
          () => true,
          (error) => {
            if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return false;
            throw error;
          },
        ),
      );
    return seen.get(key)!;
  };
}

// short-lived links to pictures by attachment id (a template's
// logo and watermark, a structured proposal's photos), the display size where
// there is one. Ids that aren't ready pictures are left out; without file
// storage there are no links. A picture on a record the viewer can't open is
// left out too: one query loads the pictures, then each parent
// record is checked once, not each picture.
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
    .where(and(inArray(attachments.id, wanted), eq(attachments.status, "ready"), isNull(attachments.archivedAt)));
  const visible = parentVisibility(db, actor);
  const allowed = await Promise.all(rows.map(visible));
  for (const [index, row] of rows.entries()) {
    if (!allowed[index]) continue;
    const variant = row.variants.find((one) => one.name === "display") ?? row.variants.find((one) => one.name === "original");
    if (variant?.contentType.startsWith("image/"))
      urls[row.id] = await storage.downloadUrl(variant.key, DOWNLOAD_URL_SECONDS, now);
  }
  return urls;
}

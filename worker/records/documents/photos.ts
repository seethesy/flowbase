import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS, type AttachmentRecordType } from "../../../shared/attachments";
import { ALBUM_NOT_EMPTY, contentUploadAction, DUPLICATE_ALBUM, GENERAL_ALBUM_NAME, sameAlbumName } from "../../../shared/content";
import {
  isPhotoArea,
  PHOTO_PAGE_SIZE,
  photoAreaActions,
  type GalleryArea,
  type Photo,
  type PhotoArea,
  type PhotoChange,
} from "../../../shared/photos";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { among } from "../../db/among";
import { attachments, beoAreas, events, listValues, photoFolders, photoMarkups, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { changeFileRows } from "../../attachments/file-history";
import { fileStorage } from "../../attachments/storage";
import { mayOpenLoose, maySeeFile, newestVersion, visibleFiles } from "../../attachments/visible-files";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { newestPhotosFirst, photoDay } from "./photo-order";

// Photo galleries: every Document of type Photo, read from
// the attachment rows the Documents library and record pages already use.
type Row = typeof attachments.$inferSelect;
const documentIdOf = (row: Row) => row.documentId ?? row.id;

// The gallery a photo's label, date and deletion belong to: an unlinked photo
// uploaded to a gallery follows that gallery's area; every other photo
// (Marketing uploads, event, BEO area and item photos) follows Marketing.
export const galleryOf = (row: Row): PhotoArea =>
  row.recordType === "document" && isPhotoArea(row.group) ? row.group : "marketing";

const assertCan = (actor: Actor, action: Parameters<typeof can>[1]) => {
  if (!can(actor, action)) throw forbidden();
};

// The latest version of each photo document.
function latestVersions(rows: Row[]) {
  const latest = new Map<string, Row>();
  for (const row of rows) {
    const current = latest.get(documentIdOf(row));
    if (!current || row.versionNumber > current.versionNumber) latest.set(documentIdOf(row), row);
  }
  return [...latest.values()];
}

export async function toPhotos(db: DbLike, env: Partial<Bindings>, rows: Row[], now = new Date()): Promise<Photo[]> {
  if (!rows.length) return [];
  const areaIds = [...new Set(rows.filter((row) => row.recordType === "beo_area").map((row) => row.recordId))];
  const areas = areaIds.length
    ? await db.select({ id: beoAreas.id, eventId: beoAreas.eventId }).from(beoAreas).where(inArray(beoAreas.id, areaIds))
    : [];
  const areaEvent = new Map(areas.map((area) => [area.id, area.eventId]));
  const eventOf = (row: Row) =>
    row.recordType === "event" ? row.recordId : row.recordType === "beo_area" ? areaEvent.get(row.recordId) ?? null : null;
  const eventIds = [...new Set(rows.map(eventOf).filter((id): id is string => Boolean(id)))];
  const titles = new Map(
    (eventIds.length
      ? await db.select({ id: events.id, title: events.title }).from(events).where(inArray(events.id, eventIds))
      : []
    ).map((event) => [event.id, event.title]),
  );
  const uploaderIds = [...new Set(rows.map((row) => row.createdBy).filter((id): id is string => Boolean(id)))];
  const names = new Map(
    (uploaderIds.length
      ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uploaderIds))
      : []
    ).map((person) => [person.id, person.name]),
  );
  const markups = await db.select({ photo: photoMarkups.attachmentId, at: photoMarkups.updatedAt }).from(photoMarkups)
    .where(among(photoMarkups.attachmentId, rows.map((row) => row.id)));
  const markedUp = new Map(markups.map((markup) => [markup.photo, markup.at.toISOString()]));
  let storage: ReturnType<typeof fileStorage> | undefined;
  try {
    storage = fileStorage(env);
  } catch (error) {
    if (!(error instanceof ApiError && error.code === "STORAGE_NOT_CONFIGURED")) throw error;
  }
  return Promise.all(
    rows.map(async (row): Promise<Photo> => {
      const eventId = eventOf(row);
      // Photos attached to records carry a thumbnail and a display size; a photo
      // uploaded through Documents has only its original, used for both.
      const variant = (name: "thumb" | "display") =>
        row.variants.find((entry) => entry.name === name) ??
        row.variants.find((entry) => entry.name === "original") ??
        row.variants[0];
      const thumb = variant("thumb");
      const display = variant("display");
      return {
        id: documentIdOf(row),
        attachmentId: row.id,
        title: row.caption || row.displayName || row.fileName,
        label: row.caption,
        fileName: row.fileName,
        recordType: row.recordType as AttachmentRecordType,
        recordId: row.recordId,
        area: row.recordType === "document" && isPhotoArea(row.group) ? row.group : null,
        folderId: row.photoFolderId,
        eventId,
        eventTitle: eventId ? titles.get(eventId) ?? null : null,
        tags: row.tags,
        date: photoDay(row),
        uploadedBy: row.createdBy,
        uploaderName: row.createdBy ? names.get(row.createdBy) ?? null : null,
        createdAt: row.createdAt.toISOString(),
        markedUpAt: markedUp.get(row.id) ?? null,
        urls:
          storage && thumb && display
            ? {
                thumb: await storage.downloadUrl(thumb.key, DOWNLOAD_URL_SECONDS, now),
                display: await storage.downloadUrl(display.key, DOWNLOAD_URL_SECONDS, now),
              }
            : null,
        urlsExpireAt: storage ? new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString() : null,
      };
    }),
  );
}

// GET /api/photos?area=: the photos uploaded to one gallery, newest first, a page
// at a time, and how many there are.
export async function listPhotos(db: Db, actor: Actor, env: Partial<Bindings>, area: GalleryArea, request: PageRequest = {}): Promise<Page<Photo>> {
  if (!(await mayOpenLoose(db, actor, area))) throw forbidden();
  const list = keyset<Row>(newestPhotosFirst, request, PHOTO_PAGE_SIZE);
  const inGallery = and(
    eq(attachments.status, "ready"),
    isNull(attachments.archivedAt),
    eq(attachments.docType, "photo"),
    newestVersion,
    visibleFiles(db, actor),
    eq(attachments.recordType, "document"),
    eq(attachments.group, area),
  );
  const [rows, [{ total }]] = await Promise.all([
    db.select().from(attachments).where(and(inGallery, list.where)).orderBy(...list.orderBy).limit(list.limit),
    db.select({ total: sql<number>`count(*)::int` }).from(attachments).where(inGallery),
  ]);
  return { ...(await list.page(rows, (page) => toPhotos(db, env, page))), total };
}

export async function listPhotoFolders(db: Db, actor: Actor) {
  assertCan(actor, "marketing.read");
  const rows = await db.select().from(photoFolders).where(isNull(photoFolders.archivedAt)).orderBy(photoFolders.name);
  return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.createdAt.toISOString() }));
}

const duplicateFolder = () => new ApiError(409, DUPLICATE_ALBUM, "An album with that name already exists.");

// General is taken: every library has it.
async function checkFolderName(db: DbLike, name: string, except?: string) {
  if (sameAlbumName(name, GENERAL_ALBUM_NAME)) throw duplicateFolder();
  const taken = await db.select({ id: photoFolders.id }).from(photoFolders)
    .where(sql`lower(${photoFolders.name}) = lower(${name})`);
  if (taken.some((folder) => folder.id !== except)) throw duplicateFolder();
}

export async function createPhotoFolder(db: Db, actor: Actor, name: string) {
  assertCan(actor, contentUploadAction);
  await checkFolderName(db, name);
  const [row] = await db.insert(photoFolders).values({ name, createdBy: actor.userId }).onConflictDoNothing().returning();
  if (!row) throw duplicateFolder();
  return { id: row.id, name: row.name, createdAt: row.createdAt.toISOString() };
}

export async function renamePhotoFolder(db: Db, actor: Actor, id: string, name: string) {
  assertCan(actor, contentUploadAction);
  const [row] = await db.select().from(photoFolders).where(and(eq(photoFolders.id, id), isNull(photoFolders.archivedAt)));
  if (!row) throw notFound("Photo folder");
  await checkFolderName(db, name, id);
  const [updated] = await db.update(photoFolders).set({ name, updatedBy: actor.userId }).where(eq(photoFolders.id, id)).returning();
  return { id: updated.id, name: updated.name, createdAt: updated.createdAt.toISOString() };
}

// Only an empty album is deleted. Its deleted items, and an upload that never
// finished, lose the album, so one restored later is in General.
export async function deletePhotoFolder(db: Db, actor: Actor, id: string) {
  assertCan(actor, contentUploadAction);
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ id: photoFolders.id }).from(photoFolders)
      .where(and(eq(photoFolders.id, id), isNull(photoFolders.archivedAt))).for("update");
    if (!row) throw notFound("Photo folder");
    const [item] = await tx.select({ id: attachments.id }).from(attachments)
      .where(and(eq(attachments.photoFolderId, id), eq(attachments.status, "ready"), isNull(attachments.archivedAt))).limit(1);
    if (item) throw new ApiError(409, ALBUM_NOT_EMPTY, "Only an empty album can be deleted. Move or delete its items first.");
    await tx.update(attachments).set({ photoFolderId: null }).where(eq(attachments.photoFolderId, id));
    await tx.delete(photoFolders).where(eq(photoFolders.id, id));
    return { id };
  });
}

export async function findPhoto(db: DbLike, actor: Actor, id: string, archived = false) {
  const rows = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.documentId, id), eq(attachments.docType, "photo"), eq(attachments.status, "ready")));
  const live = rows.filter((row) => (archived ? row.archivedAt !== null : row.archivedAt === null));
  const [latest] = latestVersions(live);
  if (!latest || !(await maySeeFile(db, actor, latest))) throw notFound("Photo");
  return latest;
}

// Tags come from the Admin's list; a tag the photo already has stays allowed
// after it is archived from the list.
async function checkTags(db: DbLike, tags: string[], current: string[]) {
  const rows = await db
    .select({ label: listValues.label })
    .from(listValues)
    .where(and(eq(listValues.listKey, "photo_tag"), isNull(listValues.archivedAt)));
  const allowed = new Set([...rows.map((row) => row.label), ...current]);
  const unknown = tags.filter((tag) => !allowed.has(tag));
  if (unknown.length) throw new ApiError(400, "INVALID_VALUE", `Unknown photo tag: ${unknown.join(", ")}.`);
  return [...new Set(tags)];
}

export async function changePhoto(db: Db, actor: Actor, env: Partial<Bindings>, id: string, change: PhotoChange) {
  const row = await findPhoto(db, actor, id);
  if (change.tags !== undefined) assertCan(actor, "marketing.write");
  if (change.label !== undefined || change.date !== undefined) assertCan(actor, photoAreaActions[galleryOf(row)].write);
  if (change.folderId !== undefined) {
    assertCan(actor, "marketing.write");
    if (galleryOf(row) !== "marketing") throw new ApiError(400, "INVALID_FOLDER", "Only Marketing photos can be moved to folders.");
    if (change.folderId) {
      const [folder] = await db.select({ id: photoFolders.id }).from(photoFolders)
        .where(and(eq(photoFolders.id, change.folderId), isNull(photoFolders.archivedAt)));
      if (!folder) throw notFound("Photo folder");
    }
  }
  const tags = change.tags === undefined ? undefined : await checkTags(db, change.tags, row.tags);
  await changeFileRows(db, actor, eq(attachments.documentId, id), {
    ...(tags !== undefined && { tags }),
    ...(change.label !== undefined && { caption: change.label }),
    ...(change.date !== undefined && { photoDate: change.date }),
    ...(change.folderId !== undefined && { photoFolderId: change.folderId }),
  });
  const [photo] = await toPhotos(db, env, [await findPhoto(db, actor, id)]);
  return photo;
}

// Delete archives every version, like the Documents library; restore is Undo.
export async function archivePhoto(db: Db, actor: Actor, id: string, restore = false) {
  const row = await findPhoto(db, actor, id, restore);
  assertCan(actor, photoAreaActions[galleryOf(row)].write);
  if (row.protected) throw new ApiError(409, "PROTECTED_DOCUMENT", "This file is made automatically, so it can't be changed or deleted here.");
  await changeFileRows(db, actor, eq(attachments.documentId, id), { archivedAt: restore ? null : new Date() });
  return { id, restored: restore };
}

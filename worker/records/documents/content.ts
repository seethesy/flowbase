import { and, count, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS, MAX_VARIANT_BYTES, UPLOAD_URL_SECONDS, type UploadTicket } from "../../../shared/attachments";
import {
  CONTENT_PAGE_SIZE,
  CONTENT_REVIEW_ITEMS,
  albumIdOf,
  isVideoType,
  MAX_MEDIA_BYTES,
  MEDIA_NOT_SUPPORTED,
  MEDIA_TOO_LARGE,
  MEDIA_TYPES,
  parseAlbumId,
  SETUP_PHOTO_STAYS,
  type AlbumRef,
  type ContentChanged,
  type ContentItem,
  type ContentReview,
  type ContentStatus,
  type contentUploadRequestSchema,
} from "../../../shared/content";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, beoAreas, events, photoFolders, users, type AttachmentVariant } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { extensions, toAttachment } from "../../attachments/records";
import { changeFileRowsIn, writeFileHistory } from "../../attachments/file-history";
import { fileStorage } from "../../attachments/storage";
import { newestVersion, visibleFiles } from "../../attachments/visible-files";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { findVisibleEvent } from "../events/events";
import { newestPhotosFirst, photoDay } from "./photo-order";
import type { z } from "zod";

// The content library: Marketing › Content's items (its albums: content-albums.ts), read
// from the same attachment rows the Documents library and record pages use.
// An item is a photo or video uploaded to the library (an unlinked document in
// the "marketing" group), or one attached to an event or a BEO setup area.
// Kitchen and Inventory photos, and files on other records, are not in it.
type Row = typeof attachments.$inferSelect;
type UploadRequest = z.output<typeof contentUploadRequestSchema>;
export const documentIdOf = (row: Row) => row.documentId ?? row.id;

export const libraryRows = () =>
  and(
    eq(attachments.status, "ready"),
    isNull(attachments.archivedAt),
    eq(attachments.docType, "photo"),
    or(
      and(eq(attachments.recordType, "document"), eq(attachments.group, "marketing")),
      inArray(attachments.recordType, ["event", "beo_area"]),
    ),
  );

// The library rows in an album: an event's own and its BEO areas', a folder's,
// or those in neither.
export function inAlbums(db: DbLike, refs: AlbumRef[]): SQL | undefined {
  const idsOf = (kind: "event" | "folder") => refs.flatMap((ref) => (ref.kind === kind ? [ref.id] : []));
  const eventIds = idsOf("event"), folderIds = idsOf("folder");
  const loose = eq(attachments.recordType, "document");
  return or(
    ...(eventIds.length ? [
      and(eq(attachments.recordType, "event"), inArray(attachments.recordId, eventIds)),
      and(eq(attachments.recordType, "beo_area"), inArray(attachments.recordId, db.select({ id: beoAreas.id }).from(beoAreas).where(inArray(beoAreas.eventId, eventIds)))),
    ] : []),
    folderIds.length ? and(loose, inArray(attachments.photoFolderId, folderIds)) : undefined,
    refs.some((ref) => ref.kind === "general") ? and(loose, isNull(attachments.photoFolderId)) : undefined,
  );
}

// The latest version of each document.
export function latestVersions(rows: Row[]) {
  const latest = new Map<string, Row>();
  for (const row of rows) {
    const current = latest.get(documentIdOf(row));
    if (!current || row.versionNumber > current.versionNumber) latest.set(documentIdOf(row), row);
  }
  return [...latest.values()];
}

// The event each row belongs to: its own, or its BEO area's.
async function eventsOf(db: DbLike, rows: Row[]) {
  const areaIds = [...new Set(rows.filter((row) => row.recordType === "beo_area").map((row) => row.recordId))];
  const areas = areaIds.length
    ? await db.select({ id: beoAreas.id, eventId: beoAreas.eventId }).from(beoAreas).where(inArray(beoAreas.id, areaIds))
    : [];
  const areaEvent = new Map(areas.map((area) => [area.id, area.eventId]));
  return (row: Row) =>
    row.recordType === "event" ? row.recordId : row.recordType === "beo_area" ? areaEvent.get(row.recordId) ?? null : null;
}

const albumOf = (row: Row, eventId: string | null): AlbumRef =>
  eventId ? { kind: "event", id: eventId } : row.photoFolderId ? { kind: "folder", id: row.photoFolderId } : { kind: "general" };

export const storageFor = (env: Partial<Bindings>) => {
  try {
    return fileStorage(env);
  } catch (error) {
    if (error instanceof ApiError && error.code === "STORAGE_NOT_CONFIGURED") return undefined;
    throw error;
  }
};

export const variantOf = (row: Row, name: "thumb" | "display" | "original") => row.variants.find((entry) => entry.name === name);
export const isVideo = (row: Row) => isVideoType(variantOf(row, "original")?.contentType ?? "");

async function toItems(db: DbLike, env: Partial<Bindings>, rows: Row[], now = new Date()): Promise<ContentItem[]> {
  if (!rows.length) return [];
  const eventOf = await eventsOf(db, rows);
  const eventIds = [...new Set(rows.map(eventOf).filter((id): id is string => Boolean(id)))];
  const titles = new Map(
    (eventIds.length
      ? await db.select({ id: events.id, title: events.title }).from(events).where(inArray(events.id, eventIds))
      : []
    ).map((event) => [event.id, event.title]),
  );
  const userIds = [...new Set(rows.flatMap((row) => [row.createdBy, row.contentStatusBy]).filter((id): id is string => Boolean(id)))];
  const names = new Map(
    (userIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [])
      .map((person) => [person.id, person.name]),
  );
  const storage = storageFor(env);
  return Promise.all(
    rows.map(async (row): Promise<ContentItem> => {
      const eventId = eventOf(row);
      const thumb = variantOf(row, "thumb") ?? variantOf(row, "original") ?? row.variants[0];
      const display = variantOf(row, "display") ?? variantOf(row, "original") ?? row.variants[0];
      // Older photo uploads kept no original: their 1600 px copy
      // is the largest file there is.
      const original = variantOf(row, "original") ?? display;
      return {
        id: documentIdOf(row),
        attachmentId: row.id,
        kind: isVideo(row) ? "video" : "photo",
        title: row.caption || row.displayName || row.fileName,
        fileName: row.fileName,
        recordType: row.recordType as ContentItem["recordType"],
        recordId: row.recordId,
        album: albumIdOf(albumOf(row, eventId)),
        eventId,
        eventTitle: eventId ? titles.get(eventId) ?? null : null,
        folderId: eventId ? null : row.photoFolderId,
        status: row.contentStatus,
        statusChangedAt: row.contentStatusAt?.toISOString() ?? null,
        statusChangedByName: row.contentStatusBy ? names.get(row.contentStatusBy) ?? null : null,
        seconds: row.mediaSeconds,
        date: photoDay(row),
        uploadedBy: row.createdBy,
        uploaderName: row.createdBy ? names.get(row.createdBy) ?? null : null,
        createdAt: row.createdAt.toISOString(),
        urls:
          storage && thumb && display && original
            ? {
                thumb: await storage.downloadUrl(thumb.key, DOWNLOAD_URL_SECONDS, now),
                display: await storage.downloadUrl(display.key, DOWNLOAD_URL_SECONDS, now),
                // Inline under its name: the lightbox plays a video from it, and
                // Download original fetches it and saves it under that name.
                original: await storage.downloadUrl(original.key, DOWNLOAD_URL_SECONDS, now, {
                  fileName: row.fileName, contentType: original.contentType, mode: "view",
                }),
              }
            : null,
        urlsExpireAt: storage ? new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString() : null,
      };
    }),
  );
}

// GET /api/content/items?album=&status=: one album's items, newest first, a page
// at a time. An album the person can't open has none.
export async function listItems(db: Db, actor: Actor, env: Partial<Bindings>, album: string, status?: ContentStatus, request: PageRequest = {}): Promise<Page<ContentItem>> {
  const ref = parseAlbumId(album);
  if (!ref) throw new ApiError(400, "INVALID_FILTER", "Unknown album.");
  const list = keyset<Row>(newestPhotosFirst, request, CONTENT_PAGE_SIZE);
  const rows = await db.select().from(attachments)
    .where(and(libraryRows(), newestVersion, visibleFiles(db, actor), inAlbums(db, [ref]),
      status ? eq(attachments.contentStatus, status) : undefined, list.where))
    .orderBy(...list.orderBy).limit(list.limit);
  return list.page(rows, (page) => toItems(db, env, page));
}

// GET /api/content/review: Marketing › Overview's "Content to review" card.
// How many items are still New, and the newest few of them, in an album's order,
// with their links.
export async function listContentToReview(db: Db, actor: Actor, env: Partial<Bindings>): Promise<ContentReview> {
  const fresh = and(libraryRows(), newestVersion, visibleFiles(db, actor), eq(attachments.contentStatus, "new"));
  const [total] = await db.select({ count: count() }).from(attachments).where(fresh);
  const newest = await db.select().from(attachments).where(fresh)
    .orderBy(...keyset<Row>(newestPhotosFirst).orderBy).limit(CONTENT_REVIEW_ITEMS);
  return { count: total.count, items: await toItems(db, env, newest) };
}

// The latest version of each listed document the actor may see; an id that
// isn't one is a 404, so a bulk change never half-applies.
async function findItems(db: DbLike, actor: Actor, ids: string[]) {
  const found = latestVersions(await db.select().from(attachments)
    .where(and(libraryRows(), newestVersion, inArray(attachments.documentId, ids), visibleFiles(db, actor))));
  const missing = ids.filter((id) => !found.some((row) => documentIdOf(row) === id));
  if (missing.length) throw notFound("Content item");
  return found;
}

// POST /api/content/status: marketing.write marks several items at once.
export async function setStatus(db: Db, actor: Actor, ids: string[], status: ContentStatus): Promise<ContentChanged> {
  if (!can(actor, "marketing.write")) throw forbidden();
  const unique = [...new Set(ids)];
  await findItems(db, actor, unique);
  await db
    .update(attachments)
    .set({ contentStatus: status, contentStatusAt: new Date(), contentStatusBy: actor.userId, updatedBy: actor.userId })
    .where(inArray(attachments.documentId, unique));
  return { changed: unique.length };
}

// Where an album's items live: an event's files, a folder, or the library itself.
async function albumTarget(db: DbLike, actor: Actor, ref: AlbumRef) {
  if (ref.kind === "event") {
    await findVisibleEvent(db, actor, ref.id);
    return { recordType: "event", recordId: ref.id, group: "", photoFolderId: null };
  }
  if (ref.kind === "folder") {
    const [folder] = await db.select({ id: photoFolders.id }).from(photoFolders)
      .where(and(eq(photoFolders.id, ref.id), isNull(photoFolders.archivedAt)));
    if (!folder) throw notFound("Photo folder");
  }
  return { recordType: "document", recordId: crypto.randomUUID(), group: "marketing", photoFolderId: ref.kind === "folder" ? ref.id : null };
}

// POST /api/content/move: marketing.write moves items between albums, all of the
// request's or none. A BEO setup area's photo stays with its area.
export async function moveItems(db: Db, actor: Actor, ids: string[], album: string): Promise<ContentChanged> {
  if (!can(actor, "marketing.write")) throw forbidden();
  const ref = parseAlbumId(album);
  if (!ref) throw new ApiError(400, "INVALID_VALUE", "Unknown album.");
  const unique = [...new Set(ids)];
  const rows = await findItems(db, actor, unique);
  if (rows.some((row) => row.recordType === "beo_area"))
    throw new ApiError(400, "INVALID_VALUE", SETUP_PHOTO_STAYS);
  const target = await albumTarget(db, actor, ref);
  const moving = rows.filter((row) => albumIdOf(albumOf(row, row.recordType === "event" ? row.recordId : null)) !== album);
  await db.transaction(async (tx) => {
    for (const row of moving) {
      // A library item keeps its own record id between General and the folders;
      // an event's photo moving out of the event gets a fresh one.
      const recordId = ref.kind !== "event" && row.recordType === "document" ? row.recordId : target.recordId;
      await changeFileRowsIn(tx, actor, eq(attachments.documentId, documentIdOf(row)), { ...target, recordId });
    }
  });
  return { changed: moving.length };
}

// POST /api/content/uploads: records the item as pending and returns signed PUT
// links for the original and its two resized pictures. Every signed-in user
// uploads to General, a folder, or an event they can open.
export async function startMediaUpload(
  db: Db,
  actor: Actor,
  env: Partial<Bindings>,
  input: UploadRequest,
  now = new Date(),
): Promise<UploadTicket> {
  const storage = fileStorage(env);
  const ref = parseAlbumId(input.album);
  if (!ref) throw new ApiError(400, "INVALID_VALUE", "Unknown album.");
  const target = await albumTarget(db, actor, ref);
  const original = input.variants.find((variant) => variant.name === "original")!;
  // The schema checked these; a second check here keeps the limit in one place
  // for callers that build the request themselves.
  if (!MEDIA_TYPES.includes(original.contentType)) throw new ApiError(400, "INVALID_FILE", MEDIA_NOT_SUPPORTED);
  if (original.size > MAX_MEDIA_BYTES) throw new ApiError(400, "FILE_TOO_LARGE", MEDIA_TOO_LARGE);
  if (input.variants.some((variant) => variant.name !== "original" && variant.size > MAX_VARIANT_BYTES))
    throw new ApiError(400, "FILE_TOO_LARGE", "This file is too large.");
  const id = crypto.randomUUID();
  const variants: AttachmentVariant[] = input.variants.map((variant) => ({
    name: variant.name,
    key: `${target.recordType}/${target.recordId}/${id}/${variant.name}.${extensions[variant.contentType] ?? "bin"}`,
    contentType: variant.contentType,
    size: variant.size,
  }));
  const [row] = await db
    .insert(attachments)
    .values({
      id,
      documentId: id,
      displayName: input.fileName,
      docType: "photo",
      recordType: target.recordType,
      recordId: target.recordId,
      group: target.group,
      photoFolderId: target.photoFolderId,
      fileName: input.fileName,
      mediaSeconds: isVideoType(original.contentType) && input.seconds !== undefined ? Math.round(input.seconds) : null,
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
        url: await storage.uploadUrl(variant.key, variant.contentType, variant.size, UPLOAD_URL_SECONDS, now),
        headers: { "Content-Type": variant.contentType },
      })),
    ),
    expiresAt: new Date(now.getTime() + UPLOAD_URL_SECONDS * 1000).toISOString(),
  };
}

// POST /api/content/uploads/:id/complete: the uploader marks their own upload
// ready once every object is in storage at its declared size.
export async function completeMediaUpload(db: Db, actor: Actor, env: Partial<Bindings>, id: string) {
  const [row] = await db.select().from(attachments).where(and(eq(attachments.id, id), isNull(attachments.archivedAt)));
  if (!row || row.status !== "pending" || row.createdBy !== actor.userId) throw notFound("Upload");
  if (env.FILES)
    for (const variant of row.variants) {
      const object = await env.FILES.head(variant.key);
      if (object?.size !== variant.size) throw notFound(`Uploaded file ${variant.name}`);
    }
  const ready = await db.transaction(async (tx) => {
    const [added] = await tx
      .update(attachments)
      .set({ status: "ready", updatedBy: actor.userId })
      .where(and(eq(attachments.id, id), eq(attachments.status, "pending")))
      .returning();
    if (!added) throw notFound("Upload");
    await writeFileHistory(tx, actor, null, added);
    return added;
  });
  const [item] = await toItems(db, env, [ready]);
  return item;
}

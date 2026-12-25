import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS, MAX_VARIANT_BYTES, UPLOAD_URL_SECONDS, type UploadTicket } from "../../../shared/attachments";
import {
  CONTENT_REVIEW_ITEMS,
  albumIdOf,
  eventAlbumId,
  GENERAL_ALBUM,
  GENERAL_ALBUM_NAME,
  isVideoType,
  MAX_MEDIA_BYTES,
  MEDIA_NOT_SUPPORTED,
  MEDIA_TOO_LARGE,
  MEDIA_TYPES,
  parseAlbumId,
  sortAlbums,
  type AlbumRef,
  type ContentAlbum,
  type ContentItem,
  type ContentReview,
  type ContentStatus,
  type contentUploadRequestSchema,
} from "../../../shared/content";
import { utcToBusinessTime } from "../../../shared/time";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, beoAreas, events, photoFolders, users, type AttachmentVariant } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { extensions, parentVisibility, toAttachment } from "../../attachments/records";
import { changeFileRows, writeFileHistory } from "../../attachments/file-history";
import { fileStorage } from "../../attachments/storage";
import { findVisibleEvent } from "../events/events";
import type { z } from "zod";

// The content library: Marketing › Content's albums and items, read
// from the same attachment rows the Documents library and record pages use.
// An item is a photo or video uploaded to the library (an unlinked document in
// the "marketing" group), or one attached to an event or a BEO setup area.
// Kitchen and Inventory photos, and files on other records, are not in it.
type Row = typeof attachments.$inferSelect;
type UploadRequest = z.output<typeof contentUploadRequestSchema>;
export const documentIdOf = (row: Row) => row.documentId ?? row.id;

const libraryRows = () =>
  and(
    eq(attachments.status, "ready"),
    isNull(attachments.archivedAt),
    eq(attachments.docType, "photo"),
    or(
      and(eq(attachments.recordType, "document"), eq(attachments.group, "marketing")),
      inArray(attachments.recordType, ["event", "beo_area"]),
    ),
  );

// The latest version of each document.
export function latestVersions(rows: Row[]) {
  const latest = new Map<string, Row>();
  for (const row of rows) {
    const current = latest.get(documentIdOf(row));
    if (!current || row.versionNumber > current.versionNumber) latest.set(documentIdOf(row), row);
  }
  return [...latest.values()];
}

// Every library row the actor may see, newest first.
async function visibleRows(db: DbLike, actor: Actor) {
  const rows = await db.select().from(attachments).where(libraryRows()).orderBy(desc(attachments.createdAt));
  const visible = parentVisibility(db, actor);
  const shown: Row[] = [];
  for (const row of latestVersions(rows)) if (await visible(row)) shown.push(row);
  return shown;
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
        date: row.photoDate ?? utcToBusinessTime(row.createdAt).date,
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

const newestFirst = (a: ContentItem, b: ContentItem) =>
  b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);

// GET /api/content/albums: General first, then the event albums (newest event
// first) and the folders. General and every folder are listed even when empty.
export async function listAlbums(db: Db, actor: Actor, env: Partial<Bindings>, now = new Date()): Promise<ContentAlbum[]> {
  const rows = await visibleRows(db, actor);
  const eventOf = await eventsOf(db, rows);
  const grouped = new Map<string, { ref: AlbumRef; rows: Row[] }>();
  const add = (ref: AlbumRef) => {
    const key = albumIdOf(ref);
    if (!grouped.has(key)) grouped.set(key, { ref, rows: [] });
    return grouped.get(key)!;
  };
  add({ kind: "general" });
  const folders = await db.select().from(photoFolders).where(isNull(photoFolders.archivedAt));
  for (const folder of folders) add({ kind: "folder", id: folder.id });
  for (const row of rows) add(albumOf(row, eventOf(row))).rows.push(row);
  const eventIds = [...grouped.values()].filter((group) => group.ref.kind === "event").map((group) => (group.ref as { id: string }).id);
  const eventRows = eventIds.length
    ? await db.select({ id: events.id, title: events.title, startsAt: events.startsAt }).from(events).where(inArray(events.id, eventIds))
    : [];
  const eventInfo = new Map(eventRows.map((event) => [event.id, event]));
  const folderNames = new Map(folders.map((folder) => [folder.id, folder.name]));
  const storage = storageFor(env);
  const albums = await Promise.all(
    [...grouped.values()].map(async ({ ref, rows }): Promise<ContentAlbum> => {
      const event = ref.kind === "event" ? eventInfo.get(ref.id) : undefined;
      // Rows come newest first; the cover is the newest item's thumbnail.
      const cover = rows[0] ? variantOf(rows[0], "thumb") ?? variantOf(rows[0], "original") : undefined;
      return {
        id: albumIdOf(ref),
        kind: ref.kind,
        name: ref.kind === "general" ? GENERAL_ALBUM_NAME : ref.kind === "event" ? event?.title ?? "Event" : folderNames.get(ref.id) ?? "Folder",
        eventId: ref.kind === "event" ? ref.id : null,
        date: event ? utcToBusinessTime(event.startsAt).date : null,
        count: rows.length,
        videoCount: rows.filter(isVideo).length,
        readyCount: rows.filter((row) => row.contentStatus === "ready_to_post").length,
        postedCount: rows.filter((row) => row.contentStatus === "posted").length,
        cover: storage && cover ? await storage.downloadUrl(cover.key, DOWNLOAD_URL_SECONDS, now) : null,
      };
    }),
  );
  return sortAlbums(albums);
}

// GET /api/content/items?album=&status=: one album's items, newest first.
export async function listItems(db: Db, actor: Actor, env: Partial<Bindings>, album: string, status?: ContentStatus) {
  const ref = parseAlbumId(album);
  if (!ref) throw new ApiError(400, "INVALID_FILTER", "Unknown album.");
  const rows = await visibleRows(db, actor);
  const eventOf = await eventsOf(db, rows);
  const shown = rows.filter((row) => albumIdOf(albumOf(row, eventOf(row))) === album && (!status || row.contentStatus === status));
  return (await toItems(db, env, shown)).sort(newestFirst);
}

// GET /api/content/review: Marketing › Overview's "Content to review" card.
// How many items are still New, and the newest few of them (as an album
// lists them: by date, then upload time), with their links.
export async function listContentToReview(db: Db, actor: Actor, env: Partial<Bindings>): Promise<ContentReview> {
  const fresh = (await visibleRows(db, actor)).filter((row) => row.contentStatus === "new");
  const dated = (row: Row) => row.photoDate ?? utcToBusinessTime(row.createdAt).date;
  const newest = [...fresh]
    .sort((a, b) => dated(b).localeCompare(dated(a)) || b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, CONTENT_REVIEW_ITEMS);
  return { count: fresh.length, items: (await toItems(db, env, newest)).sort(newestFirst) };
}

// The latest version of each listed document the actor may see; an id that
// isn't one is a 404, so a bulk change never half-applies.
async function findItems(db: DbLike, actor: Actor, ids: string[]) {
  const rows = await db.select().from(attachments).where(and(libraryRows(), inArray(attachments.documentId, ids)));
  const latest = latestVersions(rows);
  const visible = parentVisibility(db, actor);
  const found: Row[] = [];
  for (const row of latest) if (await visible(row)) found.push(row);
  const missing = ids.filter((id) => !found.some((row) => documentIdOf(row) === id));
  if (missing.length) throw notFound("Content item");
  return found;
}

// POST /api/content/status: marketing.write marks several items at once.
export async function setStatus(db: Db, actor: Actor, env: Partial<Bindings>, ids: string[], status: ContentStatus) {
  if (!can(actor, "marketing.write")) throw forbidden();
  const unique = [...new Set(ids)];
  await findItems(db, actor, unique);
  await db
    .update(attachments)
    .set({ contentStatus: status, contentStatusAt: new Date(), contentStatusBy: actor.userId, updatedBy: actor.userId })
    .where(inArray(attachments.documentId, unique));
  return (await toItems(db, env, await findItems(db, actor, unique))).sort(newestFirst);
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

// POST /api/content/move: marketing.write moves items between albums. A BEO
// setup area's photo stays with its area.
export async function moveItems(db: Db, actor: Actor, env: Partial<Bindings>, ids: string[], album: string) {
  if (!can(actor, "marketing.write")) throw forbidden();
  const ref = parseAlbumId(album);
  if (!ref) throw new ApiError(400, "INVALID_VALUE", "Unknown album.");
  const unique = [...new Set(ids)];
  const rows = await findItems(db, actor, unique);
  if (rows.some((row) => row.recordType === "beo_area"))
    throw new ApiError(400, "INVALID_VALUE", "A BEO setup photo stays with its event.");
  const target = await albumTarget(db, actor, ref);
  for (const row of rows) {
    const eventId = row.recordType === "event" ? row.recordId : null;
    if (albumIdOf(albumOf(row, eventId)) === album) continue;
    // A library item keeps its own record id between General and the folders;
    // an event's photo moving out of the event gets a fresh one.
    const recordId = ref.kind !== "event" && row.recordType === "document" ? row.recordId : target.recordId;
    await changeFileRows(db, actor, eq(attachments.documentId, documentIdOf(row)), { ...target, recordId });
  }
  return (await toItems(db, env, await findItems(db, actor, unique))).sort(newestFirst);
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

export { GENERAL_ALBUM, eventAlbumId };

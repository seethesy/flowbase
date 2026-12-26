import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS } from "../../../shared/attachments";
import { EVENT_CONTENT_PAGE_SIZE, newestContentFirst, type EventContent, type EventContentItem } from "../../../shared/content";
import { attachmentWriteActions } from "../../../shared/policy";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { changeFileRows, ofDocument } from "../../attachments/file-history";
import { areaPhotosChanged, mayChangeFile } from "../../attachments/records";
import { newestVersion, visibleFiles } from "../../attachments/visible-files";
import { keyset, type Page, type PageRequest, type SortKey } from "../core/paging";
import { findVisibleEvent } from "../events/events";
import { documentIdOf, inAlbums, isVideo, latestVersions, storageFor, variantOf } from "./content";

// An event's Content and Files card, on its Operations page: the photos and
// videos of the event's album in Marketing › Content, and the event's other
// files. Both are attachment rows; nothing here is a copy, so a photo deleted
// or renamed in one place is in the other. The files Flowbase makes for the
// event (its BEO and invoice PDFs) and signed contracts have pages of their own
// and are not listed.
type Row = typeof attachments.$inferSelect;

const isMedia = (row: Pick<Row, "docType">) => row.docType === "photo";

// The event's own files and the photos of its BEO's setup areas. Whoever opens
// the event sees its photos; its other files take the Documents permission.
const kinds = {
  media: (db: DbLike, eventId: string) => and(eq(attachments.docType, "photo"), inAlbums(db, [{ kind: "event", id: eventId }])),
  files: (_db: DbLike, eventId: string) =>
    and(ne(attachments.docType, "photo"), eq(attachments.recordType, "event"), eq(attachments.recordId, eventId), eq(attachments.group, "")),
};
type Kind = keyof typeof kinds;
const mayRead = (actor: Actor, kind: Kind) => kind === "media" || can(actor, "attachments.read");

// A photo or video is changed by whoever edits the content library, and like
// any of the event's files by whoever changes those.
const mayChange = (actor: Actor, row: Row) => mayChangeFile(actor, row) || (isMedia(row) && can(actor, "marketing.write"));

async function toItems(db: DbLike, actor: Actor, env: Partial<Bindings>, rows: Row[], now = new Date()): Promise<EventContentItem[]> {
  const ids = [...new Set(rows.map((row) => row.createdBy).filter((id): id is string => Boolean(id)))];
  const names = new Map((ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : [])
    .map((person) => [person.id, person.name]));
  const storage = storageFor(env);
  const signed = async (variant: Row["variants"][number] | undefined) => (storage && variant ? storage.downloadUrl(variant.key, DOWNLOAD_URL_SECONDS, now) : null);
  return Promise.all(rows.map(async (row): Promise<EventContentItem> => {
    // A photo added without its original has a resized copy as its largest file.
    const file = variantOf(row, "original") ?? variantOf(row, "display") ?? row.variants[0];
    const named = (mode: "view" | "download") => storage!.downloadUrl(file.key, DOWNLOAD_URL_SECONDS, now, { fileName: row.fileName, contentType: file.contentType, mode });
    const changes = mayChange(actor, row);
    const media = isMedia(row);
    return {
      id: documentIdOf(row),
      attachmentId: row.id,
      kind: !media ? "file" : isVideo(row) ? "video" : "photo",
      name: row.caption || row.displayName || row.fileName,
      fileName: row.fileName,
      contentType: file?.contentType ?? "",
      size: file?.size ?? 0,
      seconds: row.mediaSeconds,
      addedBy: row.createdBy ? names.get(row.createdBy) ?? null : null,
      addedAt: row.createdAt.toISOString(),
      mayRename: changes,
      mayDelete: changes && !row.protected,
      urls: storage && file ? {
        // A photo with no resized copies shows its original.
        thumb: media ? await signed(variantOf(row, "thumb") ?? (isVideo(row) ? undefined : file)) : null,
        display: media ? await signed(variantOf(row, "display") ?? (isVideo(row) ? undefined : file)) : null,
        original: await named("view"),
        download: await named("download"),
      } : null,
      urlsExpireAt: storage ? new Date(now.getTime() + DOWNLOAD_URL_SECONDS * 1000).toISOString() : null,
    };
  }));
}

const newestFirst: SortKey<Row>[] = [
  { column: attachments.createdAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
  { column: attachments.id, type: "uuid", desc: true, of: (row) => row.id },
];

// GET /api/content/events/:id: the newest photos and videos and the newest other
// files, so many of each, together newest first. A page's cursor is the two
// kinds' own, with a dot between them; the side of a kind that has ended is empty.
export async function listEventContent(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string, request: PageRequest = {}): Promise<EventContent> {
  await findVisibleEvent(db, actor, eventId);
  const [media, files] = request.cursor === undefined ? [] : request.cursor.split(".");
  const pageOf = async (kind: Kind, cursor: string | undefined): Promise<Page<Row>> => {
    if (cursor === "" || !mayRead(actor, kind)) return { rows: [], next: null };
    const list = keyset<Row>(newestFirst, { cursor, limit: request.limit }, EVENT_CONTENT_PAGE_SIZE);
    const rows = await db.select().from(attachments)
      .where(and(eq(attachments.status, "ready"), isNull(attachments.archivedAt), kinds[kind](db, eventId), newestVersion, visibleFiles(db, actor), list.where))
      .orderBy(...list.orderBy).limit(list.limit);
    return list.page(rows);
  };
  const ofMedia = await pageOf("media", media);
  const ofFiles = await pageOf("files", request.cursor === undefined ? undefined : files ?? "");
  const mayAddFiles = can(actor, "attachments.write") && can(actor, attachmentWriteActions.event);
  return {
    items: (await toItems(db, actor, env, [...ofMedia.rows, ...ofFiles.rows])).sort(newestContentFirst),
    next: ofMedia.next || ofFiles.next ? `${ofMedia.next ?? ""}.${ofFiles.next ?? ""}` : null,
    moreMedia: Boolean(ofMedia.next),
    mayAddFiles,
    mayAddMedia: mayAddFiles || can(actor, "marketing.write"),
  };
}

// The listed item, when this person may change it.
async function findForChange(db: DbLike, actor: Actor, eventId: string, id: string, archived = false) {
  await findVisibleEvent(db, actor, eventId);
  const rows = await db.select().from(attachments).where(and(
    ofDocument(id), eq(attachments.status, "ready"),
    archived ? isNotNull(attachments.archivedAt) : isNull(attachments.archivedAt),
    or(kinds.media(db, eventId), kinds.files(db, eventId)),
    visibleFiles(db, actor),
  ));
  const [row] = latestVersions(rows);
  if (!row || !mayRead(actor, isMedia(row) ? "media" : "files")) throw notFound("File");
  if (!mayChange(actor, row)) throw forbidden();
  return row;
}

// PATCH /api/content/events/:id/items/:itemId: the name every screen shows. A
// photo's label is shown before its name, so one that has a label takes the new
// name there too.
export async function renameEventContent(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string, id: string, name: string) {
  const row = await findForChange(db, actor, eventId, id);
  await changeFileRows(db, actor, ofDocument(id), { displayName: name, ...(row.caption && { caption: name }) });
  await areaPhotosChanged(db, row);
  const [item] = await toItems(db, actor, env, [{ ...row, displayName: name, caption: row.caption && name }]);
  return item;
}

// POST /api/content/events/:id/items/:itemId/archive takes every version off
// the event and its album; /restore puts back what that delete took.
export async function archiveEventContent(db: Db, actor: Actor, eventId: string, id: string, restore = false) {
  const row = await findForChange(db, actor, eventId, id, restore);
  if (row.protected) throw new ApiError(409, "PROTECTED_DOCUMENT", "This file is made automatically, so it can't be changed or deleted here.");
  let versions = isNull(attachments.archivedAt);
  if (restore) {
    const [last] = await db.select({ at: attachments.archivedAt }).from(attachments)
      .where(and(ofDocument(id), isNotNull(attachments.archivedAt))).orderBy(desc(attachments.archivedAt)).limit(1);
    versions = gte(attachments.archivedAt, last.at!);
  }
  await changeFileRows(db, actor, and(ofDocument(id), versions)!, { archivedAt: restore ? null : new Date() });
  await areaPhotosChanged(db, row);
  return { id, restored: restore };
}

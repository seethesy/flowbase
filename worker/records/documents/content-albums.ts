import { and, count, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { DOWNLOAD_URL_SECONDS } from "../../../shared/attachments";
import {
  albumIdOf, CONTENT_PAGE_SIZE, GENERAL_ALBUM, GENERAL_ALBUM_NAME, parseAlbumId, VIDEO_TYPES, type AlbumRef, type ContentAlbum,
} from "../../../shared/content";
import { BUSINESS_TIME_ZONE, utcToBusinessTime } from "../../../shared/time";
import { newestVersion, visibleFiles } from "../../attachments/visible-files";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { attachments, beoAreas, events, photoFolders, type AttachmentVariant } from "../../db/schema";
import { notFound } from "../../hono";
import { indexBy, keyset, type Page, type PageRequest, type SortKey } from "../core/paging";
import { visibleEvents } from "../events/events";
import { inAlbums, libraryRows, storageFor } from "./content";

// Marketing › Content's albums. An event has one once it has an item the person
// may see; General and every folder are listed also when empty.
type AlbumRow = { rank: number; id: string; name: string; date: string; ref: AlbumRef };

const general: AlbumRow = { rank: 0, id: GENERAL_ALBUM, name: GENERAL_ALBUM_NAME, date: "", ref: { kind: "general" } };
const eventRow = (event: { id: string; title: string; startsAt: Date }): AlbumRow =>
  ({ rank: 1, id: event.id, name: event.title, date: utcToBusinessTime(event.startsAt).date, ref: { kind: "event", id: event.id } });
const folderRow = (folder: { id: string; name: string }): AlbumRow =>
  ({ rank: 2, id: folder.id, name: folder.name, date: "", ref: { kind: "folder", id: folder.id } });

// General, the event albums by the event's date, latest first, then by name, and
// the folders by name. Names sort as people read them, capitals beside small letters.
const albumOrder = (rank: number, date: SQL, name: SQL, id: SQL): SortKey<AlbumRow>[] => [
  { column: sql.raw(`${rank}::int`), type: "number", of: (album) => album.rank },
  { column: date, type: "text", desc: true, of: (album) => album.date },
  { column: sql`${name} collate "en-x-icu"`, type: "text", of: (album) => album.name },
  { column: id, type: "text", of: (album) => album.id },
];

const eventColumns = { id: events.id, title: events.title, startsAt: events.startsAt };

// GET /api/content/albums: one portion of the albums. Its numbers and covers are
// read for the albums in it alone.
export async function listAlbums(db: Db, actor: Actor, env: Partial<Bindings>, request: PageRequest = {}): Promise<Page<ContentAlbum>> {
  const withItems = db.select({ id: sql<string>`coalesce(${beoAreas.eventId}, ${attachments.recordId})` }).from(attachments)
    .leftJoin(beoAreas, and(eq(attachments.recordType, "beo_area"), eq(beoAreas.id, attachments.recordId)))
    .where(and(libraryRows(), inArray(attachments.recordType, ["event", "beo_area"]), newestVersion, visibleFiles(db, actor)));
  const ofEvents = keyset(albumOrder(1, sql`(${events.startsAt} at time zone ${sql.raw(`'${BUSINESS_TIME_ZONE}'`)})::date::text`,
    sql`${events.title}`, sql`${events.id}::text`), request, CONTENT_PAGE_SIZE);
  const ofFolders = keyset(albumOrder(2, sql`''::text`, sql`${photoFolders.name}`, sql`${photoFolders.id}::text`), request, CONTENT_PAGE_SIZE);
  const eventRows = await db.select(eventColumns).from(events)
    .where(and(inArray(events.id, withItems), ofEvents.where)).orderBy(...ofEvents.orderBy).limit(ofEvents.limit);
  const folderRows = await db.select({ id: photoFolders.id, name: photoFolders.name }).from(photoFolders)
    .where(and(isNull(photoFolders.archivedAt), ofFolders.where)).orderBy(...ofFolders.orderBy).limit(ofFolders.limit);
  return ofEvents.page([...(request.cursor ? [] : [general]), ...eventRows.map(eventRow), ...folderRows.map(folderRow)],
    (rows) => toAlbums(db, actor, env, rows));
}

// GET /api/content/albums/:id: one album, also an event's that is still empty.
export async function getAlbum(db: Db, actor: Actor, env: Partial<Bindings>, id: string): Promise<ContentAlbum> {
  const ref = parseAlbumId(id);
  let row: AlbumRow | undefined;
  if (ref?.kind === "general") row = general;
  else if (ref?.kind === "event")
    [row] = (await db.select(eventColumns).from(events).where(and(eq(events.id, ref.id), visibleEvents(actor)))).map(eventRow);
  else if (ref)
    [row] = (await db.select({ id: photoFolders.id, name: photoFolders.name }).from(photoFolders)
      .where(and(eq(photoFolders.id, ref.id), isNull(photoFolders.archivedAt)))).map(folderRow);
  if (!row) throw notFound("Album");
  const [album] = await toAlbums(db, actor, env, [row]);
  return album;
}

const isVideoSql = or(...VIDEO_TYPES.map((type) => sql`${attachments.variants} @> ${JSON.stringify([{ name: "original", contentType: type }])}::jsonb`))!;
const countWhere = (condition: SQL) => sql<number>`count(*) filter (where ${condition})`.mapWith(Number);
const numbers = {
  count: count(),
  videoCount: countWhere(isVideoSql),
  readyCount: countWhere(eq(attachments.contentStatus, "ready_to_post")),
  postedCount: countWhere(eq(attachments.contentStatus, "posted")),
};
// The event or folder a row's album is.
const albumKey = sql<string>`coalesce(${beoAreas.eventId}, case when ${attachments.recordType} = 'event' then ${attachments.recordId} end, ${attachments.photoFolderId})::text`;

// The albums with their numbers and their newest upload's picture.
async function toAlbums(db: Db, actor: Actor, env: Partial<Bindings>, rows: AlbumRow[], now = new Date()): Promise<ContentAlbum[]> {
  const seen = (refs: AlbumRef[]) => and(libraryRows(), newestVersion, visibleFiles(db, actor), inAlbums(db, refs));
  const newest = [desc(attachments.createdAt), desc(attachments.id)];
  const others = rows.map((row) => row.ref).filter((ref) => ref.kind !== "general");
  const area = and(eq(attachments.recordType, "beo_area"), eq(beoAreas.id, attachments.recordId));
  const counted = others.length ? await db.select({ album: albumKey, ...numbers }).from(attachments).leftJoin(beoAreas, area)
    .where(seen(others)).groupBy(albumKey) : [];
  const covers: { album: string; variants: AttachmentVariant[] }[] = others.length
    ? await db.selectDistinctOn([albumKey], { album: albumKey, variants: attachments.variants }).from(attachments).leftJoin(beoAreas, area)
      .where(seen(others)).orderBy(albumKey, ...newest) : [];
  if (rows.includes(general)) {
    const [total] = await db.select(numbers).from(attachments).where(seen([general.ref]));
    const [cover] = await db.select({ variants: attachments.variants }).from(attachments).where(seen([general.ref])).orderBy(...newest).limit(1);
    counted.push({ album: general.id, ...total });
    if (cover) covers.push({ album: general.id, ...cover });
  }
  const numbersOf = indexBy(counted, (row) => row.album);
  const coverOf = indexBy(covers, (row) => row.album);
  const storage = storageFor(env);
  return Promise.all(rows.map(async ({ id, name, date, ref }): Promise<ContentAlbum> => {
    const variants = coverOf.get(id)?.variants;
    const cover = variants?.find((variant) => variant.name === "thumb") ?? variants?.find((variant) => variant.name === "original");
    const { count = 0, videoCount = 0, readyCount = 0, postedCount = 0 } = numbersOf.get(id) ?? {};
    return {
      id: albumIdOf(ref), kind: ref.kind, name, eventId: ref.kind === "event" ? ref.id : null, date: date || null,
      count, videoCount, readyCount, postedCount,
      cover: storage && cover ? await storage.downloadUrl(cover.key, DOWNLOAD_URL_SECONDS, now) : null,
    };
  }));
}

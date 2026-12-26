import { z } from "zod";
import { DOCUMENT_TYPES, IMAGE_TYPES, MAX_DOCUMENT_BYTES, MAX_VARIANT_BYTES, recordTypeSchema } from "./attachments";
import type { Action } from "./policy";
import { id, localDate, text, timestamp } from "./schema-primitives";

// The content library: Marketing › Content. Every photo
// and video the team uploads for posting, kept at full size, grouped in albums
// by event, with a status that says what is ready to post. An item is the same
// attachment row the Documents library lists (a Document of type Photo), never
// a copy.

// ---- Status ------------------------------------------------------------------

// new → ready_to_post → posted. marketing.write sets it; everyone sees it.
export const contentStatuses = ["new", "ready_to_post", "posted"] as const;
export const contentStatusSchema = z.enum(contentStatuses);
export type ContentStatus = z.infer<typeof contentStatusSchema>;
export const contentStatusLabels: Record<ContentStatus, string> = {
  new: "New",
  ready_to_post: "Ready to Post",
  posted: "Posted",
};
// The filter buttons on the page: All, New, Ready to post, Posted. New is
// where Marketing › Overview's "Content to review" card opens it.
export const contentStatusFilters = ["new", "ready_to_post", "posted"] as const satisfies readonly ContentStatus[];

// ---- Permission ---------------------------------------------------------------

// Who uploads to the library, and so who makes, renames and deletes its albums:
// every signed-in person. The Worker and the page both read it here.
export const contentUploadAction: Action = "auth.read";

// ---- Files -------------------------------------------------------------------

// Photos and videos up to 200 MB each (Supabase Pro, which raises
// the bucket limits). The browser checks first, the Worker again.
export const MAX_MEDIA_BYTES = 200 * 1024 * 1024;
export const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
export const MEDIA_TYPES = [...IMAGE_TYPES, ...VIDEO_TYPES];
export const isVideoType = (contentType: string) => VIDEO_TYPES.includes(contentType);
export const MEDIA_TOO_LARGE = "Files can be at most 200 MB.";
export const MEDIA_NOT_SUPPORTED = "Only photos (JPEG, PNG, WebP, HEIC) and videos (MP4, MOV, WebM) can be uploaded.";

// What stops a file from being uploaded, if anything.
export type MediaProblem = "type" | "size";
export function mediaProblem(file: { type: string; size: number }): MediaProblem | undefined {
  if (!MEDIA_TYPES.includes(file.type)) return "type";
  return file.size > MAX_MEDIA_BYTES ? "size" : undefined;
}
// The pre-upload check: a message when the file can't be uploaded.
export function checkMediaFile(file: { type: string; size: number }) {
  const problem = mediaProblem(file);
  return problem && (problem === "type" ? MEDIA_NOT_SUPPORTED : MEDIA_TOO_LARGE);
}

// The most items, and the most albums, one request answers: an item carries three
// signed links, and a request signs 300 at most.
export const CONTENT_PAGE_SIZE = 100;

// ---- Albums ------------------------------------------------------------------

// An item's album is its event; items with no event are in General, which
// always exists; the albums people make (photo_folders) belong to no event.
export const GENERAL_ALBUM = "general";
export const GENERAL_ALBUM_NAME = "General";
// Two album names are the same whatever their capitals and outer spaces.
export const sameAlbumName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const MAX_ALBUM_NAME = 100;
// The API's error codes for an album: its name is taken, or it still holds items.
export const DUPLICATE_ALBUM = "DUPLICATE_FOLDER";
export const ALBUM_NOT_EMPTY = "FOLDER_NOT_EMPTY";
export type AlbumRef = { kind: "general" } | { kind: "event"; id: string } | { kind: "folder"; id: string };
export const albumIdOf = (ref: AlbumRef) => (ref.kind === "general" ? GENERAL_ALBUM : `${ref.kind}:${ref.id}`);
export const eventAlbumId = (eventId: string) => albumIdOf({ kind: "event", id: eventId });
export function parseAlbumId(value: string): AlbumRef | null {
  if (value === GENERAL_ALBUM) return { kind: "general" };
  const [kind, albumId] = value.split(":");
  if ((kind === "event" || kind === "folder") && id.safeParse(albumId).success) return { kind, id: albumId };
  return null;
}
export const albumIdSchema = z.string().refine((value) => parseAlbumId(value) !== null, "Unknown album.");

export const contentAlbumSchema = z.object({
  id: z.string(),
  kind: z.enum(["general", "event", "folder"]),
  name: z.string(),
  eventId: id.nullable(),
  // The event's date; null for General and folders.
  date: localDate.nullable(),
  count: z.number().int().nonnegative(),
  videoCount: z.number().int().nonnegative(),
  readyCount: z.number().int().nonnegative(),
  postedCount: z.number().int().nonnegative(),
  // The newest item's thumbnail, when file storage is configured.
  cover: z.string().url().nullable(),
});
export type ContentAlbum = z.infer<typeof contentAlbumSchema>;
// How many of an album's items are in a status ("" counts them all).
export function albumStatusCount(album: Pick<ContentAlbum, "count" | "readyCount" | "postedCount">, status: ContentStatus | ""): number {
  if (status === "ready_to_post") return album.readyCount;
  if (status === "posted") return album.postedCount;
  if (status === "new") return album.count - album.readyCount - album.postedCount;
  return album.count;
}

// The count beside the filters: how many items across the albums are in a
// status, how many albums hold them, and how many albums there are.
export function albumTotals(albums: readonly Pick<ContentAlbum, "count" | "readyCount" | "postedCount">[], status: ContentStatus | "") {
  const counts = albums.map((album) => albumStatusCount(album, status));
  return { items: counts.reduce((sum, count) => sum + count, 0), albums: counts.filter((count) => count > 0).length, of: albums.length };
}

// ---- Items -------------------------------------------------------------------

export const contentItemSchema = z.object({
  // The document id; the latest version's attachment id is attachmentId.
  id,
  attachmentId: id,
  kind: z.enum(["photo", "video"]),
  title: z.string(),
  fileName: z.string(),
  recordType: recordTypeSchema,
  recordId: id,
  album: z.string(),
  eventId: id.nullable(),
  eventTitle: z.string().nullable(),
  folderId: id.nullable(),
  status: contentStatusSchema,
  statusChangedAt: timestamp.nullable(),
  statusChangedByName: z.string().nullable(),
  // A video's length in seconds, read in the browser when it was uploaded.
  seconds: z.number().nonnegative().nullable(),
  date: localDate,
  uploadedBy: id.nullable(),
  uploaderName: z.string().nullable(),
  createdAt: timestamp,
  // thumb and display are the grid and lightbox pictures (a video's poster
  // frame); original downloads the full-size file under its name.
  urls: z.object({ thumb: z.string().url(), display: z.string().url(), original: z.string().url() }).nullable(),
  urlsExpireAt: timestamp.nullable(),
});
export type ContentItem = z.infer<typeof contentItemSchema>;

// Marketing › Overview's "Content to review" card (GET /api/content/review):
// how many items are New, and the newest CONTENT_REVIEW_ITEMS of them.
export const CONTENT_REVIEW_ITEMS = 6;
export const contentReviewSchema = z.object({ count: z.number().int().nonnegative(), items: z.array(contentItemSchema) });
export type ContentReview = z.infer<typeof contentReviewSchema>;

// "0:24" for 24 seconds, "1:05:00" past an hour.
export function formatSeconds(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// ---- An event's Content and Files ----------------------------------------------

// What the event's Operations page lists: the photos and videos of its album
// here, and the event's other files, which are on the event only.
export const eventContentItemSchema = z.object({
  // The document id; the latest version's attachment id is attachmentId.
  id,
  attachmentId: id,
  kind: z.enum(["photo", "video", "file"]),
  name: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  size: z.number().int().nonnegative(),
  seconds: z.number().nonnegative().nullable(),
  addedBy: z.string().nullable(),
  addedAt: timestamp,
  mayRename: z.boolean(),
  mayDelete: z.boolean(),
  // A photo's or video's pictures (a video's first frame), the file itself to
  // open or play, and the link that saves it under its name.
  urls: z.object({ thumb: z.string().url().nullable(), display: z.string().url().nullable(), original: z.string().url(), download: z.string().url() }).nullable(),
  urlsExpireAt: timestamp.nullable(),
});
export type EventContentItem = z.infer<typeof eventContentItemSchema>;
// The event's Content and Files loads this many photos and videos, and as many
// other files, at a time.
export const EVENT_CONTENT_PAGE_SIZE = 50;
export const newestContentFirst = (a: EventContentItem, b: EventContentItem) =>
  b.addedAt.localeCompare(a.addedAt) || b.attachmentId.localeCompare(a.attachmentId);
export const eventContentSchema = z.object({
  items: eventContentItemSchema.array(),
  // Asks for the items after these; null once there are none.
  next: z.string().nullable(),
  // Whether photos or videos are among what is left.
  moreMedia: z.boolean(),
  // What this person may add here: the event's files take the event's own
  // write permission, its photos and videos Marketing's as well.
  mayAddFiles: z.boolean(),
  mayAddMedia: z.boolean(),
});
export type EventContent = z.infer<typeof eventContentSchema>;
export const eventContentChangeSchema = z.object({ name: text(200).min(1) }).strict();

export const EVENT_CONTENT_NOT_SUPPORTED = "Only photos (JPEG, PNG, WebP, HEIC), videos (MP4, MOV, WebM), PDFs, Word and Excel files can be added.";
export const EVENT_FILE_TOO_LARGE = "PDFs, Word and Excel files can be at most 25 MB.";
// The check before a file is added to an event: a message when it can't be.
export function checkEventContent(file: { type: string; size: number }, may: Pick<EventContent, "mayAddFiles">) {
  if (MEDIA_TYPES.includes(file.type) || !may.mayAddFiles) return checkMediaFile(file);
  if (!DOCUMENT_TYPES.includes(file.type)) return EVENT_CONTENT_NOT_SUPPORTED;
  return file.size > MAX_DOCUMENT_BYTES ? EVENT_FILE_TOO_LARGE : undefined;
}

export type ContentTypeName = "Photo" | "Video" | "PDF" | "Word" | "Excel" | "Image" | "File";
const fileTypeNames: Record<string, ContentTypeName> = {
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
  "application/msword": "Word",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
  "application/vnd.ms-excel": "Excel",
};
// What an item is called: "File" for a type with no name of its own.
export const contentTypeName = (item: Pick<EventContentItem, "kind" | "contentType">): ContentTypeName =>
  item.kind === "photo" ? "Photo" : item.kind === "video" ? "Video"
    : fileTypeNames[item.contentType] ?? (IMAGE_TYPES.includes(item.contentType) ? "Image" : "File");

// ---- API inputs --------------------------------------------------------------

const variantInput = z.object({ name: z.enum(["thumb", "display", "original"]), contentType: z.string(), size: z.number().int().positive() });
// POST /api/content/uploads: a photo (resized copies plus the original) or a
// video (the original plus its poster frame at the two sizes).
export const contentUploadRequestSchema = z
  .object({
    album: albumIdSchema,
    fileName: text(200).min(1),
    seconds: z.number().nonnegative().max(86_400).optional(),
    variants: z.array(variantInput).length(3),
  })
  .strict()
  .superRefine((value, ctx) => {
    const names = value.variants.map((variant) => variant.name).sort().join();
    if (names !== "display,original,thumb")
      return ctx.addIssue({ code: "custom", message: "Upload the file with its thumbnail and display copies." });
    for (const variant of value.variants) {
      if (variant.name === "original") {
        if (!MEDIA_TYPES.includes(variant.contentType)) ctx.addIssue({ code: "custom", message: MEDIA_NOT_SUPPORTED });
        if (variant.size > MAX_MEDIA_BYTES) ctx.addIssue({ code: "custom", message: MEDIA_TOO_LARGE });
      } else {
        if (!["image/jpeg", "image/webp", "image/png"].includes(variant.contentType))
          ctx.addIssue({ code: "custom", message: "This file type isn't supported." });
        if (variant.size > MAX_VARIANT_BYTES) ctx.addIssue({ code: "custom", message: "This file is too large." });
      }
    }
  });
export type ContentUploadRequest = z.input<typeof contentUploadRequestSchema>;

// The most items one request marks or moves; the page sends a longer selection in
// several, one after another.
export const MAX_BULK_ITEMS = 200;
// What marking and moving answer: how many items the request changed.
export const contentChangedSchema = z.object({ changed: z.number().int().nonnegative() });
export type ContentChanged = z.infer<typeof contentChangedSchema>;
// Why a move that holds a BEO area's picture is refused, before anything moves.
export const SETUP_PHOTO_STAYS = "A BEO setup photo stays with its event.";
export const contentStatusChangeSchema = z
  .object({ ids: z.array(id).min(1).max(MAX_BULK_ITEMS), status: contentStatusSchema })
  .strict();
export type ContentStatusChange = z.infer<typeof contentStatusChangeSchema>;
export const contentMoveSchema = z.object({ ids: z.array(id).min(1).max(MAX_BULK_ITEMS), album: albumIdSchema }).strict();
export type ContentMove = z.infer<typeof contentMoveSchema>;

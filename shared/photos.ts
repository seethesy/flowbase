import { z } from "zod";
import { recordTypeSchema } from "./attachments";
import type { Action } from "./policy";
import { id, localDate, text, timestamp } from "./schema-primitives";
import { formatBusinessDate } from "./time";

// Photo galleries. Every photo is a Document of type Photo:
// the same attachment rows the Documents library lists, never a copy.
// Kitchen's Photos tab and the Photos card of Inventory and of Bar Inventory
// each show the photos uploaded there; Marketing's are the content library's.

export const photoAreas = ["marketing", "kitchen", "inventory", "bar"] as const;
export const photoAreaSchema = z.enum(photoAreas);
export type PhotoArea = z.infer<typeof photoAreaSchema>;
// The ones with a gallery of their own.
export const galleryAreaSchema = photoAreaSchema.exclude(["marketing"]);
export type GalleryArea = z.infer<typeof galleryAreaSchema>;

// A gallery loads this many photos at a time.
export const PHOTO_PAGE_SIZE = 100;

// Who reads and writes each gallery. Marketing photos are the content library:
// every signed-in user sees and uploads them, marketing.write
// changes and deletes them. The others follow the area of their page; who may open
// Bar Inventory's depends on its page too (worker/attachments/visible-files.ts).
export const photoAreaActions: Record<PhotoArea, { read: Action; write: Action }> = {
  marketing: { read: "auth.read", write: "marketing.write" },
  kitchen: { read: "recipes.read", write: "recipes.write" },
  inventory: { read: "inventory.read", write: "inventory.write" },
  bar: { read: "inventory.read", write: "inventory.write" },
};

// A photo uploaded straight to a gallery, not linked to a record, is an unlinked
// document whose group names its gallery.
export const isPhotoArea = (group: string): group is PhotoArea =>
  (photoAreas as readonly string[]).includes(group);

// The Marketing tag list (Company settings › Setup › Lists, "photo_tag"); Admins edit it.
export const defaultPhotoTags = ["Food", "Venue", "Decor", "Setup", "Bar", "Team"];

export const photoFolderSchema = z.object({ id, name: text(100).min(1), createdAt: timestamp });
export type PhotoFolder = z.infer<typeof photoFolderSchema>;
export const photoFolderInputSchema = z.object({ name: text(100).min(1) }).strict();

export const photoSchema = z.object({
  // The document id; the latest version's attachment id is attachmentId.
  id,
  attachmentId: id,
  title: z.string(),
  // The optional label people type; title falls back to the file name.
  label: z.string(),
  fileName: z.string(),
  recordType: recordTypeSchema,
  recordId: id,
  // The gallery an unlinked photo was uploaded to.
  area: photoAreaSchema.nullable(),
  folderId: id.nullable(),
  eventId: id.nullable(),
  eventTitle: z.string().nullable(),
  tags: z.string().array(),
  // The photo's date: the upload date unless someone changed it.
  date: localDate,
  uploadedBy: id.nullable(),
  uploaderName: z.string().nullable(),
  createdAt: timestamp,
  // When its markup was last saved (shared/photo-markup.ts); null without one.
  markedUpAt: timestamp.nullable(),
  urls: z.object({ thumb: z.string().url(), display: z.string().url() }).nullable(),
  urlsExpireAt: timestamp.nullable(),
});
export type Photo = z.infer<typeof photoSchema>;

export const photoChangeSchema = z
  .object({
    tags: z.array(text(40).min(1)).max(20).optional(),
    label: text(500).optional(),
    date: localDate.optional(),
    folderId: id.nullable().optional(),
  })
  .strict();
export type PhotoChange = z.infer<typeof photoChangeSchema>;

// The gallery filters, applied in the browser. Marketing's approval
// filter is gone: the content library's status took its place.
export type PhotoFilter = {
  eventId?: string;
  tag?: string;
  uploadedBy?: string;
};
export function filterPhotos(photos: readonly Photo[], filter: PhotoFilter) {
  return photos.filter(
    (photo) =>
      (!filter.eventId || photo.eventId === filter.eventId) &&
      (!filter.tag || photo.tags.includes(filter.tag)) &&
      (!filter.uploadedBy || photo.uploadedBy === filter.uploadedBy),
  );
}

// "event · tag · uploader, date" under each tile.
export function photoCaption(photo: Photo) {
  const date = formatBusinessDate(photo.date);
  const who = [photo.uploaderName, date].filter(Boolean).join(", ");
  return [photo.eventTitle, photo.tags[0], who].filter(Boolean).join(" · ");
}

// Unique names inside the download .zip: two "IMG_0001.jpg" become
// "IMG_0001.jpg" and "IMG_0001 (2).jpg".
export function zipNames(names: readonly string[]) {
  const used = new Map<string, number>();
  return names.map((raw) => {
    const name = raw.replace(/[\\/:*?"<>|]/g, "_") || "photo.jpg";
    const key = name.toLowerCase();
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    if (count === 1) return name;
    const dot = name.lastIndexOf(".");
    return dot > 0 ? `${name.slice(0, dot)} (${count})${name.slice(dot)}` : `${name} (${count})`;
  });
}

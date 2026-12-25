import { z } from "zod";
import type { AttachmentRecordType } from "./attachments";

// What the History screens say of a file: added, renamed or given another
// caption, moved, replaced by a new version, deleted or restored. An event's
// History, a lead's, and Company Settings › History's Recent changes read it.

export const fileChanges = ["added", "renamed", "captioned", "moved", "replaced", "deleted", "restored"] as const;
export type FileChange = (typeof fileChanges)[number];
export const fileChangeLabels: Record<FileChange, string> = {
  added: "File Added",
  renamed: "File Renamed",
  captioned: "Caption Changed",
  moved: "File Moved",
  replaced: "New Version",
  deleted: "File Deleted",
  restored: "File Restored",
};
export const fileKinds = ["document", "photo", "video"] as const;
export type FileKind = (typeof fileKinds)[number];
export const fileKindLabels: Record<FileKind, string> = { document: "Document", photo: "Photo", video: "Video" };

// The kinds of record a file can be on, as Recent changes names them.
export const fileRecordLabels: Record<Exclude<AttachmentRecordType, "document">, string> = {
  client: "Client",
  lead: "Lead",
  vendor: "Vendor",
  venue: "Venue",
  event: "Event",
  inventory_item: "Item",
  recipe: "Recipe",
  task: "Task",
  sop: "SOP",
  beo_area: "Event",
  help_guide: "Help Guide",
};

const fromTo = z.object({ before: z.string(), after: z.string() });
export const fileEntrySchema = z.object({
  change: z.enum(fileChanges),
  // What the files are; "document" when they differ.
  kind: z.enum(fileKinds),
  // The file's name as the screens show it. Files one person added to a record
  // one after another are one entry, with every name.
  names: z.array(z.string()).min(1),
  // A new name or caption: what it was and what it is ("" for no caption).
  renamed: fromTo.nullable(),
  // Where it moved from and to; null for a record the reader may not open.
  moved: z.object({ from: z.string().nullable(), to: z.string().nullable() }).nullable(),
});
export type FileEntry = z.infer<typeof fileEntrySchema>;

// One person's files on one record stay one entry while each is added within
// this long of the one before.
export const FILE_BATCH_MINUTES = 10;

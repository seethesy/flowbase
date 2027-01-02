import { z } from "zod";
import { localDate } from "./schema-primitives";

// Attachments and photos (ADR-28). The browser resizes photos to a
// thumbnail and a display size and uploads only those; documents upload as-is.
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"];
export const DOCUMENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
];
// What the user may pick, checked before anything is uploaded.
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
// What may be stored for each resized photo variant.
export const MAX_VARIANT_BYTES = 5 * 1024 * 1024;
export const PHOTO_SIZES = { thumb: 320, display: 1600 } as const;
// A file's size as screens show it: "320 KB", "2.4 MB".
export const sizeText = (bytes: number) => bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
export const UPLOAD_URL_SECONDS = 300;
export const DOWNLOAD_URL_SECONDS = 300;

export const recordTypeSchema = z.enum([
  "client",
  "lead",
  "vendor",
  "venue",
  "event",
  "inventory_item",
  "recipe",
  // Task attachments.
  "task",
  "sop",
  // A setup or layout area of a BEO (147): its photos and plans.
  "beo_area",
  // A help guide's step screenshots: Admins upload them; whoever
  // reads the guide sees them. Kept out of the Documents library.
  "help_guide",
  // A file without a linked record follows the Documents area permission.
  "document",
]);
export type AttachmentRecordType = z.infer<typeof recordTypeSchema>;
export const variantNameSchema = z.enum(["thumb", "display", "original"]);
export type VariantName = z.infer<typeof variantNameSchema>;

const variantInput = z.object({
  name: variantNameSchema,
  contentType: z.string(),
  size: z.number().int().positive(),
});
export const uploadRequestSchema = z
  .object({
    recordType: recordTypeSchema,
    recordId: z.string().uuid(),
    // Optional grouping on a record, e.g. a venue's "floor_plan" or "aerial".
    group: z
      .string()
      .trim()
      .max(40)
      .regex(/^[a-z_]*$/)
      .default(""),
    fileName: z.string().trim().min(1).max(200),
    caption: z.string().trim().max(500).default(""),
    // A gallery photo's date; left out, it is the upload date.
    photoDate: localDate.optional(),
    photoFolderId: z.string().uuid().optional(),
    variants: z.array(variantInput).min(1).max(2),
  })
  .superRefine((value, ctx) => {
    const names = value.variants.map((variant) => variant.name).sort();
    const photo = names.join() === "display,thumb";
    const document = names.join() === "original";
    if (!photo && !document)
      return ctx.addIssue({
        code: "custom",
        message: "Upload a resized photo (thumb and display) or one document.",
      });
    for (const variant of value.variants) {
      const allowed = photo
        ? ["image/jpeg", "image/webp", "image/png"].includes(variant.contentType)
        : DOCUMENT_TYPES.includes(variant.contentType);
      if (!allowed)
        ctx.addIssue({
          code: "custom",
          message: "This file type isn't supported.",
        });
      if (variant.size > (photo ? MAX_VARIANT_BYTES : MAX_DOCUMENT_BYTES))
        ctx.addIssue({ code: "custom", message: "This file is too large." });
    }
  });
export type UploadRequest = z.input<typeof uploadRequestSchema>;

export const attachmentSchema = z.object({
  id: z.string().uuid(),
  recordType: recordTypeSchema,
  recordId: z.string().uuid(),
  group: z.string(),
  fileName: z.string(),
  caption: z.string(),
  kind: z.enum(["photo", "document"]),
  // Short-lived signed download links, present once the upload is complete.
  urls: z.partialRecord(variantNameSchema, z.string().url()),
  urlsExpireAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type Attachment = z.infer<typeof attachmentSchema>;
// A file by its name alone, to pick it from a list.
export const attachmentNameSchema = attachmentSchema.pick({ id: true, fileName: true });
export type AttachmentName = z.infer<typeof attachmentNameSchema>;
// A list's cards: the first photo of each record named, as one small link a
// record. A record without a photo has no entry.
export const MAX_COVERS = 100;
export const coversQuerySchema = z.object({
  recordType: recordTypeSchema,
  ids: z.string().transform((value) => [...new Set(value.split(","))]).pipe(z.array(z.string().uuid()).min(1).max(MAX_COVERS)),
});
export const attachmentCoversSchema = z.object({ urls: z.record(z.string(), z.string()), urlsExpireAt: z.string().nullable() });
export type AttachmentCovers = z.infer<typeof attachmentCoversSchema>;
export const uploadTicketSchema = z.object({
  attachment: attachmentSchema,
  uploads: z.array(
    z.object({
      name: variantNameSchema,
      url: z.string().url(),
      headers: z.record(z.string(), z.string()),
    }),
  ),
  expiresAt: z.string().datetime(),
});
export type UploadTicket = z.infer<typeof uploadTicketSchema>;

// Fits width × height inside a max × max box, never enlarging.
export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// The pre-upload check: a message when the file can't be attached.
export function checkFile(file: { type: string; size: number }) {
  if (IMAGE_TYPES.includes(file.type))
    return file.size > MAX_PHOTO_BYTES
      ? "Photos can be at most 25 MB."
      : undefined;
  if (DOCUMENT_TYPES.includes(file.type))
    return file.size > MAX_DOCUMENT_BYTES
      ? "Documents can be at most 25 MB."
      : undefined;
  return "Only photos (JPEG, PNG, WebP, HEIC), PDFs, Word and Excel documents can be attached.";
}
// The same for a gallery, which holds photos only.
export const checkPhoto = (file: { type: string; size: number }) =>
  IMAGE_TYPES.includes(file.type) ? checkFile(file) : "Only photos (JPEG, PNG, WebP, HEIC) can be added here.";

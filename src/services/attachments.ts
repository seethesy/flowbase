import {
  PHOTO_SIZES,
  attachmentSchema,
  checkFile,
  fitWithin,
  uploadTicketSchema,
  type AttachmentRecordType,
  type UploadRequest,
} from "../../shared/attachments";
import { attachmentsKey, imageKey, isNetworkError, offlineDb, safely } from "../offline/db";
import { request } from "./core";

export const attachmentsApi = {
  // With no signal, the list kept for offline use, its photos served from the
  // copies saved on this device.
  list: async (recordType: AttachmentRecordType, recordId: string) => {
    try {
      return await request(
        attachmentSchema.array(),
        `/api/attachments?recordType=${recordType}&recordId=${encodeURIComponent(recordId)}`,
      );
    } catch (error) {
      const cached = isNetworkError(error) ? await offlineAttachments(recordType, recordId) : undefined;
      if (!cached) throw error;
      return cached;
    }
  },
  start: (input: UploadRequest) =>
    request(uploadTicketSchema, "/api/attachments", "POST", input),
  complete: (id: string) =>
    request(attachmentSchema, `/api/attachments/${id}/complete`, "POST", {}),
  update: (id: string, change: { caption?: string; sortOrder?: number }) =>
    request(attachmentSchema, `/api/attachments/${id}`, "PATCH", change),
  archive: (id: string) =>
    request(attachmentSchema, `/api/attachments/${id}/archive`, "POST", {}),
};

async function offlineAttachments(recordType: string, recordId: string) {
  return safely(async () => {
    const db = offlineDb();
    const cached = await db.attachmentLists.get(attachmentsKey(recordType, recordId));
    if (!cached) return undefined;
    return Promise.all(
      cached.items.map(async (file) => {
        const urls: typeof file.urls = {};
        for (const variant of Object.keys(file.urls) as (keyof typeof file.urls)[]) {
          const stored = await db.images.get(imageKey(file.id, variant));
          if (stored) urls[variant] = URL.createObjectURL(stored.blob);
        }
        return { ...file, urls, urlsExpireAt: null };
      }),
    );
  }, undefined);
}

// Draws the photo at a smaller size and encodes it as JPEG, in the browser
// (ADR-09): only these resized copies are uploaded, never the original.
async function resize(image: ImageBitmap, max: number) {
  const { width, height } = fitWithin(image.width, image.height, max);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't resize photos.");
  context.drawImage(image, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("The photo couldn't be resized.")),
      "image/jpeg",
      0.82,
    ),
  );
}

async function prepare(file: File) {
  const problem = checkFile(file);
  if (problem) throw new Error(problem);
  if (!file.type.startsWith("image/"))
    return [{ name: "original" as const, blob: file as Blob }];
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("This photo couldn't be read. Try a JPEG or PNG.");
  });
  try {
    return [
      { name: "thumb" as const, blob: await resize(image, PHOTO_SIZES.thumb) },
      {
        name: "display" as const,
        blob: await resize(image, PHOTO_SIZES.display),
      },
    ];
  } finally {
    image.close();
  }
}

// Validates, resizes, uploads each variant straight to storage with its signed URL,
// then marks the attachment complete.
export async function uploadAttachment(
  file: File,
  target: {
    recordType: AttachmentRecordType;
    recordId: string;
    group?: string;
    caption?: string;
    // A gallery photo's date.
    photoDate?: string;
    photoFolderId?: string;
  },
) {
  const variants = await prepare(file);
  const ticket = await attachmentsApi.start({
    ...target,
    fileName: file.name,
    variants: variants.map(({ name, blob }) => ({
      name,
      contentType: blob.type || file.type,
      size: blob.size,
    })),
  });
  for (const upload of ticket.uploads) {
    const variant = variants.find((candidate) => candidate.name === upload.name);
    await putToStorage(upload.url, upload.headers, variant?.blob);
  }
  return attachmentsApi.complete(ticket.attachment.id);
}

export const STORAGE_UNREACHABLE =
  "The file couldn't reach storage. Try again, or ask an Admin to check file storage settings.";

// The browser couldn't reach file storage at all: offline, or the
// bucket's CORS rule doesn't allow this origin, method or header. Screens show
// STORAGE_UNREACHABLE (editable wording) for it.
export class StorageUnreachableError extends Error {
  constructor() {
    super(STORAGE_UNREACHABLE);
    this.name = "StorageUnreachableError";
  }
}

// PUTs a file to its signed storage URL. Only PUT and the upload ticket's headers (just
// Content-Type), which the bucket's CORS rule allows (docs/features/attachments.md);
// no credentials, so the rule needs no Allow-Credentials.
export async function putToStorage(url: string, headers: Record<string, string>, body: Blob | undefined) {
  let response: Response;
  try {
    response = await fetch(url, { method: "PUT", headers, body, credentials: "omit" });
  } catch {
    throw new StorageUnreachableError();
  }
  if (!response.ok)
    throw new Error(`The upload failed (${response.status}). Please retry.`);
}

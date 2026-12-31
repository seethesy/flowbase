import {
  PHOTO_SIZES,
  attachmentCoversSchema,
  attachmentNameSchema,
  attachmentSchema,
  checkFile,
  fitWithin,
  uploadTicketSchema,
  type AttachmentRecordType,
  type UploadRequest,
} from "../../shared/attachments";
import { query, request } from "./core";

export const attachmentsApi = {
  list: (recordType: AttachmentRecordType, recordId: string) =>
    request(
      attachmentSchema.array(),
      `/api/attachments?recordType=${recordType}&recordId=${encodeURIComponent(recordId)}`,
    ),
  // The same files by name alone, with no links.
  names: (recordType: AttachmentRecordType, recordId: string) =>
    request(attachmentNameSchema.array(), `/api/attachments/names${query({ recordType, recordId })}`),
  // The first photo of each record, as one small link each.
  covers: (recordType: AttachmentRecordType, ids: string[]) =>
    request(attachmentCoversSchema, `/api/attachments/covers${query({ recordType, ids: ids.join(",") })}`),
  get: (id: string) => request(attachmentSchema, `/api/attachments/${id}`),
  start: (input: UploadRequest) =>
    request(uploadTicketSchema, "/api/attachments", "POST", input),
  complete: (id: string) =>
    request(attachmentSchema, `/api/attachments/${id}/complete`, "POST", {}),
  update: (id: string, change: { caption?: string; sortOrder?: number }) =>
    request(attachmentSchema, `/api/attachments/${id}`, "PATCH", change),
  archive: (id: string) =>
    request(attachmentSchema, `/api/attachments/${id}/archive`, "POST", {}),
};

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
// no credentials, so the rule needs no Allow-Credentials. `watch` hears the bytes
// sent and can stop the upload.
export async function putToStorage(
  url: string, headers: Record<string, string>, body: Blob | undefined,
  watch?: { onSent: (bytes: number) => void; signal?: AbortSignal },
) {
  if (watch) return putWatched(url, headers, body, watch.onSent, watch.signal);
  let response: Response;
  try {
    response = await fetch(url, { method: "PUT", headers, body, credentials: "omit" });
  } catch {
    throw new StorageUnreachableError();
  }
  if (!response.ok)
    throw new Error(`The upload failed (${response.status}). Please retry.`);
}

export const uploadStopped = () => new DOMException("The upload was stopped.", "AbortError");

// fetch can't tell how much of a body is sent; XMLHttpRequest can.
function putWatched(
  url: string, headers: Record<string, string>, body: Blob | undefined, onSent: (bytes: number) => void, signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(uploadStopped());
    const xhr = new XMLHttpRequest();
    const stop = () => xhr.abort();
    signal?.addEventListener("abort", stop, { once: true });
    xhr.upload.onprogress = (event) => onSent(event.loaded);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`The upload failed (${xhr.status}). Please retry.`)));
    xhr.onerror = () => reject(new StorageUnreachableError());
    xhr.onabort = () => reject(uploadStopped());
    xhr.onloadend = () => signal?.removeEventListener("abort", stop);
    xhr.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.send(body);
  });
}

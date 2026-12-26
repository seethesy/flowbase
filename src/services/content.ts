import { z } from "zod";
import { PHOTO_SIZES, fitWithin, uploadTicketSchema } from "../../shared/attachments";
import {
  checkMediaFile,
  contentAlbumSchema,
  contentChangedSchema,
  contentItemSchema,
  contentReviewSchema,
  eventContentItemSchema,
  eventContentSchema,
  isVideoType,
  type ContentMove,
  type ContentStatus,
  type ContentStatusChange,
} from "../../shared/content";
import { putToStorage, uploadStopped } from "./attachments";
import { query, request, requestPage } from "./core";

// The content library.
export const contentApi = {
  // A portion of the albums; a page of an album's items.
  albums: (cursor?: string) => requestPage(contentAlbumSchema, `/api/content/albums${query({ cursor })}`),
  album: (id: string) => request(contentAlbumSchema, `/api/content/albums/${encodeURIComponent(id)}`),
  // Marketing › Overview's "Content to review": the New items.
  review: () => request(contentReviewSchema, "/api/content/review"),
  items: (album: string, status?: ContentStatus | "", cursor?: string) =>
    requestPage(contentItemSchema, `/api/content/items${query({ album, status: status || undefined, cursor })}`),
  setStatus: (change: ContentStatusChange) => request(contentChangedSchema, "/api/content/status", "POST", change),
  move: (change: ContentMove) => request(contentChangedSchema, "/api/content/move", "POST", change),
  startUpload: (input: { album: string; fileName: string; seconds?: number; variants: { name: "thumb" | "display" | "original"; contentType: string; size: number }[] }) =>
    request(uploadTicketSchema, "/api/content/uploads", "POST", input),
  completeUpload: (id: string) => request(contentItemSchema, `/api/content/uploads/${id}/complete`, "POST", {}),
  archive: (id: string) => request(z.object({ id: z.string(), restored: z.boolean() }), `/api/photos/${id}/archive`, "POST", {}),
  restore: (id: string) => request(z.object({ id: z.string(), restored: z.boolean() }), `/api/photos/${id}/restore`, "POST", {}),
  // An event's Content and Files: its album and its other files, a page at a
  // time, with what the person may add.
  eventContent: async (eventId: string, cursor?: string) => {
    const { items: rows, ...page } = await request(eventContentSchema, `/api/content/events/${eventId}${query({ cursor })}`);
    return { rows, ...page };
  },
  renameEventItem: (eventId: string, id: string, name: string) =>
    request(eventContentItemSchema, `/api/content/events/${eventId}/items/${id}`, "PATCH", { name }),
  archiveEventItem: (eventId: string, id: string) =>
    request(z.object({ id: z.string(), restored: z.boolean() }), `/api/content/events/${eventId}/items/${id}/archive`, "POST", {}),
  restoreEventItem: (eventId: string, id: string) =>
    request(z.object({ id: z.string(), restored: z.boolean() }), `/api/content/events/${eventId}/items/${id}/restore`, "POST", {}),
};

type Prepared = { name: "thumb" | "display" | "original"; blob: Blob; type: string };

// Draws a picture at a smaller size and encodes it as JPEG (ADR-09).
function drawJpeg(source: CanvasImageSource, width: number, height: number, max: number) {
  const size = fitWithin(width, height, max);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't resize pictures.");
  context.drawImage(source, 0, 0, size.width, size.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture couldn't be resized."))), "image/jpeg", 0.82),
  );
}

// A photo: its original plus the 320 px and 1600 px copies the grid and the
// lightbox show (the original is kept for posting at full size).
async function preparePhoto(file: File): Promise<{ variants: Prepared[]; seconds?: number }> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("This photo couldn't be read. Try a JPEG or PNG.");
  });
  try {
    return {
      variants: [
        { name: "thumb", blob: await drawJpeg(image, image.width, image.height, PHOTO_SIZES.thumb), type: "image/jpeg" },
        { name: "display", blob: await drawJpeg(image, image.width, image.height, PHOTO_SIZES.display), type: "image/jpeg" },
        { name: "original", blob: file, type: file.type },
      ],
    };
  } finally {
    image.close();
  }
}

// A video: its original plus a poster frame (half a second in, or the first
// frame of a shorter clip) at the two picture sizes, and its length. No
// server-side transcoding: the browser does this.
async function prepareVideo(file: File): Promise<{ variants: Prepared[]; seconds?: number }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const unreadable = () => new Error("This video couldn't be read. Try an MP4, MOV or WebM.");
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener("loadeddata", () => resolve(), { once: true });
      video.addEventListener("error", () => reject(unreadable()), { once: true });
      video.src = url;
    });
    const seconds = Number.isFinite(video.duration) ? video.duration : 0;
    const at = Math.min(0.5, seconds / 2);
    if (at > 0) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener("seeked", done, { once: true });
        // A browser that can't seek the clip keeps its first frame.
        window.setTimeout(done, 3000);
        video.currentTime = at;
      });
    }
    if (!video.videoWidth || !video.videoHeight) throw unreadable();
    return {
      seconds,
      variants: [
        { name: "thumb", blob: await drawJpeg(video, video.videoWidth, video.videoHeight, PHOTO_SIZES.thumb), type: "image/jpeg" },
        { name: "display", blob: await drawJpeg(video, video.videoWidth, video.videoHeight, PHOTO_SIZES.display), type: "image/jpeg" },
        { name: "original", blob: file, type: file.type },
      ],
    };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

// Checks the file, prepares its pictures, uploads every piece straight to
// storage with its signed link, then marks the item ready. `onPercent` hears how
// much of the file is sent; `signal` stops it.
export async function uploadMedia(
  file: File,
  album: string,
  { onPercent, signal }: { onPercent?: (percent: number) => void; signal?: AbortSignal } = {},
) {
  const problem = checkMediaFile(file);
  if (problem) throw new Error(problem);
  const { variants, seconds } = isVideoType(file.type) ? await prepareVideo(file) : await preparePhoto(file);
  if (signal?.aborted) throw uploadStopped();
  const ticket = await contentApi.startUpload({
    album,
    fileName: file.name,
    ...(seconds !== undefined && { seconds }),
    variants: variants.map(({ name, blob, type }) => ({ name, contentType: blob.type || type, size: blob.size })),
  });
  const total = variants.reduce((sum, variant) => sum + variant.blob.size, 0);
  let sent = 0;
  for (const upload of ticket.uploads) {
    const blob = variants.find((candidate) => candidate.name === upload.name)?.blob;
    const size = blob?.size ?? 0;
    await putToStorage(upload.url, upload.headers, blob, {
      onSent: (bytes) => onPercent?.(Math.min(99, Math.floor(((sent + Math.min(bytes, size)) / Math.max(1, total)) * 100))),
      signal,
    });
    sent += size;
  }
  return contentApi.completeUpload(ticket.attachment.id);
}

// Download: fetches the signed link and saves it under the file's name, so the
// browser never opens a video or picture in a tab instead.
export async function downloadOriginal(url: string, fileName: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The file couldn't be downloaded (${response.status}).`);
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

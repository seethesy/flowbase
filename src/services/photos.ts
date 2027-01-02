import { z } from "zod";
import { zipSync } from "fflate";
import { photoMarkupSchema, type PhotoMarkupInput } from "../../shared/photo-markup";
import { photoFolderSchema, photoSchema, zipNames, type Photo, type GalleryArea, type PhotoArea, type PhotoChange } from "../../shared/photos";
import { uploadAttachment } from "./attachments";
import { query, request, requestPage } from "./core";

const archived = z.object({ id: z.string(), restored: z.boolean() });

// Photo galleries.
export const photosApi = {
  list: (area: GalleryArea, cursor?: string) => requestPage(photoSchema, `/api/photos${query({ area, cursor })}`),
  update: (id: string, change: PhotoChange) => request(photoSchema, `/api/photos/${id}`, "PATCH", change),
  archive: (id: string) => request(archived, `/api/photos/${id}/archive`, "POST", {}),
  restore: (id: string) => request(archived, `/api/photos/${id}/restore`, "POST", {}),
  // The drawing over a photo, kept apart from the photo itself.
  markup: (id: string) => request(photoMarkupSchema, `/api/photos/${id}/markup`),
  saveMarkup: (id: string, input: PhotoMarkupInput) => request(photoSchema, `/api/photos/${id}/markup`, "PUT", input),
  folders: () => request(photoFolderSchema.array(), "/api/photos/folders"),
  createFolder: (name: string) => request(photoFolderSchema, "/api/photos/folders", "POST", { name }),
  renameFolder: (id: string, name: string) => request(photoFolderSchema, `/api/photos/folders/${id}`, "PATCH", { name }),
  // Refused while the folder holds anything.
  deleteFolder: (id: string) => request(z.object({ id: z.string() }), `/api/photos/folders/${id}`, "DELETE"),
};

// Uploads one photo: resized in the browser to a thumbnail and a display size,
// linked to an event, or to the gallery itself when none is picked.
export function uploadPhoto(
  file: File,
  target: { area: PhotoArea; eventId?: string; label?: string; date?: string; folderId?: string },
) {
  return uploadAttachment(file, {
    ...(target.eventId
      ? { recordType: "event" as const, recordId: target.eventId }
      : { recordType: "document" as const, recordId: crypto.randomUUID(), group: target.area }),
    caption: target.label ?? "",
    photoDate: target.date,
    photoFolderId: target.folderId,
  });
}

// Download (.zip): the display-size copies, fetched with their signed links
// (the bucket's CORS rules allow GET) and stored uncompressed, since JPEGs
// don't shrink.
export async function zipPhotos(photos: readonly Photo[]) {
  const withUrls = photos.filter((photo) => photo.urls);
  const names = zipNames(withUrls.map((photo) => `${photo.fileName.replace(/\.[^.]+$/, "")}.jpg`));
  const files: Record<string, Uint8Array> = {};
  await Promise.all(
    withUrls.map(async (photo, index) => {
      const response = await fetch(photo.urls!.display);
      if (!response.ok) throw new Error(`A photo couldn't be downloaded (${response.status}).`);
      files[names[index]] = new Uint8Array(await response.arrayBuffer());
    }),
  );
  return new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: "application/zip" });
}

// A photo with a layer drawn over it, as a new JPEG. The photo itself stays as it is.
export async function drawOver(photo: Blob, layer: string): Promise<Blob> {
  const url = URL.createObjectURL(photo);
  try {
    const [under, over] = await Promise.all([url, layer].map(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      return image;
    }));
    const canvas = document.createElement("canvas");
    canvas.width = under.naturalWidth;
    canvas.height = under.naturalHeight;
    const drawn = canvas.getContext("2d");
    if (!drawn) throw new Error("This device couldn't draw the photo.");
    for (const image of [under, over]) drawn.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("This device couldn't draw the photo.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { Mark, PhotoMarkup, PhotoMarkupInput } from "../../../shared/photo-markup";
import type { GalleryArea, Photo } from "../../../shared/photos";
import { pageAsked, servePage } from "../list-pages";

// What the photo gallery specs share: synthetic photos, and a stand-in for the
// photo API and for storage, which the browser tests have none of.
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
export const now = "2026-11-20T15:00:00.000Z";
const avery = "71000000-0000-4000-8000-0000000000a1";

// The mock serves each photo's links from the app's own origin.
const links = (origin: string, id: string) => ({
  thumb: `${origin}/storage-mock/${id}/thumb.jpg`,
  display: `${origin}/storage-mock/${id}/display.jpg`,
});
export function synthetic(overrides: Partial<Photo> & { id: string; title: string }): Photo {
  return {
    attachmentId: overrides.id,
    label: "",
    fileName: `${overrides.title}.jpg`,
    recordType: "event",
    recordId: randomUUID(),
    area: null,
    folderId: null,
    eventId: null,
    eventTitle: null,
    tags: [],
    date: "2026-11-20",
    uploadedBy: avery,
    uploaderName: "Avery",
    createdAt: now,
    urls: links("http://localhost", overrides.id),
    urlsExpireAt: "2099-01-01T00:00:00.000Z",
    markedUpAt: null,
    ...overrides,
  };
}

// The gallery's order: the photo's date, then the time of upload, latest first.
const newestFirst = (a: Photo, b: Photo) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);

// A stand-in for /api/photos and /api/attachments that keeps state in memory.
// `asked` lists the pages the gallery asked for, `layers` holds each photo's markup,
// and `markUp` saves one as somebody else would. `linksAt`, where given, is the
// moment the file links are signed: they then last five minutes and differ each
// time.
export async function mockPhotos(page: Page, photos: Photo[], linksAt?: () => number) {
  const asked: number[] = [];
  const served = (origin: string, photo: Photo): Photo => {
    const { thumb, display } = links(origin, photo.id);
    if (!linksAt) return { ...photo, urls: { thumb, display } };
    const signed = `?signed=${asked.length}`;
    return { ...photo, urls: { thumb: thumb + signed, display: display + signed }, urlsExpireAt: new Date(linksAt() + 5 * 60_000).toISOString() };
  };
  const archived = new Map<string, Photo>();
  const layers = new Map<string, PhotoMarkup>();
  let saves = 0;
  const markUp = (id: string, marks: Mark[]) => {
    const photo = photos.find((entry) => entry.id === id)!;
    saves += 1;
    photo.markedUpAt = marks.length ? new Date(Date.parse(now) + saves * 1000).toISOString() : null;
    layers.set(id, { marks, updatedAt: photo.markedUpAt });
  };
  const folders: { id: string; name: string; createdAt: string }[] = [];
  const pending = new Map<string, { group: string; caption: string; photoDate?: string; photoFolderId?: string; fileName: string; recordId: string }>();
  await page.route("**/storage-mock/**", (route) =>
    route.fulfill({ status: 200, body: PNG, contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.route("**/api/photos**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , id, action] = url.pathname.split("/");
    const area = url.searchParams.get("area");
    if (id === "folders") {
      if (request.method() === "GET") return route.fulfill({ json: folders });
      const input = request.postDataJSON() as { name: string };
      if (request.method() === "POST") {
        const folder = { id: randomUUID(), name: input.name, createdAt: now };
        folders.push(folder);
        return route.fulfill({ status: 201, json: folder });
      }
      const folder = folders.find((entry) => entry.id === action);
      if (request.method() === "PATCH" && folder) {
        folder.name = input.name;
        return route.fulfill({ json: folder });
      }
    }
    if (request.method() === "GET" && !id) {
      asked.push(pageAsked(request.url()));
      return servePage(route, photos.filter((photo) => photo.area === area).sort(newestFirst).map((photo) => served(url.origin, photo)), 100, true);
    }
    const photo = photos.find((entry) => entry.id === id);
    if (request.method() === "PATCH" && photo) {
      const change = request.postDataJSON() as Partial<Photo>;
      Object.assign(photo, change, change.label !== undefined ? { title: change.label || photo.fileName } : {});
      return route.fulfill({ json: served(url.origin, photo) });
    }
    if (action === "markup" && photo) {
      const layer = layers.get(id) ?? { marks: [], updatedAt: null };
      if (request.method() === "GET") return route.fulfill({ json: layer });
      const input = request.postDataJSON() as PhotoMarkupInput;
      if (input.updatedAt !== layer.updatedAt) {
        const message = "Jordan changed this photo's markup since you opened it, so yours wasn't saved. Load the current markup and draw your changes again.";
        return route.fulfill({ status: 409, json: { error: { code: "STALE", message, requestId: randomUUID() } } });
      }
      markUp(id, input.marks);
      return route.fulfill({ json: served(url.origin, photo) });
    }
    if (action === "archive" && photo) {
      photos.splice(photos.indexOf(photo), 1);
      archived.set(id, photo);
      return route.fulfill({ json: { id, restored: false } });
    }
    if (action === "restore" && archived.has(id)) {
      photos.push(archived.get(id)!);
      archived.delete(id);
      return route.fulfill({ json: { id, restored: true } });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
  });
  await page.route("**/api/attachments**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , id, action] = url.pathname.split("/");
    const attachment = (attachmentId: string, input: { group: string; caption: string; fileName: string; recordId: string }) => ({
      id: attachmentId, recordType: "document", recordId: input.recordId, group: input.group, fileName: input.fileName,
      caption: input.caption, kind: "photo", urls: {}, urlsExpireAt: null, createdAt: now,
    });
    if (request.method() === "POST" && !id) {
      const input = request.postDataJSON() as { group: string; caption: string; photoDate?: string; photoFolderId?: string; fileName: string; recordId: string };
      const attachmentId = randomUUID();
      pending.set(attachmentId, input);
      return route.fulfill({
        status: 201,
        json: {
          attachment: attachment(attachmentId, input),
          uploads: ["thumb", "display"].map((name) => ({
            name, url: `${url.origin}/storage-mock/${attachmentId}/${name}.jpg`, headers: { "Content-Type": "image/jpeg" },
          })),
          expiresAt: "2099-01-01T00:00:00.000Z",
        },
      });
    }
    if (action === "complete" && pending.has(id)) {
      const input = pending.get(id)!;
      photos.push(synthetic({
        id, title: input.caption || input.fileName, label: input.caption, fileName: input.fileName,
        recordType: "document", recordId: input.recordId, area: input.group as Photo["area"],
        folderId: input.photoFolderId ?? null, createdAt: new Date().toISOString(),
        date: input.photoDate ?? new Date().toISOString().slice(0, 10),
      }));
      return route.fulfill({ json: attachment(id, input) });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
  });
  return { asked, layers, markUp };
}

// Photos of one gallery, "Photo 001" the newest.
export const many = (length: number, area: GalleryArea) => Array.from({ length }, (_, index) => {
  const title = `Photo ${String(index + 1).padStart(3, "0")}`;
  return synthetic({ id: randomUUID(), title, label: title, recordType: "document", area, createdAt: new Date(Date.parse(now) - index * 60_000).toISOString() });
});

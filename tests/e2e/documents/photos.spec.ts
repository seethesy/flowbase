import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import type { Photo } from "../../../shared/photos";

// Photo galleries. Storage transport and the photo API are
// mocked with synthetic photos; the app's own screens and upload code run as is.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const now = "2026-11-20T15:00:00.000Z";
const avery = "71000000-0000-4000-8000-0000000000a1";

// The mock serves each photo's links from the app's own origin.
const links = (origin: string, id: string) => ({
  thumb: `${origin}/storage-mock/${id}/thumb.jpg`,
  display: `${origin}/storage-mock/${id}/display.jpg`,
});
function synthetic(overrides: Partial<Photo> & { id: string; title: string }): Photo {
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
    ...overrides,
  };
}

// A stand-in for /api/photos and /api/attachments that keeps state in memory.
async function mockPhotos(page: Page, photos: Photo[]) {
  const archived = new Map<string, Photo>();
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
    if (request.method() === "GET" && !id)
      return route.fulfill({
        json: photos
          .filter((photo) => area === "marketing" || photo.area === area)
          .map((photo) => ({ ...photo, urls: links(url.origin, photo.id) })),
      });
    const photo = photos.find((entry) => entry.id === id);
    if (request.method() === "PATCH" && photo) {
      const change = request.postDataJSON() as Partial<Photo>;
      Object.assign(photo, change, change.label !== undefined ? { title: change.label || photo.fileName } : {});
      return route.fulfill({ json: { ...photo, urls: links(url.origin, photo.id) } });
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
        folderId: input.photoFolderId ?? null,
        date: input.photoDate ?? "2026-11-20",
      }));
      return route.fulfill({ json: attachment(id, input) });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
  });
}

const tiles = (page: Page) => page.getByRole("list", { name: "Photos" }).getByRole("listitem");

// Marketing's gallery is the content library: tests/e2e/home/content-library.spec.ts.

test("Kitchen › Photos uploads with a label and date, edits them and confirms delete", async ({ page }) => {
  const photos = [synthetic({ id: randomUUID(), title: "Inventory shelf", recordType: "document", area: "inventory" })];
  await mockPhotos(page, photos);
  await page.goto("/#/kitchen/photos");
  await expect(page.getByRole("heading", { name: "Kitchen Photos", level: 1 })).toBeVisible();
  // Only Kitchen's own photos.
  await expect(page.getByText("No photos yet")).toBeVisible();

  await page.getByRole("button", { name: "Upload Photos" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Type: Photo")).toBeVisible();
  await drawer.getByLabel("Photos").setInputFiles([
    { name: "walk-in.png", mimeType: "image/png", buffer: PNG },
    { name: "pass.png", mimeType: "image/png", buffer: PNG },
  ]);
  await expect(drawer.getByText("2 photos chosen")).toBeVisible();
  await drawer.getByLabel("Label").fill("Walk-in");
  await drawer.getByLabel("Date").fill("2026-11-01");
  await drawer.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).first()).toContainText("Walk-in");
  await expect(tiles(page).first()).toContainText("Nov 1, 2026");

  await tiles(page).first().getByRole("button", { name: /^Open / }).click();
  const lightbox = page.getByRole("dialog");
  await lightbox.getByLabel("Label").fill("Prep line");
  await lightbox.getByLabel("Date").fill("2026-11-02");
  await lightbox.getByRole("button", { name: "Save" }).click();
  await expect(lightbox.getByRole("heading")).toHaveText("Prep line");
  await expect(lightbox).toContainText("Nov 2, 2026");

  await lightbox.getByRole("button", { name: "Delete" }).click();
  const confirm = page.getByRole("dialog", { name: "Delete this photo?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(tiles(page)).toHaveCount(2);
  await page.getByRole("checkbox", { name: "Select Prep line" }).check();
  await page.getByRole("toolbar", { name: "Selected Photos" }).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete this photo?" }).getByRole("button", { name: "Confirm" }).click();
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).filter({ hasText: "Prep line" })).toHaveCount(0);
});

import { randomUUID } from "node:crypto";
import { test, expect, databaseTest, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { eventAlbumId, type EventContentItem } from "../../../shared/content";
import { seedUsers } from "../../../worker/db/seed";
import { attachments } from "../../../worker/db/schema";

// The Content and Files card of an event's Operations page. File storage and
// the card's API are stood in for with synthetic files; the card and the
// browser's upload code run as they are.
test.use({ openCards: false });

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const MB = 1024 * 1024;
const path = `/#/events/${fallGala().id}/operations`;
const card = (page: Page) => page.locator('[data-hub-section="files"]').first();
const tiles = (page: Page) => card(page).getByRole("list", { name: "Files, photos and videos" }).getByRole("listitem");
const tile = (page: Page, name: string) => tiles(page).filter({ hasText: name });
const viewSwitch = (page: Page) => card(page).getByRole("radiogroup", { name: "Show files as" });

const typeOf = { photo: "image/png", video: "video/webm", file: "application/pdf" };
const item = (kind: EventContentItem["kind"], fileName: string, extra: Partial<EventContentItem> = {}): EventContentItem => {
  const id = randomUUID();
  return {
    id, attachmentId: id, kind, name: fileName, fileName, contentType: typeOf[kind], size: Math.round(2.4 * MB), seconds: kind === "video" ? 24 : null,
    addedBy: "Avery Sample", addedAt: "2026-11-20T15:00:00.000Z", mayRename: true, mayDelete: true, urls: null, urlsExpireAt: null, ...extra,
  };
};

// The card's API over `items`: uploads through the album's route add photos and
// videos, uploads to the event add other files.
async function mockContent(page: Page, items: EventContentItem[]) {
  const pending = new Map<string, { fileName: string; album?: string; variants: { name: string; contentType: string; size: number }[] }>();
  const added: { fileName: string; album?: string }[] = [];
  const archived = new Map<string, EventContentItem>();
  await page.route("**/storage-mock/**", (route) =>
    route.fulfill({ status: 200, body: PNG, contentType: route.request().method() === "PUT" ? "text/plain" : "image/png" }));
  const served = (origin: string, one: EventContentItem): EventContentItem => {
    const at = `${origin}/storage-mock/${one.id}`;
    const media = one.kind !== "file";
    return { ...one, urls: { thumb: media ? `${at}/thumb.png` : null, display: media ? `${at}/display.png` : null, original: `${at}/original`, download: `${at}/download` },
      urlsExpireAt: "2099-01-01T00:00:00.000Z" };
  };
  const notFound = { status: 404, json: { error: { code: "NOT_FOUND", message: "Not found.", requestId: randomUUID() } } };
  const start = (origin: string, input: { fileName: string; album?: string; variants: { name: string; contentType: string; size: number }[] }) => {
    const id = randomUUID();
    pending.set(id, input);
    return { status: 201, json: {
      attachment: { id, recordType: "event", recordId: fallGala().id, group: "", fileName: input.fileName, caption: "", kind: "document", urls: {}, urlsExpireAt: null, createdAt: "2026-11-21T15:00:00.000Z" },
      uploads: input.variants.map((variant) => ({ name: variant.name, url: `${origin}/storage-mock/${id}/${variant.name}`, headers: { "Content-Type": variant.contentType } })),
      expiresAt: "2099-01-01T00:00:00.000Z",
    } };
  };
  const finish = (id: string) => {
    const input = pending.get(id)!;
    const original = input.variants.find((variant) => variant.name === "original")!;
    const kind = original.contentType.startsWith("image/") ? "photo" : original.contentType.startsWith("video/") ? "video" : "file";
    items.unshift(item(kind, input.fileName, { id, contentType: original.contentType, size: original.size }));
    added.push({ fileName: input.fileName, album: input.album });
    return kind;
  };
  await page.route("**/api/content/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , what, id, action, itemId, change] = url.pathname.split("/");
    if (what === "uploads" && !id) return route.fulfill(start(url.origin, request.postDataJSON()));
    if (what === "uploads" && action === "complete") {
      const kind = finish(id) as "photo" | "video";
      const input = pending.get(id)!;
      return route.fulfill({ json: {
        id, attachmentId: id, kind, title: input.fileName, fileName: input.fileName, recordType: "event", recordId: fallGala().id, album: input.album!,
        eventId: fallGala().id, eventTitle: "Fall gala", folderId: null, status: "new", statusChangedAt: null, statusChangedByName: null, seconds: null,
        date: "2026-11-21", uploadedBy: null, uploaderName: null, createdAt: "2026-11-21T15:00:00.000Z", urls: null, urlsExpireAt: null,
      } });
    }
    if (what !== "events") return route.fulfill(notFound);
    if (!action) return route.fulfill({ json: { items: items.map((one) => served(url.origin, one)), mayAddFiles: true, mayAddMedia: true } });
    const at = items.findIndex((one) => one.id === itemId);
    if (change === "archive" && at >= 0) archived.set(itemId, items.splice(at, 1)[0]);
    else if (change === "restore" && archived.has(itemId)) items.unshift(archived.get(itemId)!);
    else if (request.method() === "PATCH" && at >= 0) {
      items[at] = { ...items[at], name: (request.postDataJSON() as { name: string }).name };
      return route.fulfill({ json: served(url.origin, items[at]) });
    } else return route.fulfill(notFound);
    return route.fulfill({ json: { id: itemId, restored: change === "restore" } });
  });
  await page.route(/\/api\/attachments(\/|$)/, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , id, action] = url.pathname.split("/");
    if (!id && request.method() === "POST") return route.fulfill(start(url.origin, request.postDataJSON()));
    if (action !== "complete" || !pending.has(id)) return route.fallback();
    finish(id);
    return route.fulfill({ json: { id, recordType: "event", recordId: fallGala().id, group: "", fileName: pending.get(id)!.fileName, caption: "", kind: "document", urls: {}, urlsExpireAt: null, createdAt: "2026-11-21T15:00:00.000Z" } });
  });
  return { added };
}

async function open(page: Page) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(path);
  await expect(card(page).getByRole("heading", { name: "Content and Files" })).toBeVisible();
}

// Drops a PDF, a photo and a short video, recorded in the page, on the card.
async function dropThree(page: Page) {
  const transfer = await page.evaluateHandle(async (png) => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    for (let frame = 0; frame < 10; frame += 1) {
      context.fillStyle = frame % 2 ? "#2f7a5b" : "#ffffff";
      context.fillRect(0, 0, 64, 48);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    recorder.stop();
    await stopped;
    const data = new DataTransfer();
    data.items.add(new File(["%PDF-1.4 sample"], "Floor plan.pdf", { type: "application/pdf" }));
    data.items.add(new File([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], "Ballroom.png", { type: "image/png" }));
    data.items.add(new File(chunks, "Walkthrough.webm", { type: "video/webm" }));
    return data;
  }, PNG.toString("base64"));
  await card(page).getByRole("heading", { name: "Content and Files" }).dispatchEvent("drop", { dataTransfer: transfer });
}

test("a PDF, a photo and a video dropped on the card together show as three tiles", async ({ page }) => {
  const { added } = await mockContent(page, []);
  await open(page);
  await expect(card(page)).toContainText("No files, photos or videos yet. Add photos, videos, PDFs, Word and Excel files.");
  await expect(card(page)).toContainText("Photos and videos up to 200 MB each; PDFs, Word and Excel files up to 25 MB each.");
  await dropThree(page);
  await expect(tiles(page)).toHaveCount(3);
  await expect(tile(page, "Floor plan.pdf")).toContainText("PDF · ");
  await expect(tile(page, "Ballroom.png")).toContainText("Photo · ");
  await expect(tile(page, "Ballroom.png").locator("img")).toBeVisible();
  await expect(tile(page, "Walkthrough.webm")).toContainText("Video · ");
  await expect(card(page).getByRole("list", { name: "Files being added" })).toHaveCount(0);
  // The photo and the video went to the event's album, the PDF to the event only.
  expect(added).toEqual([
    { fileName: "Floor plan.pdf", album: undefined },
    { fileName: "Ballroom.png", album: eventAlbumId(fallGala().id) },
    { fileName: "Walkthrough.webm", album: eventAlbumId(fallGala().id) },
  ]);
});

test("List shows Name, Type, Size, Added By and Added, and stays chosen after a reload", async ({ page }) => {
  await mockContent(page, [item("photo", "Ballroom.png"), item("file", "Floor plan.pdf", { size: 320 * 1024 })]);
  await open(page);
  await expect(viewSwitch(page).getByRole("radio", { name: "Gallery" })).toBeChecked();
  await viewSwitch(page).getByRole("radio", { name: "List" }).click();
  const table = card(page).getByRole("table", { name: "Files, photos and videos" });
  await expect(table.getByRole("columnheader")).toHaveText(["Name", "Type", "Size", "Added By", "Added", "Actions"]);
  await expect(table.getByRole("row", { name: /Floor plan/ }).getByRole("cell")).toContainText(["Floor plan.pdf", "PDF", "320 KB", "Avery Sample", "Nov 20, 2026"]);
  await page.reload();
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(viewSwitch(page).getByRole("radio", { name: "List" })).toBeChecked();
});

test("a file over the limit is refused with the limit while the others are added", async ({ page }) => {
  await mockContent(page, []);
  await open(page);
  await card(page).getByLabel("Upload files").setInputFiles([
    { name: "Too big.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(26 * MB) },
    { name: "Floor plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 sample") },
    { name: "Ballroom.png", mimeType: "image/png", buffer: PNG },
  ]);
  await expect(tiles(page)).toHaveCount(2);
  const refused = card(page).getByRole("list", { name: "Files being added" }).getByRole("listitem");
  await expect(refused).toHaveCount(1);
  await expect(refused).toContainText("Too big.pdf");
  await expect(refused).toContainText("PDFs, Word and Excel files can be at most 25 MB.");
  await refused.getByRole("button", { name: "Dismiss Too big.pdf" }).click();
  await expect(refused).toHaveCount(0);
});

test("a photo opens in the viewer; Rename, Delete and Undo work from a tile's menu", async ({ page }) => {
  await mockContent(page, [item("photo", "Ballroom.png"), item("video", "Walkthrough.webm"), item("file", "Floor plan.pdf")]);
  await open(page);
  await card(page).getByRole("button", { name: "Open Ballroom.png" }).click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByRole("heading")).toHaveText("Ballroom.png");
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("heading")).toHaveText("Walkthrough.webm");
  await expect(viewer.locator("video")).toHaveAttribute("controls", "");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(card(page).getByRole("link", { name: "Open Floor plan.pdf" })).toHaveAttribute("target", "_blank");

  await choose(card(page).getByRole("combobox", { name: "Actions for Floor plan.pdf" }), "Rename");
  const name = page.getByRole("alertdialog").getByLabel("Name");
  await expect(name).toHaveValue("Floor plan.pdf");
  await name.fill("Final floor plan");
  await name.press("Enter");
  await expect(tile(page, "Final floor plan")).toBeVisible();
  await choose(card(page).getByRole("combobox", { name: "Actions for Final floor plan" }), "Delete");
  await expect(tiles(page)).toHaveCount(2);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(tiles(page)).toHaveCount(3);
});

databaseTest("someone who can't add files sees the event's files with no drop area and no Upload", async ({ page }) => {
  const staff = seedUsers.find((user) => user.role === "staff")!;
  const id = randomUUID();
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assistantLeadIds: [staff.id] }] });
  await browserDb((db) => db.insert(attachments).values({ id, documentId: id, recordType: "event", recordId: fallGala().id, fileName: "Floor plan.pdf",
    docType: "other", status: "ready", variants: [{ name: "original", key: "event/gala/floor-plan.pdf", contentType: "application/pdf", size: 320 * 1024 }] }));
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto(path);
  await expect(tile(page, "Floor plan.pdf")).toBeVisible();
  await expect(card(page).getByText("Drop files, photos or videos here, or")).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "Upload" })).toHaveCount(0);
  await expect(card(page).locator('input[type="file"]')).toHaveCount(0);
});

test("the card links to the event's album", async ({ page }) => {
  await open(page);
  await card(page).getByRole("link", { name: "Open the Album in Marketing" }).click();
  await expect(page).toHaveURL(new RegExp(`marketing\\?album=${encodeURIComponent(eventAlbumId(fallGala().id))}`));
});

test("on a phone the gallery is two tiles across and the list scrolls inside the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockContent(page, ["One.png", "Two.png", "Three.png"].map((name) => item("photo", name)));
  await open(page);
  await expect(tiles(page)).toHaveCount(3);
  const [one, two, three] = await tiles(page).evaluateAll((nodes) => nodes.map((node) => ({ x: node.getBoundingClientRect().x, y: node.getBoundingClientRect().y })));
  expect(two.y).toBe(one.y);
  expect(two.x).toBeGreaterThan(one.x);
  expect(three.x).toBe(one.x);
  expect(three.y).toBeGreaterThan(one.y);
  await viewSwitch(page).getByRole("radio", { name: "List" }).click();
  await expect(card(page).getByRole("table", { name: "Files, photos and videos" })).toBeVisible();
  const scroll = await card(page).locator(".event-content__table").evaluate((node) => ({ inner: node.scrollWidth, outer: node.clientWidth }));
  expect(scroll.inner).toBeGreaterThan(scroll.outer);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the card at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockContent(page, ["One.png", "Two.png", "Three.png"].map((name) => item("photo", name)));
  await open(page);
  await expect(tiles(page)).toHaveCount(3);
  await startEditing(page);
  await expectNoCrowding(card(page).locator(".section-heading"));
  await expectNoCrowding(card(page).getByRole("list", { name: "Files, photos and videos" }));
});

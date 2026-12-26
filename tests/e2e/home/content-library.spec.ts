import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, editorBar, editPage, startEditing } from "../live-edit";
import { choose, optionTexts } from "../dropdown";
import { aroundLoadMore, held, pageAsked, servePage } from "../list-pages";
import { expectNoCrowding } from "../no-crowding";
import { caughtUp } from "../settled";
import { albumIdOf, eventAlbumId, MAX_MEDIA_BYTES, type ContentAlbum, type ContentItem } from "../../../shared/content";

// Marketing › Content, the content library. Storage transport and
// the library API are mocked with synthetic items; the app's own screens and
// upload code run as they are.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
// Four 16×16 frames, a second in all, as WebM.
const CLIP = Buffer.from(
  "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJ2EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggExTbuMU6uEHFO7a1OsggJg7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjAuMTYuMTAwV0GNTGF2ZjYwLjE2LjEwMESJiECPQAAAAAAAFlSua9SuAQAAAAAAAEvXgQFzxYhlRFtam30uEZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhA7msoDgnLCBELqBEJqBAlWwkFWxgQVVuYEBVbeBAlW4gQISVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjAuMTYuMTAwc3PWY8CLY8WIZURbWpt9LhFnyKFFo4dFTkNPREVSRIeUTGF2YzYwLjMxLjEwMiBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QKjngQCjtIEAAIAwAgCdASoQABAAAEcIhYWIhYSIAgICdPRvPID++NAJhhME6/+xm//6M3//Rm/rKACjo4EA+gCxAQABEBAAGAAwKC/0ACAA/uN3YwmknR/M34UfJ1AAo6SBAfQAsQEAARAQABgAMCgv9AAgAP7jd3XFzZEUfzN+FHydQACjooEC7gCxAQABEBAAGAAwKC/0ACAA/uN3CMNGv9Xfnb9T2wAcU7trkbuPs4EAt4r3gQHxggGy8IED",
  "base64",
);
const now = "2026-11-20T15:00:00.000Z";
const avery = "71000000-0000-4000-8000-0000000000a1";
const galaId = "71000000-0000-4000-8000-0000000000e1";
const brunchId = "71000000-0000-4000-8000-0000000000e2";
const staffUser = () => seedUsers.find((user) => user.role === "staff")!;

const links = (origin: string, id: string, ext = "jpg") => ({
  thumb: `${origin}/storage-mock/${id}/thumb.jpg`,
  display: `${origin}/storage-mock/${id}/display.jpg`,
  original: `${origin}/storage-mock/${id}/original.${ext}`,
});
function synthetic(overrides: Partial<ContentItem> & { id: string; title: string }): ContentItem {
  return {
    attachmentId: overrides.id,
    kind: "photo",
    fileName: `${overrides.title}.jpg`,
    recordType: "document",
    recordId: randomUUID(),
    album: "general",
    eventId: null,
    eventTitle: null,
    folderId: null,
    status: "new",
    statusChangedAt: null,
    statusChangedByName: null,
    seconds: null,
    date: "2026-11-20",
    uploadedBy: avery,
    uploaderName: "Avery",
    createdAt: now,
    urls: links("http://localhost", overrides.id, overrides.kind === "video" ? "mp4" : "jpg"),
    urlsExpireAt: "2099-01-01T00:00:00.000Z",
    ...overrides,
  };
}

// A stand-in for /api/content that keeps state in memory: albums are counted
// from the items, statuses and moves change them, uploads add to them. `folders`
// are the albums of no event, by id; New album adds to them. `uploads` lists the
// files whose upload was started, `asked` the pages of items ("album page 2") and
// `changes` the ids each status change or move sent. `before` runs before a
// request is answered: it can wait, or refuse with the message it gives.
// `linksAt`, where given, is the moment the file links are signed: they then last
// five minutes and differ each time.
type Asked = { what: string; url: URL; page: number; ids: string[] };
type MockOptions = { before?: (asked: Asked) => Promise<string | void> | string | void; linksAt?: () => number };
async function mockContent(page: Page, items: ContentItem[], folders = new Map<string, string>(), { before, linksAt }: MockOptions = {}) {
  const asked: string[] = [];
  const changes: { what: string; ids: string[] }[] = [];
  let signed = 0;
  const uploads: string[] = [];
  const archived = new Map<string, ContentItem>();
  const pending = new Map<string, { album: string; fileName: string; variants: { name: string; contentType: string }[] }>();
  const albumsOf = (): ContentAlbum[] => {
    const events = [
      { id: galaId, name: "Synthetic gala", date: "2026-11-22" },
      { id: brunchId, name: "Synthetic brunch", date: "2026-08-16" },
    ];
    const album = (id: string, kind: ContentAlbum["kind"], name: string, eventId: string | null, date: string | null): ContentAlbum => {
      const own = items.filter((item) => item.album === id);
      return {
        id, kind, name, eventId, date, count: own.length,
        videoCount: own.filter((item) => item.kind === "video").length,
        readyCount: own.filter((item) => item.status === "ready_to_post").length,
        postedCount: own.filter((item) => item.status === "posted").length,
        cover: own[0]?.urls?.thumb ?? null,
      };
    };
    return [
      album("general", "general", "General", null, null),
      ...events.map((event) => album(eventAlbumId(event.id), "event", event.name, event.id, event.date)).filter((entry) => entry.count > 0),
      ...[...folders].map(([id, name]) => album(albumIdOf({ kind: "folder", id }), "folder", name, null, null)),
    ];
  };
  // Links are served from the app's own origin, which the CSP allows.
  const served = (origin: string, list: ContentItem[]): ContentItem[] =>
    list.map((item) => {
      const at = (link: string) => link.replace("http://localhost", origin) + (linksAt ? `?signed=${signed}` : "");
      return { ...item, urls: item.urls && { thumb: at(item.urls.thumb), display: at(item.urls.display), original: at(item.urls.original) },
        ...(linksAt && { urlsExpireAt: new Date(linksAt() + 5 * 60_000).toISOString() }) };
    });
  await page.route("**/storage-mock/**", (route) =>
    route.fulfill({ status: 200, body: PNG, contentType: route.request().method() === "PUT" ? "text/plain" : "image/png", headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.route("**/api/content/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , what, id, action] = url.pathname.split("/");
    const posted = (request.method() === "POST" ? request.postDataJSON() : null) as { ids?: string[] } | null;
    const refused = await before?.({ what: id && what === "albums" ? "album" : what, url, page: pageAsked(request.url()), ids: posted?.ids ?? [] });
    if (refused) return route.fulfill({ status: 503, json: { error: { code: "UNAVAILABLE", message: refused, requestId: randomUUID() } } });
    if (what === "albums") {
      const list = albumsOf().map((entry) => ({ ...entry, cover: entry.cover?.replace("http://localhost", url.origin) ?? null }));
      if (!id) return servePage(route, list);
      const one = list.find((entry) => entry.id === decodeURIComponent(id));
      return one ? route.fulfill({ json: one }) : route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Album not found." } } });
    }
    if (what === "items") {
      const album = url.searchParams.get("album");
      const status = url.searchParams.get("status");
      asked.push(`${album} page ${pageAsked(request.url())}`);
      signed += 1;
      return servePage(route, served(url.origin, items.filter((item) => item.album === album && (!status || item.status === status))));
    }
    if (what === "status") {
      const { ids, status } = request.postDataJSON() as { ids: string[]; status: ContentItem["status"] };
      for (const item of items) if (ids.includes(item.id)) Object.assign(item, { status, statusChangedAt: now, statusChangedByName: "Avery" });
      changes.push({ what, ids });
      return route.fulfill({ json: { changed: ids.length } });
    }
    if (what === "move") {
      const { ids, album } = request.postDataJSON() as { ids: string[]; album: string };
      for (const item of items) if (ids.includes(item.id)) item.album = album;
      changes.push({ what, ids });
      return route.fulfill({ json: { changed: ids.length } });
    }
    if (what === "uploads" && !id) {
      const input = request.postDataJSON() as { album: string; fileName: string; variants: { name: "thumb" | "display" | "original"; contentType: string }[] };
      const attachmentId = randomUUID();
      pending.set(attachmentId, input);
      uploads.push(input.fileName);
      return route.fulfill({
        status: 201,
        json: {
          attachment: { id: attachmentId, recordType: "document", recordId: randomUUID(), group: "marketing", fileName: input.fileName, caption: "", kind: "photo", urls: {}, urlsExpireAt: null, createdAt: now },
          uploads: input.variants.map((variant) => ({
            name: variant.name, url: `${url.origin}/storage-mock/${attachmentId}/${variant.name}.jpg`, headers: { "Content-Type": variant.contentType },
          })),
          expiresAt: "2099-01-01T00:00:00.000Z",
        },
      });
    }
    if (what === "uploads" && action === "complete" && pending.has(id)) {
      const input = pending.get(id)!;
      const item = synthetic({ id, title: input.fileName.replace(/\.[^.]+$/, ""), fileName: input.fileName, album: input.album, uploaderName: "You",
        kind: input.variants.some((variant) => variant.contentType.startsWith("video/")) ? "video" : "photo" });
      items.unshift(item);
      return route.fulfill({ json: served(url.origin, [item])[0] });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
  });
  await page.route(/\/api\/photos\/folders(\/[^/]+)?$/, (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split("/")[4];
    if (request.method() === "DELETE") {
      folders.delete(id);
      return route.fulfill({ json: { id } });
    }
    const { name } = request.postDataJSON() as { name: string };
    if ([...folders].some(([other, taken]) => other !== id && taken.toLowerCase() === name.toLowerCase()))
      return route.fulfill({ status: 409, json: { error: { code: "DUPLICATE_FOLDER", message: "An album with that name already exists.", requestId: randomUUID() } } });
    const folder = id ?? randomUUID();
    folders.set(folder, name);
    return route.fulfill({ status: id ? 200 : 201, json: { id: folder, name, createdAt: now } });
  });
  await page.route("**/api/photos/*/archive", (route) => {
    const id = new URL(route.request().url()).pathname.split("/")[3];
    const at = items.findIndex((item) => item.id === id);
    if (at < 0) return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
    archived.set(id, items.splice(at, 1)[0]);
    return route.fulfill({ json: { id, restored: false } });
  });
  await page.route("**/api/photos/*/restore", (route) => {
    const id = new URL(route.request().url()).pathname.split("/")[3];
    const item = archived.get(id);
    if (!item) return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
    items.push(item);
    archived.delete(id);
    return route.fulfill({ json: { id, restored: true } });
  });
  return { uploads, asked, changes };
}

const sample = () => [
  synthetic({ id: randomUUID(), title: "Dessert table", album: eventAlbumId(galaId), eventId: galaId, eventTitle: "Synthetic gala", createdAt: "2026-11-23T15:00:00.000Z" }),
  synthetic({ id: randomUUID(), title: "Toast", album: eventAlbumId(galaId), eventId: galaId, eventTitle: "Synthetic gala", createdAt: "2026-11-23T14:00:00.000Z" }),
  synthetic({ id: randomUUID(), title: "Dance floor", kind: "video", seconds: 24, fileName: "Dance floor.mp4", album: eventAlbumId(galaId), eventId: galaId, eventTitle: "Synthetic gala", createdAt: "2026-11-23T13:00:00.000Z" }),
  synthetic({ id: randomUUID(), title: "Entrance", album: eventAlbumId(galaId), eventId: galaId, eventTitle: "Synthetic gala", createdAt: "2026-11-23T12:00:00.000Z" }),
  synthetic({ id: randomUUID(), title: "Team photo", album: eventAlbumId(galaId), eventId: galaId, eventTitle: "Synthetic gala", status: "posted", createdAt: "2026-11-23T11:00:00.000Z" }),
  synthetic({ id: randomUUID(), title: "Mimosas", album: eventAlbumId(brunchId), eventId: brunchId, eventTitle: "Synthetic brunch", status: "ready_to_post" }),
  synthetic({ id: randomUUID(), title: "Kitchen crew", album: "general" }),
];

// Photos of the gala, "Photo 001" the newest.
const many = (length: number, overrides: Partial<ContentItem> = {}) => Array.from({ length }, (_, index) =>
  synthetic({ id: randomUUID(), title: `Photo ${String(index + 1).padStart(3, "0")}`, album: eventAlbumId(galaId), eventId: galaId, eventTitle: "Synthetic gala",
    createdAt: new Date(Date.UTC(2026, 10, 23, 15) - index * 60_000).toISOString(), ...overrides }));
const galaAlbum = `/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`;

const albums = (page: Page) => page.getByRole("list", { name: "Albums" }).getByRole("listitem");
const tiles = (page: Page) => page.getByRole("list", { name: "Photos and Videos" }).getByRole("listitem");
const selectionBar = (page: Page) => page.getByRole("toolbar", { name: "Selected Items" });
const statusFilter = (page: Page) => page.getByRole("group", { name: "Status", exact: true });
// A tile's title is its image's alt text and its buttons' names, not text.
const count = (page: Page) => page.locator(".content-count");
const tileOf = (page: Page, title: string) => tiles(page).filter({ has: page.getByRole("button", { name: `Open ${title}`, exact: true }) });

test("General first, then event albums newest first, all of them under every filter with their counts", async ({ page }) => {
  await mockContent(page, sample());
  await page.goto("/#/marketing");
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();
  await expect(albums(page)).toHaveText([/General/, /Synthetic gala/, /Synthetic brunch/]);
  // General says its count only; an event's album its date first.
  await expect(albums(page).nth(0).locator(".content-album__meta")).toHaveText("1 item");
  await expect(albums(page).nth(1).locator(".content-album__meta")).toHaveText("Nov 22, 2026 · 5 items");
  await expect(albums(page).nth(2).locator(".content-album__badge")).toHaveText("1 ready to post");
  await expect(count(page)).toHaveText("7 items in 3 albums");
  await expect(statusFilter(page).getByRole("button")).toHaveText(["All", "New", "Ready to Post", "Posted"]);
  // An album with nothing to post keeps its tile, which says so.
  await statusFilter(page).getByRole("button", { name: "Ready to Post" }).click();
  await expect(albums(page)).toHaveText([/General/, /Synthetic gala/, /Synthetic brunch/]);
  await expect(albums(page).nth(1)).toContainText("Nothing ready to post yet");
  await expect(albums(page).nth(1).locator(".content-album__meta")).toHaveText("Nov 22, 2026 · 0 of 5 items");
  await expect(albums(page).nth(1).locator(".content-album__badge")).toHaveCount(0);
  await expect(albums(page).nth(2).locator(".content-album__meta")).toHaveText("Aug 16, 2026 · 1 of 1 item");
  await expect(count(page)).toHaveText("1 ready to post in 1 of 3 albums");
  // New is where Marketing › Overview's Content to review card opens.
  await statusFilter(page).getByRole("button", { name: "New", exact: true }).click();
  await expect(page).toHaveURL(/status=new/);
  await expect(count(page)).toHaveText("5 new in 2 of 3 albums");
  await expect(albums(page).nth(2)).toContainText("Nothing new yet");
  // Opening it keeps the filter, and the album says the same.
  await statusFilter(page).getByRole("button", { name: "Ready to Post" }).click();
  await albums(page).nth(0).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
  await expect(statusFilter(page).getByRole("button", { name: "Ready to Post" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".content-card .empty-state")).toHaveText("Nothing ready to post yet");
  await expect(count(page)).toHaveText("0 of 1 item");
  await expect(page.getByText("Not tied to an event")).toHaveCount(0);
});

test("select four items (shift-click for a range), Mark Ready to Post, then the filter lists them", async ({ page }) => {
  await mockContent(page, sample());
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await expect(page.getByRole("heading", { name: "Synthetic gala", level: 1 })).toBeVisible();
  await expect(tiles(page)).toHaveCount(5);
  await expect(tileOf(page, "Dance floor").getByText("0:24")).toBeVisible();
  await page.getByRole("checkbox", { name: "Select Dessert table" }).click();
  await page.getByRole("checkbox", { name: "Select Entrance" }).click({ modifiers: ["Shift"] });
  const bar = selectionBar(page);
  await expect(bar).toContainText("4 Selected");
  await bar.getByRole("button", { name: "Mark Ready to Post" }).click();
  for (const title of ["Dessert table", "Toast", "Dance floor", "Entrance"])
    await expect(tileOf(page, title).locator(".content-status")).toHaveText("Ready to Post");
  await expect(tileOf(page, "Team photo").locator(".content-status")).toHaveText("Posted");
  await statusFilter(page).getByRole("button", { name: "Ready to Post" }).click();
  await expect(tiles(page)).toHaveCount(4);
  await expect(page).toHaveURL(/status=ready_to_post/);
  // Back to New takes them off the list; the album's back link returns to Content.
  await bar.getByRole("button", { name: "Back to New" }).click();
  await expect(tiles(page)).toHaveCount(0);
  await expect(page.locator(".content-card .empty-state")).toHaveText("Nothing ready to post yet");
  await page.getByRole("link", { name: "← Content" }).click();
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();
});

// databaseTest, not test: `test` signs in as the Admin first, and a second
// mockBrowserAuth would be ignored.
databaseTest("a staff user opens Marketing › Content, uploads to General and downloads, with no status buttons", async ({ page, isMobile }) => {
  const items = sample();
  await mockContent(page, items);
  await mockBrowserAuth(page, { userId: staffUser().id });
  await page.goto("/#/marketing");
  // Staff reads Marketing by default, so the tab strip shows it all
  // here; a role whose matrix denies Marketing keeps only Content, which
  // tests/settings/nav-visibility.test.ts covers.
  if (!isMobile) {
    const marketing = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Marketing", exact: true });
    await expect(marketing).toBeVisible();
  }
  await expect(page.getByRole("navigation", { name: "Marketing Pages" }).getByRole("link", { name: "Content" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();

  // Upload two photos to General from the page's button.
  await page.getByRole("button", { name: "Upload" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Photos and Videos").setInputFiles([
    { name: "walk-in.png", mimeType: "image/png", buffer: PNG },
    { name: "pass.png", mimeType: "image/png", buffer: PNG },
  ]);
  await expect(drawer.getByRole("list", { name: "Files to Upload" }).getByRole("listitem")).toHaveCount(2);
  await drawer.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await page.getByRole("link", { name: /General/ }).click();
  await expect(tiles(page)).toHaveCount(3);
  await expect(tiles(page).first()).toContainText("New");

  // Select one: Download, but no status, move or delete buttons.
  await page.getByRole("checkbox", { name: "Select walk-in" }).click();
  const bar = selectionBar(page);
  await expect(bar.getByRole("button", { name: "Download" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Mark Ready to Post" })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Delete" })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await bar.getByRole("button", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("walk-in.png");
  await page.getByRole("button", { name: "Open walk-in" }).click();
  const lightbox = page.getByRole("dialog");
  await expect(lightbox.getByRole("button", { name: "Download Original" })).toBeVisible();
  await expect(lightbox.getByRole("button", { name: "Mark Ready to Post" })).toHaveCount(0);
});

test("the lightbox plays a video and Download original saves the full-size file", async ({ page }) => {
  await mockContent(page, sample());
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await page.getByRole("button", { name: "Open Dance floor" }).click();
  const lightbox = page.getByRole("dialog");
  await expect(lightbox.getByRole("heading")).toHaveText("Dance floor");
  const video = lightbox.locator("video");
  await expect(video).toHaveAttribute("controls", "");
  await expect(video).toHaveAttribute("src", /original\.mp4/);
  await expect(lightbox).toContainText("Video · 0:24");
  const download = page.waitForEvent("download");
  await lightbox.getByRole("button", { name: "Download Original" }).click();
  expect((await download).suggestedFilename()).toBe("Dance floor.mp4");
  // Arrow keys move between items; an Admin marks from the lightbox.
  await page.keyboard.press("ArrowRight");
  await expect(lightbox.getByRole("heading")).toHaveText("Entrance");
  await lightbox.getByRole("button", { name: "Mark Posted" }).click();
  await expect(lightbox.locator(".content-status")).toHaveText("Posted");
  await page.keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0);
  await expect(tileOf(page, "Entrance").locator(".content-status")).toHaveText("Posted");
});

test("delete with Undo", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await mockContent(page, sample());
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await page.getByRole("checkbox", { name: "Select Toast" }).click();
  await selectionBar(page).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 item deleted." })).toBeVisible();
  await expect(tiles(page)).toHaveCount(4);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tiles(page)).toHaveCount(5);
});

const backLink = (page: Page) => page.locator(".back-link");

test("an album opened from Content, or from its own address, goes back to Content", async ({ page }) => {
  await mockContent(page, sample());
  await page.goto("/#/marketing?status=new");
  await page.getByRole("link", { name: /Synthetic gala/ }).click();
  await expect(tiles(page).first()).toBeVisible();
  await expect(backLink(page)).toHaveText("← Content");
  await backLink(page).click();
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();
  // The overview keeps its filter.
  await expect(page).toHaveURL(/#\/marketing\?status=new$/);

  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await page.reload();
  await expect(tiles(page)).toHaveCount(5);
  await expect(backLink(page)).toHaveText("← Content");
  await backLink(page).click();
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();
});

test("on a phone the selection bar shows icons with their names kept, and the count and Clear Selection stay in view", async ({ page }) => {
  await mockContent(page, sample());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await page.getByRole("checkbox", { name: "Select Toast" }).click();
  await page.getByRole("checkbox", { name: "Select Entrance" }).click();
  const bar = selectionBar(page);
  await expect(bar).toHaveAttribute("data-compact", "");
  await expect(bar).toBeInViewport({ ratio: 1 });
  const box = (await bar.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(bar.getByText("2", { exact: true })).toBeInViewport({ ratio: 1 });
  for (const name of ["Mark Ready to Post", "Mark Posted", "Back to New", "Move to Album", "Download", "Delete", "Clear Selection"])
    await expect(bar.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  await bar.getByRole("button", { name: "Clear Selection" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Select Toast" })).not.toBeChecked();
});

test("Content at 1280×800 with the editor open", async ({ page }) => {
  await mockContent(page, sample());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing");
  await expect(albums(page)).toHaveCount(3);
  await startEditing(page);
  await expectNoCrowding(statusFilter(page));
  await expectNoCrowding(page.getByRole("list", { name: "Albums" }));
  await expectNoCrowding(page.locator('[data-page-header="marketing.photos"]'));
  await cancelEditing(page);
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await expect(tiles(page)).toHaveCount(5);
  await page.getByRole("checkbox", { name: "Select Toast" }).click();
  // The bar covers the top bar's buttons; Edit page is still there for the keyboard.
  await editPage(page).press("Enter");
  await expect(editorBar(page)).toBeVisible();
  await expectNoCrowding(selectionBar(page));
  await expectNoCrowding(statusFilter(page));
  await cancelEditing(page);
});

test("Content on a phone: the filters wrap and nothing scrolls sideways", async ({ page }) => {
  await mockContent(page, sample());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/marketing?status=ready_to_post");
  await expect(albums(page)).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const card = (await page.locator(".content-card").boundingBox())!;
  for (const part of [statusFilter(page), count(page), albums(page).nth(1)]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
  }
});

test("the title, the filters and the albums share a left edge, and the card ends after the last row", async ({ page }) => {
  await mockContent(page, sample());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing");
  await expect(albums(page)).toHaveCount(3);
  const box = async (part: ReturnType<Page["locator"]>) => (await part.boundingBox())!;
  const title = await box(page.getByRole("heading", { name: "Content", level: 1 }));
  const filters = await box(statusFilter(page));
  const list = await box(page.getByRole("list", { name: "Albums" }));
  const card = await box(page.locator(".content-card"));
  expect(Math.abs(title.x - filters.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(filters.x - list.x)).toBeLessThanOrEqual(1);
  expect(list.y - (filters.y + filters.height)).toBeLessThanOrEqual(24);
  expect(card.y + card.height - (list.y + list.height)).toBeLessThanOrEqual(24);
  await expect(page.locator(".content-card").getByRole("button", { name: /^Fold/ })).toHaveCount(0);
});

test("New album: refuses a name in use, then lists the album, which can be renamed and deleted while empty", async ({ page }) => {
  await mockContent(page, sample(), new Map([[randomUUID(), "Team"]]));
  await page.goto("/#/marketing");
  await page.getByRole("button", { name: "New Album" }).click();
  const form = page.getByRole("dialog", { name: "New Album" });
  const name = form.getByRole("textbox", { name: "Album Name" });
  await name.fill("team");
  await form.getByRole("button", { name: "Create Album" }).click();
  await expect(name).toHaveAccessibleDescription("An album with that name already exists.");
  await name.fill("Synthetic tasting");
  await form.getByRole("button", { name: "Create Album" }).click();
  await expect(form).toHaveCount(0);
  const tile = albums(page).filter({ hasText: "Synthetic tasting" });
  await expect(tile.locator(".content-album__meta")).toHaveText("No items yet");

  await tile.getByRole("link").click();
  await expect(page.locator(".content-card .empty-state").getByRole("button", { name: "Upload" })).toBeVisible();
  const more = page.locator('[data-page-header="marketing.photos"]').getByRole("combobox", { name: "More", exact: true });
  await choose(more, { label: "Rename Album" });
  const rename = page.getByRole("dialog", { name: "Rename Album" });
  await rename.getByRole("textbox", { name: "Album Name" }).fill("Synthetic menu tasting");
  await rename.getByRole("button", { name: "Save Name" }).click();
  await expect(page.getByRole("heading", { name: "Synthetic menu tasting", level: 1 })).toBeVisible();
  await choose(more, { label: "Delete Album" });
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete Album" }).click();
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();
  await expect(albums(page)).toHaveText([/General/, /Synthetic gala/, /Synthetic brunch/, /Team/]);
});

test("three photos and a video dropped into an album being viewed arrive as New", async ({ page }) => {
  const folder = randomUUID();
  await mockContent(page, sample(), new Map([[folder, "Synthetic tasting"]]));
  await page.goto(`/#/marketing?album=${encodeURIComponent(`folder:${folder}`)}`);
  await page.locator('[data-page-header="marketing.photos"]').getByRole("button", { name: "Upload" }).click();
  const form = page.getByRole("dialog", { name: "Upload Photos and Videos" });
  // The album being viewed is the one chosen.
  await expect(form.getByRole("combobox", { name: "Album" })).toContainText("Synthetic tasting");
  await form.getByLabel("Photos and Videos", { exact: true }).setInputFiles([
    { name: "one.png", mimeType: "image/png", buffer: PNG },
    { name: "two.png", mimeType: "image/png", buffer: PNG },
    { name: "three.png", mimeType: "image/png", buffer: PNG },
    { name: "clip.webm", mimeType: "video/webm", buffer: CLIP },
  ]);
  await form.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText("4 files uploaded")).toBeVisible();
  await expect(tiles(page)).toHaveCount(4);
  await expect(tiles(page).locator(".content-status")).toHaveText(["New", "New", "New", "New"]);
  await expect(page.locator('.content-tile[data-kind="video"]')).toHaveCount(1);
});

test("a chosen folder becomes an album of its name and says how many files it skipped", async ({ page }, testInfo) => {
  const folder = join(testInfo.outputPath(), "Synthetic rehearsal");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "one.png"), PNG);
  writeFileSync(join(folder, "clip.webm"), CLIP);
  writeFileSync(join(folder, "menu.pdf"), "%PDF-1.4");
  await mockContent(page, sample());
  await page.goto("/#/marketing");
  await page.getByRole("button", { name: "Upload" }).click();
  const form = page.getByRole("dialog", { name: "Upload Photos and Videos" });
  await form.getByLabel("A Folder to Upload").setInputFiles(folder);
  await expect(form.getByRole("combobox", { name: "Album" })).toContainText("New Album From Folder: Synthetic rehearsal");
  await expect(form.getByText("1 other file skipped")).toBeVisible();
  await form.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(albums(page).filter({ hasText: "Synthetic rehearsal" }).locator(".content-album__meta")).toHaveText("2 items");
});

test("a file over 200 MB fails with its reason while the others finish; Retry failed leaves those alone", async ({ page }) => {
  const { uploads } = await mockContent(page, sample());
  await page.setViewportSize({ width: 1280, height: 800 });
  // A File reports a size without the bytes behind it.
  await page.addInitScript((size) => {
    const real = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!;
    Object.defineProperty(File.prototype, "size", { get(this: File) { return this.name === "huge.png" ? size : real.get!.call(this) as number; } });
  }, MAX_MEDIA_BYTES + 1);
  await page.goto("/#/marketing");
  await page.getByRole("button", { name: "Upload" }).click();
  const form = page.getByRole("dialog", { name: "Upload Photos and Videos" });
  await form.getByLabel("Photos and Videos", { exact: true }).setInputFiles([
    { name: "one.png", mimeType: "image/png", buffer: PNG },
    { name: "huge.png", mimeType: "image/png", buffer: PNG },
    { name: "two.png", mimeType: "image/png", buffer: PNG },
  ]);
  const files = form.getByRole("list", { name: "Files to Upload" }).getByRole("listitem");
  await form.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(files).toHaveText([/one\.png\s*Done/, /huge\.png\s*Over 200 MB/, /two\.png\s*Done/]);
  await expect(form.getByText("2 of 3 uploaded")).toBeVisible();
  await expectNoCrowding(form);
  await form.getByRole("button", { name: "Retry Failed" }).click();
  await expect(files.nth(1)).toContainText("Over 200 MB");
  expect(uploads).toEqual(["one.png", "two.png"]);
});

const loadMore = (page: Page) => page.locator(".content-card").getByRole("button", { name: "Load More" });
const header = (page: Page) => page.locator('[data-page-header="marketing.photos"]');
const viewer = (page: Page) => page.getByRole("dialog");
const step = (page: Page, name: "Previous Item" | "Next Item") => viewer(page).getByRole("button", { name, exact: true });

test("250 albums arrive by themselves; the totals and what needs every album wait for the last of them", async ({ page }) => {
  const folders = new Map(Array.from({ length: 247 }, (_, index) => [randomUUID(), `Synthetic album ${String(index + 1).padStart(3, "0")}`]));
  const last = [...folders].at(-1)!;
  const rest = held();
  await mockContent(page, sample(), folders, { before: ({ what, page: asked }) => (what === "albums" && asked === 3 ? rest.free : undefined) });
  await page.goto("/#/marketing");
  await expect(albums(page)).toHaveCount(200);
  await expect(count(page)).toHaveText("");
  await expect(header(page).getByRole("button", { name: "Upload" })).toBeDisabled();
  await expect(header(page).getByRole("button", { name: "New Album" })).toBeDisabled();
  // The last album from its own address says its name and count before the list has it.
  await page.goto(`/#/marketing?album=${encodeURIComponent(`folder:${last[0]}`)}`);
  await expect(page.getByRole("heading", { name: last[1], level: 1 })).toBeVisible();
  await expect(count(page)).toHaveText("0 items");
  await expect(header(page).getByRole("button", { name: "Upload" })).toBeDisabled();

  rest.release();
  await expect(header(page).getByRole("button", { name: "Upload" })).toBeEnabled();
  await page.goto("/#/marketing");
  await expect(albums(page)).toHaveCount(250);
  await expect(count(page)).toHaveText("7 items in 250 albums");
  await expect(loadMore(page)).toHaveCount(0);
  await header(page).getByRole("button", { name: "Upload" }).click();
  const names = await optionTexts(viewer(page).getByRole("combobox", { name: "Album" }));
  for (const name of folders.values()) expect(names).toContain(name);
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await header(page).getByRole("button", { name: "New Album" }).click();
  await viewer(page).getByRole("textbox", { name: "Album Name" }).fill(last[1].toUpperCase());
  await viewer(page).getByRole("button", { name: "Create Album" }).click();
  await expect(viewer(page).getByRole("textbox", { name: "Album Name" })).toHaveAccessibleDescription("An album with that name already exists.");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);

  await page.goto(galaAlbum);
  await page.getByRole("checkbox", { name: "Select Toast" }).click();
  await selectionBar(page).getByRole("button", { name: "Move to Album" }).click();
  expect(await optionTexts(viewer(page).getByRole("combobox", { name: "Album" }))).toEqual(expect.arrayContaining([...folders.values()]));
});

test("a status filter finds an item beyond the first page, and says the album's own count", async ({ page }) => {
  const items = many(250);
  Object.assign(items[230], { status: "ready_to_post" });
  await mockContent(page, items);
  await page.goto(`${galaAlbum}&status=ready_to_post`);
  await expect(tiles(page)).toHaveCount(1);
  await expect(tileOf(page, "Photo 231")).toBeVisible();
  await expect(count(page)).toHaveText("1 of 250 items");
  await expect(loadMore(page)).toHaveCount(0);
  await statusFilter(page).getByRole("button", { name: "All" }).click();
  await expect(tiles(page)).toHaveCount(100);
  await expect(count(page)).toHaveText("250 items");
});

test("the large view goes on past the loaded items, and its ends meet once all are in", async ({ page }) => {
  const { asked } = await mockContent(page, many(250));
  await page.goto(galaAlbum);
  const title = viewer(page).getByRole("heading");
  await page.getByRole("button", { name: "Open Photo 001" }).click();
  await expect(step(page, "Previous Item")).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText("Photo 001");
  await page.keyboard.press("Escape");
  for (const [from, to] of [["Photo 100", "Photo 101"], ["Photo 200", "Photo 201"]]) {
    await page.getByRole("button", { name: `Open ${from}` }).click();
    await step(page, "Next Item").click();
    await expect(title).toHaveText(to);
    await step(page, "Previous Item").click();
    await expect(title).toHaveText(from);
    await page.keyboard.press("Escape");
  }
  await expect(tiles(page)).toHaveCount(250);
  expect(new Set(asked).size).toBe(3);
  await page.getByRole("button", { name: "Open Photo 250" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText("Photo 001");
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText("Photo 250");
});

test("after six minutes a picture from each loaded page opens from a newer link", async ({ page }) => {
  let later = 0;
  const { asked } = await mockContent(page, many(250), undefined, { linksAt: () => Date.now() + later });
  await page.clock.install();
  await page.goto(galaAlbum);
  await loadMore(page).click();
  await expect(tiles(page)).toHaveCount(200);
  const signed = async (title: string) => Number(new URL((await tileOf(page, title).locator("img").getAttribute("src"))!).searchParams.get("signed"));
  const before = Math.max(await signed("Photo 001"), await signed("Photo 101"));
  later = 6 * 60_000;
  await page.clock.fastForward(later);
  for (const title of ["Photo 001", "Photo 101"]) {
    await expect.poll(() => signed(title)).toBeGreaterThan(before);
    await page.getByRole("button", { name: `Open ${title}` }).click();
    const shown = new URL((await viewer(page).getByRole("img", { name: title }).getAttribute("src"))!);
    expect(Number(shown.searchParams.get("signed"))).toBeGreaterThan(before);
    await page.keyboard.press("Escape");
  }
  await expect(tiles(page)).toHaveCount(200);
  // Nobody opened the third page, so it was never asked for.
  expect(asked.filter((entry) => entry.endsWith("page 3"))).toEqual([]);
});

test("opening a second album shows none of the first one's items while it loads", async ({ page }) => {
  const second = held();
  await mockContent(page, sample(), undefined, {
    before: ({ what, url }) => (what === "items" && url.searchParams.get("album") === eventAlbumId(brunchId) ? second.free : undefined),
  });
  await page.goto(galaAlbum);
  await expect(tiles(page)).toHaveCount(5);
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(brunchId))}`);
  await expect(page.getByRole("heading", { name: "Synthetic brunch", level: 1 })).toBeVisible();
  await expect(count(page)).toHaveText("1 item");
  await expect(tiles(page)).toHaveCount(0);
  second.release();
  await expect(tiles(page)).toHaveCount(1);
  await expect(tileOf(page, "Mimosas")).toBeVisible();
});

test("on a phone Load More brings an album's next 100 items", async ({ page }) => {
  await mockContent(page, many(250));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(galaAlbum);
  await expect(tiles(page)).toHaveCount(100);
  await loadMore(page).click();
  await expect(tiles(page)).toHaveCount(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

const selectAll = (page: Page) => page.getByRole("button", { name: "Select All", exact: true });

test("Select All loads and selects a whole album, and Mark Posted then changes every item", async ({ page }) => {
  const last = held();
  const { changes } = await mockContent(page, many(250), undefined, { before: ({ what, page: asked }) => (what === "items" && asked === 3 ? last.free : undefined) });
  await page.goto(galaAlbum);
  await selectAll(page).click();
  const bar = selectionBar(page);
  await expect(bar).toContainText("200 Selected");
  await expect(bar).toHaveAttribute("aria-busy", "true");
  await expect(bar.getByRole("button", { name: "Mark Posted" })).toBeDisabled();
  last.release();
  await expect(bar).toContainText("250 Selected");
  await expect(bar).not.toHaveAttribute("aria-busy");
  await bar.getByRole("button", { name: "Mark Posted" }).click();
  await expect(tiles(page).locator('.content-status[data-status="posted"]')).toHaveCount(250);
  expect(changes.map((change) => change.ids.length)).toEqual([200, 50]);
  await backLink(page).click();
  await statusFilter(page).getByRole("button", { name: "Posted" }).click();
  await expect(albums(page).filter({ hasText: "Synthetic gala" }).locator(".content-album__badge")).toHaveText("250 posted");
});

test("Clear Selection stops Select All; a page that fails says why and Select All goes on from there", async ({ page }) => {
  let second: ReturnType<typeof held> | undefined = held();
  let fails = true;
  const { asked } = await mockContent(page, many(250), undefined, { before: ({ what, page: at }) => {
    if (what !== "items") return;
    if (at === 2) return second?.free;
    if (at === 3 && fails) return "The photos can't be loaded just now.";
  } });
  await page.goto(galaAlbum);
  const bar = selectionBar(page);
  await selectAll(page).click();
  await expect(bar).toContainText("100 Selected");
  await bar.getByRole("button", { name: "Clear Selection" }).click();
  await expect(bar).toHaveCount(0);
  second!.release();
  second = undefined;
  await expect(tiles(page)).toHaveCount(200);
  await caughtUp(page);
  await expect(page.locator(".content-tile.is-selected")).toHaveCount(0);
  expect(asked.filter((entry) => entry.endsWith("page 3"))).toEqual([]);

  await selectAll(page).click();
  await expect(page.locator(".selection-bar__error")).toContainText("The photos can't be loaded just now.");
  await expect(bar).toContainText("200 Selected");
  await expect(bar.getByRole("button", { name: "Mark Posted" })).toBeEnabled();
  fails = false;
  await selectAll(page).click();
  await expect(bar).toContainText("250 Selected");
  await expect(page.locator(".selection-bar__error")).toHaveCount(0);
});

test("a second request that fails leaves the first one's items changed and says why, for a status and for a move", async ({ page }) => {
  let sent = 0;
  const { changes } = await mockContent(page, many(250), undefined, { before: ({ what }) => {
    if ((what === "status" || what === "move") && (sent += 1) % 2 === 0) return "The library can't be changed just now.";
  } });
  await page.goto(galaAlbum);
  const bar = selectionBar(page);
  await selectAll(page).click();
  await expect(bar).toContainText("250 Selected");
  await bar.getByRole("button", { name: "Mark Posted" }).click();
  await expect(page.locator(".selection-bar__error")).toContainText("The library can't be changed just now.");
  await expect(tiles(page).locator('.content-status[data-status="posted"]')).toHaveCount(200);
  await expect(tiles(page).locator('.content-status[data-status="new"]')).toHaveCount(50);

  await bar.getByRole("button", { name: "Move to Album" }).click();
  await viewer(page).getByRole("button", { name: "Move", exact: true }).click();
  await expect(viewer(page).getByRole("alert")).toContainText("The library can't be changed just now.");
  // The dialog stays with the 50 that are still here, and Move again takes them too.
  await expect(viewer(page)).toContainText("Move 50 items to another album.");
  await expect(page.locator(".content-tile")).toHaveCount(50);
  await viewer(page).getByRole("button", { name: "Move", exact: true }).click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(tiles(page)).toHaveCount(0);
  expect(changes.map((change) => `${change.what} ${change.ids.length}`)).toEqual(["status 200", "move 200", "move 50"]);
});

test("a BEO setup photo in the selection stops a move before anything has moved", async ({ page }) => {
  const items = many(250);
  Object.assign(items[240], { recordType: "beo_area" });
  const { changes } = await mockContent(page, items);
  await page.goto(galaAlbum);
  await selectAll(page).click();
  await expect(selectionBar(page)).toContainText("250 Selected");
  await selectionBar(page).getByRole("button", { name: "Move to Album" }).click();
  await viewer(page).getByRole("button", { name: "Move", exact: true }).click();
  await expect(viewer(page).getByRole("alert")).toHaveText("A BEO setup photo stays with its event.");
  expect(changes).toEqual([]);
  await expect(page.locator(".content-tile")).toHaveCount(250);
});

test("a long album at 1280×800 with the editor open: Load More, and the bar while Select All loads the filtered items", async ({ page }) => {
  const second = held();
  await mockContent(page, [...many(150), ...many(20, { status: "posted" })], undefined,
    { before: ({ what, page: asked }) => (what === "items" && asked === 2 ? second.free : undefined) });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${galaAlbum}&status=new`);
  await expect(tiles(page)).toHaveCount(100);
  await startEditing(page);
  await loadMore(page).scrollIntoViewIfNeeded();
  await expectNoCrowding(aroundLoadMore(loadMore(page)));
  await cancelEditing(page);
  await selectAll(page).click();
  await expect(selectionBar(page)).toContainText("100 Selected");
  await editPage(page).press("Enter");
  await expect(editorBar(page)).toBeVisible();
  await expectNoCrowding(selectionBar(page));
  await expectNoCrowding(statusFilter(page));
  await cancelEditing(page);
  second.release();
  // The filter's items alone: the posted ones aren't among them.
  await expect(tiles(page)).toHaveCount(150);
});

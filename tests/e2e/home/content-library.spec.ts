import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { eventAlbumId, type ContentAlbum, type ContentItem } from "../../../shared/content";

// Marketing › Content, the content library. Storage transport and
// the library API are mocked with synthetic items; the app's own screens and
// upload code run as they are.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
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
// from the items, statuses and moves change them, uploads add to them.
async function mockContent(page: Page, items: ContentItem[]) {
  const archived = new Map<string, ContentItem>();
  const pending = new Map<string, { album: string; fileName: string }>();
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
    ];
  };
  // Links are served from the app's own origin, which the CSP allows.
  const served = (origin: string, list: ContentItem[]): ContentItem[] =>
    list.map((item) => ({ ...item, urls: item.urls && {
      thumb: item.urls.thumb.replace("http://localhost", origin),
      display: item.urls.display.replace("http://localhost", origin),
      original: item.urls.original.replace("http://localhost", origin),
    } }));
  await page.route("**/storage-mock/**", (route) =>
    route.fulfill({ status: 200, body: PNG, contentType: route.request().method() === "PUT" ? "text/plain" : "image/png", headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.route("**/api/content/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , what, id, action] = url.pathname.split("/");
    if (what === "albums") return route.fulfill({ json: albumsOf().map((entry) => ({ ...entry, cover: entry.cover?.replace("http://localhost", url.origin) ?? null })) });
    if (what === "items") {
      const album = url.searchParams.get("album");
      const status = url.searchParams.get("status");
      return route.fulfill({ json: served(url.origin, items.filter((item) => item.album === album && (!status || item.status === status))) });
    }
    if (what === "status") {
      const { ids, status } = request.postDataJSON() as { ids: string[]; status: ContentItem["status"] };
      for (const item of items) if (ids.includes(item.id)) Object.assign(item, { status, statusChangedAt: now, statusChangedByName: "Avery" });
      return route.fulfill({ json: served(url.origin, items.filter((item) => ids.includes(item.id))) });
    }
    if (what === "move") {
      const { ids, album } = request.postDataJSON() as { ids: string[]; album: string };
      for (const item of items) if (ids.includes(item.id)) item.album = album;
      return route.fulfill({ json: served(url.origin, items.filter((item) => ids.includes(item.id))) });
    }
    if (what === "uploads" && !id) {
      const input = request.postDataJSON() as { album: string; fileName: string; variants: { name: "thumb" | "display" | "original"; contentType: string }[] };
      const attachmentId = randomUUID();
      pending.set(attachmentId, input);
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
      const item = synthetic({ id, title: input.fileName.replace(/\.[^.]+$/, ""), fileName: input.fileName, album: input.album, uploaderName: "You" });
      items.unshift(item);
      return route.fulfill({ json: served(url.origin, [item])[0] });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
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

const albums = (page: Page) => page.getByRole("list", { name: "Albums" }).getByRole("listitem");
const tiles = (page: Page) => page.getByRole("list", { name: "Photos and videos" }).getByRole("listitem");
const statusFilter = (page: Page) => page.getByRole("group", { name: "Status", exact: true });
// A tile's title is its image's alt text and its buttons' names, not text.
const tileOf = (page: Page, title: string) => tiles(page).filter({ has: page.getByRole("button", { name: `Open ${title}`, exact: true }) });

test("General first, then event albums newest first; All, New, Ready to post and Posted filters", async ({ page }) => {
  await mockContent(page, sample());
  await page.goto("/#/marketing");
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();
  await expect(albums(page)).toHaveText([/General/, /Synthetic gala/, /Synthetic brunch/]);
  await expect(albums(page).nth(0)).toContainText("Not tied to an event · 1 item");
  await expect(albums(page).nth(1)).toContainText("Nov 22, 2026 · 5 items · 1 video");
  await expect(albums(page).nth(2)).toContainText("1 ready to post");
  await expect(statusFilter(page).getByRole("button")).toHaveText(["All", "New", "Ready to post", "Posted"]);
  // The filter narrows the albums to those with such items.
  await statusFilter(page).getByRole("button", { name: "Ready to post" }).click();
  await expect(albums(page)).toHaveText([/Synthetic brunch/]);
  // New is where Marketing › Overview's Content to review card opens.
  await statusFilter(page).getByRole("button", { name: "New", exact: true }).click();
  await expect(page).toHaveURL(/status=new/);
  await expect(albums(page)).toHaveText([/General/, /Synthetic gala/]);
});

test("select four items (shift-click for a range), Mark ready to post, then the filter lists them", async ({ page }) => {
  await mockContent(page, sample());
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await expect(page.getByRole("heading", { name: "Synthetic gala", level: 1 })).toBeVisible();
  await expect(tiles(page)).toHaveCount(5);
  await expect(tileOf(page, "Dance floor").getByText("0:24")).toBeVisible();
  await page.getByRole("checkbox", { name: "Select Dessert table" }).click();
  await page.getByRole("checkbox", { name: "Select Entrance" }).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("region", { name: "Selected items" });
  await expect(bar).toContainText("4 selected");
  await bar.getByRole("button", { name: "Mark ready to post" }).click();
  for (const title of ["Dessert table", "Toast", "Dance floor", "Entrance"])
    await expect(tileOf(page, title).locator(".content-status")).toHaveText("Ready to post");
  await expect(tileOf(page, "Team photo").locator(".content-status")).toHaveText("Posted");
  await statusFilter(page).getByRole("button", { name: "Ready to post" }).click();
  await expect(tiles(page)).toHaveCount(4);
  await expect(page).toHaveURL(/status=ready_to_post/);
  // Back to new takes them off the list; the album's back link returns to Content.
  await bar.getByRole("button", { name: "Back to new" }).click();
  await expect(tiles(page)).toHaveCount(0);
  await expect(page.getByText("No photos or videos yet.")).toBeVisible();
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
  await expect(page.getByRole("navigation", { name: "Marketing pages" }).getByRole("link", { name: "Content" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();

  // Upload two photos to General from the page's button.
  await page.getByRole("button", { name: "Upload" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Photos and videos").setInputFiles([
    { name: "walk-in.png", mimeType: "image/png", buffer: PNG },
    { name: "pass.png", mimeType: "image/png", buffer: PNG },
  ]);
  await expect(drawer.getByRole("list", { name: "Files to upload" }).getByRole("listitem")).toHaveCount(2);
  await drawer.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await page.getByRole("link", { name: /General/ }).click();
  await expect(tiles(page)).toHaveCount(3);
  await expect(tiles(page).first()).toContainText("New");

  // Select one: Download, but no status, move or delete buttons.
  await page.getByRole("checkbox", { name: "Select walk-in" }).click();
  const bar = page.getByRole("region", { name: "Selected items" });
  await expect(bar.getByRole("button", { name: "Download" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Mark ready to post" })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Delete" })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await bar.getByRole("button", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("walk-in.png");
  await page.getByRole("button", { name: "Open walk-in" }).click();
  const lightbox = page.getByRole("dialog");
  await expect(lightbox.getByRole("button", { name: "Download original" })).toBeVisible();
  await expect(lightbox.getByRole("button", { name: "Mark ready to post" })).toHaveCount(0);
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
  await lightbox.getByRole("button", { name: "Download original" }).click();
  expect((await download).suggestedFilename()).toBe("Dance floor.mp4");
  // Arrow keys move between items; an Admin marks from the lightbox.
  await page.keyboard.press("ArrowRight");
  await expect(lightbox.getByRole("heading")).toHaveText("Entrance");
  await lightbox.getByRole("button", { name: "Mark posted" }).click();
  await expect(lightbox.locator(".content-status")).toHaveText("Posted");
  await page.keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0);
  await expect(tileOf(page, "Entrance").locator(".content-status")).toHaveText("Posted");
});

test("delete with Undo, and the event page links to the event's album", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await mockContent(page, sample());
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await page.getByRole("checkbox", { name: "Select Toast" }).click();
  await page.getByRole("region", { name: "Selected items" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 item deleted." })).toBeVisible();
  await expect(tiles(page)).toHaveCount(4);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tiles(page)).toHaveCount(5);

  // The event header's More › Photos and videos opens its album.
  await page.goto(`/#/events/${fallGala().id}`);
  await choose(page.locator('[data-page-header="events.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Photos and videos" });
  await expect(page).toHaveURL(new RegExp(`marketing\\?album=event%3A${fallGala().id}`));
});

const backLink = (page: Page) => page.locator(".back-link");

test("an album opened from an event's page goes back to that event, also after viewing a photo", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), id: galaId, title: "Synthetic gala" }] });
  await mockContent(page, sample());
  await page.goto(`/#/events/${galaId}`);
  await choose(page.locator('[data-page-header="events.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Photos and videos" });
  await expect(tiles(page)).toHaveCount(5);
  await expect(backLink(page)).toHaveText("← Synthetic gala");
  // Filtering the album is still the same page, and a photo opens over it.
  await statusFilter(page).getByRole("button", { name: "Posted" }).click();
  await expect(tiles(page)).toHaveCount(1);
  await expect(backLink(page)).toHaveText("← Synthetic gala");
  await page.getByRole("button", { name: "Open Team photo" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await backLink(page).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${galaId}$`));
  await expect(page.getByRole("heading", { name: "Synthetic gala", level: 1 })).toBeVisible();
});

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

test("Content at 1280×800 with the editor open", async ({ page }) => {
  await mockContent(page, sample());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing");
  await expect(albums(page)).toHaveCount(3);
  await startEditing(page);
  await expectNoCrowding(statusFilter(page));
  await expectNoCrowding(page.getByRole("list", { name: "Albums" }));
  await cancelEditing(page);
  await page.goto(`/#/marketing?album=${encodeURIComponent(eventAlbumId(galaId))}`);
  await expect(tiles(page)).toHaveCount(5);
  await page.getByRole("checkbox", { name: "Select Toast" }).click();
  await startEditing(page);
  await expectNoCrowding(page.getByRole("region", { name: "Selected items" }));
  await expectNoCrowding(statusFilter(page));
  await cancelEditing(page);
});

import type { Page } from "@playwright/test";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { boxOf } from "../box";
import { browserDb, seedInventory } from "../database";
import { chairs } from "../fixtures";
import { held } from "../list-pages";
import { cancelEditing, startEditing } from "../live-edit";
import { pageLoaded } from "../loading";
import { expectNoCrowding } from "../no-crowding";
import { caughtUp } from "../settled";
import { smallTargets } from "../tap-targets";
import { storePhotos } from "../../db/stored-photos";
import { roleNavHidden } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { many, mockPhotos, PNG } from "./photo-mocks";

// The Photos card at the top of Inventory and of Bar Inventory, closed at first.
// The photo API and storage are mocked with synthetic photos, except where a
// role is refused.
test.use({ openCards: false });

const INVENTORY = "/#/inventory";
const BAR = "/#/inventory/bar";
const card = (page: Page) => page.locator(".photos-card");
const count = (page: Page) => card(page).getByRole("heading", { level: 2 });
const strip = (page: Page) => card(page).getByRole("list", { name: "Newest Photos" });
const thumbs = (page: Page) => strip(page).getByRole("button", { name: /^Open / });
const grid = (page: Page) => card(page).getByRole("list", { name: "Photos", exact: true });
const tiles = (page: Page) => grid(page).getByRole("listitem");
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const firstRow = (page: Page) => page.locator(".table-card tbody tr").first();
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("Inventory and Bar Inventory each start with their own Photos card, closed, with its count", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockPhotos(page, many(18, "inventory"));
  await page.goto(INVENTORY);
  await expect(count(page)).toHaveText("Photos · 18");
  await expect(button(page, "Show All")).toHaveAttribute("aria-expanded", "false");
  await expect(grid(page)).toHaveCount(0);
  // The newest that fit, then how many more there are.
  await expect(thumbs(page).first()).toHaveAccessibleName("Open Photo 001");
  const shown = await thumbs(page).count();
  await expect(strip(page).getByRole("button", { name: `+${18 - shown} more`, exact: true })).toBeVisible();
  // Above the search and the filters, one row high.
  const box = await boxOf(card(page));
  expect(box.height).toBeLessThanOrEqual(150);
  expect(box.y + box.height).toBeLessThanOrEqual((await boxOf(page.locator("#main-content .filter-row").first())).y);

  await page.goto(BAR);
  await expect(count(page)).toHaveText("Photos · 0");
  await expect(card(page)).toContainText("No photos yet. Add photos of shelves, storage and counts.");
  await expect(button(page, "Add Photos")).toBeVisible();
  await expect(button(page, "Show All")).toHaveCount(0);
});

test("the address of the old Photos tab opens Inventory with the card open, and no Photos tab is left", async ({ page }) => {
  await mockPhotos(page, many(18, "inventory"));
  await page.goto("/#/inventory/photos");
  await expect(page).toHaveURL(/#\/inventory#photos$/);
  await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
  await expect(tiles(page)).toHaveCount(18);
  const tabs = page.getByRole("navigation", { name: "Inventory Pages" });
  await expect(tabs.getByRole("link", { name: "Bar Inventory", exact: true })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Photos", exact: true })).toHaveCount(0);
  await button(page, "Show Less").click();
  await expect(grid(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/inventory$/);
});

test("three photos added on Bar Inventory come first there and leave Inventory's as they were", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockPhotos(page, [...many(4, "inventory"), ...many(2, "bar")]);
  await page.goto(BAR);
  await expect(count(page)).toHaveText("Photos · 2");
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Add Photos").click();
  const files = await chooser;
  expect(files.isMultiple()).toBe(true);
  await files.setFiles(["back-bar.png", "keg-room.png", "well.png"].map((name) => ({ name, mimeType: "image/png", buffer: PNG })));
  await expect(count(page)).toHaveText("Photos · 5");
  await expect(thumbs(page)).toHaveCount(5);
  for (const [index, name] of ["well.png", "keg-room.png", "back-bar.png", "Photo 001"].entries())
    await expect(thumbs(page).nth(index)).toHaveAccessibleName(`Open ${name}`);
  await page.goto(INVENTORY);
  await expect(count(page)).toHaveText("Photos · 4");
  await expect(thumbs(page).first()).toHaveAccessibleName("Open Photo 001");
});

test("photos dropped on the card are added; a file that isn't a photo says why", async ({ page }) => {
  await mockPhotos(page, []);
  await page.goto(INVENTORY);
  await expect(count(page)).toHaveText("Photos · 0");
  const transfer = await page.evaluateHandle((png) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], "shelf.png", { type: "image/png" }));
    data.items.add(new File(["count"], "count.txt", { type: "text/plain" }));
    return data;
  }, PNG.toString("base64"));
  await count(page).dispatchEvent("drop", { dataTransfer: transfer });
  await expect(count(page)).toHaveText("Photos · 1");
  await expect(thumbs(page)).toHaveAccessibleName("Open shelf.png");
  await expect(card(page)).toContainText("Only photos (JPEG, PNG, WebP, HEIC) can be added here.");
});

test("Show All opens the gallery in place, and the page keeps the choice after a reload", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await mockPhotos(page, [...many(18, "inventory"), ...many(3, "bar")]);
  await page.goto(INVENTORY);
  await expect(firstRow(page)).toContainText(chairs().name);
  await button(page, "Show All").click();
  await expect(tiles(page)).toHaveCount(18);
  await expect(strip(page)).toHaveCount(0);
  expect((await boxOf(grid(page))).y).toBeLessThan((await boxOf(firstRow(page))).y);
  await page.reload();
  await expect(tiles(page)).toHaveCount(18);
  // The other page's card is its own.
  await page.goto(BAR);
  await expect(thumbs(page)).toHaveCount(3);
  await expect(button(page, "Show All")).toBeVisible();
  await page.goto(INVENTORY);
  await button(page, "Show Less").click();
  await expect(strip(page)).toBeVisible();
  await page.reload();
  await expect(strip(page)).toBeVisible();
  await expect(grid(page)).toHaveCount(0);
});

databaseTest("a role that sees Inventory but not Bar Inventory can't load the bar's gallery", async ({ page }) => {
  const staff = seedUsers.find((user) => user.role === "staff")!;
  await browserDb(async (db) => {
    await db.insert(roleNavHidden).values({ role: "staff", hidden: ["inventory.bar"] });
    await storePhotos(db, staff.id, [{ group: "inventory", caption: "Walk-in shelf" }, { group: "bar", caption: "Back bar" }]);
  });
  await mockBrowserAuth(page, { userId: staff.id });
  const signedIn = page.waitForRequest((request) => request.url().includes("/api/photos?") && Boolean(request.headers().authorization));
  await page.goto(INVENTORY);
  const authorization = (await signedIn).headers().authorization;
  await expect(count(page)).toHaveText("Photos · 1");
  const asked = (area: string) => page.request.get(`/api/photos?area=${area}`, { headers: { authorization } });
  expect((await asked("inventory")).status()).toBe(200);
  expect((await asked("bar")).status()).toBe(403);
});

test("the table stays where it is while the closed card loads", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [chairs()] });
  await mockPhotos(page, many(18, "inventory"));
  const answer = held();
  const files = held();
  await page.route("**/api/photos?**", async (route) => { await answer.free; await route.fallback(); });
  await page.route("**/storage-mock/**", async (route) => { await files.free; await route.fallback(); });
  await page.goto(INVENTORY);
  await expect(firstRow(page)).toContainText(chairs().name);
  await expect(card(page).locator("[aria-busy='true']")).toBeVisible();
  // Everything but the card is in.
  await expect(page.locator("#main-content :is([aria-busy='true'], [data-loading])")).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  const before = (await boxOf(firstRow(page))).y;
  answer.release();
  await expect(thumbs(page).first()).toBeVisible();
  await caughtUp(page);
  expect((await boxOf(firstRow(page))).y).toBe(before);
  files.release();
  await expect.poll(() => strip(page).locator("img").evaluateAll((images) => images.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect((await boxOf(firstRow(page))).y).toBe(before);
});

test("on a phone the card shows three photos and how many more, and opens in two columns", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockPhotos(page, many(18, "inventory"));
  await page.goto(INVENTORY);
  await expect(thumbs(page)).toHaveCount(3);
  await expect(button(page, "+15 more")).toBeVisible();
  await pageLoaded(page);
  expect(await wide(page)).toBeLessThanOrEqual(0);
  await expect.poll(() => page.evaluate(smallTargets, ".photos-card")).toEqual([]);
  await button(page, "+15 more").click();
  await expect(tiles(page)).toHaveCount(18);
  expect(await grid(page).evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length)).toBe(2);
  expect(await wide(page)).toBeLessThanOrEqual(0);
  await expect.poll(() => page.evaluate(smallTargets, ".photos-card")).toEqual([]);
});

test("the card is not crowded at 1280×800 with the editor open, closed or open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockPhotos(page, many(18, "inventory"));
  await page.goto(INVENTORY);
  await expect(thumbs(page).first()).toBeVisible();
  await startEditing(page);
  await expect(thumbs(page).first()).toBeVisible();
  await expectNoCrowding(card(page));
  await cancelEditing(page);
  await button(page, "Show All").click();
  await expect(tiles(page)).toHaveCount(18);
  await startEditing(page);
  await expect(tiles(page)).toHaveCount(18);
  await expectNoCrowding(card(page));
  await cancelEditing(page);
});

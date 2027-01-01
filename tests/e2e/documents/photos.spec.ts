import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { aroundLoadMore } from "../list-pages";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { many, mockPhotos, PNG, synthetic } from "./photo-mocks";

// Kitchen's photo gallery. Storage transport and the photo API are mocked with
// synthetic photos; the app's own screens and upload code run as is. Inventory's
// and Bar Inventory's: photos-card.spec.ts.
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

const loadMore = (page: Page) => page.getByRole("button", { name: "Load More" });
const open = (page: Page, title: string) => page.getByRole("button", { name: `Open ${title}`, exact: true });
const lightbox = (page: Page) => page.getByRole("dialog");

test("Load More brings the next 100 photos, and the large view goes on past the loaded ones", async ({ page }) => {
  const { asked } = await mockPhotos(page, many(250, "kitchen"));
  await page.goto("/#/kitchen/photos");
  await expect(tiles(page)).toHaveCount(100);
  const title = lightbox(page).getByRole("heading");
  await open(page, "Photo 001").click();
  await expect(lightbox(page).getByRole("button", { name: "Previous Photo" })).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText("Photo 001");
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText("Photo 002");
  await page.keyboard.press("Escape");
  await open(page, "Photo 100").click();
  await lightbox(page).getByRole("button", { name: "Next Photo" }).click();
  await expect(title).toHaveText("Photo 101");
  await page.keyboard.press("Escape");
  await expect(tiles(page)).toHaveCount(200);
  expect(new Set(asked)).toEqual(new Set([1, 2]));
  await loadMore(page).click();
  await expect(tiles(page)).toHaveCount(250);
  await expect(loadMore(page)).toHaveCount(0);
  // With every photo in, the two ends meet.
  await open(page, "Photo 250").click();
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText("Photo 001");
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText("Photo 250");
});

test("a photo saved with a date beyond the loaded ones stays open, and Next goes on from its old place", async ({ page }) => {
  await mockPhotos(page, many(250, "kitchen"));
  await page.goto("/#/kitchen/photos");
  await open(page, "Photo 001").click();
  await lightbox(page).getByLabel("Date").fill("2020-01-01");
  await lightbox(page).getByRole("button", { name: "Save" }).click();
  await expect(lightbox(page)).toContainText("Jan 1, 2020");
  // The page behind an open dialog is hidden from roles.
  await expect(page.locator(".photo-tile").first()).toContainText("Photo 002");
  await expect(page.locator(".photo-tile__title").getByText("Photo 001", { exact: true })).toHaveCount(0);
  await expect(lightbox(page).getByRole("heading")).toHaveText("Photo 001");
  await lightbox(page).getByRole("button", { name: "Next Photo" }).click();
  await expect(lightbox(page).getByRole("heading")).toHaveText("Photo 002");
});

test("a photo uploaded today comes first and the loaded pages stay", async ({ page }) => {
  await mockPhotos(page, many(250, "kitchen"));
  await page.goto("/#/kitchen/photos");
  await loadMore(page).click();
  await expect(tiles(page)).toHaveCount(200);
  await page.getByRole("button", { name: "Upload Photos" }).click();
  await lightbox(page).getByLabel("Photos").setInputFiles({ name: "walk-in.png", mimeType: "image/png", buffer: PNG });
  await lightbox(page).getByLabel("Label").fill("Walk-in");
  await lightbox(page).getByRole("button", { name: "Upload", exact: true }).click();
  await expect(tiles(page).first()).toContainText("Walk-in");
  await expect(tiles(page)).toHaveCount(200);
});

test("after six minutes photos from two loaded pages open and download from newer links", async ({ page }) => {
  let later = 0;
  const { asked } = await mockPhotos(page, many(250, "kitchen"), () => Date.now() + later);
  await page.clock.install();
  await page.goto("/#/kitchen/photos");
  await loadMore(page).click();
  await expect(tiles(page)).toHaveCount(200);
  const signedIn = (link: string) => Number(new URL(link).searchParams.get("signed"));
  const signed = async (title: string) => signedIn((await open(page, title).locator("img").getAttribute("src"))!);
  const before = Math.max(await signed("Photo 001"), await signed("Photo 101"));
  later = 6 * 60_000;
  await page.clock.fastForward(later);
  for (const title of ["Photo 001", "Photo 101"]) {
    await expect.poll(() => signed(title)).toBeGreaterThan(before);
    await open(page, title).click();
    expect(signedIn((await lightbox(page).getByRole("img", { name: title }).getAttribute("src"))!)).toBeGreaterThan(before);
    await page.keyboard.press("Escape");
    await page.getByRole("checkbox", { name: `Select ${title}` }).click();
  }
  const fetched: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/display.jpg")) fetched.push(request.url()); });
  const download = page.waitForEvent("download");
  await page.getByRole("toolbar", { name: "Selected Photos" }).getByRole("button", { name: "Download (.zip)" }).click();
  expect((await download).suggestedFilename()).toBe("photos.zip");
  expect(fetched).toHaveLength(2);
  for (const link of fetched) expect(signedIn(link)).toBeGreaterThan(before);
  expect(asked).not.toContain(3);
});

test("on a phone Load More brings the next 100 Kitchen photos", async ({ page }) => {
  await mockPhotos(page, many(150, "kitchen"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/kitchen/photos");
  await expect(tiles(page)).toHaveCount(100);
  await loadMore(page).click();
  await expect(tiles(page)).toHaveCount(150);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the Kitchen photos at 1280×800 with the editor open keep Load More clear, and it brings the rest", async ({ page }) => {
  await mockPhotos(page, many(150, "kitchen"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/kitchen/photos");
  await expect(tiles(page)).toHaveCount(100);
  await startEditing(page);
  await loadMore(page).scrollIntoViewIfNeeded();
  await expectNoCrowding(aroundLoadMore(loadMore(page)));
  await cancelEditing(page);
  await loadMore(page).click();
  await expect(tiles(page)).toHaveCount(150);
});

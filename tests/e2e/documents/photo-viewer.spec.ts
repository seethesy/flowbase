import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { boxOf } from "../box";
import { expectNoCrowding } from "../no-crowding";
import { smallTargets } from "../tap-targets";
import type { Mark } from "../../../shared/photo-markup";
import { seedUsers } from "../../../worker/db/seed";
import { many, mockPhotos } from "./photo-mocks";

// The viewer of Inventory's and Bar Inventory's photos: zoom, and markup saved apart
// from the photo. The photo API and storage are mocked with synthetic photos.
test.use({ openCards: false });

const BAR = "/#/inventory/bar";
const SHAPE = { width: 1600, height: 1200 };
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHAPE.width}" height="${SHAPE.height}"><rect width="100%" height="100%" fill="#cfe0d4"/><rect x="200" y="200" width="400" height="300" fill="#8fb39a"/></svg>`;

const viewer = (page: Page) => page.locator(".photo-viewer");
const thumb = (page: Page, name: string) => page.locator(".photos-card").getByRole("button", { name: `Open ${name}`, exact: true });
const button = (page: Page, name: string) => viewer(page).getByRole("button", { name, exact: true });
const zoomLevel = (page: Page) => viewer(page).getByRole("status", { name: "Zoom Level" });
const picture = (page: Page, name: string) => viewer(page).getByRole("img", { name, exact: true });
const markup = (page: Page) => viewer(page).getByRole("img", { name: /^Markup/ });
const question = (page: Page) => page.getByRole("alertdialog");

// Eighteen photos on Bar Inventory, each 1600 by 1200.
async function openPage(page: Page) {
  const photos = many(18, "bar");
  const mock = await mockPhotos(page, photos);
  await page.route("**/storage-mock/**", (route) =>
    route.fulfill({ status: 200, body: PICTURE, contentType: "image/svg+xml", headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto(BAR);
  await expect(thumb(page, "Photo 001")).toBeVisible();
  return { ...mock, photos };
}
async function openPhoto(page: Page, name: string) {
  await thumb(page, name).click();
  // The whole photo is in, as large as the room for it.
  await expect.poll(async () => (await picture(page, name).evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth)))[0]).toBe(SHAPE.width);
  await expect(zoomLevel(page)).toHaveText("100%");
}
// A point of the photo, from 0 to 1 of its width and height, on the screen.
async function at(photo: Locator, x: number, y: number) {
  const box = await boxOf(photo);
  return { x: box.x + box.width * x, y: box.y + box.height * y };
}
async function startMarking(page: Page) {
  await button(page, "Mark Up").click();
  await expect(viewer(page).getByRole("heading")).toHaveText(/^Marking Up · /);
  await expect(button(page, "Pen")).toBeEnabled();
}
async function drag(page: Page, photo: Locator, from: [number, number], to: [number, number]) {
  const [start, end] = [await at(photo, ...from), await at(photo, ...to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
}
const drawn = (marks: readonly Mark[]) => marks.map((mark) => mark as Mark & { x: number; y: number; width: number; height: number; text?: string });

test("a thumbnail opens the viewer with the caption, date, uploader and place; arrows and keys move, Escape closes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPage(page);
  await openPhoto(page, "Photo 003");
  await expect(viewer(page)).toContainText("Photo 003 · Nov 20, 2026 · Avery");
  await expect(viewer(page)).toContainText("3 of 18");
  await button(page, "Next Photo").click();
  await expect(viewer(page)).toContainText("4 of 18");
  await expect(picture(page, "Photo 004")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer(page).getByRole("heading")).toHaveText("Photo 002");
  await button(page, "Previous Photo").click();
  await expect(viewer(page)).toContainText("1 of 18");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(thumb(page, "Photo 003")).toBeFocused();
});

test("the photo zooms by button, key and wheel, and a zoomed photo is dragged", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPage(page);
  await openPhoto(page, "Photo 001");
  const photo = picture(page, "Photo 001");
  const whole = await boxOf(photo);
  await button(page, "Zoom in").click();
  await expect(zoomLevel(page)).toHaveText("150%");
  for (let press = 0; press < 3; press += 1) await page.keyboard.press("+");
  await expect(zoomLevel(page)).toHaveText("400%");
  await expect.poll(async () => Math.round((await boxOf(photo)).width / whole.width)).toBe(4);
  const before = await boxOf(photo);
  await page.mouse.move(600, 400);
  await page.mouse.down();
  await page.mouse.move(700, 450, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => {
    const now = await boxOf(photo);
    return [Math.round(now.x - before.x), Math.round(now.y - before.y)];
  }).toEqual([100, 50]);
  await button(page, "Fit").click();
  await expect(zoomLevel(page)).toHaveText("100%");
  await expect.poll(() => boxOf(photo)).toEqual(whole);

  // The wheel zooms toward the pointer: what is under it stays there. Halfway
  // across, as a photo still narrower than the window stays in its middle.
  const spot = await at(photo, 0.5, 0.25);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.wheel(0, -400);
  await expect(zoomLevel(page)).not.toHaveText("100%");
  await expect.poll(async () => {
    const under = await at(photo, 0.5, 0.25);
    return Math.hypot(under.x - spot.x, under.y - spot.y);
  }).toBeLessThan(2);
  await page.mouse.wheel(0, 2000);
  await page.mouse.wheel(0, 2000);
  await page.mouse.wheel(0, 2000);
  await expect(zoomLevel(page)).toHaveText("100%");
});

test("a pen stroke, an arrow and a text label are saved over the photo and are there after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { photos, layers } = await openPage(page);
  await openPhoto(page, "Photo 001");
  const photo = picture(page, "Photo 001");
  await startMarking(page);
  await expect(button(page, "Pen")).toHaveAttribute("aria-pressed", "true");
  await drag(page, photo, [0.25, 0.25], [0.5, 0.4]);
  await button(page, "Arrow").click();
  await drag(page, photo, [0.7, 0.7], [0.5, 0.5]);
  await button(page, "Text").click();
  const spot = await at(photo, 0.6, 0.8);
  await page.mouse.click(spot.x, spot.y);
  const typing = viewer(page).locator("textarea");
  await expect(typing).toBeFocused();
  await page.keyboard.type("Restock rail vodka");
  await page.keyboard.press("Escape");
  await expect(typing).toHaveCount(0);
  await button(page, "Save Markup").click();
  await expect(markup(page)).toHaveAccessibleName("Markup: Restock rail vodka");
  await expect(viewer(page).getByText("Marked Up", { exact: true })).toBeVisible();

  // In the drawing's own units, 1000 along the photo's longer side, so each mark is
  // where it was drawn whatever the size of the screen.
  const marks = drawn(layers.get(photos[0].id)!.marks);
  expect(marks.map(({ type }) => type)).toEqual(["freedraw", "arrow", "text"]);
  const near = (value: number, to: number) => expect(Math.abs(value - to), `${value} is about ${to}`).toBeLessThan(6);
  near(marks[0].x, 250);
  near(marks[0].y, 187.5);
  near(marks[0].width, 250);
  near(marks[1].x, 700);
  near(marks[1].y, 525);
  near(marks[2].x, 600);
  expect(marks[2].text).toBe("Restock rail vodka");

  await page.reload();
  await expect(page.locator(".photos-card").getByText("Marked Up", { exact: true })).toBeVisible();
  await thumb(page, "Photo 001, Marked Up").click();
  await expect(markup(page)).toHaveAccessibleName("Markup: Restock rail vodka");
  // Over the whole photo, and gone with Show Original.
  await expect.poll(async () => {
    const [layer, under] = [await boxOf(markup(page)), await boxOf(photo)];
    return [layer.x - under.x, layer.y - under.y, layer.width - under.width, layer.height - under.height].map(Math.round);
  }).toEqual([0, 0, 0, 0]);
  await button(page, "Show Original").click();
  await expect(markup(page)).toHaveCount(0);
  await expect(photo).toBeVisible();
  await button(page, "Show Original").click();
  await expect(markup(page)).toBeVisible();
});

test("a label is moved and edited after it was placed, also on a zoomed photo", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { photos, layers } = await openPage(page);
  await openPhoto(page, "Photo 001");
  const photo = picture(page, "Photo 001");
  await button(page, "Zoom in").click();
  await startMarking(page);
  await button(page, "Text").click();
  const spot = await at(photo, 0.4, 0.5);
  const typing = viewer(page).locator("textarea");
  await page.mouse.click(spot.x, spot.y);
  await expect(typing).toBeFocused();
  await page.keyboard.type("Count");
  await page.keyboard.press("Escape");
  await expect(typing).toHaveCount(0);
  const plate = viewer(page).locator(".photo-drawing__plate");
  const before = await boxOf(plate);
  const middle = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 90, middle.y + 60, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await boxOf(plate)).x - before.x)).toBeGreaterThan(70);
  await page.mouse.dblclick(middle.x + 90, middle.y + 60);
  await expect(typing).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" again");
  await page.keyboard.press("Escape");
  await expect(typing).toHaveCount(0);
  await button(page, "Save Markup").click();
  await expect(markup(page)).toHaveAccessibleName("Markup: Count again");
  expect(layers.get(photos[0].id)!.marks).toHaveLength(1);
});

test("Undo takes back the last stroke, and Cancel asks before unsaved strokes are dropped", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { photos, layers } = await openPage(page);
  await openPhoto(page, "Photo 001");
  const photo = picture(page, "Photo 001");
  await startMarking(page);
  await expect(button(page, "Undo")).toBeDisabled();
  // The action bar would lie over the tools.
  await expect(page.locator(".action-bar-host")).toBeHidden();
  await drag(page, photo, [0.2, 0.2], [0.4, 0.2]);
  await expect(button(page, "Undo")).toBeEnabled();
  await drag(page, photo, [0.2, 0.6], [0.4, 0.6]);
  await button(page, "Undo").click();
  await button(page, "Save Markup").click();
  await expect(markup(page)).toBeVisible();
  const saved = layers.get(photos[0].id)!;
  expect(drawn(saved.marks).map(({ y }) => Math.round(y / 10))).toEqual([15]);

  await startMarking(page);
  await drag(page, photo, [0.5, 0.5], [0.7, 0.5]);
  await expect(button(page, "Undo")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(question(page)).toContainText("Discard your unsaved changes?");
  await question(page).getByRole("button", { name: "Keep Editing" }).click();
  await expect(viewer(page).getByRole("heading")).toHaveText(/^Marking Up · /);
  await button(page, "Cancel").click();
  await question(page).getByRole("button", { name: "Discard" }).click();
  await expect(viewer(page).getByRole("heading")).toHaveText("Photo 001");
  await expect(markup(page)).toBeVisible();
  expect(layers.get(photos[0].id)).toEqual(saved);
});

test("the second person to save markup is told about the first, and nothing is overwritten", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { photos, layers, markUp } = await openPage(page);
  await openPhoto(page, "Photo 001");
  const photo = picture(page, "Photo 001");
  await startMarking(page);
  await drag(page, photo, [0.2, 0.2], [0.4, 0.2]);
  await expect(button(page, "Undo")).toBeEnabled();
  const theirs: Mark = { id: "theirs", type: "text", x: 100, y: 100, width: 180, height: 41, angle: 0, text: "Count again", originalText: "Count again", fontSize: 36, fontFamily: 2, strokeColor: "#e03131", version: 1 };
  markUp(photos[0].id, [theirs]);
  await button(page, "Save Markup").click();
  await expect(viewer(page).getByRole("alert")).toContainText("Jordan changed this photo's markup since you opened it, so yours wasn't saved.");
  expect(layers.get(photos[0].id)!.marks).toEqual([theirs]);
  await button(page, "Load Current Markup").click();
  await question(page).getByRole("button", { name: "Discard" }).click();
  await expect(viewer(page).getByRole("alert")).toHaveCount(0);
  await expect(viewer(page).locator(".photo-drawing__plate")).toHaveCount(1);
  await expect(button(page, "Pen")).toBeEnabled();
  await drag(page, photo, [0.5, 0.6], [0.7, 0.6]);
  await expect(button(page, "Undo")).toBeEnabled();
  await button(page, "Save Markup").click();
  await expect(markup(page)).toHaveAccessibleName("Markup: Count again");
  expect(layers.get(photos[0].id)!.marks.map(({ type }) => type)).toEqual(["text", "freedraw"]);
});

databaseTest("a person who may not edit the gallery sees the photo and its markup, and no way to change them", async ({ page }) => {
  const staff = seedUsers.find((user) => user.role === "staff")!;
  await mockBrowserAuth(page, { userId: staff.id });
  const { photos, markUp } = await openPage(page);
  markUp(photos[0].id, [{ id: "note", type: "text", x: 100, y: 100, width: 180, height: 41, angle: 0, text: "Count again", originalText: "Count again", fontSize: 36, fontFamily: 2, strokeColor: "#e03131", version: 1 }]);
  await page.reload();
  await thumb(page, "Photo 001, Marked Up").click();
  await expect(picture(page, "Photo 001")).toBeVisible();
  await expect(markup(page)).toHaveAccessibleName("Markup: Count again");
  await expect(button(page, "Show Original")).toBeVisible();
  for (const name of ["Mark Up", "Remove", "Clear Markup"]) await expect(button(page, name)).toHaveCount(0);
});

test("Download gives the photo as it is stored, and Download With Markup a copy with the drawing in it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPage(page);
  await openPhoto(page, "Photo 001");
  await startMarking(page);
  await drag(page, picture(page, "Photo 001"), [0.2, 0.2], [0.6, 0.6]);
  await button(page, "Save Markup").click();
  await expect(markup(page)).toBeVisible();
  const download = async (name: string) => {
    await viewer(page).getByRole("combobox", { name: "More" }).click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("option", { name, exact: true }).click()]);
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };
  const original = await download("Download");
  expect(original.name).toBe("Photo 001.jpg");
  expect(original.bytes.toString()).toBe(PICTURE);
  const copy = await download("Download With Markup");
  expect(copy.name).toBe("Photo 001 marked up.jpg");
  expect([...copy.bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
});

test("Remove asks first, and clearing the markup leaves the photo", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { photos, layers } = await openPage(page);
  await openPhoto(page, "Photo 001");
  await startMarking(page);
  await expect(button(page, "Clear Markup")).toHaveCount(0);
  await drag(page, picture(page, "Photo 001"), [0.2, 0.2], [0.4, 0.2]);
  await button(page, "Save Markup").click();
  await expect(markup(page)).toBeVisible();
  await startMarking(page);
  await button(page, "Clear Markup").click();
  await question(page).getByRole("button", { name: "Clear Markup" }).click();
  await expect(viewer(page).getByRole("heading")).toHaveText("Photo 001");
  await expect(markup(page)).toHaveCount(0);
  expect(layers.get(photos[0].id)!.marks).toEqual([]);

  await button(page, "Remove").click();
  await expect(question(page)).toContainText("Remove this photo?");
  await question(page).getByRole("button", { name: "Remove" }).click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.locator(".photos-card").getByRole("heading", { level: 2 })).toHaveText("Photos · 17");
});

// The viewer covers the page editor's own bars, and the editor cancels presses on
// the page under it, so the viewer is measured on its own.
test("the viewer is not crowded at 1280×800, looking at a photo or marking it up", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPage(page);
  await openPhoto(page, "Photo 001");
  await expectNoCrowding(viewer(page));
  await startMarking(page);
  await drag(page, picture(page, "Photo 001"), [0.2, 0.2], [0.4, 0.2]);
  await button(page, "Save Markup").click();
  await expect(markup(page)).toBeVisible();
  await expectNoCrowding(viewer(page));
  await startMarking(page);
  await expect(button(page, "Clear Markup")).toBeVisible();
  await expectNoCrowding(viewer(page));
});

test.describe("by touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a phone shows the photo and the tools within reach; fingers zoom, draw and move it", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Touches are sent through Chromium's own protocol.");
    const { photos, layers } = await openPage(page);
    await openPhoto(page, "Photo 001");
    const photo = picture(page, "Photo 001");
    const session = await page.context().newCDPSession(page);
    const fingers = async (...path: { x: number; y: number }[][]) => {
      const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number; id: number }[]) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
      const points = (step: number) => path.map((finger, id) => ({ ...finger[step], id }));
      // One finger after the other, as a hand does.
      for (let count = 1; count <= path.length; count += 1) await send("touchStart", points(0).slice(0, count));
      for (let step = 1; step < path[0].length; step += 1) await send("touchMove", points(step));
      await send("touchEnd", []);
    };
    const line = (from: { x: number; y: number }, by: { x: number; y: number }) =>
      Array.from({ length: 7 }, (_, step) => ({ x: from.x + (by.x * step) / 6, y: from.y + (by.y * step) / 6 }));
    const inReach = async () => {
      await expect.poll(() => page.evaluate(smallTargets, ".photo-viewer")).toEqual([]);
      const bar = await boxOf(viewer(page).locator(".photo-viewer__bar"));
      expect(bar.y).toBeGreaterThan(844 / 2);
      expect(Math.round(bar.y + bar.height)).toBe(844);
      expect(bar.width).toBeLessThanOrEqual(390);
      await expectNoCrowding(viewer(page));
    };
    await inReach();

    // Two fingers that go twice as far apart.
    const middle = await at(photo, 0.5, 0.5);
    await fingers(line({ x: middle.x - 50, y: middle.y }, { x: -50, y: 0 }), line({ x: middle.x + 50, y: middle.y }, { x: 50, y: 0 }));
    await expect(zoomLevel(page)).toHaveText("200%");
    // One finger moves the zoomed photo.
    const before = await boxOf(photo);
    await fingers(line(middle, { x: 60, y: 0 }));
    await expect.poll(async () => Math.round((await boxOf(photo)).x - before.x)).toBe(60);
    await button(page, "Fit").tap();
    await expect(zoomLevel(page)).toHaveText("100%");

    await button(page, "Mark Up").tap();
    await expect(button(page, "Pen")).toBeEnabled();
    await inReach();
    const start = await at(photo, 0.25, 0.25);
    await fingers(line(start, { x: 100, y: 40 }));
    await expect(button(page, "Undo")).toBeEnabled();
    // Two fingers zoom the photo under the drawing and leave no mark.
    await fingers(line({ x: middle.x - 50, y: middle.y }, { x: -50, y: 0 }), line({ x: middle.x + 50, y: middle.y }, { x: 50, y: 0 }));
    await expect.poll(async () => (await boxOf(photo)).width).toBeGreaterThan(390 * 1.5);
    await button(page, "Save Markup").tap();
    await expect(markup(page)).toBeVisible();
    const marks = drawn(layers.get(photos[0].id)!.marks);
    expect(marks.map(({ type }) => type)).toEqual(["freedraw"]);
    expect(Math.abs(marks[0].x - 250)).toBeLessThan(10);
  });
});

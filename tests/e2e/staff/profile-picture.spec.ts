import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { test, expect, signedInUser } from "../auth-fixture";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openAs, personOf } from "../notes-card";
import * as s from "../../../worker/db/schema";
import { MAX_PICTURE_BYTES, pictureMessages } from "../../../shared/picture-file";
import { pngOf } from "../../fixtures/pictures";

// A person's profile picture, on the real Worker and database with files kept
// in memory (tests/e2e/worker.ts): chosen and cropped on their own Profile tab,
// it stands in for their initials everywhere, for everyone.
const me = signedInUser;
const colleague = personOf("staff");
const profile = "/#/settings?tab=profile";

const header = (page: Page) => page.locator("[data-page-header]").first();
const menu = (page: Page) => page.getByRole("combobox", { name: "Your profile picture" });
const sidebarRow = (page: Page) => page.locator(".sidebar a.profile");
const accountButton = (page: Page) => page.getByRole("button", { name: "Open profile menu" });
const pictureIn = (scope: ReturnType<Page["locator"]>) => scope.locator("img.avatar-picture");

const chooseFile = async (page: Page, name: string, buffer: Buffer, mimeType = "image/png") => {
  const chosen = page.waitForEvent("filechooser");
  await choose(menu(page), "Upload Picture");
  await (await chosen).setFiles({ name, mimeType, buffer });
};
const uploadPicture = async (page: Page, buffer = pngOf(300, 200)) => {
  await page.goto(profile);
  await chooseFile(page, "portrait.png", buffer);
  const crop = page.getByRole("dialog", { name: "Crop Picture" });
  await expect(crop).toBeVisible();
  await crop.getByRole("button", { name: "Save" }).click();
  await expect(crop).toHaveCount(0);
  await expect(pictureIn(header(page))).toBeVisible();
};
// Its circle, to compare before and after: measured in the app's own font, which
// a first load may still be fetching.
const size = async (scope: ReturnType<Page["locator"]>) => {
  await scope.evaluate(() => document.fonts.ready.then(() => undefined));
  const box = (await scope.boundingBox())!;
  return { width: Math.round(box.width * 10) / 10, height: Math.round(box.height * 10) / 10 };
};

test("a person uploads a 2 MB picture, crops it and sees it in the header, the profile menu and the sidebar at once", async ({ page, isMobile }) => {
  test.skip(isMobile, "The sidebar is closed on a phone.");
  await page.goto(profile);
  const row = await size(sidebarRow(page));
  const circle = await size(sidebarRow(page).locator(".avatar"));
  const button = await size(accountButton(page));
  const large = await size(header(page).locator(".profile-picture"));
  await expect(pictureIn(page.locator("body"))).toHaveCount(0);

  const picture = pngOf(1000, 700);
  expect(picture.byteLength).toBeGreaterThan(2_000_000);
  const sent = page.waitForRequest((request) => request.url().endsWith(`/api/staff/${me.id}/picture`) && request.method() === "PUT");
  await chooseFile(page, "portrait.png", picture);
  const crop = page.getByRole("dialog", { name: "Crop Picture" });
  const frame = crop.getByRole("group", { name: /^Part of the picture to use/ });
  const left = () => frame.locator("img").evaluate((image) => getComputedStyle(image).left);
  const start = await left();
  await frame.press("ArrowRight");
  expect(await left()).not.toBe(start);
  await crop.getByRole("slider", { name: "Zoom" }).fill("2");
  await crop.getByRole("button", { name: "Save" }).click();
  // What is sent is the small square, not the file that was chosen.
  expect((await sent).postDataBuffer()!.byteLength).toBeLessThan(200_000);
  await expect(crop).toHaveCount(0);

  for (const place of [header(page), accountButton(page), sidebarRow(page)]) await expect(pictureIn(place)).toBeVisible();
  const [stored] = await browserDb((db) => db.select({ pictureId: s.users.pictureId }).from(s.users).where(eq(s.users.id, me.id)));
  expect(stored.pictureId).toBeTruthy();
  // Nothing around the circles moved.
  expect(await size(sidebarRow(page))).toEqual(row);
  expect(await size(sidebarRow(page).locator(".avatar"))).toEqual(circle);
  expect(await size(accountButton(page))).toEqual(button);
  expect(await size(header(page).locator(".profile-picture"))).toEqual(large);

  await page.reload();
  await expect(pictureIn(sidebarRow(page))).toBeVisible();
});

test("a colleague sees the picture on a message and in the Staff directory, in a row of the same size, until it is removed", async ({ page, browser }) => {
  const talk = "d5140000-0000-4000-8000-000000000001";
  await browserDb(async (db) => {
    const joinedAt = new Date(Date.now() - 60_000);
    await db.insert(s.conversations).values({ id: talk, kind: "direct", directKey: [me.id, colleague.id].sort().join(":"), lastMessageAt: new Date() });
    await db.insert(s.conversationMembers).values([me.id, colleague.id].map((userId) => ({ conversationId: talk, userId, joinedAt, lastReadAt: new Date() })));
    await db.insert(s.chatMessages).values({ conversationId: talk, senderId: me.id, body: "Can you cover Sunday brunch?" });
  });
  const other = await openAs(browser, "staff");
  await other.goto(`/#/messages/${talk}`);
  const row = other.getByRole("navigation", { name: "Conversations" }).getByRole("link", { name: /Test Admin/ });
  const message = other.getByRole("listitem", { name: "Test Admin: Can you cover Sunday brunch?" });
  await expect(message).toBeVisible();
  const [rowBefore, circleBefore] = [await size(row), await size(row.locator(".messages-avatar"))];

  await uploadPicture(page);
  await other.reload();
  await expect(message.getByRole("img", { name: "Test Admin" })).toBeVisible();
  await expect(pictureIn(row)).toBeVisible();
  expect(await size(row)).toEqual(rowBefore);
  expect(await size(row.locator(".messages-avatar"))).toEqual(circleBefore);
  const person = other.getByRole("row", { name: /Test Admin/ });
  await other.goto("/#/staff");
  await other.getByPlaceholder("Search name or email…").fill("Test Admin");
  await expect(pictureIn(person)).toBeVisible();

  // Removing it asks first, then the initials are back for both of them.
  await choose(menu(page), "Remove Picture");
  await answerDialog(page, "Remove Picture");
  await expect(pictureIn(page.locator("body"))).toHaveCount(0);
  await expect(sidebarRow(page).locator(".avatar")).toHaveText("TE");
  await other.reload();
  await other.getByPlaceholder("Search name or email…").fill("Test Admin");
  await expect(person).toBeVisible();
  await expect(pictureIn(other.locator("body"))).toHaveCount(0);
  await other.context().close();
});

test("a file that is too big or isn't a picture is refused with the reason, and the picture stays", async ({ page }) => {
  await uploadPicture(page);
  const before = await pictureIn(header(page)).getAttribute("src");
  await chooseFile(page, "huge.png", Buffer.concat([pngOf(20, 20), Buffer.alloc(MAX_PICTURE_BYTES + 4_000_000)]));
  await expect(header(page).getByRole("alert")).toHaveText(pictureMessages.tooLarge);
  await chooseFile(page, "menu.pdf", Buffer.from("%PDF-1.7 a synthetic document"), "application/pdf");
  await expect(header(page).getByRole("alert")).toHaveText(pictureMessages.notAPicture);
  await expect(page.getByRole("dialog", { name: "Crop Picture" })).toHaveCount(0);
  await expect(pictureIn(header(page))).toHaveAttribute("src", before!);
});

test("Show Profile Pictures off shows this person everyone's initials, on every browser of theirs, and changes nothing for a colleague", async ({ page, browser }) => {
  await uploadPicture(page);
  await page.goto("/#/settings");
  const control = page.getByRole("switch", { name: "Show Profile Pictures" });
  await expect(control).toBeChecked();
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/profile-pictures") && response.request().method() === "PUT");
  await control.click();
  expect((await saved).ok()).toBeTruthy();
  await expect(pictureIn(page.locator("body"))).toHaveCount(0);
  await page.reload();
  await expect(control).not.toBeChecked();
  await expect(pictureIn(page.locator("body"))).toHaveCount(0);

  const elsewhere = await openAs(browser, "admin");
  await elsewhere.goto("/#/settings");
  await expect(elsewhere.getByRole("switch", { name: "Show Profile Pictures" })).not.toBeChecked();
  await elsewhere.context().close();

  const other = await openAs(browser, "staff");
  await other.goto(`/#/staff/${me.id}`);
  await expect(pictureIn(header(other))).toBeVisible();
  // It is a colleague's: nothing to upload or remove.
  await expect(header(other).getByRole("combobox", { name: /profile picture/ })).toHaveCount(0);
  await other.context().close();
});

test("an Admin removes someone else's picture from their profile, and can't upload one", async ({ page, browser }) => {
  const other = await openAs(browser, "staff");
  await uploadPicture(other);
  await page.goto(`/#/staff/${colleague.id}`);
  await expect(pictureIn(header(page))).toBeVisible();
  const theirs = page.getByRole("combobox", { name: `${colleague.name}'s profile picture` });
  await theirs.click();
  await expect(page.getByRole("option")).toHaveText(["Remove Picture"]);
  await page.getByRole("option", { name: "Remove Picture" }).click();
  await answerDialog(page, "Remove Picture");
  await expect(pictureIn(header(page))).toHaveCount(0);
  await expect(theirs).toHaveCount(0);
  await other.reload();
  await expect(menu(other)).toBeVisible();
  await expect(pictureIn(other.locator("body"))).toHaveCount(0);
  await other.context().close();
});

// Nothing on the page acts while the editor is open, the menu too, so each is
// checked open on its own.
test("the Profile tab at 1280×800 with the picture's menu open, then the editor", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await uploadPicture(page);
  await menu(page).click();
  const list = page.getByRole("listbox", { name: "Your profile picture" });
  await expect(list.getByRole("option")).toHaveText(["Upload Picture", "Remove Picture"]);
  await expectNoCrowding(header(page));
  await expectNoCrowding(list);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(header(page));
  await expectNoCrowding(page.locator("#record-panel"));
});

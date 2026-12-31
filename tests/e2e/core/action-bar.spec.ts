import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, leadIdOf, seedLeads, seedRecords } from "../database";
import { answerDialog } from "../dialog";
import { openLeadPage } from "../event-page";
import { startEditing } from "../live-edit";
import { actionBarPins, beos } from "../../../worker/db/schema";

// The action bar at the bottom of every signed-in page: minimized to its
// round icon, kept after a reload, usable over a form, never taking the
// selection, absent in print, on sign-in and in the editor; and the pinned
// lead or event with the menu of its pages. Invented records.
const bar = (page: Page) => page.getByRole("toolbar", { name: "Quick Actions" });
const host = (page: Page) => page.locator("[data-action-bar]");
const icon = (page: Page) => page.getByRole("button", { name: /^Open the Actions bar/ });
const pinButton = (page: Page) => bar(page).locator("[data-bar-slot='pin']");
const pinMenu = (page: Page) => page.getByRole("menu");
const menuRow = (page: Page, key: string) => pinMenu(page).locator(`[data-row='${key}']`);
const gala = fallGala();
const galaBeo = "b0e00000-0000-4000-8000-000000000001";
const pinFor = (userId: string) =>
  browserDb(async (db) => (await db.select().from(actionBarPins).where(eq(actionBarPins.userId, userId)))[0] ?? null);

async function seedGala({ beo = false } = {}) {
  await seedRecords({ clients: [juniper()], events: [gala] });
  if (beo) await browserDb((db) => db.insert(beos).values({ id: galaBeo, eventId: gala.id }));
}

test("the bar sits centred at the bottom; Minimize leaves a round icon, which brings it back, and a reload keeps the choice", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await expect(bar(page)).toBeVisible();
  const box = (await bar(page).boundingBox())!;
  const viewport = page.viewportSize()!;
  // At the bottom of the screen, centred in the page area beside the sidebar.
  expect(viewport.height - (box.y + box.height)).toBeLessThan(80);
  const main = (await page.locator("#main-content").boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - (main.x + main.width / 2))).toBeLessThan(24);
  await bar(page).getByRole("button", { name: "Minimize" }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(icon(page)).toBeVisible();
  await page.reload();
  await expect(icon(page)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await icon(page).click();
  await expect(bar(page)).toBeVisible();
  await page.reload();
  await expect(bar(page)).toBeVisible();
});

test("the bar is a toolbar the arrow keys move through, and each button names itself on focus", async ({ page }) => {
  await seedGala();
  await page.goto(`/#/events/${gala.id}`);
  await pinButton(page).focus();
  await page.keyboard.press("ArrowRight");
  const minimize = bar(page).getByRole("button", { name: "Minimize" });
  await expect(minimize).toBeFocused();
  await expect(minimize.locator(".action-bar__label")).toHaveText("Minimize (Ctrl+J)");
  // From the last button the arrows wrap round to the first.
  await page.keyboard.press("ArrowRight");
  await expect(bar(page).locator("[data-bar-button]").first()).toBeFocused();
});

test("its shortcut opens the bar from a field and closes it with the cursor back in it", async ({ page, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await seedLeads([lead()]);
  await page.goto("/#/leads");
  const field = page.getByRole("textbox", { name: "Search leads" });
  await field.fill("Synthetic");
  await field.press("ArrowLeft");
  // Open to start with: one press closes it and the person types on.
  await page.keyboard.press("Control+j");
  await expect(bar(page)).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.press("Control+j");
  await expect(bar(page).locator("[data-bar-button]").first()).toBeFocused();
  await page.keyboard.press("Control+j");
  await expect(icon(page)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.press("a");
  await expect(field).toHaveValue("Synthetiac");
});

test("one press closes the bar with the menu or the popup it has open, and asks before task rows are lost", async ({ page, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await seedGala();
  await browserDb((db) => db.insert(actionBarPins).values({ userId: signedInUser.id, eventId: gala.id }));
  await page.goto("/#/vendors");
  await expect(pinButton(page)).toContainText("Fall gala");
  await pinButton(page).click();
  await expect(menuRow(page, "tasks")).toBeVisible();
  await page.keyboard.press("Control+j");
  await expect(pinMenu(page)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);

  await page.keyboard.press("Control+j");
  await expect(pinButton(page)).toContainText("Fall gala");
  await expect(pinMenu(page)).toHaveCount(0);
  await pinButton(page).click();
  await menuRow(page, "tasks").click();
  const popup = page.getByRole("dialog", { name: `Tasks · ${gala.title}`, exact: true });
  await expect(popup).toBeVisible();
  await page.keyboard.press("Control+j");
  await expect(popup).toHaveCount(0);
  await expect(icon(page)).toBeVisible();

  // Rows of the review list that were changed are asked about.
  await page.keyboard.press("Control+j");
  await expect(bar(page)).toBeVisible();
  await page.getByRole("heading", { level: 1 }).first().selectText();
  await bar(page).locator("[data-bar-slot='taskify']").click();
  const review = page.getByRole("dialog", { name: "Review Tasks" });
  await review.getByRole("checkbox").first().click();
  await page.keyboard.press("Control+j");
  await answerDialog(page, "Keep Editing");
  await expect(review).toBeVisible();
  await expect(host(page).locator(".action-bar")).toBeVisible();
  await page.keyboard.press("Control+j");
  await answerDialog(page, "Discard");
  await expect(review).toHaveCount(0);
  await expect(icon(page)).toBeVisible();
  // The pin is still there.
  await page.keyboard.press("Control+j");
  await expect(pinButton(page)).toContainText("Fall gala");
});

test("with a form open the bar is still there and works, and doesn't cover the form's buttons", async ({ page }) => {
  await page.goto("/#/vendors");
  await page.getByRole("button", { name: "New Vendor", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Synthetic linens");
  await expect(host(page).locator(".action-bar")).toBeVisible();
  const barBox = (await host(page).locator(".action-bar").boundingBox())!;
  for (const button of await dialog.locator(".drawer-foot button").all()) {
    const box = (await button.boundingBox())!;
    const overlaps = box.x < barBox.x + barBox.width && barBox.x < box.x + box.width && box.y < barBox.y + barBox.height && barBox.y < box.y + box.height;
    expect(overlaps).toBe(false);
  }
  // Pressing a bar button works and leaves the form open, with what was typed.
  await host(page).locator("[data-bar-slot='collapse']").click();
  await expect(host(page).locator(".action-bar-icon")).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("Synthetic linens");
});

test("selected text stays selected when a bar button is pressed", async ({ page }) => {
  await page.goto("/#/tasks/all");
  const heading = page.getByRole("heading", { level: 1 }).first();
  await expect(heading).toBeVisible();
  const selected = await heading.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  expect(selected).not.toBe("");
  // Nothing to pin on this page: the bar says how.
  await pinButton(page).click();
  await expect(host(page).getByRole("status")).toHaveText("Open a lead or event to pin it.");
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(selected);
});

test("the bar is not shown in print or while the live editor is open", async ({ page, isMobile }) => {
  await page.goto("/#/tasks/all");
  await expect(bar(page)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(host(page)).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(bar(page)).toBeVisible();
  if (isMobile) return;
  await startEditing(page);
  await expect(host(page)).toHaveCount(0);
});

test("the sign-in page has no action bar", async ({ page }) => {
  await page.goto("/#/profile");
  await expect(host(page)).toHaveCount(1);
  await page.getByRole("main").getByRole("button", { name: "Sign Out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Flowbase" })).toBeVisible();
  await expect(host(page)).toHaveCount(0);
});

test("at 1280×800 with the page editor open there is no bar or pin menu", async ({ page, isMobile }) => {
  test.skip(isMobile, "The live editor is checked on desktop.");
  await seedGala();
  await browserDb((db) => db.insert(actionBarPins).values({ userId: signedInUser.id, eventId: gala.id }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${gala.id}`);
  await expect(pinButton(page)).toContainText("Fall gala");
  await startEditing(page);
  await expect(host(page)).toHaveCount(0);
  await expect(pinMenu(page)).toHaveCount(0);
});

test("pinning from an event page shows its short name, and the pin is there after signing in on another browser", async ({ page, browser }) => {
  await seedGala();
  await page.goto(`/#/events/${gala.id}`);
  await expect(pinButton(page)).toHaveAccessibleName("Pin This Lead or Event");
  await pinButton(page).click();
  await expect(pinButton(page)).toContainText("Fall gala");
  await expect(pinButton(page)).toHaveAccessibleName("Pinned: Fall gala");
  await expect.poll(async () => (await pinFor(signedInUser.id))?.eventId).toBe(gala.id);

  const elsewhere = await browser.newContext();
  const second = await elsewhere.newPage();
  await mockBrowserAuth(second);
  await second.goto("/#/tasks/all");
  await expect(pinButton(second)).toContainText("Fall gala");
  await elsewhere.close();
});

test("from an unrelated page the menu's BEO row opens that event's BEO", async ({ page }) => {
  await seedGala({ beo: true });
  await browserDb((db) => db.insert(actionBarPins).values({ userId: signedInUser.id, eventId: gala.id }));
  await page.goto("/#/tasks/all");
  // Open the menu once the page has loaded, not while it draws its first rows.
  await expect(page.getByRole("heading", { name: "Team Tasks" })).toBeVisible();
  await expect(page.locator("#main-content [aria-busy='true'], #main-content .placeholder-body")).toHaveCount(0);
  await pinButton(page).click();
  await expect(pinMenu(page)).toBeVisible();
  await expect(pinMenu(page).locator(".pin-menu__head")).toHaveText("Fall gala");
  await expect(menuRow(page, "beo")).toHaveAttribute("href", `#/events/${gala.id}/beo/${galaBeo}`);
  await menuRow(page, "beo").click();
  await expect(page).toHaveURL(new RegExp(`#/events/${gala.id}/beo/${galaBeo}$`));
  await expect(pinMenu(page)).toHaveCount(0);
  // Esc and an outside press close the menu.
  await pinButton(page).click();
  await expect(pinMenu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pinMenu(page)).toHaveCount(0);
  await pinButton(page).click();
  await page.locator("#main-content").click({ position: { x: 10, y: 10 } });
  await expect(pinMenu(page)).toHaveCount(0);
});

test("pinning a lead that has an event shows no Lead row, on its own page and on its event's", async ({ page }) => {
  await seedGala();
  const leadId = leadIdOf(gala.id);
  await openLeadPage(page, gala.id);
  await pinButton(page).click();
  await expect(pinButton(page)).toContainText("Fall gala");
  await expect.poll(async () => (await pinFor(signedInUser.id))?.leadId).toBe(leadId);
  await pinButton(page).click();
  const onLead = await pinMenu(page).locator("[data-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.row));
  expect(onLead).toEqual(["proposal", "event", "beo", "tasks", "pull_lists", "kitchen_menu"]);
  await expect(pinMenu(page).locator("[aria-current='page']")).toHaveCount(0);
  // No "Pin this page instead" on the pinned record's own pages.
  await expect(pinMenu(page).getByRole("menuitem", { name: "Pin This Page Instead" })).toHaveCount(0);

  await menuRow(page, "event").click();
  await expect(page).toHaveURL(new RegExp(`#/events/${gala.id}$`));
  await pinButton(page).click();
  const onEvent = await pinMenu(page).locator("[data-row]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.row));
  expect(onEvent).toEqual(onLead);
  await expect(menuRow(page, "event")).toHaveAttribute("aria-current", "page");
  await expect(menuRow(page, "event").locator(".status-pill")).toHaveText("Confirmed");

  // Unpin empties the bar's pin.
  await pinMenu(page).getByRole("menuitem", { name: "Unpin" }).click();
  await expect(pinButton(page)).toHaveAccessibleName("Pin This Lead or Event");
  await expect.poll(() => pinFor(signedInUser.id)).toBeNull();
});

test("a pinned lead with a Canceled event has no Lead row; one with no event has it, and it opens the lead", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...gala, status: "canceled" }] });
  const maya = lead({ name: "Maya Ortiz" });
  await seedLeads([maya]);
  const pin = (leadId: string) => browserDb(async (db) => {
    await db.delete(actionBarPins).where(eq(actionBarPins.userId, signedInUser.id));
    await db.insert(actionBarPins).values({ userId: signedInUser.id, leadId });
  });
  await pin(leadIdOf(gala.id));
  await page.goto("/#/tasks/all");
  await expect(pinButton(page)).toHaveAccessibleName(/^Pinned: /);
  await pinButton(page).click();
  await expect(menuRow(page, "event").locator(".status-pill")).toHaveText("Canceled");
  await expect(menuRow(page, "lead")).toHaveCount(0);

  await pin(maya.id);
  await page.reload();
  await expect(pinButton(page)).toHaveAccessibleName(/^Pinned: /);
  await pinButton(page).click();
  await menuRow(page, "lead").click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${maya.id}$`));
});

test("on a phone the buttons are a finger tall and the pin menu is a bottom sheet", async ({ page }) => {
  await seedGala();
  await browserDb((db) => db.insert(actionBarPins).values({ userId: signedInUser.id, eventId: gala.id }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/tasks/all");
  for (const button of await bar(page).locator("[data-bar-button]").all())
    expect(Math.round((await button.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  const box = (await bar(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // The saved pin has loaded before the press opens its menu.
  await expect(pinButton(page)).toHaveAccessibleName(/^Pinned: /);
  await pinButton(page).click();
  await expect(pinMenu(page)).toBeVisible();
  const sheet = (await pinMenu(page).boundingBox())!;
  expect(sheet.x).toBeLessThanOrEqual(1);
  expect(sheet.width).toBeGreaterThanOrEqual(388);
  expect(Math.round(sheet.y + sheet.height)).toBeGreaterThanOrEqual(843);
  for (const row of await pinMenu(page).locator("[data-row]").all())
    expect(Math.round((await row.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
});

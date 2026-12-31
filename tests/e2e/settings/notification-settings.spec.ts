import { test, expect, type Page } from "../auth-fixture";
import { deletedPanel, saveAndExit, startEditing, tool } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openAs, personOf } from "../notes-card";
import { boxOf, builtin, editBlock, namedBlock, putLayout, reloadWithLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// Settings › My notifications: an Email and a Text box per notification, grouped
// by what it is about, each press saved at once.
const KEY = "settings.notifications";
const card = (page: Page) => viewBlock(page, KEY, "email-settings");
const box = (page: Page, name: string) => card(page).getByRole("checkbox", { name, exact: true });
const column = (page: Page, channel: "Email" | "Text") => card(page).getByRole("checkbox", { name: new RegExp(`${channel}$`) });
const ticked = (page: Page, channel: "Email" | "Text") =>
  column(page, channel).evaluateAll((boxes) => boxes.map((each) => (each as HTMLInputElement).checked));
const saved = (page: Page) => page.waitForResponse((response) =>
  response.url().endsWith("/api/notifications/preferences") && response.request().method() === "PUT" && response.ok());
// A press shows on the box a tick later, so it is clicked and then read, not `setChecked`.
const tick = async (page: Page, name: string, on: boolean) => {
  await expect(box(page, name)).toBeChecked({ checked: !on });
  const done = saved(page);
  await box(page, name).click();
  await expect(box(page, name)).toBeChecked({ checked: on });
  await done;
};
const press = async (page: Page, name: string) => {
  const done = saved(page);
  await card(page).getByRole("button", { name, exact: true }).click();
  await done;
};
const headings = (page: Page) => card(page).getByRole("heading", { level: 3 });

test("a box saves as it is ticked and is still so after a reload, with no Save button", async ({ page }) => {
  await page.goto("/#/settings");
  await expect(headings(page)).toHaveText(["Tasks", "My Schedule", "Hours and Pay", "Sales", "Operations", "Messages"]);
  await expect(card(page).getByRole("button", { name: /save/i })).toHaveCount(0);
  for (const on of [true, false]) {
    await tick(page, "Task Assigned Email", on);
    await expect(page.locator(".app-toast")).toContainText("Saved · Task Assigned");
    await page.reload();
    await expect(box(page, "Task Assigned Email")).toBeChecked({ checked: on });
  }
});

test("Unselect All Text clears every Text box and leaves Email alone, also after a reload", async ({ page }) => {
  await page.goto("/#/settings");
  await expect(headings(page).first()).toBeVisible();
  await press(page, "Select All Text");
  await press(page, "Select All Email");
  await tick(page, "Announcement Email", false);
  const email = await ticked(page, "Email");
  expect(email.filter((on) => !on)).toHaveLength(1);
  expect(await ticked(page, "Text")).not.toContain(false);

  await press(page, "Unselect All Text");
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(headings(page).first()).toBeVisible();
    expect(await ticked(page, "Text")).not.toContain(true);
    expect(await ticked(page, "Email")).toEqual(email);
  }
});

test("each role reads only its own sections, and Developer only the Software Engineer", async ({ browser }) => {
  const partTime = await openAs(browser, "part_time_staff");
  await partTime.goto("/#/settings");
  await expect(headings(partTime)).toHaveText(["Tasks", "My Schedule", "Hours and Pay", "Operations", "Messages"]);
  await expect(box(partTime, "Approval Requested Email")).toHaveCount(0);
  await expect(box(partTime, "Order Ready for Pickup Email")).toBeVisible();
  await partTime.context().close();

  const seller = await openAs(browser, "salesperson");
  await seller.goto("/#/settings");
  await expect(box(seller, "Proposal Signed or Declined Email")).toBeVisible();
  await expect(box(seller, "Payment Received Text")).toBeVisible();
  await expect(box(seller, "New Inquiry Received Email")).toHaveCount(0);
  await seller.context().close();

  const manager = await openAs(browser, "sales_manager");
  await manager.goto("/#/settings");
  await expect(box(manager, "New Inquiry Received Email")).toBeVisible();
  await manager.context().close();

  const engineer = await openAs(browser, "software_engineer");
  await engineer.goto("/#/settings");
  await expect(headings(engineer).last()).toHaveText("Developer");
  await expect(box(engineer, "Lead Collector Failure Email")).toBeVisible();
  await expect(box(engineer, "System Health Email")).toBeVisible();
  await engineer.context().close();
});

// The same choices are a card of the person's own profile, arranged there like
// the profile's other cards.
const PROFILE = "staff.detail";
const PREFERENCES = "notification-preferences";
const preferences = (page: Page) => viewBlock(page, PROFILE, PREFERENCES);
const contact = (page: Page) => viewBlock(page, PROFILE, "staff-facts");

for (const [place, address, key, id] of [
  ["Settings", "/#/settings", KEY, "email-settings"],
  ["Profile", "/#/settings?tab=profile", PROFILE, PREFERENCES],
]) test(`the card on ${place} fits at 1280×800 with the editor open`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(address);
  const reading = viewBlock(page, key, id);
  await expect(reading.getByRole("heading", { name: "Tasks" })).toBeVisible();
  await expectNoCrowding(reading);
  await startEditing(page);
  const editing = editBlock(page, key, id);
  await editing.scrollIntoViewIfNeeded();
  await expect(editing.getByRole("heading", { name: "Tasks" })).toBeVisible();
  await expectNoCrowding(editing.locator(".notification-settings__all"));
  for (const section of await editing.locator(".notification-settings section").all()) await expectNoCrowding(section);
});

test("a saved profile gets the card once at its end, and it stays where the editor moves it, on the person's own page only", async ({ page }) => {
  await page.goto("/#/settings?tab=profile");
  await expect(contact(page)).toBeVisible();
  const hidden = ["staff-positions", "staff-availability", "completed-tasks", "staff-notes", "staff-proposal"];
  const arranged = rowsDoc([row([10000], 2000)], [builtin("staff-facts", 0, 0), ...hidden.map((each) => builtin(each, 0, 0, 1, 1, { hidden: true }))]);
  expect((await putLayout(page, PROFILE, arranged)).status).toBe(200);
  await reloadWithLayout(page, PROFILE);
  await expect(page.locator("#main-content").getByRole("heading", { name: "Notifications", exact: true })).toHaveCount(1);
  expect((await boxOf(preferences(page))).y).toBeGreaterThan((await boxOf(contact(page))).y);

  await startEditing(page);
  const moving = namedBlock(page, PROFILE, "Notification Preferences");
  await moving.focus();
  await moving.press("Space");
  await moving.press("ArrowUp");
  await expect(editBlock(page, PROFILE, "staff-facts")).toHaveAttribute("data-drop-target", "ok");
  await moving.press("Enter");
  await expect(editBlock(page, PROFILE, PREFERENCES)).toHaveAttribute("aria-label", /^Notification Preferences, row 1\b/);
  await saveAndExit(page);
  await reloadWithLayout(page, PROFILE);
  expect((await boxOf(preferences(page))).y).toBeLessThan((await boxOf(contact(page))).y);

  await page.goto(`/#/staff/${personOf("staff").id}`);
  await expect(contact(page)).toBeVisible();
  await expect(preferences(page)).toHaveCount(0);
  await expect(page.locator("#main-content").getByRole("heading", { name: "Notifications", exact: true })).toHaveCount(0);
});

test("Notification Settings in the bell opens the card, or the settings on their own once the card is deleted, and the card can be put back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const openFromBell = async () => {
    await page.goto("/#/tasks");
    await page.getByRole("button", { name: /^Notifications/ }).first().click();
    const list = page.getByRole("dialog", { name: "Notifications" });
    await expectNoCrowding(list.locator(".notification-actions"));
    await list.getByRole("link", { name: "Notification Settings" }).click();
    await expect(page).toHaveURL(/#\/settings\?tab=profile&card=notifications$/);
  };
  const title = (scope: ReturnType<typeof preferences>) => scope.getByRole("heading", { name: "Notifications", exact: true });
  const alone = page.locator("[data-notifications-alone]");
  await openFromBell();
  await expect(title(preferences(page))).toBeInViewport();
  await expect(alone).toHaveCount(0);

  await startEditing(page);
  await (await tool(page, "Notification Preferences", "Delete Notification Preferences")).click();
  await page.getByRole("dialog", { name: "Delete Notification Preferences?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
  await saveAndExit(page);
  await openFromBell();
  await expect(title(alone)).toBeInViewport();
  await expect(preferences(page)).toHaveCount(0);
  await expectNoCrowding(alone);
  const choice = alone.getByRole("checkbox", { name: "Task Assigned Email", exact: true });
  const on = await choice.isChecked();
  const done = saved(page);
  await choice.click();
  await expect(choice).toBeChecked({ checked: !on });
  await done;

  await startEditing(page);
  await expect(alone).toHaveCount(0);
  await (await deletedPanel(page)).getByRole("button", { name: /^Restore Notification Preferences/ }).click();
  await saveAndExit(page);
  await expect(title(preferences(page))).toBeVisible();
  await expect(alone).toHaveCount(0);
});

test("the card fits a phone, one column of sections and no sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/settings");
  await expect(headings(page).first()).toBeVisible();
  await expectNoCrowding(card(page));
  const lefts = await card(page).locator(".notification-settings section").evaluateAll((sections) => sections.map((section) => Math.round(section.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await tick(page, "Task Overdue Text", !(await box(page, "Task Overdue Text").isChecked()));
});

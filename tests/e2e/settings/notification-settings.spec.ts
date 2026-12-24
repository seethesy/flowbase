import { test, expect, type Page } from "../auth-fixture";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { editBlock, viewBlock } from "./page-grid-helpers";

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
  await expect(headings(page)).toHaveText(["Tasks", "My Schedule", "Sales", "Operations", "Messages"]);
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
  await expect(headings(partTime)).toHaveText(["Tasks", "My Schedule", "Operations", "Messages"]);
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

test("the card fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings");
  await expect(headings(page).first()).toBeVisible();
  await expectNoCrowding(card(page));
  await startEditing(page);
  const editing = editBlock(page, KEY, "email-settings");
  await editing.scrollIntoViewIfNeeded();
  await expect(editing.getByRole("heading", { name: "Tasks" })).toBeVisible();
  await expectNoCrowding(editing.locator(".notification-settings__all"));
  for (const section of await editing.locator(".notification-settings section").all()) await expectNoCrowding(section);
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

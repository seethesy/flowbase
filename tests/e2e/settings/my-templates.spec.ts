import { test, expect, mockBrowserAuth, databaseTest } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editBlock, editGrid, viewBlock } from "./page-grid-helpers";

// Settings › My Templates: a person's proposal and email templates side by
// side, one under the other on a phone, each with the company's under it.
const pageKey = "settings.my-templates";
const address = "/#/settings?tab=templates";

test("the two cards sit side by side and fit at 1280×800, with the editor open too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(address);
  const [proposals, emails] = ["my-proposal-templates", "my-email-templates"].map((id) => viewBlock(page, pageKey, id));
  await expect(proposals.getByRole("button", { name: "Make My Copy of Base default proposal" })).toBeVisible();
  await expect(emails.getByRole("button", { name: "Make My Copy of Proposal sent" })).toBeVisible();
  const [left, right] = [(await proposals.boundingBox())!, (await emails.boundingBox())!];
  expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  await startEditing(page);
  await expect(editGrid(page, pageKey)).toBeVisible();
  await expectNoCrowding(page.locator(".fixed-page-header"));
  await expectNoCrowding(page.getByRole("tablist", { name: "Your Settings" }));
  for (const id of ["my-proposal-templates", "my-email-templates"]) await expectNoCrowding(editBlock(page, pageKey, id));
  await cancelEditing(page);
});

test("a personal template's builder fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(address);
  await page.getByRole("button", { name: "Make My Copy of Base default proposal" }).click();
  await expect(page.getByRole("textbox", { name: "Template name" })).toBeVisible();
  await startEditing(page);
  await expect(editGrid(page, "settings.my-template")).toBeVisible();
  await expectNoCrowding(editBlock(page, "settings.my-template", "my-template-builder").locator(".template-builder-head"));
  await cancelEditing(page);
});

test("on a phone the cards stack and nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(address);
  const [proposals, emails] = ["my-proposal-templates", "my-email-templates"].map((id) => viewBlock(page, pageKey, id));
  await expect(emails.getByRole("button", { name: "Make My Copy of Proposal sent" })).toBeVisible();
  const [top, bottom] = [(await proposals.boundingBox())!, (await emails.boundingBox())!];
  expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height);
  expect(Math.abs(top.x - bottom.x)).toBeLessThanOrEqual(1);
  for (const card of [proposals, emails]) await expectNoCrowding(card);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

databaseTest("a role that can't write proposals has only My Email Templates", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "marketing")!.id });
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "My Email Templates" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "My Proposal Templates" })).toHaveCount(0);
});

databaseTest("someone who keeps no templates has no My Templates tab", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "kitchen_staff")!.id });
  await page.goto(address);
  await expect(page.getByRole("tablist", { name: "Your Settings" }).getByRole("tab")).toHaveText(["Settings", "Profile"]);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});

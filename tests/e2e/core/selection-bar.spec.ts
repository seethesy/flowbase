import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { seedLeads } from "../database";
import { lead } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// The selection bar on a table (Sales › Leads). The same bar on tiles, and at
// phone width, is in tests/e2e/home/content-library.spec.ts.
const bar = (page: Page) => page.getByRole("toolbar", { name: "Selected rows" });
// The leads' own rows: the grey ones shown while they load are as many.
const rows = (page: Page) => page.locator(".lead-pipeline-table tbody tr.lead-row");
const selectedRows = (page: Page) => page.locator(".lead-pipeline-table tbody tr[aria-selected='true']");
// Ctrl/Cmd+click on the Created cell selects a row.
const ctrlSelect = async (page: Page, count: number) => {
  for (let index = 0; index < count; index += 1)
    await rows(page).nth(index).getByRole("cell").nth(2).click({ modifiers: ["ControlOrMeta"] });
};
// The bar slides in: its place is measured once it has stopped.
const settled = (page: Page) => expect.poll(() => bar(page).evaluate((element) => element.getAnimations().length)).toBe(0);
const top = async (page: Page) => (await page.locator(".table-card").first().boundingBox())!.y;

test.beforeEach(async ({ page }) => {
  await seedLeads(Array.from({ length: 30 }, (_, index) => lead({ name: `Inquiry ${index + 1}` })));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  // The first page: 25 rows, unless a person picks another size.
  await expect(rows(page)).toHaveCount(25);
});

test("selecting rows floats the bar over the page without moving the table, and Clear Selection removes it", async ({ page }) => {
  const before = await top(page);
  await ctrlSelect(page, 2);
  await expect(bar(page)).toContainText("2 Selected");
  expect(await top(page)).toBe(before);
  // Centred over the page area, beside the sidebar.
  await settled(page);
  const box = (await bar(page).boundingBox())!;
  const area = (await page.locator("main").first().boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - (area.x + area.width / 2))).toBeLessThanOrEqual(1);
  await expect(bar(page).getByRole("button", { name: "Delete" })).toBeVisible();

  // It stays in view, at the same place, while the page scrolls.
  await rows(page).last().scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  await expect(bar(page)).toBeInViewport({ ratio: 1 });
  expect((await bar(page).boundingBox())!.y).toBe(box.y);
  await page.evaluate(() => window.scrollTo(0, 0));

  await bar(page).getByRole("button", { name: "Clear Selection" }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(selectedRows(page)).toHaveCount(0);
  expect(await top(page)).toBe(before);
});

test("the bar's controls have room at 1280×800 with the editor open", async ({ page }) => {
  await startEditing(page);
  await ctrlSelect(page, 3);
  await expect(bar(page)).toContainText("3 Selected");
  await expectNoCrowding(bar(page));
  // Clear of the editor's own bar.
  await settled(page);
  const editor = (await page.getByRole("toolbar", { name: "Page editor" }).boundingBox())!;
  expect((await bar(page).boundingBox())!.y).toBeGreaterThanOrEqual(editor.y + editor.height);
  await cancelEditing(page);
});

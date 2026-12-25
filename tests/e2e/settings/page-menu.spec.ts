import { test, expect, type Page } from "../auth-fixture";
import { caughtUp } from "../settled";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { builtin, editBlock, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { cancelEditing, editorBar, saveAndExit, startEditing } from "../live-edit";

// On the real Worker and database: no sidebar while editing, the
// canvas doesn't navigate, and the top bar's Page menu opens another page with
// the session's changes kept; one Save covers every page.

const pageMenu = (page: Page) => page.getByRole("dialog", { name: "Page Menu" });
async function openPage(page: Page, name: string, search?: string) {
  await editorBar(page).getByRole("button", { name: /^Page: / }).click();
  if (search) await pageMenu(page).getByRole("searchbox", { name: "Search pages" }).fill(search);
  await pageMenu(page).getByRole("menuitemradio", { name, exact: true }).click();
  await expect(pageMenu(page)).toHaveCount(0);
}
// Inventory and Kitchen › Photos: Photo filters and Photo gallery.
const filtersRight = rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]);
async function moveFilters(page: Page, key: string) {
  // The page's saved layout (Photo gallery beside the filters) is in the editor.
  await expect(editBlock(page, key, "gallery")).toHaveAttribute("aria-label", /row 1, column 2/);
  await namedBlock(page, key, "Photo Filters").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(editBlock(page, key, "filters")).toHaveAttribute("aria-label", /row 1, column 2/);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("the sidebar is gone while editing and the canvas's tabs don't navigate", async ({ page }) => {
  await page.goto("/#/sales/overview");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await startEditing(page);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Sales Pages" }).getByRole("link", { name: "Proposals" }).click();
  await caughtUp(page);
  await expect(page).toHaveURL(/#\/sales\/overview$/);
  await expect(editorBar(page)).toBeVisible();
  await cancelEditing(page);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("the Page menu opens Sales › Pricing in the editor with the current page checked; Back stays in the editor", async ({ page }) => {
  await page.goto("/#/sales/overview");
  await startEditing(page);
  await editorBar(page).getByRole("button", { name: /^Page: / }).click();
  await expect(pageMenu(page).getByRole("menuitemradio", { name: "Sales › Overview", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await openPage(page, "Sales › Pricing", "pric");
  await expect(page).toHaveURL(/#\/sales\/pricing$/);
  await expect(editorBar(page)).toBeVisible();
  await editorBar(page).getByRole("button", { name: /^Page: / }).click();
  await expect(pageMenu(page).getByRole("menuitemradio", { name: "Sales › Pricing", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.goBack();
  await expect(page).toHaveURL(/#\/sales\/overview$/);
  await expect(editorBar(page)).toBeVisible();
  await cancelEditing(page);
});

test("changes on two pages show as 2 pages changed and one Save keeps both", async ({ page }) => {
  await page.goto("/#/inventory/photos");
  expect((await putLayout(page, "inventory.photos", filtersRight)).status).toBe(200);
  expect((await putLayout(page, "kitchen.photos", filtersRight)).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, "inventory.photos", "gallery")).toBeVisible();
  await startEditing(page);
  await moveFilters(page, "inventory.photos");
  await openPage(page, "Kitchen › Photos");
  await expect(page).toHaveURL(/#\/kitchen\/photos$/);
  await moveFilters(page, "kitchen.photos");
  await expect(editorBar(page).getByText("2 pages changed")).toBeVisible();
  await saveAndExit(page);
  for (const [path, key] of [["/#/inventory/photos", "inventory.photos"], ["/#/kitchen/photos", "kitchen.photos"]]) {
    await page.goto(path);
    await startEditing(page);
    await expect(editBlock(page, key, "filters")).toHaveAttribute("aria-label", /row 1, column 2/);
    await cancelEditing(page);
  }
});

test("Records › Event opens the last event viewed", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await page.goto("/#/sales/overview");
  await startEditing(page);
  await openPage(page, "Records › Event", "event");
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await expect(editorBar(page)).toBeVisible();
  await cancelEditing(page);
});

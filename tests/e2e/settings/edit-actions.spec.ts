import type { Locator } from "@playwright/test";
import { boxOf } from "../box";
import { test, expect, type Page } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { addCard, editorBar, inspector, select, startEditing } from "../live-edit";
import { builtin, editBlock, editGrid, namedBlock, putLayout, reloadWithLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// On the real Worker and database: the Quick Actions button floating over the
// page in edit mode, at 1280 × 800 and in a window narrowed to 390 px.

const KEY = "inventory.photos";

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/photos");
  const doc = rowsDoc([row([5000, 5000], 1500), row([5000, 5000], 1500), row([5000, 5000], 1500)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]);
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await reloadWithLayout(page, KEY);
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
  await startEditing(page);
}
const opener = (page: Page) => page.getByRole("button", { name: "Quick Actions", exact: true });
const bar = (page: Page) => page.getByRole("toolbar", { name: "Quick Actions", exact: true });
const button = (within: Locator, name: string) => within.getByRole("button", { name, exact: true });
async function openMenu(page: Page, name: "Grid" | "Add Content" | "Styling") {
  if (await opener(page).isVisible()) await opener(page).click();
  await button(bar(page), name).click();
  const menu = page.getByRole("toolbar", { name, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}
const cell = (page: Page, y: number, x: number) => editGrid(page, KEY).getByRole("button", { name: `Empty cell, row ${y}, column ${x}`, exact: true });
// Beside the "+" in its middle.
const pickCell = (page: Page, y: number, x: number, modifiers: "Shift"[] = []) => cell(page, y, x).click({ position: { x: 12, y: 40 }, modifiers });
const cellsOf = (grid: Locator) => grid.locator("> .grid-row > [data-empty-cell]");
const label = (of: Locator) => of.locator(".action-bar__label");

test("the button sits at the bottom centre of the page and opens to named icons that never cover the last row", async ({ page }) => {
  await seed(page);
  const area = (await page.locator("main#main-content").boundingBox())!;
  const closed = (await opener(page).boundingBox())!;
  expect(Math.abs(closed.x + closed.width / 2 - (area.x + area.width / 2))).toBeLessThanOrEqual(2);
  expect(800 - (closed.y + closed.height)).toBeLessThanOrEqual(24);

  await opener(page).click();
  await page.mouse.move(700, 300);
  const names = ["Grid", "Add Content", "Styling", "Delete Selected", "Close"];
  await expect(bar(page).getByRole("button")).toHaveCount(names.length);
  for (const name of names) {
    const each = button(bar(page), name);
    await expect(label(each)).toBeHidden();
    await each.hover();
    await expect(label(each)).toBeVisible();
    await expect(label(each)).toContainText(name);
  }
  // The keyboard shows the names too.
  await page.mouse.move(700, 300);
  await button(bar(page), "Close").focus();
  await page.keyboard.press("Home");
  await expect(button(bar(page), "Grid")).toBeFocused();
  await expect(label(button(bar(page), "Grid"))).toBeVisible();
  await page.keyboard.press("Enter");
  const grid = page.getByRole("toolbar", { name: "Grid", exact: true });
  await expect(button(grid, "Add Row Above")).toBeFocused();
  await expect(label(button(grid, "Add Row Above"))).toBeVisible();
  await expectNoCrowding(bar(page));
  await expectNoCrowding(grid);

  // Scrolled to its end, the page's last row is above both bars.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const top = (await grid.boundingBox())!.y;
  await expect.poll(async () => {
    const last = await boxOf(editGrid(page, KEY).locator("> .grid-row").last());
    return last.y + last.height;
  }).toBeLessThanOrEqual(top);

  await button(bar(page), "Close").click();
  await expect(bar(page)).toHaveCount(0);
  await expect(opener(page)).toBeVisible();

  // The shortcut opens it too, and closes it with the bar above it.
  await page.keyboard.press("Control+j");
  await expect(button(bar(page), "Grid")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(grid).toBeVisible();
  await page.keyboard.press("Control+j");
  await expect(grid).toHaveCount(0);
  await expect(opener(page)).toBeVisible();
});

test("with an organizer selected, Add Column Right adds a column to its own grid", async ({ page }) => {
  await seed(page);
  await addCard(page, "Card");
  const card = editGrid(page, KEY).locator('[data-block-id^="card"]').first();
  await expect(card).toHaveAttribute("data-selected", "true");
  const inner = card.locator('[role="group"][data-grid-key^="card:"]').first();
  const [own, pages] = [await cellsOf(inner).count(), await cellsOf(editGrid(page, KEY)).count()];
  await button(await openMenu(page, "Grid"), "Add Column Right").click();
  await expect(cellsOf(inner)).toHaveCount(own + 1);
  await expect(cellsOf(editGrid(page, KEY))).toHaveCount(pages);
  // One undo step, as from the row's bar.
  await editorBar(page).getByRole("button", { name: /^Undo/ }).click();
  await expect(cellsOf(inner)).toHaveCount(own);
});

test("Merge Cells joins two selected cells; with one it is dimmed and says why", async ({ page }) => {
  await seed(page);
  await pickCell(page, 3, 1);
  const merge = button(await openMenu(page, "Grid"), "Merge Cells");
  await expect(merge).toHaveAttribute("aria-disabled", "true");
  await merge.hover();
  await expect(label(merge)).toContainText("Select two or more cells first.");
  await expect(label(merge)).toBeVisible();

  await pickCell(page, 3, 2, ["Shift"]);
  await expect(merge).not.toHaveAttribute("aria-disabled", "true");
  await merge.click();
  await expect(editGrid(page, KEY).getByRole("button", { name: /^Empty merged area, row 3/ })).toBeVisible();
});

test("Add Content puts a piece in the selected cell", async ({ page }) => {
  await seed(page);
  await pickCell(page, 3, 2);
  await button(await openMenu(page, "Add Content"), "Heading").click();
  const added = editGrid(page, KEY).locator('[data-block-id^="card"]');
  await expect(added).toHaveCount(1);
  await expect(added).toHaveAttribute("aria-label", /, row 3, column 2/);
});

test("Styling opens the selected card's own controls", async ({ page }) => {
  await seed(page);
  await select(page, namedBlock(page, KEY, "Photo Filters"), "Photo Filters");
  const menu = await openMenu(page, "Styling");
  await button(menu, "Background").click();
  await expect(inspector(page).getByRole("button", { name: "Pick Background Color" })).toBeFocused();
  await button(menu, "Spacing").click();
  await expect(inspector(page).getByRole("tab", { name: "Layout", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(inspector(page).getByRole("button", { name: "Compact", exact: true })).toBeFocused();
  await expect(button(menu, "Alignment")).toHaveAttribute("aria-disabled", "true");
});

test("Delete Selected removes the selected card once confirmed, and Undo brings it back", async ({ page }) => {
  await seed(page);
  await opener(page).click();
  await expect(button(bar(page), "Delete Selected")).toHaveAttribute("aria-disabled", "true");
  await select(page, namedBlock(page, KEY, "Photo Filters"), "Photo Filters");
  await button(bar(page), "Delete Selected").click();
  const dialog = page.getByRole("dialog", { name: "Delete Photo Filters?" });
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(editBlock(page, KEY, "filters")).toHaveCount(0);
  await editorBar(page).getByRole("button", { name: /^Undo/ }).click();
  await expect(editBlock(page, KEY, "filters")).toBeVisible();
});

test("in a window narrowed to 390px the open button fits the width", async ({ page }) => {
  await seed(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["Grid", "Add Content", "Styling"] as const) {
    const menu = await openMenu(page, name);
    for (const each of [menu, bar(page)]) {
      const box = (await each.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      await expectNoCrowding(each);
    }
  }
});

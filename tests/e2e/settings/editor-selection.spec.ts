import { test, expect, type Page } from "../auth-fixture";
import { motionEnded } from "../settled";
import type { Locator } from "@playwright/test";
import { browserDb } from "../database";
import { vendors } from "../../../worker/db/schema";
import { expectNoCrowding } from "../no-crowding";
import { builtin, editBlock, editGrid, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { inspector, startEditing } from "../live-edit";

// On the real Worker and database, at 1280×800 with the editor open:
// The first click selects the organizer, a second the element inside
// it (a record page's field card's boxes take the first click); a click on empty space or Esc clears the selection; Enter, Tab and Esc
// step in and out from the keyboard.
// The row bar sits flush on the row's top edge and shares its hover
// area, and the bar's text is 13 px (size labels 11 px). The mini
// toolbar sits above the element's top-left corner, raised over the bar where
// they would meet.

const KEY = "vendors.detail";
const vendorId = "f0000000-0000-4000-8000-0000000000e5";
// The vendor page's own layout: Ordering facts, a Fields organizer of field boxes.
const details = (page: Page) => editBlock(page, KEY, "vendor-facts");
const fields = (page: Page) => details(page).locator(".layout-card-box-frame");
const selectedName = (page: Page) => inspector(page).locator(".editor-inspector-title");
const isSelected = (locator: Locator) => expect(locator).toHaveAttribute("data-selected", "true");
const notSelected = (locator: Locator) => expect(locator).not.toHaveAttribute("data-selected", "true");
// Clicks a field near its lower right, clear of a mini toolbar in an organizer's top-left corner.
async function clickField(page: Page, index: number) {
  const field = fields(page).nth(index);
  await field.scrollIntoViewIfNeeded();
  const box = (await field.boundingBox())!;
  await page.mouse.click(box.x + box.width - 12, box.y + box.height - 8);
}

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await browserDb((db) => db.insert(vendors).values({ id: vendorId, name: "Imperio", type: "food_distributor" }));
  await page.goto(`/#/vendors/${vendorId}`);
  await expect(page.getByRole("heading", { name: "Ordering Facts", exact: true })).toBeVisible();
  await startEditing(page);
  await details(page).scrollIntoViewIfNeeded();
  await expect(fields(page).nth(2)).toBeVisible();
}

// On the Bar page: Filters and List side by side in row 1, an empty row 2.
const BAR = "inventory.bar";
const rowBar = (page: Page, y: number) => editGrid(page, BAR).getByRole("toolbar", { name: `Row ${y} Actions` });
async function seedBar(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/bar");
  expect((await putLayout(page, BAR, rowsDoc([row([5000, 5000], 3000), row([10000], 1500)], [builtin("filters", 0, 0), builtin("list", 1, 0)]))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, BAR, "list")).toBeVisible();
  await startEditing(page);
}

// For a record page's field card, one click on
// a field selects the field (an organizer's elements still take two clicks,
// tests/settings/editor-selection-step.test.tsx).
test("one click on a field of Ordering facts selects the field; then another field in one click", async ({ page }) => {
  await seed(page);
  await clickField(page, 1);
  await isSelected(fields(page).nth(1));
  await notSelected(details(page));
  await clickField(page, 2);
  await isSelected(fields(page).nth(2));
  await notSelected(fields(page).nth(1));
  // The selected field's mini toolbar fits inside it without crowding.
  const tools = fields(page).nth(2).getByRole("toolbar", { name: /Tools$/ });
  await expect(tools).toBeVisible();
  await expectNoCrowding(tools);
});

test("a click on empty space between rows, or Esc, clears the selection and closes the mini toolbar and row actions", async ({ page }) => {
  await seedBar(page);
  const list = editBlock(page, BAR, "list");
  await list.click({ position: { x: 30, y: 60 } });
  await isSelected(list);
  await expect(page.getByRole("toolbar", { name: /Tools$/ })).toHaveCount(1);
  await expect(rowBar(page, 1)).toBeVisible();
  // Between row 1 and row 2 (on row 1's lower edge, not dragged), near the left
  // (clear of the column % labels).
  // The edge on screen before it is measured and clicked.
  await editGrid(page, BAR).locator(".grid-row").nth(1).scrollIntoViewIfNeeded();
  const [first, second] = await editGrid(page, BAR).locator(".grid-row").evaluateAll((rows) => rows.slice(0, 2).map((element) => element.getBoundingClientRect().toJSON() as DOMRect));
  await page.mouse.click(first.x + 16, (first.y + first.height + second.y) / 2);
  await expect(page.locator(".page-zoom [data-selected='true']")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: /Tools$/ })).toHaveCount(0);
  await expect(editGrid(page, BAR).locator(".layout-line-guides.is-active")).toHaveCount(0);
  await expect(editGrid(page, BAR).locator(".layout-row-actions:visible")).toHaveCount(0);
  await expect(selectedName(page)).toHaveText("Nothing selected");
  // Esc does the same.
  await list.click({ position: { x: 30, y: 60 } });
  await isSelected(list);
  await page.mouse.move(5, 790);
  await page.keyboard.press("Escape");
  await expect(page.locator(".page-zoom [data-selected='true']")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: /Tools$/ })).toHaveCount(0);
  await expect(editGrid(page, BAR).locator(".layout-row-actions:visible")).toHaveCount(0);
});

test("double-clicking a heading inside an unselected organizer still opens word editing", async ({ page }) => {
  await seed(page);
  await notSelected(details(page));
  await details(page).getByRole("heading", { name: "Ordering Facts" }).dblclick();
  await expect(page.getByRole("dialog", { name: "Edit Text" })).toBeVisible();
});

test("Enter steps into the selected organizer, Tab moves to the next element, Esc steps out, a second Esc clears", async ({ page }) => {
  await seed(page);
  await details(page).focus();
  await isSelected(details(page));
  await page.keyboard.press("Enter");
  const selected = details(page).locator("[data-selected='true']");
  await expect(selected).toHaveCount(1);
  const first = await selected.evaluate((element) => element.getAttribute("aria-label"));
  await notSelected(details(page));
  await page.keyboard.press("Tab");
  await expect(selected).toHaveCount(1);
  expect(await selected.evaluate((element) => element.getAttribute("aria-label"))).not.toBe(first);
  await page.keyboard.press("Shift+Tab");
  expect(await selected.evaluate((element) => element.getAttribute("aria-label"))).toBe(first);
  await page.keyboard.press("Escape");
  await isSelected(details(page));
  await page.keyboard.press("Escape");
  await expect(page.locator(".page-zoom [data-selected='true']")).toHaveCount(0);
});

test("with an element selected in the top row, the row's quick actions are fully visible and clickable", async ({ page }) => {
  await seedBar(page);
  const list = editBlock(page, BAR, "list");
  await list.click({ position: { x: 30, y: 60 } });
  await isSelected(list);
  const tools = list.getByRole("toolbar", { name: /Tools$/ });
  const bar = rowBar(page, 1);
  await expect(tools).toBeVisible();
  await expect(bar).toBeVisible();
  const [t, b, l] = [(await tools.boundingBox())!, (await bar.boundingBox())!, (await list.boundingBox())!];
  // The toolbar is above List's top-left corner (inside its top-right
  // corner only with no room above), never on the bar or List's words.
  const above = (await tools.getAttribute("data-place")) === "above";
  const placed = above ? t.y + t.height <= l.y + 1 && Math.abs(t.x - l.x) <= 2 : t.y >= l.y - 1;
  expect(placed, JSON.stringify({ above, toolbar: t, list: l })).toBe(true);
  const apart = t.x + t.width <= b.x + 1 || b.x + b.width <= t.x + 1 || t.y + t.height <= b.y + 1 || b.y + b.height <= t.y + 1;
  expect(apart).toBe(true);
  // Every quick action takes the click at its centre (Merge Down is off
  // while the cell below is taken).
  for (const button of await bar.locator("button:not([aria-disabled='true'])").all()) await button.click({ trial: true });
  await expectNoCrowding(bar);
  await motionEnded(tools);
  await expect(async () => { await expectNoCrowding(tools); }).toPass({ timeout: 5_000 });
  await bar.getByRole("button", { name: "Add Row" }).hover();
  await bar.getByRole("menuitem", { name: "Below" }).click();
  await expect(editGrid(page, BAR).locator(".grid-row[data-row='2']")).toBeAttached();
});

test("moving the pointer from the middle of a row straight up to its bar keeps the bar open, and its buttons work", async ({ page }) => {
  await seedBar(page);
  const rowElement = editGrid(page, BAR).locator(".grid-row[data-row='0']");
  const area = (await rowElement.boundingBox())!;
  // Nothing selected: only the pointer opens the bar.
  await page.mouse.move(area.x + area.width - 60, area.y + area.height / 2);
  const bar = rowBar(page, 1);
  await expect(bar).toBeVisible();
  const target = (await bar.getByRole("button", { name: "Duplicate Row" }).boundingBox())!;
  const x = target.x + target.width / 2;
  const from = area.y + area.height / 2;
  const to = target.y + target.height / 2;
  await page.mouse.move(x, from);
  for (let step = 1; step <= 12; step += 1) {
    await page.mouse.move(x, from + ((to - from) * step) / 12);
    await expect(bar).toBeVisible();
  }
  // Flush: no gap between the bar and the row.
  const shown = (await bar.boundingBox())!;
  expect(Math.abs(shown.y + shown.height - area.y)).toBeLessThanOrEqual(1);
  await page.mouse.down();
  await page.mouse.up();
  await expect(editGrid(page, BAR).locator(".grid-row[data-row='2']")).toBeAttached();
});

test("the row bar's text is 13 px and its size labels 11 px", async ({ page }) => {
  await seedBar(page);
  const rowElement = editGrid(page, BAR).locator(".grid-row[data-row='0']");
  await rowElement.hover({ position: { x: 300, y: 60 } });
  const bar = rowBar(page, 1);
  await expect(bar).toBeVisible();
  const size = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).fontSize);
  expect(await size(bar.getByRole("button").first())).toBe("13px");
  expect(await size(editGrid(page, BAR).locator(".layout-row-label button").first())).toBe("11px");
  expect(await size(editGrid(page, BAR).locator(".layout-col-label button").first())).toBe("11px");
});

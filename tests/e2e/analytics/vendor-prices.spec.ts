import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../auth-fixture";
import { browserDb, seedInventory } from "../database";
import { choose } from "../dropdown";
import { consumable } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { block, editRecord, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";

// Vendor Price History on Analytics › Operations, on invented vendors, items and
// prices.
const prosecco = consumable("Synthetic prosecco", {
  subtype: "bar", category: "Wine", bar: { brand: "", subcategory: "White", container: "bottle", housePick: false },
  details: { purchaseUnit: "case", packCount: 12, unitCostCents: 2400 },
});
const syrup = consumable("Synthetic syrup", { subtype: "bar", category: "Mixers & Juices", details: { purchaseUnit: "each", unitCostCents: 500 } });

async function seedPrices() {
  await seedInventory({ items: [prosecco, syrup] });
  await browserDb(async (db) => {
    const [harbor, summit] = await db.insert(s.vendors).values([
      { name: "Synthetic Harbor Wine", type: "beverage_distributor" as const }, { name: "Synthetic Summit Beverage", type: "beverage_distributor" as const },
    ]).returning();
    const caseOf = (packCount: number) => ({ purchaseUnit: "case", packCount });
    const at = (day: string) => new Date(`${day}T16:00:00Z`);
    await db.insert(s.inventoryCostHistory).values([
      { itemId: syrup.id, unitCostCents: 500, source: "manual" as const, createdAt: at("2026-01-05") },
      // From before suppliers and packs were recorded.
      { itemId: prosecco.id, unitCostCents: 2160, source: "manual" as const, createdAt: at("2026-02-02") },
      { itemId: prosecco.id, unitCostCents: 3000, source: "receiving" as const, createdAt: at("2026-03-03"), vendorId: summit.id, vendorName: summit.name, ...caseOf(15) },
      { itemId: prosecco.id, unitCostCents: 2280, source: "manual" as const, createdAt: at("2026-03-10"), ...caseOf(12) },
      { itemId: prosecco.id, unitCostCents: 2400, source: "receiving" as const, createdAt: at("2026-04-07"), vendorId: harbor.id, vendorName: harbor.name, ...caseOf(12) },
    ]);
    const [bellini] = await db.insert(s.recipes).values({ name: "Synthetic bellini", category: "Drinks", yieldServings: 8 }).returning();
    await db.insert(s.recipeLines).values({ recipeId: bellini.id, itemId: prosecco.id, quantity: 4, unit: "each", sortOrder: 0 });
  });
}

const card = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Vendor Price History", exact: true }) });
const prices = (page: Page) => card(page).getByRole("table", { name: "Vendor Price History" }).locator("tbody tr");
const points = (page: Page, kind: "solid" | "hollow") => card(page).locator(`circle[data-point="${kind}"]`);
const show = (within: Locator, name: string) => within.getByRole("radio", { name, exact: true }).click();
async function openCard(page: Page) {
  await page.goto("/#/analytics/operations");
  await expect(card(page).getByRole("combobox", { name: "Item" })).toHaveText("Synthetic prosecco");
  await expect(card(page).locator("svg.recharts-surface")).toBeVisible();
}

test("Received hides the manual edits, on the chart and in the table", async ({ page }) => {
  await seedPrices();
  await openCard(page);
  await expect(card(page).locator(".report-summary")).toHaveText("Synthetic prosecco is $2.00 per bottle from Synthetic Harbor Wine, up $0.10 (5.3%) on the price before it.");
  await expect(points(page, "solid")).toHaveCount(2);
  await expect(points(page, "hollow")).toHaveCount(1);
  await show(card(page), "Received");
  await expect(points(page, "hollow")).toHaveCount(0);
  await expect(points(page, "solid")).toHaveCount(2);
  await show(card(page), "Table");
  await expect(prices(page)).toHaveCount(2);
  await expect(prices(page).filter({ hasText: "Edited by Hand" })).toHaveCount(0);
  await show(card(page), "All Prices");
  await expect(prices(page)).toHaveCount(4);
  await expect(prices(page).filter({ hasText: "Edited by Hand" })).toHaveCount(2);
  await expect(prices(page).last()).toContainText("Unknown vendor");
  await expect(prices(page).last()).toContainText("Unit not comparable");
});

test("the prices before a change stay in the table after it, and another item can be picked", async ({ page }) => {
  await seedPrices();
  await page.goto(`/#/inventory/${prosecco.id}`);
  await editRecord(page, "inventory.detail");
  await block(page, "purchasing").getByLabel(/^Unit cost/).fill("30");
  await saveRecord(page, "inventory.detail");
  await openCard(page);
  await show(card(page), "Table");
  await expect(prices(page)).toHaveCount(5);
  await expect(prices(page).first()).toContainText("$30.00");
  for (const [index, words] of [[1, "$24.00"], [2, "$22.80"], [3, "$30.00"], [4, "$21.60"]] as const) await expect(prices(page).nth(index)).toContainText(words);
  await expect(prices(page).nth(1)).toContainText("Synthetic Harbor Wine");
  await expect(prices(page).nth(3)).toContainText("Synthetic Summit Beverage");

  await choose(card(page).getByRole("combobox", { name: "Item" }), { label: "Synthetic syrup" });
  await expect(card(page).locator(".report-summary")).toHaveText("Synthetic syrup is $5.00 each from an unknown vendor, its only price so far.");
  await expect(prices(page)).toHaveCount(1);
});

test("the card doesn't crowd at 1280×800, with the page editor open too, and fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPrices();
  await openCard(page);
  await expect(card(page).getByRole("link", { name: "Synthetic bellini" })).toBeVisible();
  const check = async () => {
    for (const view of ["Table", "Chart"]) {
      await show(card(page), view);
      await expectNoCrowding(card(page));
    }
  };
  await check();
  await startEditing(page);
  await expect(card(page).getByText("Synthetic bellini")).toBeVisible();
  await expectNoCrowding(card(page));
  await cancelEditing(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await show(card(page), "Table");
  // Each price is a block of its own there, with nothing to scroll to.
  expect(await card(page).locator(".vendor-prices__table").evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true);
});

import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { consumable } from "../fixtures";
import { browserDb, seedInventory } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Company Settings › History, against the real Worker and database.

test("Clear History deletes every deleted record it can and names the one that stays", async ({ page }) => {
  const pole = consumable("Synthetic pole", { unit: "each" });
  await seedInventory({ items: [pole, consumable("Synthetic flour", { unit: "lb" }), consumable("Synthetic sugar", { unit: "lb" })] });
  await browserDb(async (db) => {
    // The pole is part of a drink package, so it stays.
    await db.insert(s.drinkPackages).values({ name: "Synthetic package", lines: [{ id: crypto.randomUUID(), itemId: pole.id }] as never });
    const items = await db.select().from(s.allInventoryItems);
    for (const table of [s.masterInventoryItems, s.barInventoryItems, s.kitchenIngredients])
      await db.update(table).set({ archivedAt: new Date() });
    await db.insert(s.deletions).values(items.map((item) => ({ entityType: "inventory_item" as const, entityId: item.id, name: item.name })));
  });

  await page.goto("/#/company-settings/history");
  const card = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Deleted Records" }) });
  await expect(card.getByRole("row", { name: /Synthetic/ })).toHaveCount(3);
  await card.getByRole("button", { name: "Clear History" }).click();
  await page.getByRole("dialog", { name: "Permanently delete 3 records?" }).getByRole("button", { name: "Clear History" }).click();
  await expect(card).toContainText("2 records deleted permanently.");
  await expect(card).toContainText("1 kept. Synthetic pole: is still used by drink packages");
  await expect(card.getByRole("row", { name: /Synthetic/ })).toHaveCount(1);
  expect(await browserDb((db) => db.select({ id: s.allInventoryItems.id }).from(s.allInventoryItems)
    .where(eq(s.allInventoryItems.id, pole.id)))).toHaveLength(1);
});

test("the History cards fit at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [consumable("Synthetic flour", { unit: "lb" })] });
  await browserDb((db) => db.insert(s.deletions).values({ entityType: "inventory_item", entityId: crypto.randomUUID(), name: "Synthetic flour" }));
  await page.goto("/#/company-settings/history");
  const cards = page.locator("#record-panel section.panel");
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toBeVisible();
  await startEditing(page);
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) await expectNoCrowding(card);
});

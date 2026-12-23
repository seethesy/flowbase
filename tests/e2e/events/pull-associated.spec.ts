import { randomUUID } from "node:crypto";
import { test, expect } from "../auth-fixture";
import { chairs, consumable, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { openEventTab } from "../event-page";
import * as s from "../../../worker/db/schema";

// Generate brings the Drinks tab's items (the Bar tab) and the associated items
// of the menu and the drinks (the Rentals tab). Synthetic names only.
const master = (item: string, subitem = "") => ({
  ...chairs(), id: randomUUID(), code: "", subtype: "equipment",
  name: subitem ? `${item} – ${subitem}` : item, item, subitem,
});
const row = (item: string, subitem: string | null, extra: object = {}) => ({
  item, subitem, quantity: 1, basis: "event" as const, perGuests: null, countOnce: false, buffer: { mode: "none" as const }, ...extra,
});

test("Generate adds drinks and associated items and asks for a Subitem, which the next Generate keeps", async ({ page }) => {
  const red = consumable("Synthetic house red", { subtype: "bar", unit: "each", onHand: 40 });
  const stemless = master("Wine Glass", "Stemless");
  const six = master("Chafing Dish", "6 foot");
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 120 }] });
  await seedInventory({ items: [red, stemless, master("Wine Glass", "Coupe"), six, master("Chafing Dish", "4 foot")] });
  await browserDb(async (db) => {
    const [pack] = await db.insert(s.drinkPackages).values({ name: "Synthetic Open Bar", lines: [
      { itemId: red.id, backups: [], amount: { type: "fixed", value: 18 } },
    ] }).returning();
    await db.insert(s.eventDrinks).values({ eventId: fallGala().id, value: { packages: [{ packageId: pack.id, quantities: {}, removed: [] }], extras: [] } });
    const [dish] = await db.insert(s.recipes).values({ name: "Synthetic coconut shrimp", category: "Appetizers" }).returning();
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: dish.id, course: "Appetizers", plannedQuantity: 120 });
    await db.insert(s.associatedItems).values([
      { sourceType: "bar", sourceId: red.id, items: [row("Wine Glass", "Stemless", { quantity: 5, basis: "source_unit", buffer: { mode: "custom", percent: 20 } })] },
      { sourceType: "recipe", sourceId: dish.id, items: [row("Chafing Dish", null)] },
    ]);
  });
  await page.goto(`/#/events/${fallGala().id}`);
  const card = page.locator('[data-block-id="pull-list"]').first();
  const generate = card.getByRole("button", { name: "Generate", exact: true });
  await card.scrollIntoViewIfNeeded();
  // Nothing on the lists yet, so it makes them at once.
  await generate.click();
  await expect(page.getByText("Rentals, Bar and Misc")).toBeVisible();

  // 18 bottles × 5 glasses + 20% = 108.
  await expect(card.getByLabel("Quantity of Wine Glass – Stemless")).toHaveValue("108");
  // The drink went to the Bar tab.
  await openEventTab(page, "pull-list", "Bar");
  await expect(card.getByLabel("Quantity of Synthetic house red")).toHaveValue("18");
  await openEventTab(page, "pull-list", "Rentals");

  // Each event picks: a warning until a Subitem is picked in the ⋯ menu,
  // and the pick stays on the next Generate.
  await expect(card.locator(".pull-lines > li", { hasText: "Chafing Dish" }).locator('[data-warning="subitem"]')).toHaveCount(1);
  await card.getByRole("button", { name: "More for Chafing Dish" }).click();
  await choose(card.getByRole("combobox", { name: "Subitem of Chafing Dish" }), six.id);
  await expect(card.getByLabel("Quantity of Chafing Dish – 6 foot")).toHaveValue("1");
  await expect(card.locator('[data-warning="subitem"]')).toHaveCount(0);
  await generate.click();
  const dialog = page.getByRole("dialog", { name: "Generate the pull lists again?" });
  await expect(dialog).toContainText("Already up to date");
  await expect(dialog.getByRole("button", { name: "Generate", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  await expect(card.getByLabel("Quantity of Chafing Dish – 6 foot")).toHaveValue("1");
});

import { randomUUID } from "node:crypto";
import { test, expect } from "../auth-fixture";
import { chairs, consumable, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import * as s from "../../../worker/db/schema";

// Regenerate brings the Drinks card's items (Bar Pull List) and the
// associated items of the menu and the drinks (Rental Pull List). Synthetic
// names only.
const master = (item: string, subitem = "") => ({
  ...chairs(), id: randomUUID(), code: "", subtype: "equipment",
  name: subitem ? `${item} – ${subitem}` : item, item, subitem,
});
const row = (item: string, subitem: string | null, extra: object = {}) => ({
  item, subitem, quantity: 1, basis: "event" as const, perGuests: null, countOnce: false, buffer: { mode: "none" as const }, ...extra,
});

test("regenerating adds drinks and associated items, asks for a Subitem and offers to show a hidden list", async ({ page }) => {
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
  await browserDb((db) => db.insert(s.eventCardChoices).values({ eventId: fallGala().id, cardId: "bar-pull-list", shown: false }));
  await page.goto(`/#/events/${fallGala().id}`);
  const rental = page.locator('[data-pull-list="rental"]');
  await rental.getByRole("heading", { name: "Rental Pull List" }).scrollIntoViewIfNeeded();
  await rental.getByRole("button", { name: "Regenerate", exact: true }).click();
  await expect(rental.getByRole("region", { name: "Regeneration preview" })).toContainText("Wine Glass – Stemless");
  await rental.getByRole("region", { name: "Regeneration preview" }).getByRole("button", { name: "Regenerate", exact: true }).click();

  // 18 bottles × 5 glasses + 20% = 108.
  await expect(rental.getByLabel("Quantity of Wine Glass – Stemless")).toHaveValue("108");
  // The drink went to the Bar Pull List, hidden on this event.
  const notice = rental.getByRole("status").filter({ hasText: "hidden on this event" });
  await expect(notice).toHaveText(/1 line added to Bar Pull List \(hidden on this event\)/);
  await notice.getByRole("button", { name: "Show" }).click();
  const bar = page.locator('[data-pull-list="bar"]');
  await expect(bar.getByRole("heading", { name: "Bar Pull List" })).toBeVisible();
  await expect(bar.getByLabel("Quantity of Synthetic house red")).toHaveValue("18");

  // Each event picks: a warning until a Subitem is picked in the ⋯ menu,
  // and the pick stays on Regenerate.
  await expect(rental.locator(".pull-lines > li", { hasText: "Chafing Dish" }).locator('[data-warning="subitem"]')).toHaveCount(1);
  await rental.getByRole("button", { name: "More for Chafing Dish" }).click();
  await choose(rental.getByRole("combobox", { name: "Subitem of Chafing Dish" }), six.id);
  await expect(rental.getByLabel("Quantity of Chafing Dish – 6 foot")).toHaveValue("1");
  await expect(rental.locator('[data-warning="subitem"]')).toHaveCount(0);
  await rental.getByRole("button", { name: "Regenerate", exact: true }).click();
  await expect(rental.getByRole("region", { name: "Regeneration preview" })).toContainText("Already up to date");
  await page.reload();
  await expect(page.locator('[data-pull-list="rental"]').getByLabel("Quantity of Chafing Dish – 6 foot")).toHaveValue("1");
});

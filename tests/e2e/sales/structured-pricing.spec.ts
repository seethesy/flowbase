import { and, eq, isNull } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { insertItems } from "../../fixtures/inventory-tables";
import { expectNoCrowding } from "../no-crowding";

// As the seeded Admin on the structured editor (New from template):
// prices locked by default and skipped by Tab, the menu item search,
// removing lines updates the totals, a menu item's associated
// rental lands in Rentals and saving writes the event's linked inventory
// items. Invented names only; Fall gala has 120 guests.

const gala = { proposal: "f0000000-0000-4000-8000-000000000518" };

async function seed() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: gala.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
    for (const [name, priceCents] of [["Synthetic chafing dish", 2_000], ["Synthetic heat lamp", 3_500]] as const) {
      const [item] = await insertItems(db, { kind: "rental", subtype: "equipment", name, item: name, category: "Equipment" });
      await db.insert(s.inventoryRentalDetails).values({ itemId: item.id, priceCents });
    }
    const [cake] = await db.insert(s.recipes).values([
      { name: "Synthetic cocoa cake", category: "Desserts" },
      { name: "Synthetic coconut shrimp", category: "Appetizers" },
    ]).returning();
    await db.insert(s.associatedItems).values({ sourceType: "recipe", sourceId: cake.id, items: [
      { item: "Synthetic chafing dish", subitem: null, quantity: 1, basis: "guests", perGuests: 20, countOnce: false, buffer: { mode: "none" } },
    ] });
  });
}

async function storage(page: Page) {
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
}

const focusedLabel = (page: Page) => page.evaluate(() => {
  const active = document.activeElement as HTMLElement | null;
  return { label: active?.getAttribute("aria-label") ?? "", price: active?.classList.contains("price-input") ?? false };
});

test("prices are locked and skipped by Tab until a section is unlocked", async ({ page }) => {
  await seed();
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  const catering = page.getByRole("region", { name: "CATERING QUOTE" });
  await expect(catering.getByRole("button", { name: "Unlock prices in Catering quote" })).toContainText("Prices locked");
  await expect(catering.getByRole("textbox", { name: "Price per guest" })).toHaveCount(0);

  const staffing = page.getByRole("region", { name: "STAFFING" });
  await staffing.getByRole("button", { name: "Add staffing line" }).click();
  await staffing.getByLabel("Position 1").fill("Servers");

  // From the Catering quote's first input on, Tab never lands on a price.
  await catering.getByRole("combobox", { name: "Add item" }).focus();
  for (let step = 0; step < 30; step += 1) {
    await page.keyboard.press("Tab");
    expect((await focusedLabel(page)).price).toBe(false);
  }

  // Locked: Position → Staff hours. Unlocked: Position → Hourly rate.
  await staffing.getByLabel("Position 1").focus();
  await page.keyboard.press("Tab");
  expect((await focusedLabel(page)).label).toBe("Staff hours for Servers");
  await staffing.getByRole("button", { name: "Unlock prices in Staffing" }).click();
  await expect(staffing.getByRole("button", { name: "Lock prices in Staffing" })).toContainText("Price unlocked");
  await staffing.getByLabel("Position 1").focus();
  await page.keyboard.press("Tab");
  expect(await focusedLabel(page)).toEqual({ label: "Hourly rate for Servers", price: true });
});

test("searches menu items, adds a custom item and the menu item's associated rental", async ({ page }) => {
  await seed();
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  const catering = page.getByRole("region", { name: "CATERING QUOTE" });
  const search = catering.getByRole("combobox", { name: "Add item" });
  await search.fill("cocoa");
  // The catalog loads with the editor: Enter only once the match is offered,
  // else it adds "cocoa" as a custom item.
  await expect(page.getByRole("listbox", { name: "Add item" }).getByRole("option", { name: /Synthetic cocoa cake/ })).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
  await page.keyboard.press("Enter");
  await expect(catering.getByRole("listitem").filter({ hasText: "Synthetic cocoa cake" })).toBeVisible();
  // Its associated rental goes to Rentals (120 guests ÷ 20), not to the quote.
  const rentals = page.getByRole("region", { name: "RENTALS" });
  await expect(rentals.getByRole("row", { name: /Synthetic chafing dish/ })).toBeVisible();
  await expect(rentals.getByLabel("Quantity of Synthetic chafing dish")).toHaveValue("6");
  await expect(catering).not.toContainText("Synthetic chafing dish");

  // Matches, the one already added marked, and the custom item offer.
  await search.fill("coc");
  const list = page.getByRole("listbox", { name: "Add item" });
  await expect(list.getByRole("option", { name: /Synthetic cocoa cake/ })).toContainText("already added");
  await expect(list.getByRole("option", { name: /Synthetic coconut shrimp/ })).toBeVisible();
  await expect(list.getByRole("option").last()).toHaveText('Create a custom item "coc"');
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();

  // A custom item, priced on top of price per guest × guests.
  await search.fill("Hot Cocoa Bar");
  await page.keyboard.press("ArrowDown");
  await list.getByRole("option", { name: /Create a custom item/ }).click();
  const form = page.getByRole("form", { name: "Custom item" });
  await form.getByLabel("Custom item price").fill("250");
  await form.getByLabel("Custom item notes").fill("marshmallows, whipped cream, crushed peppermint");
  await form.getByRole("button", { name: "Add custom item" }).click();
  await catering.getByRole("button", { name: "Unlock prices in Catering quote" }).click();
  await catering.getByLabel("Price per guest").fill("45");
  // 120 × $45 + $250.
  await expect(catering.getByLabel("Food total")).toHaveText("$5,650.00");
});

test("removing a line updates its total and the breakdown, and saving writes the linked inventory", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  const rentals = page.getByRole("region", { name: "RENTALS" });
  for (const name of ["Synthetic chafing dish", "Synthetic heat lamp"]) {
    await rentals.getByRole("combobox", { name: "Add rental" }).fill(name.split(" ").at(-1)!);
    await page.getByRole("listbox", { name: "Add rental" }).getByRole("option", { name: new RegExp(name) }).click();
  }
  await rentals.getByLabel("Quantity of Synthetic heat lamp").fill("2");
  await expect(rentals.getByLabel("Rentals total")).toHaveText("$90.00");
  const breakdown = page.getByRole("table", { name: "Estimated breakdown" });
  await expect(breakdown.getByLabel("Total before fees")).toHaveText("$90.00");

  await rentals.getByRole("button", { name: "Remove Synthetic chafing dish" }).click();
  await expect(rentals.getByLabel("Rentals total")).toHaveText("$70.00");
  await expect(breakdown.getByLabel("Total before fees")).toHaveText("$70.00");

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  const linked = await browserDb((db) => db.select({ quantity: s.eventInventoryLinks.quantity, name: s.masterInventoryItems.name })
    .from(s.eventInventoryLinks)
    .innerJoin(s.masterInventoryItems, eq(s.masterInventoryItems.id, s.eventInventoryLinks.itemId))
    .where(and(eq(s.eventInventoryLinks.eventId, fallGala().id), isNull(s.eventInventoryLinks.archivedAt))));
  expect(linked).toEqual([{ quantity: 2, name: "Synthetic heat lamp" }]);
});

test("a custom item needs no price: it adds nothing to the Food total, and its Notes field is named Notes", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await seed();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  const catering = page.getByRole("region", { name: "CATERING QUOTE" });
  await catering.getByRole("button", { name: "Unlock prices in Catering quote" }).click();
  await catering.getByLabel("Price per guest").fill("45");
  await expect(catering.getByLabel("Food total")).toHaveText("$5,400.00");

  const search = catering.getByRole("combobox", { name: "Add item" });
  const list = page.getByRole("listbox", { name: "Add item" });
  await search.fill("Late-night sliders");
  await page.keyboard.press("ArrowDown");
  await list.getByRole("option", { name: /Create a custom item/ }).click();
  const form = page.getByRole("form", { name: "Custom item" });
  await expect(form.getByText("Price (optional)")).toBeVisible();
  await expect(form.getByText("Notes", { exact: true })).toBeVisible();
  await expectNoCrowding(form);
  await form.getByLabel("Custom item notes").fill("Served at 10 PM");
  await form.getByRole("button", { name: "Add custom item" }).click();
  await expect(form).toBeHidden();
  await expect(catering.getByLabel("Custom item 1 notes")).toHaveValue("Served at 10 PM");
  await expect(catering.getByLabel("Price of Late-night sliders")).toHaveValue("");
  // No price adds nothing; a priced one still adds its price.
  await expect(catering.getByLabel("Food total")).toHaveText("$5,400.00");
  await search.fill("Hot Cocoa Bar");
  await page.keyboard.press("ArrowDown");
  await list.getByRole("option", { name: /Create a custom item/ }).click();
  await form.getByLabel("Custom item price").fill("250");
  await form.getByRole("button", { name: "Add custom item" }).click();
  await expect(catering.getByLabel("Food total")).toHaveText("$5,650.00");
});

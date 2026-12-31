import type { Page } from "@playwright/test";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { consumable, fallGala, juniper } from "../fixtures";
import { openEventTab } from "../event-page";
import { browserDb, seedInventory, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";

// Drink packages in Kitchen › Packages, and the Drinks tab of an event's Menu
// card. Synthetic items only.
const bar = (name: string, onHand: number) => consumable(name, { subtype: "bar", unit: "each", onHand });

async function openRecords(page: Page) {
  await page.goto("/#/kitchen/packages");
  await page.getByRole("heading", { name: "Drink Packages" }).scrollIntoViewIfNeeded();
}

test("builds a drink package with lines, backups and amounts, and warns about an archived item", async ({ page }) => {
  const prosecco = bar("Synthetic prosecco", 10);
  const cava = bar("Synthetic cava", 10);
  const lager = bar("Synthetic lager", 48);
  await seedInventory({ items: [prosecco, cava, lager] });
  await openRecords(page);
  await page.getByRole("button", { name: "New Package" }).click();
  const form = page.getByRole("form", { name: "Drink package" });
  await form.getByLabel("Package Name").fill("Synthetic Open Bar");
  await form.getByLabel("Price", { exact: true }).fill("18.50");
  // A package priced per guest can have the number of servings a BEO works out; its price is its own.
  await form.getByLabel("Servings Per Guest Per Hour").fill("2");

  await form.getByRole("button", { name: "Add Line" }).click();
  await choose(form.getByRole("combobox", { name: "Item of Line 1" }), { label: "Synthetic prosecco" });
  await choose(form.getByRole("combobox", { name: "Amount of Line 1" }), { label: "1 per N guests" });
  await form.getByLabel("Amount Value of Line 1").fill("6");
  await choose(form.getByRole("combobox", { name: "Add a Backup to Line 1" }), { label: "Synthetic cava" });
  await expect(form.getByRole("list", { name: "Backups of Line 1" })).toContainText("Backup 1: Synthetic cava");

  await form.getByRole("button", { name: "Add Line" }).click();
  await choose(form.getByRole("combobox", { name: "Item of Line 2" }), { label: "Synthetic lager" });
  await form.getByLabel("Amount Value of Line 2").fill("1.5");
  await form.getByRole("button", { name: "Save Package" }).click();
  await expect(page.getByText("Package saved.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Drink Packages" })).toContainText("Synthetic Open Bar");

  const [saved] = await browserDb((db) => db.select().from(s.drinkPackages));
  expect(saved).toMatchObject({ name: "Synthetic Open Bar", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 1850 }, servingsPerGuestPerHour: 2 });
  expect(saved.lines).toEqual([
    { itemId: prosecco.id, backups: [cava.id], amount: { type: "per_guests", value: 6 } },
    { itemId: lager.id, backups: [], amount: { type: "per_guest", value: 1.5 } },
  ]);
  const audit = await browserDb((db) => db.select().from(s.auditLog));
  expect(audit.some((row) => row.entityType === "drink_package" && row.action === "create")).toBe(true);

  // An item archived in Bar Inventory shows a yellow warning on its line.
  await browserDb((db) => db.update(s.barInventoryItems).set({ archivedAt: new Date() }));
  await page.reload();
  await page.getByRole("heading", { name: "Drink Packages" }).scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: /Synthetic Open Bar/ }).click();
  await expect(page.getByText("This line names an item archived in Bar Inventory. Choose another.").first()).toBeVisible();

  // Archived packages aren't offered for new choices.
  await page.getByRole("form", { name: "Drink package" }).getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByRole("list", { name: "Drink Packages" })).toContainText("(archived)");
  await page.getByRole("form", { name: "Drink package" }).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("list", { name: "Drink Packages" })).not.toContainText("(archived)");
});

test("adds a package to an event, works out quantities, takes a shortfall from the backup and keeps hand changes", async ({ page }) => {
  const prosecco = bar("Synthetic prosecco", 3);
  const cava = bar("Synthetic cava", 10);
  const lime = bar("Synthetic limes", 50);
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 30 }] });
  await seedInventory({ items: [prosecco, cava, lime] });
  await browserDb(async (db) => {
    await db.insert(s.drinkPackages).values({ name: "Synthetic Bubbles", lines: [
      { itemId: prosecco.id, backups: [cava.id], amount: { type: "per_guests", value: 6 } },
    ] });
    // An event with no drinks has no Drinks tab until it is added.
    await db.update(s.events).set({ cardTabs: { drinks: true } });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventTab(page, "kitchen-menu", "Drinks");
  await choose(page.getByRole("combobox", { name: "Add Package" }), { label: "Synthetic Bubbles" });

  // 30 guests at 1 per 6 = 5 bottles; 3 in stock, so 2 come from backup 1.
  const pkg = page.locator('.drinks-package[data-package="Synthetic Bubbles"]');
  await expect(pkg.locator("summary")).toContainText("30 guests");
  await expect(page.getByLabel("Quantity of Synthetic prosecco")).toHaveValue("5");
  await expect(pkg).toContainText("Backup 1 for Synthetic prosecco: Synthetic cava");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventRequirements))
    .filter((row) => row.source === "bar" && !row.archivedAt).map((row) => [row.itemId, row.quantity]).sort()))
    .toEqual([[cava.id, 2], [prosecco.id, 3]].sort());

  // An event-only quantity change; the package in Settings is unchanged.
  await page.getByLabel("Quantity of Synthetic prosecco").fill("2");
  await page.getByLabel("Quantity of Synthetic prosecco").blur();
  await expect(pkg).toContainText("(changed)");
  await expect(pkg).not.toContainText("Backup 1 for");
  const [stored] = await browserDb((db) => db.select().from(s.drinkPackages));
  expect(stored.lines[0].amount).toEqual({ type: "per_guests", value: 6 });

  // An item just for this event.
  await choose(page.getByRole("combobox", { name: "Item Just for This Event" }), { label: "Synthetic limes" });
  await page.getByLabel("Quantity Just for This Event").fill("12");
  await page.getByRole("button", { name: "Add an Item Just for This Event" }).click();
  await expect(page.getByLabel("Quantity of Synthetic limes")).toHaveValue("12");

  // Remove the package's item from this event only.
  await page.getByRole("button", { name: "Remove Synthetic prosecco From This Event" }).click();
  await expect(pkg).toContainText("Removed on this event: Synthetic prosecco");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventRequirements))
    .filter((row) => row.source === "bar" && !row.archivedAt).map((row) => [row.itemId, row.quantity])))
    .toEqual([[lime.id, 12]]);
});

// A custom package for one event, with a custom drink name; it is
// priced as one cost and adds nothing to the bar quantities.
test("adds a custom package with a custom drink name on the event's Drinks tab", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 45 }] });
  await browserDb((db) => db.update(s.events).set({ cardTabs: { drinks: true } }));
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventTab(page, "kitchen-menu", "Drinks");
  await page.getByRole("button", { name: "Add a Custom Package" }).click();
  const form = page.getByRole("form", { name: "Custom Package" });
  await form.getByLabel("Custom Package Name").fill("Holiday Signature Cocktails");
  await form.getByLabel("Custom Package Price").fill("300");
  const picker = form.getByRole("combobox", { name: "Add a Drink to the Custom Package" });
  await picker.click();
  await page.getByRole("textbox", { name: "Add Option" }).fill("Cranberry Mule");
  await page.getByRole("textbox", { name: "Add Option" }).press("Enter");
  await expect(form.getByRole("list", { name: "Custom Package Lines" })).toContainText("Cranberry Mule");
  await form.getByRole("button", { name: "Add Package" }).click();

  const pkg = page.locator('.drinks-package[data-package="Holiday Signature Cocktails"]');
  await expect(pkg.locator("summary")).toContainText("Alcoholic");
  await expect(pkg.getByLabel("Price of Holiday Signature Cocktails")).toHaveText("$300.00");
  await expect(pkg.getByRole("list", { name: "Other Drinks in Holiday Signature Cocktails" })).toContainText("Cranberry Mule");
  const [stored] = await browserDb((db) => db.select().from(s.eventDrinks));
  expect(stored.value.custom?.[0]).toMatchObject({ name: "Holiday Signature Cocktails", lines: [{ kind: "custom", name: "Cranberry Mule" }] });
  expect((await browserDb((db) => db.select().from(s.eventRequirements))).filter((row) => row.source === "bar" && !row.archivedAt)).toEqual([]);
});

import { eq } from "drizzle-orm";
import { mockBrowserAuth, test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { consumable } from "../fixtures";
import { browserDb, seedInventory } from "../database";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { fakeRealtime } from "../realtime";
import { seedUsers } from "../../../worker/db/seed";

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

test("an account someone else deactivates shows in an open Recent Changes, and Show: Accounts lists only accounts", async ({ page, browser }) => {
  const person = seedUsers.find((user) => user.role === "staff")!;
  await browserDb(async (db) => {
    const [value] = await db.select().from(s.listValues).limit(1);
    await db.insert(s.auditLog).values({ entityType: "list_value", entityId: value.id, action: "update", changes: { label: { before: "Synthetic", after: value.label } } });
  });
  const realtime = await fakeRealtime(page);
  await page.goto("/#/company-settings/history");
  const card = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Recent Changes" }) });
  await expect(card.getByRole("row", { name: /Name: Synthetic → / })).toBeVisible();
  await realtime.connected();

  const entry = (action: string) => card.getByRole("row").filter({ hasText: `Staff: ${person.name}` }).filter({ hasText: action });
  const other = await browser.newContext();
  try {
    const staff = await other.newPage();
    await mockBrowserAuth(staff);
    await staff.goto("/#/company-settings/staff");
    // Ten people a page: the search brings theirs up.
    await staff.locator("section.panel", { hasText: "Staff Access" }).getByRole("textbox", { name: "Search", exact: true }).fill(person.email);
    const access = staff.getByRole("row").filter({ hasText: person.email });
    await access.getByRole("button", { name: "Deactivate", exact: true }).click();
    await access.getByRole("button", { name: "Reactivate", exact: true }).click();
    await expect(access.getByRole("button", { name: "Deactivate", exact: true })).toBeVisible();
    // The test stack has no Realtime, so the ping the Worker sends is sent here.
    // One for both: a screen refetches at most once every ten seconds.
    realtime.ping(["users", "staff"]);
    for (const action of ["Deactivated", "Reactivated"]) await expect(entry(action)).toHaveCount(1);
  } finally {
    await other.close();
  }

  await choose(card.getByRole("combobox", { name: "Show", exact: true }), "Accounts");
  await expect(card.getByRole("row", { name: /Name: Synthetic → / })).toHaveCount(0);
  for (const action of ["Deactivated", "Reactivated"]) await expect(entry(action)).toHaveCount(1);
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

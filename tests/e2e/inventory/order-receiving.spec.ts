import { expect } from "@playwright/test";
import { eq } from "drizzle-orm";
import { databaseTest, mockBrowserAuth } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb, seedInventory } from "../database";
import { consumable } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { inventoryConsumableDetails, inventoryCostHistory, inventoryStock, orderLists } from "../../../worker/db/schema";

// Ordering record and receiving. Deliveries are received on a
// phone at the back door.
databaseTest.use({ viewport: { width: 390, height: 844 } });

databaseTest("records a portal order, then receives part of it on a phone", async ({ page }) => {
  const admin = seedUsers.find((user) => user.role === "admin")!;
  const wine = consumable("Pinot Grigio", { details: { purchaseUnit: "case", packCount: 12, unitCostCents: 12000 } });
  await seedInventory({ items: [wine] });
  const listId = await browserDb(async (db) => {
    const [row] = await db.insert(orderLists).values({ fromDate: "2026-11-01", toDate: "2026-11-30", status: "approved",
      lines: [{ itemId: wine.id, itemName: "Pinot Grigio", vendorId: null, vendorName: "Wine vendor",
        orderingInstructions: "Order on the portal", quantity: 3, purchaseUnit: "case", shortage: 36,
        orderBy: null, eventIds: [], eventTitles: [], note: "" }] }).returning();
    return row.id;
  });
  await mockBrowserAuth(page, { userId: admin.id });
  await page.goto(`/#/inventory/orders/${listId}`);
  await expect(page.getByText("Place each vendor's order on its portal")).toBeVisible();

  // The order number and expected delivery date are required.
  await page.getByRole("button", { name: "Mark As Ordered" }).click();
  await expect(page.getByRole("alert")).toContainText("portal order number and expected delivery date");
  await page.getByLabel("Portal Order Number for Wine vendor").fill("WV-4471");
  // Pin the order date so the fixed delivery date never falls before it.
  await page.getByLabel("Order Date for Wine vendor").fill("2026-11-08");
  await page.getByLabel("Expected Delivery for Wine vendor").fill("2026-11-10");
  await page.getByLabel("Order Total for Wine vendor").fill("360");
  await page.getByRole("button", { name: "Mark As Ordered" }).click();
  await expect(page.getByRole("heading", { name: "Order WV-4471 · ordered" })).toBeVisible();

  // 2 of 3 cases arrive at a new price.
  await page.getByLabel("Received Quantity for Pinot Grigio").fill("2");
  await page.getByLabel("Actual Unit Cost for Pinot Grigio").fill("126");
  await page.getByLabel("Delivery Note for Pinot Grigio").fill("1 case short");
  await page.getByRole("button", { name: "Record Delivery" }).click();
  await expect(page.getByRole("heading", { name: "Order WV-4471 · Partially Received" })).toBeVisible();
  await expect(page.getByText("1 case to come")).toBeVisible();
  await expect.poll(() => browserDb(async (db) => {
    const [stock] = await db.select().from(inventoryStock).where(eq(inventoryStock.itemId, wine.id));
    const [detail] = await db.select().from(inventoryConsumableDetails).where(eq(inventoryConsumableDetails.itemId, wine.id));
    const history = await db.select().from(inventoryCostHistory).where(eq(inventoryCostHistory.itemId, wine.id));
    return { stock: stock?.quantity, cost: detail.unitCostCents,
      history: history.map((row) => [row.source, row.vendorName, row.purchaseUnit, row.packCount]) };
  })).toEqual({ stock: 24, cost: 12600, history: [["receiving", "Wine vendor", "case", 12]] });
  // The price is on the item's page with who it is from and what it bought.
  await page.goto(`/#/inventory/${wine.id}`);
  await openCard(page, "cost-history");
  const price = page.locator('[data-block-id="cost-history"]').getByRole("row").filter({ hasText: "$126.00" });
  await expect(price).toContainText("Wine vendor");
  await expect(price).toContainText("case of 12");
  await expect(price).toContainText("Receiving");
});

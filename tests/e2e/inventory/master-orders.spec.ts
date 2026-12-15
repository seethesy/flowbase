import { databaseTest, mockBrowserAuth } from "../auth-fixture";
import { expect } from "@playwright/test";
import { seedInventory } from "../database";
import { consumable } from "../fixtures";
import { choose } from "../dropdown";
import { editRecord, saveRecord } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";

// The Master sheet was removed in FLOW-291; order lists live on Inventory › Order (FLOW-292).
databaseTest("builds, edits, submits and prints an order list grouped by vendor", async ({ page }) => {
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await seedInventory({ items: [consumable("Wine bottles", { details: { parLevel: 12,
    purchaseUnit: "case", packCount: 12 } })] });
  await mockBrowserAuth(page, { userId: lead.id });
  await page.goto("/#/inventory/order");
  await page.getByRole("button", { name: "New order list", exact: true }).click();
  await page.getByRole("dialog", { name: "New order list" }).getByRole("button", { name: "Build list" }).click();
  await expect(page.getByRole("heading", { name: "Unassigned vendor" })).toBeVisible();
  // FLOW-832: the page's Edit makes the rows editable; Save changes saves them.
  await editRecord(page, "inventory.order-detail");
  await page.getByLabel("Quantity for Wine bottles").fill("2");
  await saveRecord(page, "inventory.order-detail");
  await expect(page.getByRole("row", { name: /Wine bottles/ })).toContainText("2 case");
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await expect(page.getByText("Edits are locked until Admin approves or rejects this list.")).toBeVisible();
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  // FLOW-827: Print list is under More.
  await choose(page.locator('[data-page-header="inventory.order-detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print list" });
  await expect(page.locator("body[data-printed='yes']")).toBeVisible();
});

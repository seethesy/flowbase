import { databaseTest, mockBrowserAuth } from "../auth-fixture";
import { expect, type Page } from "@playwright/test";
import { seedInventory } from "../database";
import { consumable } from "../fixtures";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { editRecord, saveRecord } from "../record-page";
import { readFile } from "node:fs/promises";
import { seedUsers } from "../../../worker/db/seed";

// Order lists live on Inventory › Order.
databaseTest("builds, edits, submits and prints an order list grouped by vendor", async ({ page }) => {
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await seedInventory({ items: [consumable("Wine bottles", { details: { parLevel: 12,
    purchaseUnit: "case", packCount: 12 } })] });
  await mockBrowserAuth(page, { userId: lead.id });
  await page.goto("/#/inventory/order");
  await page.getByRole("button", { name: "New Order List", exact: true }).click();
  await page.getByRole("dialog", { name: "New Order List" }).getByRole("button", { name: "Build List" }).click();
  await expect(page.getByRole("heading", { name: "Unassigned vendor" })).toBeVisible();
  // The page's Edit makes the rows editable; Save changes saves them.
  await editRecord(page, "inventory.order-detail");
  await page.getByLabel("Quantity for Wine bottles").fill("2");
  await saveRecord(page, "inventory.order-detail");
  await expect(page.getByRole("row", { name: /Wine bottles/ })).toContainText("2 case");
  await page.getByRole("button", { name: "Submit for Approval" }).click();
  await expect(page.getByText("Edits are locked until Admin approves or rejects this list.")).toBeVisible();
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  // Print list is under More.
  await choose(page.locator('[data-page-header="inventory.order-detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print List" });
  await expect(page.locator("body[data-printed='yes']")).toBeVisible();
});

const orderTable = (page: Page) => page.locator("#reorder-master");
const orderQuantity = (page: Page, item: string) => orderTable(page).getByRole("spinbutton", { name: `Order Quantity for ${item}` });
const foil = () => consumable("Synthetic foil", { subtype: "supply", onHand: 50, details: { parLevel: 10 } });

databaseTest("orders an item above par while nothing is low, asking for its quantity first", async ({ page }) => {
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await seedInventory({ items: [foil()] });
  await mockBrowserAuth(page, { userId: lead.id });
  await page.goto("/#/inventory/order");
  await expect(orderTable(page).getByText("Nothing needs reordering")).toBeVisible();
  await orderTable(page).getByRole("button", { name: "All Items", exact: true }).click();
  await expect(orderTable(page).getByRole("radio", { name: "All Items" })).toBeChecked();
  await expect(orderTable(page).getByRole("row", { name: /Synthetic foil/ })).toContainText("50 each");
  await expect(orderQuantity(page, "Synthetic foil")).toHaveValue("");

  const add = orderTable(page).getByRole("button", { name: "Add Synthetic foil to Order List" });
  await add.click();
  await expect(orderTable(page).getByRole("alert")).toContainText("Enter a quantity above zero for Synthetic foil.");
  await expect(orderQuantity(page, "Synthetic foil")).toBeFocused();
  await expect(page.getByRole("row", { name: /Draft/ })).toHaveCount(0);
  await orderQuantity(page, "Synthetic foil").fill("5");
  await add.click();
  await orderTable(page).getByRole("link", { name: "Open List" }).click();

  // The line says why it is there on the page, which is what prints, and in the spreadsheet.
  await expect(page).toHaveURL(/#\/inventory\/orders\/[0-9a-f-]{36}$/);
  const line = page.getByRole("row", { name: /Synthetic foil/ });
  await expect(line).toContainText("5");
  await expect(line).toContainText("Added by Hand");
  await expect(line).not.toContainText("Par Level");
  await page.emulateMedia({ media: "print" });
  await expect(line.getByText("Added by Hand")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  const download = page.waitForEvent("download");
  await choose(page.locator('[data-page-header="inventory.order-detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Export CSV" });
  const sheet = await readFile(await (await download).path(), "utf8");
  expect(sheet).toContain("Synthetic foil,5,");
  expect(sheet).toContain("Added by Hand");
});

// The heading fits the card; the table's rows scroll sideways when they are long.
async function expectRoom(page: Page) {
  await expectNoCrowding(orderTable(page).locator(".section-heading"));
  await expectNoCrowdingInRow(orderTable(page));
}
databaseTest("the order tables have room at 1280×800, with All Items and with the page editor open", async ({ page }) => {
  const admin = seedUsers.find((user) => user.role === "admin")!;
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [foil(), consumable("Synthetic napkins", { subtype: "supply", onHand: 2, details: { parLevel: 10 } })] });
  await mockBrowserAuth(page, { userId: admin.id });
  await page.goto("/#/inventory/order");
  await expect(orderQuantity(page, "Synthetic napkins")).toHaveValue("8");
  await expectRoom(page);
  await orderTable(page).getByRole("radio", { name: "All Items" }).click();
  await expect(orderQuantity(page, "Synthetic foil")).toBeVisible();
  await expectRoom(page);
  await startEditing(page);
  await expectRoom(page);
  await cancelEditing(page);
});

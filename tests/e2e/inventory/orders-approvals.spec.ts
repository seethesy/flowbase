import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { consumable } from "../fixtures";
import { seedInventory } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { saveRecord } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";
import { formatBusinessDate, utcToBusinessTime } from "../../../shared/time";

// Inventory › Order › Approvals and the order list page.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const today = utcToBusinessTime(new Date()).date;
// "Dec 8": month and day, no year.
const monthDay = (date: string) => formatBusinessDate(date).replace(/, \d{4}$/, "");
const napkins = () => consumable("Synthetic napkins", { subtype: "supply", onHand: 2, details: { parLevel: 10 } });

test("with nothing waiting Approvals says so, as a tab of Inventory › Order", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/order/approvals");
  await expect(page.getByRole("heading", { name: "Approvals", level: 1 })).toBeVisible();
  await expect(page.getByText("Nothing is waiting for your approval.")).toBeVisible();
  await expect(page.getByText("WORKFLOW", { exact: true })).toHaveCount(0);
  // The section's tabs and the sidebar both sit on Inventory › Order.
  await expect(page.getByRole("navigation", { name: "Inventory pages" }).getByRole("link", { name: "Order" }))
    .toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Main" }).locator('[aria-current="page"]').first()).toContainText("Inventory");
  const tabs = page.getByRole("navigation", { name: "Order Pages" });
  await expect(tabs.getByRole("link")).toHaveText(["Order Lists", "Approvals"]);
  await expect(tabs.getByRole("link", { name: "Approvals" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "Order Lists" }).click();
  await expect(page).toHaveURL(/#\/inventory\/order$/);
  await expect(page.getByRole("navigation", { name: "Order Pages" }).getByRole("link", { name: "Order Lists" }))
    .toHaveAttribute("aria-current", "page");
  // 1280×800 with the page editor open.
  await page.goto("/#/inventory/order/approvals");
  await startEditing(page);
  await expectNoCrowding(page.getByRole("navigation", { name: "Order Pages" }));
});

test("an approver sees one waiting order list on the Dashboard and approves it from the table; others see no card", async ({ page, browser }) => {
  await seedInventory({ items: [napkins()] });
  await page.goto("/#/inventory/order");
  await page.getByRole("button", { name: "New Order List", exact: true }).click();
  await page.getByRole("dialog", { name: "New Order List" }).getByRole("button", { name: "Build List" }).click();
  await expect(page.getByRole("row", { name: /Synthetic napkins/ })).toBeVisible();
  await page.getByRole("button", { name: "Submit for Approval" }).click();
  await expect(page.getByText("Edits are locked until Admin approves or rejects this list.")).toBeVisible();

  await page.goto("/#/");
  const card = page.getByRole("region", { name: "Waiting for Your Approval" });
  await expect(card.getByTestId("approvals-waiting")).toHaveText("1");
  await card.getByRole("link", { name: "Review" }).click();
  await expect(page).toHaveURL(/#\/inventory\/order\/approvals/);
  const row = page.getByRole("row").filter({ hasText: "Order List" });
  await expect(row).toHaveCount(1);
  await expect(page.getByRole("table", { name: "Approval Requests" }).getByRole("columnheader"))
    .toHaveText(["Request", "From", "Sent", "Record", "Approve or Reject"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await startEditing(page);
  await expectNoCrowding(row);
  await page.reload();
  const decided = page.waitForResponse((r) => r.url().includes("/api/approvals/") && r.url().endsWith("/approve"));
  await page.getByRole("row").filter({ hasText: "Order List" }).getByRole("button", { name: "Approve", exact: true }).click();
  expect((await decided).ok()).toBeTruthy();
  await expect(page.getByText("Nothing is waiting for your approval.")).toBeVisible();
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Waiting for Your Approval" })).toHaveCount(0);

  // Someone who approves nothing never gets the card.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: staffUser.id });
  await other.goto("/#/");
  await expect(other.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await expect(other.getByRole("region", { name: "Waiting for Your Approval" })).toHaveCount(0);
  await context.close();
});

test("a new empty order list offers Add items, dates read month and day, and the header has no link to itself", async ({ page }) => {
  await page.goto("/#/inventory/order");
  // New order list and Approvals only; one explainer (the status chips row).
  await expect(page.getByRole("button", { name: "Order Lists" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Approvals" }).first()).toBeVisible();
  await expect(page.getByText("How an order list moves:")).toBeVisible();
  await expect(page.getByText("Status moves through Submit, Approve and Receive")).toHaveCount(0);
  await page.getByRole("button", { name: "New Order List", exact: true }).click();
  await page.getByRole("dialog", { name: "New Order List" }).getByRole("button", { name: "Build List" }).click();
  await expect(page).toHaveURL(/#\/inventory\/orders\/[0-9a-f-]{36}$/);
  // Nothing is low, so the list is empty and offers Add items.
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Order List ${monthDay(today)} – `);
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText(/\d{4}/);
  await expect(page.getByText("No items on this list yet")).toBeVisible();
  await expect(page.getByText("Vendor totals show once items are added.")).toBeVisible();
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await startEditing(page);
  await expectNoCrowding(page.locator("section", { has: page.getByText("No items on this list yet") }).last());
  await page.reload();
  // Something runs low; Add items puts it on this list. Add items
  // starts the page's Edit, and Save changes keeps the added line.
  await seedInventory({ items: [napkins()] });
  await page.getByRole("button", { name: "Add Items", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Add Items" });
  await drawer.getByRole("button", { name: "Add Synthetic napkins to Order List" }).click();
  await expect(drawer.getByText("Added to the list. Save changes to keep it.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Quantity for Synthetic napkins")).toBeVisible();
  await expect(page.getByText("No items on this list yet")).toHaveCount(0);
  await saveRecord(page, "inventory.order-detail");
  await expect(page.getByRole("row", { name: /Synthetic napkins/ })).toBeVisible();
  // The order lists table's Dates column shows month and day.
  await page.goto("/#/inventory/order");
  const listRow = page.getByRole("row", { name: /Draft/ });
  await expect(listRow).toContainText(monthDay(today));
  await expect(listRow).not.toContainText(/\d{4} – \d{4}/);
});

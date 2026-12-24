import type { Page } from "@playwright/test";
import { mockBrowserAuth, test, expect } from "../auth-fixture";
import { choose } from "../dropdown";
import { chairs, consumable } from "../fixtures";
import { seedInventory } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";

// Change Location for the items selected on an inventory table.
const bar = (page: Page) => page.getByRole("toolbar", { name: "Selected Rows" });
const rowOf = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(name) });
const changeLocation = (page: Page) => bar(page).getByRole("combobox", { name: "Change Location" });
// Ctrl/Cmd+click on the Kind cell selects a row.
const select = async (page: Page, names: string[]) => {
  for (const name of names) await rowOf(page, name).getByRole("cell").nth(3).click({ modifiers: ["ControlOrMeta"] });
  await expect(bar(page)).toContainText(`${names.length} Selected`);
};
const names = ["Chiavari Chair", "Synthetic foil", "Synthetic napkins"];

test.beforeEach(async () => {
  // The chairs are in two places: 40 in the Warehouse and 10 at the Cozy Cafe.
  await seedInventory({ items: [
    chairs(),
    consumable("Synthetic foil", { subtype: "supply", onHand: 50 }),
    consumable("Synthetic napkins", { subtype: "supply", onHand: 2 }),
  ] });
});

test("the selected items move to the chosen location after a question that says what moves", async ({ page }) => {
  await page.goto("/#/inventory");
  await select(page, names);
  await expect(bar(page).getByText("Move to Storage")).toHaveCount(0);
  await choose(changeLocation(page), { label: "Storage Box" });
  const question = page.getByRole("alertdialog", { name: "Move 3 items to Storage Box?" });
  await expect(question).toContainText("1 of these items has stock in more than one place. All of it will move.");

  // Cancelling leaves every item where it was.
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await expect(bar(page)).toContainText("3 Selected");
  await expect(rowOf(page, "Chiavari Chair")).toContainText("Warehouse, Cozy Cafe");
  await page.reload();
  await expect(rowOf(page, "Chiavari Chair")).toContainText("Warehouse, Cozy Cafe");
  for (const name of names.slice(1)) await expect(rowOf(page, name)).toContainText("Warehouse");

  await select(page, names);
  await choose(changeLocation(page), { label: "Storage Box" });
  await question.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Moved to Storage Box" })).toContainText("3 items");
  await expect(bar(page)).toHaveCount(0);
  for (const name of names) {
    await expect(rowOf(page, name)).toContainText("Storage Box");
    await expect(rowOf(page, name)).not.toContainText("Warehouse");
  }
  // Nothing was gained or lost, and the item's history says who moved it.
  await expect(rowOf(page, "Chiavari Chair")).toContainText("50 each");
  await page.goto(`/#/inventory/${chairs().id}`);
  const moves = page.locator(".movement-table tbody tr");
  await expect(moves).toHaveCount(4);
  await expect(moves.filter({ hasText: "Cozy Cafe" })).toContainText("Test Admin");
});

test("the bar's controls have room at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory");
  await expect(rowOf(page, "Chiavari Chair")).toBeVisible();
  await startEditing(page);
  await select(page, names);
  await expectNoCrowding(bar(page));
  await cancelEditing(page);
});

test("someone who can't edit inventory items doesn't see Change Location", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "salesperson")!.id });
  await page.goto("/#/inventory");
  await select(page, names.slice(0, 2));
  await expect(changeLocation(page)).toHaveCount(0);
  await context.close();
});

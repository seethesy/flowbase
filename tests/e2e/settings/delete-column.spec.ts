import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { consumable } from "../fixtures";
import { seedInventory } from "../database";
import { editPage, saveAndExit, tableSettings } from "../live-edit";

// Against the real Worker and database: an Admin adds the Delete
// column to Kitchen › Ingredients; a row's trash button asks, deletes (restorable
// from Company settings › History) and never opens the row; a role that can't delete
// ingredients gets no Delete column; a refused delete shows the reason.
const kitchenStaff = seedUsers.find((user) => user.role === "kitchen_staff")!;

const edit = (page: Page) => editPage(page).click();
const save = async (page: Page) => {
  await saveAndExit(page);
};

async function addDeleteColumn(page: Page) {
  await page.goto("/#/kitchen/ingredients");
  await expect(page.getByText("Synthetic flour").first()).toBeVisible();
  await edit(page);
  const picker = await tableSettings(page);
  await picker.getByRole("checkbox", { name: "Show Delete", exact: true }).click();
  await save(page);
  await expect(page.getByRole("columnheader", { name: "Delete", exact: true })).toBeVisible();
}

test("adds Delete to Kitchen › Ingredients; a row's trash button deletes it, restorable from Archived", async ({ page }) => {
  await seedInventory({ items: [consumable("Synthetic flour", { unit: "lb" }), consumable("Synthetic sugar", { unit: "lb" })] });
  await addDeleteColumn(page);

  // Delete and Cancel: the button doesn't open the record, and Cancel keeps the row.
  await page.getByRole("button", { name: "Delete Synthetic flour" }).click();
  const confirm = page.getByRole("dialog", { name: "Delete Synthetic flour?" });
  await expect(confirm).toContainText("You can restore it from Company Settings › History.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/#\/kitchen\/ingredients$/);
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toBeVisible();

  // Delete removes it from the table and lists it in Company settings › History.
  await page.getByRole("button", { name: "Delete Synthetic flour" }).click();
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Synthetic sugar/ })).toBeVisible();
  await expect(page).toHaveURL(/#\/kitchen\/ingredients$/);

  await page.goto("/#/company-settings/history");
  const archived = page.getByRole("row", { name: /Synthetic flour/ });
  await expect(archived).toBeVisible();
  await archived.getByRole("button", { name: "Restore Synthetic flour" }).click();
  await expect(archived).toHaveCount(0);
  await page.goto("/#/kitchen/ingredients");
  await page.reload();
  await expect(page.getByText("Synthetic flour", { exact: true }).first()).toBeVisible();
});

test("a role that can't delete ingredients sees no Delete column", async ({ page, browser }) => {
  await seedInventory({ items: [consumable("Synthetic flour", { unit: "lb" })] });
  await addDeleteColumn(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: kitchenStaff.id });
  await other.goto("/#/kitchen/ingredients");
  await expect(other.getByText("Synthetic flour").first()).toBeVisible();
  await expect(other.getByRole("columnheader", { name: "Delete", exact: true })).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Delete Synthetic flour" })).toHaveCount(0);
  await context.close();
});

test("a delete the server refuses shows the reason and the row stays", async ({ page }) => {
  const flour = consumable("Synthetic flour", { unit: "lb" });
  await seedInventory({ items: [flour] });
  await addDeleteColumn(page);
  // The server's refusal for a record with linked data, as the deletions
  // endpoint returns it.
  await page.route("**/api/deletions/inventory_item", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ deleted: [], skipped: [{ id: flour.id, name: "Synthetic flour", reason: "is reserved for events" }] }),
    }),
  );
  await page.getByRole("button", { name: "Delete Synthetic flour" }).click();
  await page.getByRole("dialog", { name: "Delete Synthetic flour?" }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "is reserved for events" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toBeVisible();
});

// Company settings › History deletes a record permanently, or every one with
// Clear history, after asking.
test("deletes one record permanently, then clears the rest of the history", async ({ page }) => {
  await seedInventory({ items: [consumable("Synthetic flour", { unit: "lb" }), consumable("Synthetic sugar", { unit: "lb" }), consumable("Synthetic salt", { unit: "lb" })] });
  await addDeleteColumn(page);
  for (const name of ["Synthetic flour", "Synthetic sugar", "Synthetic salt"]) {
    await page.getByRole("button", { name: `Delete ${name}` }).click();
    await page.getByRole("dialog", { name: `Delete ${name}?` }).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
  }

  await page.goto("/#/company-settings/history");
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toBeVisible();
  // Search and the Type filter narrow the table.
  await page.getByPlaceholder("Search deleted records…").fill("sugar");
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Synthetic sugar/ })).toBeVisible();
  await page.getByPlaceholder("Search deleted records…").fill("");

  await page.getByRole("button", { name: "Delete Synthetic flour Permanently" }).click();
  const purge = page.getByRole("dialog", { name: "Delete permanently?" });
  await expect(purge).toContainText("can't be undone");
  await purge.getByRole("button", { name: "Delete Permanently" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Synthetic flour deleted permanently." })).toBeVisible();
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toHaveCount(0);

  // Clear history sits at the bottom of the card, below the table; the
  // row's Delete permanently is outlined red.
  const clearButton = page.getByRole("button", { name: "Clear History" });
  const tableBox = await page.getByRole("table").filter({ has: page.getByRole("row", { name: /Synthetic sugar/ }) }).boundingBox();
  expect((await clearButton.boundingBox())!.y).toBeGreaterThan(tableBox!.y + tableBox!.height - 1);
  await expect(page.getByRole("button", { name: "Delete Synthetic sugar Permanently" })).toHaveClass(/btn-danger-outline/);
  await page.getByRole("button", { name: "Clear History" }).click();
  const clear = page.getByRole("dialog", { name: "Permanently delete 2 records?" });
  await expect(clear).toContainText("can't be undone");
  await clear.getByRole("button", { name: "Clear History" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 records deleted permanently." })).toBeVisible();
  await expect(page.getByText("Nothing has been deleted.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Synthetic/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Clear History" })).toBeDisabled();

  await page.goto("/#/kitchen/ingredients");
  await expect(page.getByText("Synthetic sugar", { exact: true })).toHaveCount(0);
});

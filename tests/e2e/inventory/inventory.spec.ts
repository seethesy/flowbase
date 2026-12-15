import { choose } from "../dropdown";
import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "../auth-fixture";
import { chairs } from "../fixtures";
import { seedInventory } from "../database";

// The item page has no page-wide Edit; each card has its own.
const card = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`);
const editCard = (page: Page, id: string) => card(page, id).getByRole("button", { name: "Edit", exact: true }).first().click();
// A new item's Category, added from its picker (Admin).
const newCategory = async (dialog: Locator, name: string) => {
  const category = dialog.getByRole("combobox", { name: "Category", exact: true });
  await category.click();
  await dialog.getByRole("textbox", { name: "Add option" }).fill(name);
  await dialog.getByRole("button", { name: "New category" }).click();
  await expect(category).toContainText(name);
};
const saveCard = async (page: Page, id: string) => {
  await card(page, id).getByRole("button", { name: "Save", exact: true }).click();
  await expect(card(page, id).getByRole("button", { name: "Edit", exact: true }).first()).toBeVisible();
};

// These tables have no Open column; a click on a plain cell opens the row.
async function cellUnder(row: Locator, header: string) {
  await expect(row).toBeVisible();
  const headers = (await row.locator("xpath=ancestor::table[1]").locator("thead th").allTextContents()).map((text) => text.trim());
  expect(headers).not.toContain("Open");
  expect(headers).toContain(header);
  return row.getByRole("cell").nth(headers.indexOf(header));
}

test("edits rental details and maintains separate color stock on one item", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  // The item page edits in place, in the Item facts card.
  await editCard(page, "item-facts");
  const dialog = page.getByRole("dialog");
  await page
    .getByLabel("Dimensions", { exact: true })
    .fill("18 × 18 × 36 inches");
  await page
    .getByLabel("Assembly notes", { exact: true })
    .fill("Attach cushion");
  await page.getByLabel("Buffer days before", { exact: true }).fill("2");
  await page.getByLabel("Internal cost ($)", { exact: true }).fill("12.50");
  await page.getByLabel("Replacement cost ($)", { exact: true }).fill("80");
  await page.getByLabel(/^Colors/).fill("Gold\nSilver");
  await expect(
    page.getByLabel("Price ($ per unit)", { exact: true }),
  ).toBeEnabled();
  await saveCard(page, "item-facts");
  await page.reload();
  await expect(
    page.getByText("18 × 18 × 36 inches", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Attach cushion", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Record movement" }).click();
  await choose(dialog
    .getByRole("combobox", { name: "Color", exact: true }), "Silver");
  await choose(dialog
    .getByRole("combobox", { name: "Location", exact: true }), { label: "Warehouse" });
  await dialog.getByLabel("Quantity in (each)").fill("6");
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .locator(".stock-table")
      .first()
      .getByRole("row", { name: "Warehouse · Silver 6 each" }),
  ).toBeVisible();
  await expect(
    page
      .locator(".stock-table")
      .first()
      .getByRole("row", { name: "Total 56 each" }),
  ).toBeVisible();
});

test("creates and edits fixed, per-person and quoted services with includes and add-ons", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  for (const [name, basis] of [
    ["Balloon arch", "per_event"],
    ["Plasticware package", "per_guest"],
    ["Florals", "quote"],
  ]) {
    await page.goto("/#/inventory");
    await page.getByRole("button", { name: "New item", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Item *", { exact: true }).fill(name);
    // Master items read "Rental"; Stock tracking makes one a service.
    await choose(dialog
      .getByRole("combobox", { name: "Stock tracking", exact: true }), "not_stocked");
    if (basis === "quote")
      await dialog.getByLabel("Priced by quote", { exact: true }).check();
    else {
      await dialog.getByLabel("Price ($)", { exact: true }).fill("3.50");
      await choose(dialog
        .getByRole("combobox", { name: "Priced", exact: true }), basis);
    }
    await dialog
      .getByRole("button", { name: "Add component", exact: true })
      .click();
    await choose(dialog
      .getByRole("combobox", { name: "Component 1", exact: true }), chairs().id);
    await dialog.getByLabel("Component 1 quantity", { exact: true }).fill("2");
    await dialog
      .getByRole("button", { name: "Add per-person add-on", exact: true })
      .click();
    await dialog.getByLabel("Add-on 1 name", { exact: true }).fill("Upgrade");
    await dialog
      .getByLabel("Add-on 1 price ($ per guest)", { exact: true })
      .fill("0.50");
    await dialog.getByRole("button", { name: "Save item" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Services aren't stocked.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Chiavari Chair", exact: true }),
    ).toBeVisible();
    await editCard(page, "item-facts");
    await page
      .getByLabel("Description", { exact: true })
      .fill("Updated offering");
    await saveCard(page, "item-facts");
    await page.reload();
    await expect(
      page.getByText("Updated offering", { exact: true }),
    ).toBeVisible();
    if (basis === "quote")
      await expect(
        page.getByText("Priced by quote", { exact: true }),
      ).toBeVisible();
  }
});

test("creates a decor kit and a used-up Master item, filters below par and counts it", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New item", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Item *", { exact: true }).fill("Candles");
  await choose(dialog.getByRole("combobox", { name: "Stock tracking", exact: true }), "used_up");
  await expect(dialog.getByRole("combobox", { name: "Subtype", exact: true })).toHaveCount(0);
  await dialog.getByLabel(/^Par level/).fill("10");
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByRole("button", { name: "Save item" }).click();
  await expect(dialog).toHaveCount(0);
  // Saving opens the new item's page.
  await expect(page.getByRole("heading", { name: "Candles", level: 1 })).toBeVisible();
  await page.goto("/#/inventory");
  await expect(page.getByRole("row", { name: /Candles/ })).toContainText("Rental");
  await page.getByLabel("Below par only").check();
  await expect(
    page.getByRole("button", { name: "Candles", exact: true }).first(),
  ).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Start stock count" }), { label: "Warehouse" });
  await expect(page).toHaveURL(/#\/inventory\/counts\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Candles", { exact: true })).toBeVisible();
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New item", exact: true }).click();
  await dialog
    .getByLabel("Item *", { exact: true })
    .fill("Centerpiece Candle Set");
  await choose(dialog
    .getByRole("combobox", { name: "Subtype", exact: true }), "decor");
  await dialog
    .getByRole("button", { name: "Add component", exact: true })
    .click();
  await choose(dialog
    .getByRole("combobox", { name: "Component 1", exact: true }), chairs().id);
  await dialog
    .getByRole("button", { name: "Add component", exact: true })
    .click();
  await choose(dialog
    .getByRole("combobox", { name: "Component 2", exact: true }), { label: "Candles" });
  await dialog.getByRole("button", { name: "Save item" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Kit components", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Candles", exact: true }),
  ).toBeVisible();
});

test("transfers stock between locations from the item page", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  await page.goto("/#/inventory");
  // Location picks any number of locations.
  await choose(page
    .getByRole("combobox", { name: "Location", exact: true }), ["Cozy Cafe"]);
  await (await cellUnder(page.getByRole("row", { name: /Chiavari Chair/ }), "Stock")).click();
  await expect(
    page.getByRole("heading", { name: "Chiavari Chair", level: 1 }),
  ).toBeVisible();
  const stock = page.locator(".stock-table");
  await expect(
    stock.getByRole("row", { name: "Warehouse 40 each" }),
  ).toBeVisible();
  await expect(stock.getByRole("row", { name: "Cozy Cafe 10 each" })).toBeVisible();
  await expect(stock.getByRole("row", { name: "Total 50 each" })).toBeVisible();

  await page.getByRole("button", { name: "Transfer", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel(/^From location/), { label: "Warehouse" });
  await choose(dialog.getByLabel(/^To location/), { label: "Jamie's - Garage" });
  await dialog.getByLabel("Quantity (each)").fill("10");
  await dialog.getByRole("button", { name: "Transfer", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    stock.getByRole("row", { name: "Warehouse 30 each" }),
  ).toBeVisible();
  await expect(
    stock.getByRole("row", { name: "Jamie's - Garage 10 each" }),
  ).toBeVisible();
  await expect(stock.getByRole("row", { name: "Total 50 each" })).toBeVisible();

  await page.getByRole("button", { name: "Transfer", exact: true }).click();
  await choose(dialog.getByLabel(/^From location/), { label: "Cozy Cafe" });
  await choose(dialog.getByLabel(/^To location/), { label: "Vendor" });
  await dialog.getByLabel("Quantity (each)").fill("11");
  await dialog.getByRole("button", { name: "Transfer", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Cozy Cafe only has 10");
});

test("creates, edits and filters ingredients", async ({ page }) => {
  await seedInventory();
  await page.goto("/#/kitchen/ingredients");
  await page
    .getByRole("button", { name: "New ingredient", exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name *", { exact: true }).fill("Heavy Cream");
  await newCategory(dialog, "Dairy");
  await choose(dialog.getByLabel(/^Stock unit/), "qt");
  await choose(dialog.getByLabel(/^Purchase unit/), "case");
  await dialog.getByLabel("Items per case", { exact: true }).fill("6");
  await dialog.getByLabel(/^One each is about/).fill("1");
  await choose(dialog.getByLabel(/^Each size unit/), "qt");
  // A recipe unit the cream can't be converted to is flagged.
  await choose(dialog.getByLabel(/^Recipe unit/), "lb");
  await expect(dialog.getByRole("status")).toContainText(
    "Can't convert lb to case for this item.",
  );
  await choose(dialog.getByLabel(/^Recipe unit/), "cup");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByLabel(/^Unit cost/).fill("24");
  await dialog.getByLabel(/^Par level/).fill("6");
  await choose(dialog.getByLabel(/^Storage area/), { label: "Fridge" });
  // Allergens are set on dishes, not ingredients.
  await expect(dialog.getByRole("group", { name: "Allergens" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save item" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("case of 6 × 1 qt")).toBeVisible();
  await expect(page.getByText("$24.00")).toBeVisible();

  await page
    .getByRole("button", { name: "New ingredient", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name *", { exact: true }).fill("Romaine");
  await newCategory(dialog, "Produce");
  await choose(dialog.getByLabel(/^Purchase unit/), "lb");
  await dialog.getByLabel("Preferred vendor", { exact: true }).fill("Farm Co");
  await dialog.getByRole("button", { name: "Save item" }).click();
  await expect(dialog).toHaveCount(0);

  await choose(page.getByRole("combobox", { name: "Category", exact: true }), ["Dairy"]);
  await expect(page.getByRole("button", { name: "Heavy Cream" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Romaine" })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "Category", exact: true }), []);
  await page.getByLabel("Below par only").check();
  await expect(page.getByRole("button", { name: "Heavy Cream" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Romaine" })).toHaveCount(0);
  await page.getByLabel("Below par only").uncheck();
  await page.getByRole("textbox", { name: "Vendor", exact: true }).fill("farm");
  await expect(page.getByRole("button", { name: "Romaine" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Heavy Cream" })).toHaveCount(
    0,
  );
  await page.getByRole("textbox", { name: "Vendor", exact: true }).fill("");

  await (await cellUnder(page.getByRole("row", { name: /Heavy Cream/ }), "Stock")).click();
  await expect(
    page.getByRole("heading", { name: "Heavy Cream", level: 1 }),
  ).toBeVisible();
  // The preferred vendor is edited in the Purchasing card.
  await editCard(page, "purchasing");
  await page.getByLabel("Preferred vendor", { exact: true }).fill("Sysco");
  await saveCard(page, "purchasing");
  await expect(page.getByText("Sysco", { exact: true })).toBeVisible();
  await expect(page.getByText("Fridge", { exact: true })).toBeVisible();
  await expect(page.getByText("$24.00 per case")).toBeVisible();
});

test("records and corrects a stock movement from the item page", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  const stock = page.locator(".stock-table").first();
  await expect(
    stock.getByRole("row", { name: "Warehouse 40 each" }),
  ).toBeVisible();
  await expect(page.getByText("No stock movements yet.")).toBeVisible();

  await page.getByRole("button", { name: "Record movement" }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel(/^Type/), "damage_loss");
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByLabel("Quantity out (each)").fill("2");
  await dialog.getByLabel("Reason", { exact: true }).fill("Broken legs");
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    stock.getByRole("row", { name: "Warehouse 38 each" }),
  ).toBeVisible();
  const history = page.locator(".movement-table");
  await expect(history.getByRole("row")).toHaveCount(2);
  await expect(history.getByRole("row").nth(1)).toContainText("Damage / loss");
  await expect(history.getByRole("row").nth(1)).toContainText("−2");
  await expect(history.getByRole("row").nth(1)).toContainText("Broken legs");

  // The correction is a new, linked movement; the original stays.
  await history.getByRole("button", { name: /^Correct the damage/ }).click();
  await expect(dialog.getByLabel(/^Should have been/)).toHaveValue("-2");
  await dialog.getByLabel(/^Should have been/).fill("-3");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Give a reason for the correction.",
  );
  await dialog.getByLabel("Reason *").fill("Found a third");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    stock.getByRole("row", { name: "Warehouse 37 each" }),
  ).toBeVisible();
  await expect(history.getByRole("row")).toHaveCount(3);
  await expect(history.getByRole("row").nth(1)).toContainText("Correction");
  await expect(history.getByRole("row").nth(1)).toContainText("−1");
  await expect(history.getByRole("row").nth(2)).toContainText("Corrected");
  await expect(history.getByRole("row").nth(2)).toContainText("−2");
});

// Once stock has moved, the item form explains why the stock unit
// can't change, and nothing is saved.
test("explains that an item with stock history can't change its stock unit", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  await page.getByRole("button", { name: "Record movement" }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel(/^Type/), "damage_loss");
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByLabel("Quantity out (each)").fill("1");
  await dialog.getByLabel("Reason", { exact: true }).fill("Broken leg");
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await editCard(page, "item-facts");
  await choose(page.getByLabel("Stock unit", { exact: true }), "dozen");
  await card(page, "item-facts").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "stock history is recorded in each, so its stock unit can't change",
  );
  // Nothing was saved. (Other edits still saving is covered in
  // tests/db/core/concurrency.test.ts.)
  await page.reload();
  await editCard(page, "item-facts");
  await expect(page.getByLabel("Stock unit", { exact: true })).toHaveAttribute("data-value", "each");
});

import { choose } from "../dropdown";
import type { Locator } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { chairs } from "../fixtures";
import { browserDb, seedInventory } from "../database";
import { editRecord, recordHeader, saveRecord } from "../record-page";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The item page has one Edit in its header (Cancel and Save changes
// while editing), as on the client page; no card has its own.
const editItem = (page: Page) => editRecord(page, "inventory.detail");
const saveItem = (page: Page) => saveRecord(page, "inventory.detail");
// A new item's Category, added from its picker (Admin).
const newCategory = async (dialog: Locator, name: string) => {
  const category = dialog.getByRole("combobox", { name: "Category", exact: true });
  await category.click();
  await dialog.getByRole("textbox", { name: "Add Option" }).fill(name);
  await dialog.getByRole("button", { name: "New Category" }).click();
  await expect(category).toContainText(name);
};

// These tables have no Open column; a click on a plain cell opens the row.
async function cellUnder(row: Locator, header: string) {
  await expect(row).toBeVisible();
  const headers = (await row.locator("xpath=ancestor::table[1]").locator("thead th").allTextContents()).map((text) => text.trim());
  expect(headers).not.toContain("Open");
  expect(headers).toContain(header);
  return row.getByRole("cell").nth(headers.indexOf(header));
}

// New item is an add form: Item in the Required box, no line under the
// title, hints behind ⓘ, and Ratio only for the items the Pull List scales
// by guest count (Master supplies).
test("New item asks for Item under the field, hides its hints behind ⓘ and shows Ratio only for supplies", async ({ page }) => {
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/inventory/items")) posted.push(request.url());
  });
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New Item", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Item" });
  await expect(dialog.locator(".drawer-head p")).toHaveCount(0);
  await expect(dialog.getByText("Saved to Flowbase.")).toHaveCount(0);
  const required = dialog.getByRole("region", { name: "Required" });
  await expect(required.getByRole("textbox", { name: "Item", exact: true })).toBeVisible();
  await expect(required.locator(".add-form__tag")).toHaveText(["Required"]);
  expect(await required.textContent()).not.toContain("*");
  // No hint text sits under a field; Group's and Tier's sit behind ⓘ.
  await expect(dialog.locator("small")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "About Group" })).toHaveAccessibleDescription("e.g. Table Linens");
  await expect(dialog.getByRole("button", { name: "About Tier" })).toHaveAccessibleDescription("e.g. Standard, Premium");
  // A rental isn't scaled by guests: no Ratio.
  await expect(dialog.getByLabel("Ratio", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("combobox", { name: "Ratio Basis" })).toHaveCount(0);
  // A used-up Master item (a supply) is: Ratio and Ratio basis under Optional.
  await choose(dialog.getByRole("combobox", { name: "Stock Tracking", exact: true }), "used_up");
  const optional = dialog.getByRole("region", { name: "Optional" });
  await expect(optional.getByLabel("Ratio", { exact: true })).toBeVisible();
  await expect(optional.getByRole("combobox", { name: "Ratio Basis" })).toBeVisible();
  await expect(optional.getByRole("button", { name: "About Ratio" })).toHaveAccessibleDescription("e.g. 2 per guest; leave empty for category default");
  await expect(dialog.locator("small")).toHaveCount(0);
  await choose(dialog.getByRole("combobox", { name: "Stock Tracking", exact: true }), "not_stocked");
  await expect(dialog.getByLabel("Ratio", { exact: true })).toHaveCount(0);
  // Nothing red before the first press; then the message under Item.
  await expect(dialog.getByText("Enter the item's name.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Create Item" }).click();
  await expect(required.getByText("Enter the item's name.")).toBeVisible();
  await expect(required.getByRole("textbox", { name: "Item", exact: true })).toBeFocused();
  await expect(dialog.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  expect(posted).toEqual([]);
});

test("New ingredient puts Name in the Required box, reads Create ingredient and has no Ratio", async ({ page }) => {
  await seedInventory();
  await page.goto("/#/kitchen/ingredients");
  await page.getByRole("button", { name: "New Ingredient", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Ingredient" });
  await expect(dialog.getByRole("region", { name: "Required" }).getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
  await expect(dialog.locator(".drawer-head p")).toHaveCount(0);
  await expect(dialog.getByLabel("Ratio", { exact: true })).toHaveCount(0);
  await expect(dialog.locator("small")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Create Ingredient" }).click();
  await expect(dialog.getByText("Enter the item's name.")).toBeVisible();
});

// The form at 1280×800: the Required box, its labels and the footer don't
// crowd (a modal drawer, so the editor can't be open behind it); the page's
// New item button doesn't crowd with the editor open.
test("New item doesn't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New Item", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Item" });
  await dialog.getByRole("button", { name: "Create Item" }).click();
  await expectNoCrowding(dialog.getByRole("region", { name: "Required" }));
  for (const label of await dialog.locator(".add-field__label, .form-field--tipped").all()) await expectNoCrowding(label);
  await expectNoCrowding(dialog.locator(".form-actions"));
  await expect(dialog.getByRole("button", { name: "Create Item" })).toBeInViewport();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "New Item", exact: true }).first().locator(".."));
});

// A role whose new Master items need approval (Staff) still sees Submit for
// approval, and the item goes to approval instead of the catalog.
databaseTest("Staff's New item reads Submit for approval and sends the item for approval", async ({ page }) => {
  const staffUser = seedUsers.find((user) => user.role === "staff")!;
  await mockBrowserAuth(page, { userId: staffUser.id });
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New Item", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Item" });
  await expect(dialog.getByRole("button", { name: "Create Item" })).toHaveCount(0);
  await dialog.getByLabel("Item", { exact: true }).fill("Synthetic proposed lantern");
  await dialog.getByRole("button", { name: "Submit for Approval" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Submitted for Admin approval. The published item is unchanged until approval.");
  const requests = await browserDb((db) => db.select().from(s.approvalRequests));
  expect(requests.filter((request) => request.requesterId === staffUser.id && request.status === "pending")).toHaveLength(1);
  const items = await browserDb((db) => db.select({ name: s.allInventoryItems.name }).from(s.allInventoryItems));
  expect(items.map((item) => item.name)).not.toContain("Synthetic proposed lantern");
});

test("edits rental details and maintains separate color stock on one item", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  // The item page edits in place, every card at once.
  await editItem(page);
  const dialog = page.getByRole("dialog");
  await page
    .getByLabel("Dimensions", { exact: true })
    .fill("18 × 18 × 36 inches");
  await page
    .getByLabel("Assembly Notes", { exact: true })
    .fill("Attach cushion");
  await page.getByLabel("Buffer Days Before", { exact: true }).fill("2");
  await page.getByLabel("Internal Cost ($)", { exact: true }).fill("12.50");
  await page.getByLabel("Replacement Cost ($)", { exact: true }).fill("80");
  await page.getByLabel(/^Colors/).fill("Gold\nSilver");
  await expect(
    page.getByLabel("Price ($ Per Unit)", { exact: true }),
  ).toBeEnabled();
  await saveItem(page);
  await page.reload();
  await expect(
    page.getByText("18 × 18 × 36 inches", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Attach cushion", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Record Movement" }).click();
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
    await page.getByRole("button", { name: "New Item", exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Item", { exact: true }).fill(name);
    // Master items read "Rental"; Stock tracking makes one a service.
    await choose(dialog
      .getByRole("combobox", { name: "Stock Tracking", exact: true }), "not_stocked");
    if (basis === "quote")
      await dialog.getByLabel("Priced By Quote", { exact: true }).check();
    else {
      await dialog.getByLabel("Price ($)", { exact: true }).fill("3.50");
      await choose(dialog
        .getByRole("combobox", { name: "Priced", exact: true }), basis);
    }
    await dialog
      .getByRole("button", { name: "Add Component", exact: true })
      .click();
    await choose(dialog
      .getByRole("combobox", { name: "Component 1", exact: true }), chairs().id);
    await dialog.getByLabel("Component 1 Quantity", { exact: true }).fill("2");
    await dialog
      .getByRole("button", { name: "Add Per-Person Add-On", exact: true })
      .click();
    await dialog.getByLabel("Add-On 1 Name", { exact: true }).fill("Upgrade");
    await dialog
      .getByLabel("Add-On 1 Price ($ Per Guest)", { exact: true })
      .fill("0.50");
    await dialog.getByRole("button", { name: "Create Item" }).click();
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
    await editItem(page);
    await page
      .getByLabel("Description", { exact: true })
      .fill("Updated offering");
    await saveItem(page);
    await page.reload();
    await expect(
      page.getByText("Updated offering", { exact: true }),
    ).toBeVisible();
    // An offering priced by quote says so.
    await expect(
      page.getByText(basis === "quote" ? "Priced By Quote" : "Updated offering", { exact: true }),
    ).toBeVisible();
  }
});

test("creates a decor kit and a used-up Master item, filters below par and counts it", async ({
  page,
}) => {
  await seedInventory({ items: [chairs()] });
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New Item", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Item", { exact: true }).fill("Candles");
  await choose(dialog.getByRole("combobox", { name: "Stock Tracking", exact: true }), "used_up");
  await expect(dialog.getByRole("combobox", { name: "Subtype", exact: true })).toHaveCount(0);
  await dialog.getByLabel(/^Par Level/).fill("10");
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByRole("button", { name: "Create Item" }).click();
  await expect(dialog).toHaveCount(0);
  // Saving opens the new item's page.
  await expect(page.getByRole("heading", { name: "Candles", level: 1 })).toBeVisible();
  await page.goto("/#/inventory");
  await expect(page.getByRole("row", { name: /Candles/ })).toContainText("Rental");
  await page.getByLabel("Below Par Only").check();
  await expect(
    page.getByRole("button", { name: "Candles", exact: true }).first(),
  ).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Start Stock Count" }), { label: "Warehouse" });
  await expect(page).toHaveURL(/#\/inventory\/counts\/[0-9a-f-]{36}$/);
  // The list stays drawn until the count page has loaded.
  await expect(page.getByRole("heading", { name: "Count: Warehouse" })).toBeVisible();
  await expect(page.getByText("Candles", { exact: true })).toBeVisible();
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New Item", exact: true }).first().click();
  await dialog
    .getByLabel("Item", { exact: true })
    .fill("Centerpiece Candle Set");
  await choose(dialog
    .getByRole("combobox", { name: "Subtype", exact: true }), "decor");
  await dialog
    .getByRole("button", { name: "Add Component", exact: true })
    .click();
  await choose(dialog
    .getByRole("combobox", { name: "Component 1", exact: true }), chairs().id);
  await dialog
    .getByRole("button", { name: "Add Component", exact: true })
    .click();
  await choose(dialog
    .getByRole("combobox", { name: "Component 2", exact: true }), { label: "Candles" });
  await dialog.getByRole("button", { name: "Create Item" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Kit Components", exact: true }),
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
  await choose(dialog.getByLabel(/^From Location/), { label: "Warehouse" });
  await choose(dialog.getByLabel(/^To Location/), { label: "Jamie's - Garage" });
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
  await choose(dialog.getByLabel(/^From Location/), { label: "Cozy Cafe" });
  await choose(dialog.getByLabel(/^To Location/), { label: "Vendor" });
  await dialog.getByLabel("Quantity (each)").fill("11");
  await dialog.getByRole("button", { name: "Transfer", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Cozy Cafe only has 10");
});

test("counts stock from the item page", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  const stock = page.locator(".stock-table");
  await expect(stock.getByRole("row", { name: "Warehouse 40 each" })).toBeVisible();

  await page.getByRole("button", { name: "Count", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Count Stock" })).toBeVisible();
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByLabel("Counted Quantity (each)").fill("37");
  await dialog.getByRole("button", { name: "Save Count" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(stock.getByRole("row", { name: "Warehouse 37 each" })).toBeVisible();
  await expect(stock.getByRole("row", { name: "Total 47 each" })).toBeVisible();
});

test("creates, edits and filters ingredients", async ({ page }) => {
  await seedInventory();
  await page.goto("/#/kitchen/ingredients");
  await page
    .getByRole("button", { name: "New Ingredient", exact: true }).first().click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Heavy Cream");
  await newCategory(dialog, "Dairy");
  await choose(dialog.getByLabel(/^Stock Unit/), "qt");
  await choose(dialog.getByLabel(/^Purchase Unit/), "case");
  await dialog.getByLabel("Items Per Case", { exact: true }).fill("6");
  await dialog.getByLabel(/^One Each Is About/).fill("1");
  await choose(dialog.getByLabel(/^Each Size Unit/), "qt");
  // A recipe unit the cream can't be converted to is flagged.
  await choose(dialog.getByLabel(/^Recipe Unit/), "lb");
  await expect(dialog.getByRole("status")).toContainText(
    "Can't convert lb to case for this item.",
  );
  await choose(dialog.getByLabel(/^Recipe Unit/), "cup");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByLabel(/^Unit Cost/).fill("24");
  await dialog.getByLabel(/^Par Level/).fill("6");
  await choose(dialog.getByLabel(/^Storage Area/), { label: "Fridge" });
  // Allergens are set on dishes, not ingredients.
  await expect(dialog.getByRole("group", { name: "Allergens" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Create Ingredient" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("case of 6 × 1 qt")).toBeVisible();
  await expect(page.getByText("$24.00")).toBeVisible();

  await page
    .getByRole("button", { name: "New Ingredient", exact: true }).first().click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Romaine");
  await newCategory(dialog, "Produce");
  await choose(dialog.getByLabel(/^Purchase Unit/), "lb");
  await dialog.getByLabel("Preferred Vendor", { exact: true }).fill("Farm Co");
  await dialog.getByRole("button", { name: "Create Ingredient" }).click();
  await expect(dialog).toHaveCount(0);

  await choose(page.getByRole("combobox", { name: "Category", exact: true }), ["Dairy"]);
  await expect(page.getByRole("button", { name: "Heavy Cream" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Romaine" })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "Category", exact: true }), []);
  await page.getByLabel("Below Par Only").check();
  await expect(page.getByRole("button", { name: "Heavy Cream" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Romaine" })).toHaveCount(0);
  await page.getByLabel("Below Par Only").uncheck();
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
  // The preferred vendor is edited in the Purchasing card, in the page's Edit.
  await editItem(page);
  await page.getByLabel("Preferred Vendor", { exact: true }).fill("Sysco");
  await saveItem(page);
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

  await page.getByRole("button", { name: "Record Movement" }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel(/^Type/), "damage_loss");
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByLabel("Quantity Out (each)").fill("2");
  await dialog.getByLabel("Reason", { exact: true }).fill("Broken legs");
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    stock.getByRole("row", { name: "Warehouse 38 each" }),
  ).toBeVisible();
  const history = page.locator(".movement-table");
  await expect(history.getByRole("row")).toHaveCount(2);
  await expect(history.getByRole("row").nth(1)).toContainText("Damage / Loss");
  await expect(history.getByRole("row").nth(1)).toContainText("−2");
  await expect(history.getByRole("row").nth(1)).toContainText("Broken legs");

  // The correction is a new, linked movement; the original stays.
  await history.getByRole("button", { name: /^Correct the damage/ }).click();
  await expect(dialog.getByLabel(/^Should Have Been/)).toHaveValue("-2");
  await dialog.getByLabel(/^Should Have Been/).fill("-3");
  await dialog.getByRole("button", { name: "Save Correction" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Give a reason for the correction.",
  );
  await dialog.getByLabel("Reason *").fill("Found a third");
  await dialog.getByRole("button", { name: "Save Correction" }).click();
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
  await page.getByRole("button", { name: "Record Movement" }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel(/^Type/), "damage_loss");
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByLabel("Quantity Out (each)").fill("1");
  await dialog.getByLabel("Reason", { exact: true }).fill("Broken leg");
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await editItem(page);
  await choose(page.getByLabel("Stock Unit", { exact: true }), "dozen");
  await recordHeader(page, "inventory.detail").getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "stock history is recorded in each, so its stock unit can't change",
  );
  // Nothing was saved. (Other edits still saving is covered in
  // tests/db/core/concurrency.test.ts.)
  await page.reload();
  await editItem(page);
  await expect(page.getByLabel("Stock Unit", { exact: true })).toHaveAttribute("data-value", "each");
});

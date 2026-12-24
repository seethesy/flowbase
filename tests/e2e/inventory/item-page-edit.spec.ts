import { and, eq, isNull } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedInventory } from "../database";
import { chairs, consumable } from "../fixtures";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";

// The inventory item page's one Edit (page-wide, as on the client page): the
// header's Edit turns Item facts, More details and a consumable's Purchasing
// into inputs at once, with Cancel and Save changes in its place; the stock
// actions (Record movement, Count, Transfer) work with or without Edit and are
// never saved or discarded by it. A role that can't change the item sees no
// Edit. Invented data only.
const pageKey = "inventory.detail";
const header = (page: Page) => recordHeader(page, pageKey);
const itemCards = ["item-facts", "stock", "planning", "movement-history"];
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });
const masterRow = async (id: string) => (await browserDb((db) => db.select().from(s.masterInventoryItems).where(eq(s.masterInventoryItems.id, id))))[0];
const warehouseQuantity = async (itemId: string) => {
  const rows = await browserDb((db) => db.select({ quantity: s.inventoryStock.quantity, section: s.inventoryLocations.name })
    .from(s.inventoryStock).innerJoin(s.inventoryLocations, eq(s.inventoryLocations.id, s.inventoryStock.sectionId))
    .where(and(eq(s.inventoryStock.itemId, itemId), isNull(s.inventoryStock.archivedAt))));
  return rows.filter((row) => row.section === "Warehouse").reduce((sum, row) => sum + Number(row.quantity), 0);
};

// Records a loss at the Warehouse from the Stock card.
async function recordLoss(page: Page, quantity: string) {
  await block(page, "stock").getByRole("button", { name: "Record Movement" }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel(/^Type/), "damage_loss");
  await choose(dialog.getByLabel(/^Location/), { label: "Warehouse" });
  await dialog.getByLabel("Quantity Out (each)").fill(quantity);
  await dialog.getByLabel("Reason", { exact: true }).fill("Broken legs");
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("Edit shows Item facts and the kind's details at once, with Cancel and Save changes in the header and the name filled", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  await expect(page.getByRole("heading", { name: "Chiavari Chair", level: 1 })).toBeVisible();
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual([`${pageKey}.edit`, "record-header.more"]);
  await expectNoCardEdit(page, itemCards);

  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Inventory Item · Editing");
  const facts = block(page, "item-facts");
  // Item facts: the name (Item – Subitem) filled, Item and Code as inputs.
  await expect(facts.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Chiavari Chair");
  await expect(facts.getByRole("textbox", { name: "Item", exact: true })).toHaveValue("Chiavari Chair");
  await expect(facts.getByRole("textbox", { name: "Code", exact: true })).toHaveValue("CH-001");
  // More details, the rental's facts, at the same time.
  await expect(facts.getByRole("heading", { name: "More Details" })).toBeVisible();
  await expect(facts.getByLabel("Price ($ Per Unit)", { exact: true })).toBeVisible();
  // The stock actions stay, outside Edit's inputs; no card has its own Edit.
  await expect(block(page, "stock").getByRole("button", { name: "Record Movement" })).toBeVisible();
  await expectNoCardEdit(page, itemCards);
  await expect(header(page).getByRole("combobox", { name: "More", exact: true })).toBeVisible();

  await facts.getByRole("textbox", { name: "Code", exact: true }).fill("CH-831");
  await facts.getByLabel("Dimensions", { exact: true }).fill("18 × 18 × 36 inches");
  await saveRecord(page, pageKey);
  // Read, the code shows under the item's type At a glance; Item facts keeps the dimensions.
  await expect(block(page, "at-a-glance")).toContainText("CH-831");
  await expect(facts).toContainText("18 × 18 × 36 inches");
  const row = await masterRow(chairs().id);
  expect(row.code).toBe("CH-831");
  expect(row.name).toBe("Chiavari Chair");
});

// An older Master item with a name but no Item or Subitem
// opens with its name filled, and a save that leaves them alone keeps it.
test("an item with no Item or Subitem opens with its name filled and keeps it on save", async ({ page }) => {
  const lantern = { ...chairs(), id: crypto.randomUUID(), name: "Synthetic brass lantern", item: "", subitem: "", code: "", stock: [], totalQuantity: 0 };
  await seedInventory({ items: [lantern] });
  await page.goto(`/#/inventory/${lantern.id}`);
  await editRecord(page, pageKey);
  const facts = block(page, "item-facts");
  await expect(facts.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Synthetic brass lantern");
  await expect(facts.getByRole("textbox", { name: "Item", exact: true })).toHaveValue("Synthetic brass lantern");
  await facts.getByRole("textbox", { name: "Description", exact: true }).fill("Hangs from a hook");
  await saveRecord(page, pageKey);
  await expect(page.getByRole("heading", { name: "Synthetic brass lantern", level: 1 })).toBeVisible();
  const row = await masterRow(lantern.id);
  expect(row.name).toBe("Synthetic brass lantern");
  expect(row.description).toBe("Hangs from a hook");
});

test("Save changes names an emptied Item and keeps every typed value", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  await editRecord(page, pageKey);
  const facts = block(page, "item-facts");
  await facts.getByRole("textbox", { name: "Description", exact: true }).fill("Kept as typed");
  const item = facts.getByRole("textbox", { name: "Item", exact: true });
  await item.fill("");
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Item Facts › Item: Name is required; enter the item." })).toBeVisible();
  await expect(item).toHaveAttribute("aria-invalid", "true");
  await expect(item).toBeFocused();
  await expectEditing(page, pageKey);
  await expect(facts.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Kept as typed");
  await item.fill("Chiavari Chair");
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await masterRow(chairs().id)).description).toBe("Kept as typed");
});

// A Kitchen ingredient's or Bar item's name is typed: in Edit it is the
// page's title.
test("a Kitchen ingredient's name is the title's input in Edit", async ({ page }) => {
  const basil = consumable("Synthetic basil", { unit: "oz" });
  await seedInventory({ items: [basil] });
  await page.goto(`/#/inventory/${basil.id}`);
  await editRecord(page, pageKey);
  const title = header(page).getByRole("textbox", { name: "Item name" });
  await expect(title).toHaveValue("Synthetic basil");
  await expect(block(page, "item-facts").getByRole("textbox", { name: "Name", exact: true })).toHaveCount(0);
  // Purchasing's inputs show in the same Edit.
  await expect(block(page, "purchasing").getByLabel("Preferred Vendor", { exact: true })).toBeVisible();
  await title.fill("");
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Name is required." })).toBeVisible();
  await expect(title).toBeFocused();
  await title.fill("Synthetic Genovese basil");
  await saveRecord(page, pageKey);
  await expect(page.getByRole("heading", { name: "Synthetic Genovese basil", level: 1 })).toBeVisible();
});

test("Record movement works in Edit, and neither Save changes nor Cancel saves or undoes it", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  const stock = block(page, "stock").locator(".stock-table").first();
  const stockCard = block(page, "stock");
  // Outside Edit, the stock actions are there.
  for (const name of ["Record Movement", "Count", "Transfer"])
    await expect(stockCard.getByRole("button", { name, exact: true })).toBeVisible();

  await editRecord(page, pageKey);
  const facts = block(page, "item-facts");
  const description = facts.getByRole("textbox", { name: "Description", exact: true });
  await description.fill("Gold resin chair");
  for (const name of ["Record Movement", "Count", "Transfer"])
    await expect(stockCard.getByRole("button", { name, exact: true })).toBeVisible();
  await recordLoss(page, "2");
  await expect(stock.getByRole("row", { name: "Warehouse 38 each" })).toBeVisible();
  expect(await warehouseQuantity(chairs().id)).toBe(38);
  // Still editing, with the typed description.
  await expectEditing(page, pageKey);
  await expect(description).toHaveValue("Gold resin chair");
  await saveRecord(page, pageKey);
  await expect(stock.getByRole("row", { name: "Warehouse 38 each" })).toBeVisible();
  expect(await warehouseQuantity(chairs().id)).toBe(38);
  expect((await masterRow(chairs().id)).description).toBe("Gold resin chair");

  // Cancel discards the typed change, not the movement.
  await editRecord(page, pageKey);
  await description.fill("Discarded");
  await recordLoss(page, "1");
  await expect(stock.getByRole("row", { name: "Warehouse 37 each" })).toBeVisible();
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(stock.getByRole("row", { name: "Warehouse 37 each" })).toBeVisible();
  expect(await warehouseQuantity(chairs().id)).toBe(37);
  expect((await masterRow(chairs().id)).description).toBe("Gold resin chair");
});

test("with unsaved changes, leaving the item page or Cancel asks first", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  await editRecord(page, pageKey);
  const code = block(page, "item-facts").getByRole("textbox", { name: "Code", exact: true });
  await code.fill("CH-LEAVE");
  await sidebarLink(page).click();
  await answerDialog(page, "Keep Editing");
  await expect(page).toHaveURL(new RegExp(`#/inventory/${chairs().id}$`));
  await expect(code).toHaveValue("CH-LEAVE");
  await sidebarLink(page).click();
  await answerDialog(page, "Discard");
  await expect(page).not.toHaveURL(/#\/inventory\//);
  expect((await masterRow(chairs().id)).code).toBe("CH-001");
});

// The approval path stays: a role that proposes Master changes (Staff) edits
// a rental in the same Edit, and Save changes submits it for Admin approval.
databaseTest("Staff's Save changes on a Master rental is submitted for approval; the item is unchanged", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await mockBrowserAuth(page, { userId: staffUser.id });
  await page.goto(`/#/inventory/${chairs().id}`);
  await editRecord(page, pageKey);
  const facts = block(page, "item-facts");
  await expect(facts.getByText("Saving submits your changes for Admin approval.")).toBeVisible();
  await facts.getByRole("textbox", { name: "Code", exact: true }).fill("CH-PROPOSED");
  await saveRecord(page, pageKey);
  await expect(page.getByText("Submitted for Admin approval. The published item is unchanged until approval.")).toBeVisible();
  expect((await masterRow(chairs().id)).code).toBe("CH-001");
});

databaseTest("a role without write access to the item sees no Edit", async ({ browser }) => {
  const wine = consumable("Synthetic house red", { subtype: "bar", category: "Wine", bar: { brand: "", subcategory: "Red", container: "bottle", housePick: false } });
  await seedInventory({ items: [chairs(), wine] });
  // Part Time Staff reads the item page only; Staff has no Inventory write,
  // so a Bar item isn't theirs to change.
  for (const [viewer, item, name] of [[partTime, chairs().id, "Chiavari Chair"], [staffUser, wine.id, "Synthetic house red"]] as const) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await mockBrowserAuth(page, { userId: viewer.id });
    await page.goto(`/#/inventory/${item}`);
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save Changes", exact: true })).toHaveCount(0);
    await expectNoCardEdit(page, ["item-facts", "stock"]);
    await context.close();
  }
});

// A new cost can name its vendor, which goes with that price into Cost history;
// a price nobody recorded a vendor or pack for reads Unknown vendor.
test("a new cost asks for its vendor and joins Cost history with it, uncrowded at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const prosecco = consumable("Synthetic prosecco", { details: { purchaseUnit: "case", packCount: 12, unitCostCents: 2400 } });
  await seedInventory({ items: [prosecco] });
  await browserDb(async (db) => {
    await db.insert(s.vendors).values({ name: "Synthetic Harbor Wine", type: "beverage_distributor" });
    await db.insert(s.inventoryCostHistory).values({ itemId: prosecco.id, unitCostCents: 2400, source: "manual", createdAt: new Date("2026-10-01T15:00:00Z") });
  });
  await page.goto(`/#/inventory/${prosecco.id}`);
  const history = block(page, "cost-history");
  await expect(history.getByRole("row").filter({ hasText: "$24.00" })).toContainText("Unknown Vendor");

  await editRecord(page, pageKey);
  const purchasing = block(page, "purchasing");
  const vendor = purchasing.getByRole("combobox", { name: /^Vendor for This Price/ });
  await expect(vendor).toHaveCount(0);
  await purchasing.getByLabel(/^Unit Cost/).fill("30");
  await choose(vendor, { label: "Synthetic Harbor Wine" });
  await expectNoCrowding(purchasing);
  await saveRecord(page, pageKey);
  const latest = history.getByRole("row").filter({ hasText: "$30.00" });
  await expect(latest.getByRole("link", { name: "Synthetic Harbor Wine" })).toBeVisible();
  await expect(latest).toContainText("case of 12");
  await expect(history.getByRole("row").filter({ hasText: "Unknown Vendor" })).toContainText("$24.00");
  await expectNoCrowding(history);
  await startEditing(page);
  await expect(latest).toBeVisible();
  await expectNoCrowding(history);
  await cancelEditing(page);
});

test("the item page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const basil = consumable("Synthetic basil", { unit: "oz" });
  await seedInventory({ items: [chairs(), basil] });
  for (const [id, cards] of [[chairs().id, ["item-facts", "stock"]], [basil.id, ["item-facts", "purchasing", "stock"]]] as const) {
    await page.goto(`/#/inventory/${id}`);
    await editRecord(page, pageKey);
    await expectNoCrowding(page.locator(".record-page-heading"));
    for (const card of cards) await expectNoCrowding(block(page, card));
    await cancelRecord(page, pageKey);
    await startEditing(page);
    await expectNoCrowding(page.locator(".record-page-heading"));
    for (const card of cards) await expectNoCrowding(block(page, card));
    await cancelEditing(page);
  }
});

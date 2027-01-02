import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect, signedInUser } from "../auth-fixture";
import { browserDb, seedInventory } from "../database";
import { consumable } from "../fixtures";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";
import type { OrderLine } from "../../../shared/order-lists";

// The order list page's one Edit (page-wide, as on the client page). On a list
// that can still change, the header's Edit makes the title, the dates and each
// Items row editable (quantity, vendor, note, Remove), and Add items and Update
// suggestions change rows on the unsaved page; Save changes saves them in one
// request; Submit for approval with unsaved changes asks to save first. Invented
// data only.
const pageKey = "inventory.order-detail";
const listId = "e8320000-0000-4000-8000-000000000001";
const vendorId = "e8320000-0000-4000-8000-000000000002";
const listCards = ["at-a-glance", "vendors", "approval", "history"];
const header = (page: Page) => recordHeader(page, pageKey);
const vendors = (page: Page) => block(page, "vendors");
const glance = (page: Page) => block(page, "at-a-glance");
const quantity = (page: Page, item: string) => vendors(page).getByRole("spinbutton", { name: `Quantity for ${item}` });

const lineFor = (item: { id: string; name: string }, quantity: number): OrderLine => ({
  itemId: item.id, itemName: item.name, vendorId: null, vendorName: "Synthetic Farms", orderingInstructions: "",
  quantity, purchaseUnit: "case", shortage: quantity, orderBy: null, eventIds: [], eventTitles: [], note: "",
});
// A list from Synthetic Farms (typed, not in the vendor directory) with two
// lines, and Synthetic Produce Co in the directory.
async function seedList(status: "draft" | "submitted" | "ordered" = "draft", title = "") {
  const herb = consumable("Synthetic herb");
  const lemons = consumable("Synthetic lemons");
  await seedInventory({ items: [herb, lemons] });
  await browserDb(async (db) => {
    await db.insert(s.vendors).values({ id: vendorId, name: "Synthetic Produce Co", type: "food_distributor", orderingInstructions: "Order by noon." });
    await db.insert(s.orderLists).values({ id: listId, fromDate: "2026-11-01", toDate: "2026-11-30", status, title,
      lines: [lineFor(herb, 2), lineFor(lemons, 1)], createdBy: signedInUser.id, updatedBy: signedInUser.id });
  });
  return { herb, lemons };
}
const listRow = async () => (await browserDb((db) => db.select().from(s.orderLists).where(eq(s.orderLists.id, listId))))[0];
// Counts the list's PUTs from here on.
const listWrites = (page: Page) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(`/api/order-lists/${listId}`) && request.method() === "PUT") writes.push(request.url());
  });
  return writes;
};

test("Escape puts back the cell being typed in and leaves the rest of the page in Edit", async ({ page, isMobile }) => {
  test.skip(isMobile, "Escape needs a keyboard.");
  await seedList();
  await page.goto(`/#/inventory/orders/${listId}`);
  await editRecord(page, pageKey);
  await vendors(page).getByRole("textbox", { name: "Note for Synthetic herb" }).fill("Large bunches");
  await quantity(page, "Synthetic herb").fill("20");
  await page.keyboard.press("Escape");
  await expect(quantity(page, "Synthetic herb")).toHaveValue("2");
  await expect(vendors(page).getByRole("textbox", { name: "Note for Synthetic herb" })).toHaveValue("Large bunches");
  await expectEditing(page, pageKey);
  // With the cell as it was, the next press cancels the page, which has a note to lose.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog", { name: "Discard your unsaved changes?" })).toBeVisible();
});

test("Edit makes the item rows editable, with Cancel and Save changes in the header and no Save edits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { herb } = await seedList();
  await page.goto(`/#/inventory/orders/${listId}`);
  await expect(header(page).locator("h1")).toHaveText(/^Order List/);
  // The header rule: Submit for approval (the main action), Edit, then More.
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["order-lists.order-list-detail.submit-for-approval", "inventory.order-detail.edit", "record-header.more"]);
  await expect(page.getByRole("button", { name: "Save edits" })).toHaveCount(0);
  // Read, the rows have no inputs.
  await expect(vendors(page).getByRole("spinbutton")).toHaveCount(0);
  await expect(vendors(page).getByRole("textbox")).toHaveCount(0);
  await expectNoCardEdit(page, listCards);

  const writes = listWrites(page);
  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Order List · Editing");
  await expect(page.getByRole("button", { name: "Save edits" })).toHaveCount(0);
  await expect(quantity(page, "Synthetic herb")).toHaveValue("2");
  await expect(vendors(page).getByRole("textbox", { name: "Note for Synthetic herb" })).toHaveValue("");
  await expect(vendors(page).getByRole("combobox", { name: "Vendor for Synthetic herb" })).toBeVisible();
  await expect(vendors(page).getByRole("button", { name: "Remove Synthetic lemons" })).toBeVisible();
  await expectNoCardEdit(page, listCards);

  // One Save changes: a quantity, a note, another vendor and a removed row.
  await quantity(page, "Synthetic herb").fill("3");
  await vendors(page).getByRole("textbox", { name: "Note for Synthetic herb" }).fill("Large bunches");
  await choose(vendors(page).getByRole("combobox", { name: "Vendor for Synthetic herb" }), { label: "Synthetic Produce Co" });
  // The row moves to its new vendor's card, with that vendor's instructions.
  const produce = vendors(page).locator(".order-vendor").filter({ has: page.getByRole("heading", { name: "Synthetic Produce Co", exact: true }) });
  await expect(produce).toContainText("Order by noon.");
  await vendors(page).getByRole("button", { name: "Remove Synthetic lemons" }).click();
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  const row = await listRow();
  expect(row.lines).toHaveLength(1);
  expect(row.lines[0]).toMatchObject({ itemId: herb.id, quantity: 3, note: "Large bunches",
    vendorId, vendorName: "Synthetic Produce Co", orderingInstructions: "Order by noon." });
  await expect(vendors(page).getByRole("row", { name: /Synthetic herb/ })).toContainText("Large bunches");
  await expect(vendors(page).getByRole("row", { name: /Synthetic lemons/ })).toHaveCount(0);
});

test("Save changes names the quantity that stops it and keeps every typed value", async ({ page }) => {
  await seedList();
  await page.goto(`/#/inventory/orders/${listId}`);
  const writes = listWrites(page);
  await editRecord(page, pageKey);
  await vendors(page).getByRole("textbox", { name: "Note for Synthetic lemons" }).fill("Kept as typed");
  await quantity(page, "Synthetic herb").fill("");
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Synthetic Farms › Synthetic herb: enter a purchase quantity of 0 or more." })).toBeVisible();
  await expect(quantity(page, "Synthetic herb")).toHaveAttribute("aria-invalid", "true");
  await expect(quantity(page, "Synthetic herb")).toBeFocused();
  await expectEditing(page, pageKey);
  await expect(vendors(page).getByRole("textbox", { name: "Note for Synthetic lemons" })).toHaveValue("Kept as typed");
  expect(writes).toHaveLength(0);
});

test("Add items adds rows to the unsaved page; Cancel leaves the list as it was, Save changes keeps them", async ({ page }) => {
  await seedList();
  await seedInventory({ items: [consumable("Synthetic limes", { subtype: "supply", onHand: 1, details: { parLevel: 6 } })] });
  await page.goto(`/#/inventory/orders/${listId}`);
  const writes = listWrites(page);
  const addLimes = async () => {
    await vendors(page).getByRole("button", { name: "Add Items", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Add Items" });
    await drawer.getByRole("button", { name: "Add Synthetic limes to Order List" }).click();
    await expect(drawer.getByText("Added to the list. Save changes to keep it.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  };
  // Add items starts Edit when the page isn't in it.
  await addLimes();
  await expectEditing(page, pageKey);
  await expect(quantity(page, "Synthetic limes")).toBeVisible();
  expect(writes).toHaveLength(0);
  expect((await listRow()).lines).toHaveLength(2);
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(vendors(page).getByRole("row", { name: /Synthetic limes/ })).toHaveCount(0);

  await editRecord(page, pageKey);
  await addLimes();
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  expect((await listRow()).lines.map((line) => line.itemName)).toEqual(["Synthetic herb", "Synthetic lemons", "Synthetic limes"]);
  await expect(vendors(page).getByRole("row", { name: /Synthetic limes/ })).toBeVisible();
});

test("Add items finds an item above par and adds it in the quantity typed", async ({ page }) => {
  await seedList();
  await seedInventory({ items: [consumable("Synthetic foil", { subtype: "supply", onHand: 50, details: { parLevel: 10 } })] });
  await page.goto(`/#/inventory/orders/${listId}`);
  await vendors(page).getByRole("button", { name: "Add Items", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Add Items" });
  const row = drawer.getByRole("row", { name: /Synthetic foil/ });
  await expect(row).toContainText("50 each");
  await expect(row).toContainText("10 each");
  await row.getByRole("spinbutton", { name: "Order Quantity for Synthetic foil" }).fill("4");
  // A quantity not added yet is asked about before the dialog closes; an added one isn't.
  await drawer.getByRole("button", { name: "Close Dialog" }).click();
  await answerDialog(page, "Keep Editing");
  await row.getByRole("button", { name: "Add Synthetic foil to Order List" }).click();
  await expect(drawer.getByText("Added to the list. Save changes to keep it.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(quantity(page, "Synthetic foil")).toHaveValue("4");
  await saveRecord(page, pageKey);
  expect((await listRow()).lines.find((line) => line.itemName === "Synthetic foil")).toMatchObject({ quantity: 4, byHand: true });
  await expect(vendors(page).getByRole("row", { name: /Synthetic foil/ })).toContainText("Added by Hand");
});

test("Add items puts several selected items on the unsaved page from the bar in its dialog", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedList();
  await seedInventory({ items: ["Synthetic limes", "Synthetic mint"].map((name) => consumable(name, { subtype: "supply", onHand: 1, details: { parLevel: 6 } })) });
  await page.goto(`/#/inventory/orders/${listId}`);
  await vendors(page).getByRole("button", { name: "Add Items", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Add Items" });
  for (const name of [/Synthetic limes/, /Synthetic mint/])
    await drawer.getByRole("row", { name }).getByRole("cell").nth(1).click({ modifiers: ["ControlOrMeta"] });
  const bar = drawer.getByRole("toolbar", { name: "Selected Rows" });
  await expect(bar).toContainText("2 Selected");
  await bar.getByRole("button", { name: "Add to Order List" }).click();
  await expect(drawer.getByText("Added to the list. Save changes to keep it.")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await page.keyboard.press("Escape");
  for (const name of ["Synthetic limes", "Synthetic mint"]) await expect(quantity(page, name)).toBeVisible();
  expect((await listRow()).lines).toHaveLength(2);
});

test("Submit for approval with unsaved quantity changes asks to save first, and never submits the old quantities", async ({ page }) => {
  const { herb } = await seedList();
  await page.goto(`/#/inventory/orders/${listId}`);
  await editRecord(page, pageKey);
  await quantity(page, "Synthetic herb").fill("5");
  const submit = header(page).getByRole("button", { name: "Submit for Approval" });
  await submit.click();
  await expect(page.getByRole("alertdialog", { name: "Save your changes first?" })).toBeVisible();
  // Keep editing: nothing is saved or submitted, and the typed value stays.
  await answerDialog(page, "Keep Editing");
  await expectEditing(page, pageKey);
  await expect(quantity(page, "Synthetic herb")).toHaveValue("5");
  let row = await listRow();
  expect(row.status).toBe("draft");
  expect(row.lines.find((line) => line.itemId === herb.id)?.quantity).toBe(2);
  // Save and submit: the new quantity is saved, then the list goes for approval.
  await submit.click();
  await answerDialog(page, "Save and Submit");
  await expect(page.getByText("Edits are locked until Admin approves or rejects this list.")).toBeVisible();
  row = await listRow();
  expect(row.status).toBe("submitted");
  expect(row.lines.find((line) => line.itemId === herb.id)?.quantity).toBe(5);
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("a submitted order list shows no Edit", async ({ page }) => {
  await seedList("submitted");
  await page.goto(`/#/inventory/orders/${listId}`);
  await expect(header(page).locator("h1")).toHaveText(/^Order List/);
  await expect(page.getByText("Edits are locked until Admin approves or rejects this list.")).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(header(page).getByRole("button", { name: "Submit for Approval" })).toHaveCount(0);
  await expect(vendors(page).getByRole("button", { name: "Add Items" })).toHaveCount(0);
  await expect(vendors(page).getByRole("spinbutton")).toHaveCount(0);
  await expectNoCardEdit(page, listCards);
});

test("a title names the list on its page, in its breadcrumb, in the list, in its approval request and on the print", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedList();
  await page.goto(`/#/inventory/orders/${listId}`);
  await expect(header(page).locator("h1")).toHaveText("Order List Nov 1 – Nov 30");
  const writes = listWrites(page);
  await editRecord(page, pageKey);
  await header(page).getByRole("textbox", { name: "Title" }).fill("Holiday Restock");
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  await expect(header(page).locator("h1")).toHaveText("Holiday Restock");
  await expect(header(page).getByText("Nov 1 – Nov 30")).toBeVisible();
  expect(await listRow()).toMatchObject({ title: "Holiday Restock", fromDate: "2026-11-01", toDate: "2026-11-30" });
  expect((await listRow()).lines.map((line) => line.quantity)).toEqual([2, 1]);
  await expect(block(page, "history")).toContainText("added the title Holiday Restock");
  await page.emulateMedia({ media: "print" });
  await expect(header(page).locator("h1")).toBeVisible();
  await expect(header(page).getByText("Nov 1 – Nov 30")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Holiday Restock");

  await header(page).getByRole("button", { name: "Submit for Approval" }).click();
  await expect(page.getByText("Edits are locked until Admin approves or rejects this list.")).toBeVisible();
  await page.goto("/#/inventory/order");
  await expect(page.getByRole("row", { name: /Holiday Restock/ })).toContainText("Nov 1 – Nov 30");
  await page.goto("/#/inventory/order/approvals");
  await expect(page.getByRole("row", { name: /Order List: Holiday Restock \(Nov 1 – Nov 30\)/ })).toBeVisible();
});

test("a To date before From is refused under its box, and nothing is saved until it is right", async ({ page }) => {
  await seedList();
  await page.goto(`/#/inventory/orders/${listId}`);
  const writes = listWrites(page);
  await editRecord(page, pageKey);
  await glance(page).getByLabel("To", { exact: true }).fill("2026-10-31");
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(glance(page).locator('[data-edit-field="to"]').getByRole("alert")).toHaveText("End date must be on or after start date.");
  await expect(glance(page).getByLabel("To", { exact: true })).toBeFocused();
  await expectEditing(page, pageKey);
  expect(writes).toHaveLength(0);
  await glance(page).getByLabel("To", { exact: true }).fill("2026-12-07");
  await expect(glance(page).getByRole("alert")).toHaveCount(0);
  await saveRecord(page, pageKey);
  expect(await listRow()).toMatchObject({ fromDate: "2026-11-01", toDate: "2026-12-07" });
  await expect(header(page).locator("h1")).toHaveText("Order List Nov 1 – Dec 7");
});

test("Update Suggestions shows what the dates need before it changes the unsaved page", async ({ page }) => {
  await seedList();
  await seedInventory({ items: [consumable("Synthetic limes", { subtype: "supply", onHand: 1, details: { parLevel: 6 } })] });
  await page.goto(`/#/inventory/orders/${listId}`);
  const writes = listWrites(page);
  await expect(vendors(page).getByRole("button", { name: "Update Suggestions" })).toHaveCount(0);
  await editRecord(page, pageKey);
  const open = async () => {
    await vendors(page).getByRole("button", { name: "Update Suggestions" }).click();
    return page.getByRole("dialog", { name: "Update Suggestions" });
  };
  const preview = await open();
  await expect(preview.getByRole("row", { name: /Synthetic limes/ })).toContainText("Not on the list");
  // Cancel leaves the page as it was.
  await preview.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect(quantity(page, "Synthetic limes")).toHaveCount(0);
  await (await open()).getByRole("button", { name: "Update List" }).click();
  await expect(quantity(page, "Synthetic limes")).toBeVisible();
  expect(writes).toHaveLength(0);
  await saveRecord(page, pageKey);
  expect((await listRow()).lines.map((line) => line.itemName)).toEqual(["Synthetic herb", "Synthetic lemons", "Synthetic limes"]);
});

test("a list with orders keeps its title and dates: it shows no Edit", async ({ page }) => {
  await seedList("ordered", "Holiday Restock");
  await page.goto(`/#/inventory/orders/${listId}`);
  await expect(header(page).locator("h1")).toHaveText("Holiday Restock");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveCount(0);
  await expect(glance(page).getByLabel("To", { exact: true })).toHaveCount(0);
});

test("the order list page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedList("draft", "Holiday Restock");
  await seedInventory({ items: [consumable("Synthetic limes", { subtype: "supply", onHand: 1, details: { parLevel: 6 } })] });
  await page.goto(`/#/inventory/orders/${listId}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(glance(page));
  await expectNoCrowding(vendors(page));
  await vendors(page).getByRole("button", { name: "Update Suggestions" }).click();
  const preview = page.getByRole("dialog", { name: "Update Suggestions" });
  await expect(preview.getByRole("row", { name: /Synthetic limes/ })).toBeVisible();
  await expectNoCrowding(preview);
  await preview.getByRole("button", { name: "Cancel", exact: true }).click();
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(glance(page));
  await expectNoCrowding(vendors(page));
  await cancelEditing(page);
});

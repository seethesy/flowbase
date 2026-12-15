import { test, expect } from "../auth-fixture";
import { juniper, fallGala, chairs, consumable } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { utcToBusinessTime } from "../../../shared/time";
import { attachments, orderLists, proposals } from "../../../worker/db/schema";
import type { Locator, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { saveAndExit, startEditing, tableSettings } from "../live-edit";

async function saveInline(page: Page, path: string, method = "PUT") {
  const saved = page.waitForResponse((response) =>
    response.url().includes(path) && response.request().method() === method,
  );
  await page.locator("tbody tr input.table-edit-input").press("Enter");
  expect((await saved).ok()).toBeTruthy();
}

// The cell under a column header in the row whose name matches (FLOW-275).
async function cellOf(page: Page, row: RegExp, header: string) {
  await expect(page.getByRole("row", { name: row })).toBeVisible();
  const headers = (await page.locator("thead th").allTextContents())
    .map((text) => text.replace(/[↑↓]/g, "").trim());
  const index = headers.indexOf(header);
  expect(index, `column ${header} in ${headers.join(", ")}`).toBeGreaterThanOrEqual(0);
  return page.getByRole("row", { name: row }).getByRole("cell").nth(index);
}
// Opens an inline dropdown cell, picks an option and waits for the save.
async function pickInline(page: Page, trigger: Locator, option: string, path: string, method = "PATCH") {
  const saved = page.waitForResponse((response) =>
    response.url().includes(path) && response.request().method() === method,
  );
  await trigger.click();
  await page.getByRole("listbox").last().getByRole("option", { name: option, exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
}

test("client table saves an inline field; the name opens the client (FLOW-369)", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/sales/network");
  const row = page.getByRole("row", { name: /Juniper & Co\./ });
  await expect(page.getByRole("columnheader", { name: "Open" })).toHaveCount(0);
  await row.getByRole("cell").last().getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("vip");
  await saveInline(page, `/api/clients/${juniper().id}`);
  await expect(page.getByRole("row", { name: /vip/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("row", { name: /vip/ })).toBeVisible();
  await page.getByRole("row", { name: /Juniper & Co\./ }).getByRole("cell").first().click();
  await expect(page.getByRole("heading", { name: "Juniper & Co.", level: 1 })).toBeVisible();
});

test("event table saves an inline field on the client page (FLOW-373: the calendar's table is read-only)", async ({ page }) => {
  const event = { ...fallGala(), date: utcToBusinessTime(new Date()).date };
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto(`/#/clients/${juniper().id}`);
  const cell = await cellOf(page, /Fall gala/, "Guests");
  await cell.getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("140");
  await saveInline(page, `/api/events/${event.id}`);
  await page.reload();
  await expect(await cellOf(page, /Fall gala/, "Guests")).toHaveText("140");
});

test("venue table saves an inline address", async ({ page }) => {
  await page.goto("/#/sales/network?view=venues");
  await page.getByRole("button", { name: "New venue", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Name *", { exact: true }).fill("Synthetic venue");
  await drawer.getByRole("button", { name: "Save venue" }).click();
  await expect(page).toHaveURL(/#\/venues\/[^/]+$/);
  await page.goto("/#/sales/network?view=venues");
  const row = page.getByRole("row", { name: /Synthetic venue/ });
  // FLOW-369: no Open column, so Address is the second cell.
  await row.getByRole("cell").nth(1).getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("100 Test Lane");
  await saveInline(page, "/api/venues/");
  await page.reload();
  await expect(page.getByRole("row", { name: /100 Test Lane/ })).toBeVisible();
});

test("Inventory, Ingredient and Bar tables save inline item names", async ({ page }) => {
  await seedInventory({ items: [
    chairs(), consumable("Synthetic herb"),
    consumable("Synthetic spirit", { subtype: "bar", category: "Liquor",
      bar: { brand: "Synthetic", subcategory: "Vodka", container: "bottle", housePick: false } }),
  ] });
  for (const [path, before, after] of [
    ["/inventory", "Chiavari Chair", "Banquet Chair"],
    ["/kitchen/ingredients", "Synthetic herb", "Synthetic basil"],
    ["/inventory/bar", "Synthetic spirit", "Synthetic vodka"],
  ]) {
    await page.goto(`/#${path}`);
    const row = page.getByRole("row", { name: new RegExp(before) });
    // Master Inventory now also offers the base Item as a column (FLOW-485).
    // Edit the first, display-name column when both carry the same text.
    await row.getByRole("button", { name: before }).first().click();
    await page.locator("tbody tr input.table-edit-input").fill(after);
    await saveInline(page, "/api/inventory/items/", "PATCH");
    await page.reload();
    await expect(page.getByRole("row", { name: new RegExp(after) })).toBeVisible();
  }
});

// FLOW-441: the task lists show the title as a link to the task; it is renamed
// only on the Task details page. Other inline edits stay (AC3).
test("task list opens the task from its title, which is renamed on the Task details page", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Pack crates");
  await drawer.getByRole("button", { name: "Add task" }).click();
  const row = page.getByRole("region", { name: "Tasks" }).getByRole("row", { name: /Pack crates/ });
  await expect(row.getByRole("button", { name: "Rename Pack crates" })).toHaveCount(0);
  // AC1: the title opens the Task details page; no input appears.
  await row.getByRole("link", { name: "Pack crates" }).click();
  await expect(page).toHaveURL(/#\/tasks\/[0-9a-f-]{36}$/);
  await expect(page.locator("tbody tr input.table-edit-input")).toHaveCount(0);
  // AC2: rename it on the Task details page (the Details card's Edit since
  // FLOW-609); the list shows the new title.
  const details = page.locator('[data-block-id="details"]');
  await details.getByRole("button", { name: "Edit", exact: true }).click();
  await details.getByRole("textbox", { name: "Task title", exact: true }).fill("Pack checked crates");
  const saved = page.waitForResponse((response) =>
    response.url().includes("/api/tasks/") && response.request().method() === "PATCH",
  );
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByRole("heading", { name: "Pack checked crates", level: 1 })).toBeVisible();
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("link", { name: "Pack checked crates" })).toBeVisible();
});

test("SOP library saves an inline title", async ({ page }) => {
  await page.goto("/#/sops/new");
  await page.getByLabel("SOP title", { exact: true }).fill("Set up tables");
  await page.getByLabel("Category").fill("Production");
  await page.getByRole("textbox", { name: "SOP content" }).fill("Inspect each table.");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Set up tables", level: 1 })).toBeVisible();
  await page.goto("/#/sops");
  const row = page.getByRole("row", { name: /Set up tables/ });
  await row.getByRole("button", { name: "Set up tables" }).click();
  await page.locator("tbody tr input.table-edit-input").fill("Set up guest tables");
  await saveInline(page, "/api/sops/");
  await page.reload();
  await expect(page.getByRole("row", { name: /Set up guest tables/ })).toBeVisible();
});

// FLOW-369: the vendor's name opens it (renamed on its page); no Open column.
test("vendor table opens a vendor from its name", async ({ page }) => {
  await page.goto("/#/vendors");
  await page.getByRole("button", { name: "New vendor", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Name *", { exact: true }).fill("Synthetic distributor");
  await drawer.getByRole("button", { name: "Save vendor" }).click();
  await expect(page).toHaveURL(/#\/vendors\/[^/]+$/);
  await page.goto("/#/vendors");
  const row = page.getByRole("row", { name: /Synthetic distributor/ });
  await expect(page.getByRole("columnheader", { name: "Open" })).toHaveCount(0);
  await row.getByRole("button", { name: "Synthetic distributor" }).click();
  await expect(page).toHaveURL(/#\/vendors\/[^/]+$/);
});

test("recipe table saves an inline dish name", async ({ page }) => {
  await page.goto("/#/recipes");
  await page.getByRole("button", { name: "New recipe", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Name *", { exact: true }).fill("Synthetic dish");
  await drawer.getByRole("button", { name: "Save recipe" }).click();
  await expect(page).toHaveURL(/#\/recipes\/[^/]+$/);
  await page.goto("/#/recipes");
  const row = page.getByRole("row", { name: /Synthetic dish/ });
  await row.getByRole("button", { name: "Synthetic dish" }).click();
  await page.locator("tbody tr input.table-edit-input").fill("Synthetic entrée");
  await saveInline(page, "/api/recipes/");
  await page.reload();
  await expect(page.getByRole("row", { name: /Synthetic entrée/ })).toBeVisible();
});

// FLOW-275: the remaining stored fields on Inventory, Ingredients and Bar.
test("Inventory, Ingredient and Bar tables save the remaining item fields inline", async ({ page }) => {
  await seedInventory({ items: [
    chairs(), consumable("Synthetic herb"),
    consumable("Synthetic spirit", { subtype: "bar", category: "Liquor",
      bar: { brand: "Synthetic", subcategory: "Vodka", container: "bottle", housePick: false } }),
  ] });
  await page.goto("/#/inventory");
  await (await cellOf(page, /Chiavari Chair/, "Group")).getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("Ballroom chairs");
  await saveInline(page, "/api/inventory/items/", "PATCH");
  await page.reload();
  await expect(await cellOf(page, /Chiavari Chair/, "Group")).toHaveText("Ballroom chairs");

  await page.goto("/#/kitchen/ingredients");
  await pickInline(page, (await cellOf(page, /Synthetic herb/, "Recipe unit")).getByRole("button"), "tbsp", "/api/inventory/items/");
  await page.reload();
  await expect(await cellOf(page, /Synthetic herb/, "Recipe unit")).toHaveText("tbsp");

  await page.goto("/#/inventory/bar");
  await pickInline(page, (await cellOf(page, /Synthetic spirit/, "Tier")).getByRole("button"), "Premium", "/api/inventory/items/");
  await pickInline(page, (await cellOf(page, /Synthetic spirit/, "Container")).getByRole("button"), "Keg", "/api/inventory/items/");
  await (await cellOf(page, /Synthetic spirit/, "Distributor")).getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("Synthetic distributor");
  await saveInline(page, "/api/inventory/items/", "PATCH");
  await page.reload();
  await expect(await cellOf(page, /Synthetic spirit/, "Tier")).toHaveText("Premium");
  await expect(await cellOf(page, /Synthetic spirit/, "Container")).toHaveText("Keg");
  await expect(await cellOf(page, /Synthetic spirit/, "Distributor")).toHaveText("Synthetic distributor");
});

test("All tasks saves a task's priority and position in place", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Stack chairs");
  await drawer.getByRole("button", { name: "Add task" }).click();
  await expect(drawer).toHaveCount(0);
  // All tasks is the task table (FLOW-345): Priority and Position edit in place.
  await pickInline(page, (await cellOf(page, /Stack chairs/, "Priority")).getByRole("button"), "High", "/api/tasks/");
  const saved = page.waitForResponse((response) =>
    response.url().includes("/api/tasks/") && response.request().method() === "PATCH",
  );
  await (await cellOf(page, /Stack chairs/, "Position")).getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("Server");
  await page.locator("tbody tr input.table-edit-input").press("Enter");
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(await cellOf(page, /Stack chairs/, "Priority")).toHaveText("High");
  await expect(await cellOf(page, /Stack chairs/, "Position")).toHaveText("Server");
});

test("the Sales tracker renames a proposal in place and the name persists", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const proposalId = "f0000000-0000-4000-8000-000000000075";
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: proposalId, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", notes: "Keep these notes" });
  });
  // The Sales tracker is under Sales › Analytics (FLOW-340).
  await page.goto("/#/sales/analytics");
  const row = page.getByRole("row", { name: /Gala proposal/ });
  await row.getByTitle("Proposal title").click();
  await row.getByRole("textbox", { name: "Proposal title" }).fill("Gala proposal v2");
  await saveInline(page, `/api/proposals/${proposalId}`);
  await page.reload();
  await expect(page.getByTitle("Proposal title")).toHaveText("Gala proposal v2");
  // The save kept the proposal's notes.
  await expect.poll(() => browserDb(async (db) =>
    (await db.select({ notes: proposals.notes }).from(proposals))[0]?.notes)).toBe("Keep these notes");
});

test("Purchasing saves an order line's note on blur", async ({ page }) => {
  const herb = consumable("Synthetic herb");
  await seedInventory({ items: [herb] });
  const listId = await browserDb(async (db) => {
    const [row] = await db.insert(orderLists).values({ fromDate: "2026-11-01", toDate: "2026-11-30", status: "draft",
      lines: [{ itemId: herb.id, itemName: "Synthetic herb", vendorId: null, vendorName: "Synthetic vendor",
        orderingInstructions: "", quantity: 2, purchaseUnit: "case", shortage: 2,
        orderBy: null, eventIds: [], eventTitles: [], note: "" }] }).returning();
    return row.id;
  });
  await page.goto(`/#/inventory/orders/${listId}`);
  const note = page.getByLabel("Note for Synthetic herb");
  await note.fill("Ask for the large bunches");
  const saved = page.waitForResponse((response) =>
    response.url().includes(`/api/order-lists/${listId}`) && response.request().method() === "PUT",
  );
  await note.press("Enter");
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByLabel("Note for Synthetic herb")).toHaveValue("Ask for the large bunches");
});

// FLOW-275: how an ingredient is bought, saved inline and still there after a reload.
test("Ingredients save how an item is bought inline", async ({ page }) => {
  await seedInventory({ items: [consumable("Synthetic thyme", { details: { purchaseUnit: "each", packCount: null } })] });
  await page.goto("/#/kitchen/ingredients");
  // FLOW-728: Pack count starts hidden; Columns shows it.
  await startEditing(page);
  await (await tableSettings(page)).getByRole("checkbox", { name: "Show Pack count", exact: true }).click();
  await saveAndExit(page);
  // A case needs its pack count first.
  await (await cellOf(page, /Synthetic thyme/, "Pack count")).getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("6");
  await saveInline(page, "/api/inventory/items/", "PATCH");
  await pickInline(page, (await cellOf(page, /Synthetic thyme/, "Bought as")).getByRole("button"), "case", "/api/inventory/items/");
  await page.reload();
  await expect(await cellOf(page, /Synthetic thyme/, "Bought as")).toContainText("case of 6");
  await expect(await cellOf(page, /Synthetic thyme/, "Pack count")).toHaveText("6");
});

test("event table changes an event's status with the pill dropdown", async ({ page }) => {
  const event = { ...fallGala(), date: utcToBusinessTime(new Date()).date };
  await seedRecords({ clients: [juniper()], events: [event] });
  // A client's Events card (the calendar's table is read-only, FLOW-373).
  await page.goto(`/#/clients/${juniper().id}`);
  await pickInline(page, page.getByRole("combobox", { name: "Status for Fall gala" }), "Negotiation", `/api/events/${event.id}/status`, "POST");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Status for Fall gala" })).toHaveAttribute("data-value", "negotiation");
});

test("an event's Tasks section changes a task's status in place", async ({ page }) => {
  const event = { ...fallGala(), date: "2026-09-17", startTime: "18:00" };
  await seedRecords({ clients: [juniper()], events: [event] });
  // FLOW-601: the event's Tasks card is on Operations.
  await page.goto(`/#/events/${event.id}/operations`);
  await page.getByRole("button", { name: "Add task", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Fold napkins");
  await drawer.getByRole("button", { name: "Add task" }).click();
  await expect(drawer).toHaveCount(0);
  // FLOW-719: the Tasks card is the shared task table.
  const tasks = page.getByRole("region", { name: "Event tasks" });
  const status = async () => {
    await expect(tasks.getByRole("row", { name: /Fold napkins/ })).toBeVisible();
    const headers = (await tasks.locator("thead th").allTextContents()).map((text) => text.replace(/[↑↓]/g, "").trim());
    return tasks.getByRole("row", { name: /Fold napkins/ }).getByRole("cell").nth(headers.indexOf("Status"));
  };
  await pickInline(page, (await status()).getByRole("button"), "In progress", "/api/tasks/");
  await page.reload();
  await expect(await status()).toHaveText("In progress");
});

test("Documents table saves an inline name after reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  // Every stored document carries its document id (FLOW-263; migration 0066).
  const documentId = randomUUID();
  const [document] = await browserDb((db) => db.insert(attachments).values({
    id: documentId, documentId, recordType: "client", recordId: juniper().id, fileName: "synthetic-menu.pdf",
    displayName: "Synthetic menu", docType: "other", status: "ready", variants: [],
  }).returning());
  await page.goto("/#/documents");
  await page.getByRole("row", { name: /Synthetic menu/ }).getByRole("button", { name: "Synthetic menu" }).click();
  await page.locator("tbody tr input.table-edit-input").fill("Synthetic tasting menu");
  await saveInline(page, `/api/documents/${document.id}`, "PATCH");
  await page.reload();
  await expect(page.getByRole("row", { name: /Synthetic tasting menu/ })).toBeVisible();
});

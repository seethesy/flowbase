import { test, expect } from "../auth-fixture";
import { juniper, fallGala, chairs, consumable } from "../fixtures";
import { browserDb, seedInventory, seedRecords, leadIdOf } from "../database";
import { utcToBusinessTime } from "../../../shared/time";
import { attachments, proposals } from "../../../worker/db/schema";
import type { Locator, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { saveAndExit, startEditing, tableSettings } from "../live-edit";
import { choose } from "../dropdown";

async function saveInline(page: Page, path: string, method = "PUT") {
  const saved = page.waitForResponse((response) =>
    response.url().includes(path) && response.request().method() === method,
  );
  await page.locator("tbody tr input.table-edit-input").press("Enter");
  expect((await saved).ok()).toBeTruthy();
}

// The cell under a column header in the row whose name matches.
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

test("client table saves an inline field; the name opens the client", async ({ page }) => {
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

test("event table saves an inline field on the client page (the calendar's table is read-only)", async ({ page }) => {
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
  await page.getByRole("button", { name: "New Venue", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Name", { exact: true }).fill("Synthetic venue");
  await drawer.getByRole("button", { name: "Create Venue" }).click();
  await expect(page).toHaveURL(/#\/venues\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Synthetic venue", level: 1 })).toBeVisible();
  await page.goto("/#/sales/network?view=venues");
  const row = page.getByRole("row", { name: /Synthetic venue/ });
  // No Open column, so Address is the second cell.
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
    // Master Inventory now also offers the base Item as a column.
    // Edit the first, display-name column when both carry the same text.
    await row.getByRole("button", { name: before }).first().click();
    await page.locator("tbody tr input.table-edit-input").fill(after);
    await saveInline(page, "/api/inventory/items/", "PATCH");
    await page.reload();
    await expect(page.getByRole("row", { name: new RegExp(after) })).toBeVisible();
  }
});

// The task lists show the title as a link to the task; it is renamed
// only on the Task details page. Other inline edits stay.
test("task list opens the task from its title, which is renamed on the Task details page", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Pack crates");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  const row = page.getByRole("region", { name: "Tasks" }).getByRole("row", { name: /Pack crates/ });
  await expect(row.getByRole("button", { name: "Rename Pack crates" })).toHaveCount(0);
  // The title opens the Task details page; no input appears.
  await row.getByRole("link", { name: "Pack crates" }).click();
  await expect(page).toHaveURL(/#\/tasks\/[0-9a-f-]{36}$/);
  await expect(page.locator("tbody tr input.table-edit-input")).toHaveCount(0);
  // Rename it on the Task details page (the header's Edit turns the
  // title into an input); the list shows the new title.
  const header = page.locator('[data-page-header="tasks.detail"]');
  await header.getByRole("button", { name: "Edit", exact: true }).click();
  await header.getByRole("textbox", { name: "Task Title", exact: true }).fill("Pack checked crates");
  const saved = page.waitForResponse((response) =>
    response.url().includes("/api/tasks/") && response.request().method() === "PATCH",
  );
  await header.getByRole("button", { name: "Save Changes", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByRole("heading", { name: "Pack checked crates", level: 1 })).toBeVisible();
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("link", { name: "Pack checked crates" })).toBeVisible();
});

test("SOP library saves an inline title", async ({ page }) => {
  await page.goto("/#/sops/new");
  await page.getByLabel("SOP Title", { exact: true }).fill("Set up tables");
  await page.getByLabel("Category").fill("Production");
  await page.getByRole("textbox", { name: "SOP Content" }).fill("Inspect each table.");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  // Saved: the new SOP's own page (the title input already reads as the heading).
  await expect(page).toHaveURL(/#\/sops\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Set up tables", level: 1 })).toBeVisible();
  await page.goto("/#/sops");
  const row = page.getByRole("row", { name: /Set up tables/ });
  await row.getByRole("button", { name: "Set up tables" }).click();
  await page.locator("tbody tr input.table-edit-input").fill("Set up guest tables");
  await saveInline(page, "/api/sops/");
  await page.reload();
  await expect(page.getByRole("row", { name: /Set up guest tables/ })).toBeVisible();
});

// The vendor's name opens it (renamed on its page); no Open column.
test("vendor table opens a vendor from its name", async ({ page }) => {
  await page.goto("/#/vendors");
  await page.getByRole("button", { name: "New Vendor", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Name", { exact: true }).fill("Synthetic distributor");
  await drawer.getByRole("button", { name: "Create Vendor" }).click();
  await expect(page).toHaveURL(/#\/vendors\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Synthetic distributor", level: 1 })).toBeVisible();
  await page.goto("/#/vendors");
  const row = page.getByRole("row", { name: /Synthetic distributor/ });
  await expect(page.getByRole("columnheader", { name: "Open" })).toHaveCount(0);
  await row.getByRole("button", { name: "Synthetic distributor" }).click();
  await expect(page).toHaveURL(/#\/vendors\/[^/]+$/);
});

test("recipe table saves an inline dish name", async ({ page }) => {
  await page.goto("/#/recipes");
  await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" });
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Name", { exact: true }).fill("Synthetic dish");
  await drawer.getByRole("button", { name: "Create Recipe" }).click();
  await expect(page).toHaveURL(/#\/recipes\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Synthetic dish", level: 1 })).toBeVisible();
  await page.goto("/#/recipes");
  const row = page.getByRole("row", { name: /Synthetic dish/ });
  await row.getByRole("button", { name: "Synthetic dish" }).click();
  await page.locator("tbody tr input.table-edit-input").fill("Synthetic entrée");
  await saveInline(page, "/api/recipes/");
  await page.reload();
  await expect(page.getByRole("row", { name: /Synthetic entrée/ })).toBeVisible();
});

// The remaining stored fields on Inventory, Ingredients and Bar.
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
  await pickInline(page, (await cellOf(page, /Synthetic herb/, "Recipe Unit")).getByRole("button"), "tbsp", "/api/inventory/items/");
  await page.reload();
  await expect(await cellOf(page, /Synthetic herb/, "Recipe Unit")).toHaveText("tbsp");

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

test("All tasks saves a task's position in place", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("textbox", { name: "Title" }).fill("Stack chairs");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toHaveCount(0);
  // All tasks is the task table: Position edits in place, and there is no
  // Priority column.
  await expect(page.getByRole("columnheader", { name: /Priority/ })).toHaveCount(0);
  const saved = page.waitForResponse((response) =>
    response.url().includes("/api/tasks/") && response.request().method() === "PATCH",
  );
  await (await cellOf(page, /Stack chairs/, "Position")).getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("Server");
  await page.locator("tbody tr input.table-edit-input").press("Enter");
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(await cellOf(page, /Stack chairs/, "Position")).toHaveText("Server");
});

test("the Sales tracker renames a proposal in place and the name persists", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const proposalId = "f0000000-0000-4000-8000-000000000075";
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", notes: "Keep these notes" });
  });
  // The Sales tracker is under Sales › Analytics.
  await page.goto("/#/sales/analytics");
  const row = page.getByRole("row", { name: /Gala proposal/ });
  await row.getByTitle("Proposal Title").click();
  await row.getByRole("textbox", { name: "Proposal Title" }).fill("Gala proposal v2");
  await saveInline(page, `/api/proposals/${proposalId}`);
  await page.reload();
  await expect(page.getByTitle("Proposal Title")).toHaveText("Gala proposal v2");
  // The save kept the proposal's notes.
  await expect.poll(() => browserDb(async (db) =>
    (await db.select({ notes: proposals.notes }).from(proposals))[0]?.notes)).toBe("Keep these notes");
});

// How an ingredient is bought, saved inline and still there after a reload.
test("Ingredients save how an item is bought inline", async ({ page }) => {
  await seedInventory({ items: [consumable("Synthetic thyme", { details: { purchaseUnit: "each", packCount: null } })] });
  await page.goto("/#/kitchen/ingredients");
  // Pack count starts hidden; Columns shows it.
  await startEditing(page);
  await (await tableSettings(page)).getByRole("checkbox", { name: "Show Pack Count", exact: true }).click();
  await saveAndExit(page);
  // A case needs its pack count first.
  await (await cellOf(page, /Synthetic thyme/, "Pack Count")).getByRole("button").click();
  await page.locator("tbody tr input.table-edit-input").fill("6");
  await saveInline(page, "/api/inventory/items/", "PATCH");
  await pickInline(page, (await cellOf(page, /Synthetic thyme/, "Bought As")).getByRole("button"), "case", "/api/inventory/items/");
  await page.reload();
  await expect(await cellOf(page, /Synthetic thyme/, "Bought As")).toContainText("case of 6");
  await expect(await cellOf(page, /Synthetic thyme/, "Pack Count")).toHaveText("6");
});

test("event table changes an event's status with the pill dropdown", async ({ page }) => {
  const event = { ...fallGala(), date: utcToBusinessTime(new Date()).date };
  await seedRecords({ clients: [juniper()], events: [event] });
  // A client's Events card (the calendar's table is read-only). The seeded
  // event has the lead it was made from, so its picker offers Pending.
  await page.goto(`/#/clients/${juniper().id}`);
  await page.getByRole("combobox", { name: "Status for Fall gala" }).click();
  await page.getByRole("listbox").last().getByRole("option", { name: "Pending", exact: true }).click();
  // Its lead moves back to Closing, which asks for a payment method.
  const saved = page.waitForResponse((response) => response.url().includes(`/api/events/${event.id}/status`) && response.request().method() === "POST");
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Status for Fall gala" })).toHaveAttribute("data-value", "pending");
});

test("the Tasks table changes a task's status in place", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Title").fill("Fold napkins");
  await drawer.getByRole("button", { name: "Create Task" }).click();
  await expect(drawer).toHaveCount(0);
  const tasks = page.getByRole("region", { name: "Tasks" });
  const status = async () => {
    await expect(tasks.getByRole("row", { name: /Fold napkins/ })).toBeVisible();
    const headers = (await tasks.locator("thead th").allTextContents()).map((text) => text.replace(/[↑↓]/g, "").trim());
    return tasks.getByRole("row", { name: /Fold napkins/ }).getByRole("cell").nth(headers.indexOf("Status"));
  };
  await pickInline(page, (await status()).getByRole("button"), "In Progress", "/api/tasks/");
  await page.reload();
  await expect(await status()).toHaveText("In Progress");
});

test("Documents table saves an inline name after reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  // Every stored document carries its document id (migration 0066).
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

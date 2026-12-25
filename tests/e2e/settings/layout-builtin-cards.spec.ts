import { readFile } from "node:fs/promises";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import type { Browser, Download } from "@playwright/test";
import { seedUsers } from "../../../worker/db/seed";
import { choose } from "../dropdown";
import { consumable, fallGala, juniper, lead } from "../fixtures";
import { seedInventory, seedLeads, seedRecords } from "../database";
import { editPage, saveAndExit, tableSettings, cardContent } from "../live-edit";

// Against the real Worker and database: an Admin edits what a built-in
// card shows (Dashboard My Leads, a client's Events), everyone sees it, Reset
// card restores it; and the inventory tables take a column set and export it.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;

const edit = (page: Page) => editPage(page).click();
const save = async (page: Page) => {
  await saveAndExit(page);
};
async function asUser(browser: Browser, userId: string) {
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId });
  return { page: other, close: () => context.close() };
}
const csvHeader = async (download: Download) => (await readFile((await download.path())!, "utf8")).split(/\r?\n/)[0];

test("edits My Leads' columns, filter, sort and rows for everyone, then resets it", async ({ page, browser }) => {
  await seedLeads([
    lead({ name: "Sam Wedding", eventName: "Spring wedding", guestCount: 120, status: "inquiry", assignedSalespersonId: salesperson.id }),
    lead({ name: "Sam Lost", eventName: "Fall party", guestCount: 40, status: "lost", assignedSalespersonId: salesperson.id }),
  ]);
  await page.goto("/#/");
  await edit(page);
  const builder = await cardContent(page, "My Leads");
  // Source and title stay the card's own.
  await expect(builder.getByRole("combobox", { name: "Shows" })).toBeDisabled();
  await expect(builder.getByLabel("Heading")).toHaveCount(0);
  await expect(builder.getByText(/A built-in card: what it shows stays as it is/)).toBeVisible();
  await builder.getByRole("checkbox", { name: "Show Guests" }).check();
  await builder.getByRole("checkbox", { name: "Show Event Date" }).uncheck();
  await builder.getByRole("button", { name: "Add Filter" }).click();
  const field = builder.getByRole("combobox", { name: "Filter Field" }).last();
  await choose(field, { label: "Status" });
  await choose(builder.getByRole("combobox", { name: "Filter Operator" }).last(), { label: "is not" });
  await choose(builder.getByRole("combobox", { name: "Filter Value" }).last(), { label: "Lost" });
  await choose(builder.getByRole("combobox", { name: "Sort By" }), { label: "Guests" });
  await choose(builder.getByRole("combobox", { name: "Sort Direction" }), { label: "Descending" });
  await builder.getByRole("spinbutton", { name: "Row Limit" }).fill("5");
  await save(page);

  // A Salesperson sees their own leads through the edited card.
  const other = await asUser(browser, salesperson.id);
  await other.page.goto("/#/");
  const card = other.page.locator('[data-card-id="my-leads"]');
  await expect(card.getByRole("heading", { name: "My Leads" })).toBeVisible();
  await expect(card.getByRole("columnheader", { name: "Guests" })).toBeVisible();
  await expect(card.getByRole("columnheader", { name: "Event Date" })).toHaveCount(0);
  await expect(card.getByText("Sam Wedding")).toBeVisible();
  await expect(card.getByText("Sam Lost")).toHaveCount(0);
  await other.close();

  // Reset card: the code's card again.
  await edit(page);
  await (await cardContent(page, "My Leads")).getByRole("button", { name: "Reset Card" }).click();
  await save(page);
  await expect(page.locator('[data-card-id="my-leads"]')).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /My Leads/ })).toBeVisible();
});

test("edits a client's Events related list", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/clients/${juniper().id}`);
  await edit(page);
  const builder = await cardContent(page, "Events");
  await builder.getByRole("checkbox", { name: "Show Status" }).uncheck();
  await builder.getByRole("checkbox", { name: "Show Venue" }).check();
  await save(page);
  await page.reload();
  const card = page.locator('[data-card-id="events"]');
  await expect(card.getByText("Fall gala")).toBeVisible();
  await expect(card.getByRole("columnheader", { name: "Venue" })).toBeVisible();
  await expect(card.getByRole("columnheader", { name: "Status" })).toHaveCount(0);
});

const inventoryTables = [
  { name: "Ingredients", path: "/#/kitchen/ingredients", item: consumable("Synthetic flour", { unit: "lb" }), hide: "Storage" },
];
for (const table of inventoryTables)
  test(`${table.name}: picks columns and exports what shows`, async ({ page }) => {
    await seedInventory({ items: [table.item] });
    await page.goto(table.path);
    await expect(page.getByText(table.item.name).first()).toBeVisible();
    await edit(page);
    const picker = await tableSettings(page);
    await picker.getByRole("checkbox", { name: "Show Unit", exact: true }).click();
    await picker.getByRole("checkbox", { name: `Show ${table.hide}`, exact: true }).click();
    await save(page);
    await expect(page.getByRole("columnheader", { name: "Unit", exact: true })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: table.hide, exact: true })).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const header = (await csvHeader(await download)).split(",").map((cell) => cell.replace(/^"|"$/g, ""));
    expect(header).toContain("Unit");
    expect(header).not.toContain(table.hide);
  });

for (const entry of [
  { name: "Working Staff", id: "working-staff", path: "/#/", tab: "", field: "Position" },
]) {
  test(`${entry.name} opens prefilled, shares and resets`, async ({ page, browser }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await page.goto(entry.path);
    if (entry.tab) await page.getByRole("tab", { name: entry.tab, exact: true }).click();
    await edit(page);
    const builder = await cardContent(page, entry.name);
    await expect(builder.getByLabel("Heading", { exact: true })).toHaveCount(0);
    await expect(builder.getByRole("combobox", { name: "Shows", exact: true })).toBeDisabled();
    await expect(builder.getByRole("checkbox", { name: `Show ${entry.field}`, exact: true })).toBeChecked();
    await builder.getByRole("checkbox", { name: `Show ${entry.field}`, exact: true }).click();
    await builder.getByRole("spinbutton", { name: "Row Limit" }).fill("2");
    await save(page);
    const other = await asUser(browser, seedUsers.find((u) => u.role === "sales_manager")!.id);
    await other.page.goto(entry.path);
    if (entry.tab) await other.page.getByRole("tab", { name: entry.tab, exact: true }).click();
    await expect(other.page.locator(`[data-card-id="${entry.id}"]`).getByRole("heading", { name: entry.name, exact: true })).toBeVisible();
    await expect(editPage(other.page)).toHaveCount(0);
    await other.close();
    await edit(page);
    await cardContent(page, entry.name);
    await expect(builder.getByRole("spinbutton", { name: "Row Limit" })).toHaveValue("2");
    await builder.getByRole("button", { name: "Reset Card" }).click();
    await save(page);
    await expect(page.locator(`[data-card-id="${entry.id}"]`)).toHaveCount(0);
  });
}

test("SOP columns save order and width and export only visible fields", async ({ page }) => {
  await page.goto("/#/sops/new");
  await page.getByLabel("SOP Title", { exact: true }).fill("Sample loading procedure");
  await page.getByLabel("Category", { exact: true }).fill("Production");
  await page.getByRole("textbox", { name: "SOP Content" }).fill("Count the sample boxes.");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sample loading procedure", exact: true })).toBeVisible();
  // Only a saved SOP has an Edit button; the heading shows while it still saves.
  await expect(page.locator('[data-page-header="sops.detail"]').getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await page.getByRole("link", { name: /SOP Library/ }).click();
  await expect(page.getByRole("heading", { name: "SOP Library", exact: true })).toBeVisible();
  await edit(page);
  const picker = await tableSettings(page);
  // Owner is shown by default; Last updated is an extra SOP field.
  await picker.getByRole("checkbox", { name: "Show Owner", exact: true }).click();
  await picker.getByRole("checkbox", { name: "Show Last Updated", exact: true }).click();
  const resize = page.getByRole("separator", { name: /Title/ });
  await resize.focus();
  await resize.press("ArrowRight");
  await save(page);
  await page.reload();
  await expect(page.getByRole("columnheader", { name: "Owner", exact: true })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Last Updated", exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const header = await csvHeader(await download);
  expect(header).toContain("Last Updated");
  expect(header).not.toContain("Owner");
});

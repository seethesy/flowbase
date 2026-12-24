import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { blockTab, inspector, inspectorTab, saveAndExit, startEditing, tableSettings } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { builtin, putLayout, row, rowsDoc } from "./page-grid-helpers";

// A click on a column's header selects the column; its inspector
// sets its Header, Width, Align and Long text for every viewer, and Export CSV
// uses the renamed header. The Columns list reads as the table, once
// per value, with "Not shown" as the one way to add a column. a
// Table organizer is the full table, with the same Columns list and column
// settings. All at 1280×800 with the editor open.

const event = fallGala();
const OVERVIEW = `/#/events/overview?date=${event.date}`;
const eventsTable = (page: Page) => page.locator(".calendar-events-table");

// Selects a column by clicking its header: the first click may select the
// organizer around the table, the next the column.
async function selectColumn(page: Page, scope: Locator, key: string) {
  const column = scope.locator(`[data-layout-column="${key}"]`).first();
  await column.click();
  if ((await column.getAttribute("data-selected")) !== "true") await column.click();
  await expect(column).toHaveAttribute("data-selected", "true");
  return inspectorTab(page, "Content");
}

// The lines of the file Export CSV downloads.
async function exportedLines(page: Page, scope: Locator) {
  const download = page.waitForEvent("download");
  await scope.getByRole("button", { name: "Export CSV" }).first().click();
  const text = await readFile((await (await download).path())!, "utf8");
  return text.replace(/^\ufeff/, "").trimEnd().split("\r\n");
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("a column's header, width, alignment and long text apply after reload and in Export", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto(OVERVIEW);
  await expect(eventsTable(page).getByRole("row", { name: /Fall gala/ })).toBeVisible();
  await startEditing(page);

  // The Guests header selects its column and shows its inspector.
  const content = await selectColumn(page, eventsTable(page), "guests");
  await expect(inspector(page).getByRole("tablist", { name: "Guests Column Settings" })).toBeVisible();
  await expect(content.getByRole("textbox", { name: "Column Header" })).toHaveAttribute("placeholder", "Guests");
  await expectNoCrowding(content);

  // Head count, Width M, Align right.
  await content.getByRole("textbox", { name: "Column Header" }).fill("Head count");
  await content.getByRole("group", { name: "Width" }).getByRole("button", { name: "M", exact: true }).click();
  await content.getByRole("group", { name: "Align" }).getByRole("button", { name: "Right", exact: true }).click();
  // The Venue column (the address with no venue) is cut at Width S.
  const venue = await selectColumn(page, eventsTable(page), "venue");
  await venue.getByRole("group", { name: "Width" }).getByRole("button", { name: "S", exact: true }).click();
  await venue.getByRole("group", { name: "Long Text" }).getByRole("button", { name: "Cut to One Line", exact: true }).click();
  await saveAndExit(page);
  await page.reload();

  const header = eventsTable(page).getByRole("columnheader", { name: /Head count/ });
  await expect(header).toBeVisible();
  await expect(eventsTable(page).getByRole("columnheader", { name: /^Guests/ })).toHaveCount(0);
  await expect(header).toHaveAttribute("style", /width: 160px/);
  await expect(header).toHaveCSS("text-align", "right");
  const cut = eventsTable(page).getByRole("row", { name: /Fall gala/ }).locator('td[data-long-text="cut"]');
  await expect(cut).toHaveAttribute("title", event.address!);
  const clipped = await cut.locator(".cell-cut").evaluate((element) => ({ one: getComputedStyle(element).whiteSpace, more: element.scrollWidth > element.clientWidth, ellipsis: getComputedStyle(element).textOverflow }));
  expect(clipped).toEqual({ one: "nowrap", more: true, ellipsis: "ellipsis" });
  // The export's header row uses the new header.
  // (Export CSV may sit in the table's filter row.)
  expect((await exportedLines(page, page.locator("body")))[0]).toContain("Head count");

  // Clearing Header brings back the default.
  await startEditing(page);
  const again = await selectColumn(page, eventsTable(page), "guests");
  await again.getByRole("textbox", { name: "Column Header" }).fill("");
  await saveAndExit(page);
  await expect(eventsTable(page).getByRole("columnheader", { name: /^Guests/ })).toBeVisible();
  await expect(eventsTable(page).getByRole("columnheader", { name: /Head count/ })).toHaveCount(0);
});

test("Events › Overview's Columns list reads as its headers, once each, and Not shown adds a column", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto(OVERVIEW);
  await expect(eventsTable(page).getByRole("row", { name: /Fall gala/ })).toBeVisible();
  const headers = (await eventsTable(page).getByRole("columnheader").allInnerTexts()).map((text) => text.replace(/[↑↓]/g, "").trim()).filter(Boolean);
  await startEditing(page);
  const content = await tableSettings(page);
  // Every checked entry is named as its header, in order; no value twice.
  const shown = content.getByRole("list", { name: "Columns" }).getByRole("checkbox");
  const names = (await shown.evaluateAll((boxes) => boxes.map((box) => box.getAttribute("aria-label")!.replace(/^Show /, ""))));
  expect(names).toEqual(headers);
  const all = await content.locator(".layout-column-picker label").allInnerTexts();
  const trimmed = all.map((name) => name.trim().toLowerCase());
  expect(new Set(trimmed).size).toBe(trimmed.length);
  expect(trimmed.some((name) => name.includes("("))).toBe(false);
  await expectNoCrowding(content.locator(".layout-columns-editor"));
  // No + Add column; checking a Not shown entry adds the column.
  await expect(content.getByRole("combobox", { name: "Add Column" })).toHaveCount(0);
  await content.getByRole("list", { name: "Not Shown" }).getByRole("checkbox", { name: "Show Archive", exact: true }).click();
  await expect(content.getByRole("list", { name: "Columns" }).getByRole("checkbox", { name: "Show Archive", exact: true })).toBeChecked();
  await expect(eventsTable(page).getByRole("columnheader", { name: /Archive/ })).toBeVisible();
});

// A Table organizer of events on Inventory › Photos, beside its filters.
const KEY = "inventory.photos";
const organizer = {
  kind: "card" as const, id: "card-1", x: 1, y: 0, w: 1, h: 1,
  card: { title: "Upcoming", source: { type: "list" as const, list: "events" as const }, limit: 20, filters: [],
    display: { type: "table" as const, columns: [{ key: "title" }, { key: "guestCount" }, { key: "date" }] } },
};
const second = { ...fallGala(), id: "e0000000-0000-4000-8000-000000000768", title: "Winter brunch", date: "2026-12-05", guestCount: 40 };

test("a Table organizer sorts, pages, searches and exports, keeps its columns, and its columns take settings", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [event, second] });
  await page.goto("/#/inventory/photos");
  expect((await putLayout(page, KEY, rowsDoc([row([5000, 5000], 4000)], [builtin("filters", 0, 0), organizer]))).status).toBe(200);
  await page.reload();
  const card = page.locator('[data-card-id="card-1"]');
  // Its columns in their order.
  await expect(card.getByRole("columnheader")).toHaveText([/Event/, /Guests/, /Date/]);
  // The full table: headers sort, rows per page, Export CSV.
  await expect(card.locator(".table-card")).toBeVisible();
  // A number column sorts high to low first.
  await card.getByRole("columnheader", { name: /Guests/ }).getByRole("button").click();
  await expect(card.locator("tbody tr").first()).toContainText("Fall gala");
  await card.getByRole("columnheader", { name: /Guests/ }).getByRole("button").click();
  await expect(card.locator("tbody tr").first()).toContainText("Winter brunch");
  await expect(card.getByRole("combobox", { name: "Rows Per Page" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Export CSV" })).toBeVisible();

  // Its inspector says Columns, not Fields, with the built-in Columns list.
  await startEditing(page);
  const content = await blockTab(page, "Upcoming", "Content");
  const settings = content.getByRole("group", { name: "Card Content" });
  await expect(settings.getByRole("group", { name: "Columns" })).toBeVisible();
  await expect(settings.getByRole("group", { name: "Fields" })).toHaveCount(0);
  await expect(settings.getByRole("list", { name: "Not Shown" })).toBeVisible();
  await expectNoCrowding(settings.getByRole("group", { name: "Columns" }));

  // A column renamed in the organizer shows on the page and in its export.
  const column = await selectColumn(page, card, "guestCount");
  await column.getByRole("textbox", { name: "Column Header" }).fill("Head count");
  await expectNoCrowding(column);
  await saveAndExit(page);
  await expect(card.getByRole("columnheader", { name: /Head count/ })).toBeVisible();
  expect((await exportedLines(page, card))[0]).toBe("Event,Head count,Date");
});

import type { Page } from "@playwright/test";
import { test, expect, signedInUser } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { filterChips, filtersButton, filterSheet, openFilters, showResults } from "../filter-sheet";
import { consumable, fallGala, juniper } from "../fixtures";
import { block, editRecord } from "../record-page";
import { expectHiddenHeading, expectLastColumnInside, expectScreenWide } from "../screen-wide";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { baseInvoiceContent } from "../../../shared/document-template";
import type { OrderLine } from "../../../shared/order-lists";

// Tables on a phone (390×844). The ones that stay tables: the page is never
// wider than the screen, a table wider than its card scrolls inside the card to
// its last column, and a column heading only screen readers get (Actions, Remove)
// is still a heading, drawn in its own column. The ones that become cards are at
// the end. Desktop (1280×800) keeps the same tables. The Proposals list is in
// phone-layout.spec.ts. Invented data only.

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

test("Sales › Pricing fits a phone: each price table scrolls inside its card and Actions stays a heading", async ({ page }) => {
  await browserDb(async (db) => {
    await db.insert(s.priceListItems).values([
      { name: "Plated dinner package", category: "package", basis: "per_guest", amount: 8500, description: "Three plated courses with bread service, coffee and tea for every guest" },
      { name: "Buffet package", category: "package", basis: "per_guest", amount: 6200, description: "Two entrées, three sides and a salad" },
      { name: "Cocktail reception package", category: "package", basis: "per_event", amount: 250000, description: "Six passed appetizers for two hours" },
      { name: "Delivery fee", category: "fee", basis: "per_event", amount: 15000, description: "Within twenty miles of the kitchen" },
    ]);
  });
  await page.setViewportSize(phone);
  await page.goto("/#/sales/pricing");
  const tables = page.locator("table.price-table");
  await expect(tables).toHaveCount(2);
  await expect(tables.first().getByRole("row")).toHaveCount(4);
  await expectScreenWide(page);
  for (const table of await tables.all()) {
    await expectLastColumnInside(page, table);
    await expectHiddenHeading(table, "Actions");
  }
  // The three packages' one-line details are wider than a phone.
  expect(await expectLastColumnInside(page, tables.first())).toBe(true);
  await page.setViewportSize(desktop);
  for (const table of await tables.all()) {
    await expectLastColumnInside(page, table);
    await expectHiddenHeading(table, "Actions");
  }
});

const invoiceId = "e6100000-0000-4000-8000-000000000731";
const invoiceTables = (page: Page) => [
  { card: "document", table: page.getByRole("table", { name: "Line Items" }), heading: "Remove Line" },
  { card: "adjustments", table: page.getByRole("table", { name: "Fees, discounts and taxes" }), heading: "Remove Adjustment" },
];

test("the invoice page fits a phone, read and in Edit: both tables scroll inside their cards and the Remove headings stay headings", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await browserDb(async (db) => {
    await db.insert(s.invoices).values({
      id: invoiceId, eventId: fallGala().id, number: "INV-1731", amountTotal: 120000, balanceDue: 120000, method: "zelle", documentId: invoiceId,
      content: {
        lines: [
          { id: "food", section: "Catering quote", description: "Garden salad with shaved fennel and a citrus dressing", amountCents: 60000 },
          { id: "bar", section: "Bar service", description: "Hosted bar for four hours", amountCents: 40000 },
        ],
        adjustments: [{ label: "Service fee", amountCents: 20000 }], paymentText: "Pay Example Catering",
      },
      template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
      eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com",
    });
  });
  await page.setViewportSize(phone);
  await page.goto(`/#/sales/invoices/${invoiceId}`);
  await expect(invoiceTables(page)[0]!.table.getByRole("row")).toHaveCount(4);
  await expectScreenWide(page);
  for (const { card, table } of invoiceTables(page)) {
    await openCard(page, card);
    await expectLastColumnInside(page, table);
  }
  // Edit adds a Remove column to both tables, under a heading that isn't drawn.
  await editRecord(page, "sales.invoice");
  await expectScreenWide(page);
  for (const { card, table, heading } of invoiceTables(page)) {
    await openCard(page, card);
    await expectLastColumnInside(page, table);
    await expectHiddenHeading(table, heading);
  }
  await page.setViewportSize(desktop);
  for (const { table, heading } of invoiceTables(page)) {
    await expectLastColumnInside(page, table);
    await expectHiddenHeading(table, heading);
  }
});

const listId = "e8320000-0000-4000-8000-000000000731";
const lineFor = (item: { id: string; name: string }, quantity: number): OrderLine => ({
  itemId: item.id, itemName: item.name, vendorId: null, vendorName: "Synthetic Farms", orderingInstructions: "",
  quantity, purchaseUnit: "case", shortage: quantity, orderBy: null, eventIds: [], eventTitles: [], note: "",
});

test("an order list's page fits a phone, read and in Edit: its item table stays inside its card and Remove stays a heading", async ({ page }) => {
  const items = ["Synthetic herb", "Synthetic lemons", "Synthetic olive oil"].map((name) => consumable(name));
  await seedInventory({ items });
  await browserDb(async (db) => {
    await db.insert(s.orderLists).values({ id: listId, fromDate: "2026-11-01", toDate: "2026-11-30", status: "draft",
      lines: items.map((item, index) => lineFor(item, index + 1)), createdBy: signedInUser.id, updatedBy: signedInUser.id });
  });
  await page.setViewportSize(phone);
  await page.goto(`/#/inventory/orders/${listId}`);
  const table = block(page, "vendors").locator("table").first();
  await expect(table.getByRole("row")).toHaveCount(4);
  await expectScreenWide(page);
  await expectLastColumnInside(page, table);
  // In Edit the rows hold inputs and a Remove button, under a heading that isn't drawn.
  await editRecord(page, "inventory.order-detail");
  await expect(table.getByRole("button", { name: "Remove Synthetic lemons" })).toBeVisible();
  await expectScreenWide(page);
  await expectLastColumnInside(page, table);
  await expectHiddenHeading(table, "Remove");
  await page.setViewportSize(desktop);
  await expectLastColumnInside(page, table);
  await expectHiddenHeading(table, "Remove");
});

// Lists drawn as a card per row on a phone.
test.describe("lists shown as cards", () => {
  const cards = (page: Page) => page.locator(".table-phone-card");
  const cardOf = (page: Page, name: string) => cards(page).filter({ hasText: name });

  test("Inventory, Bar Inventory, Staff Directory, Recipes and Ingredients show cards that fit a phone, and tables on a desktop", async ({ page }) => {
    const person = seedUsers.find((user) => user.role === "kitchen_staff")!;
    await seedInventory({ items: [
      consumable("Synthetic linen napkins", { subtype: "supply", unit: "each", onHand: 40 }),
      consumable("Synthetic rail vodka with a long bottle name", { subtype: "bar", unit: "each", onHand: 3, details: { parLevel: 6 } }),
      consumable("Synthetic lemons", { unit: "lb", category: "Produce", details: { unitCostCents: 225, recipeUnit: "each" } }),
    ] });
    await browserDb((db) => db.insert(s.recipes).values({ name: "Synthetic short rib", category: "Mains", dietaryTags: ["Gluten-free"] }));
    await page.setViewportSize(phone);
    for (const [path, name] of [
      ["/#/inventory", "Synthetic linen napkins"],
      ["/#/inventory/bar", "Synthetic rail vodka"],
      ["/#/staff", person.name],
      ["/#/recipes", "Synthetic short rib"],
      ["/#/kitchen/ingredients", "Synthetic lemons"],
    ] as const) {
      await page.setViewportSize(phone);
      await page.goto(path);
      await expect(cardOf(page, name)).toBeVisible();
      await expect(page.getByRole("table")).toHaveCount(0);
      await expectScreenWide(page);
      await page.setViewportSize(desktop);
      await expect(page.getByRole("table").getByRole("row", { name: new RegExp(name.replace(/[()]/g, "\\$&")) })).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
    }
  });

  test("the cards are selected, sorted, searched, filtered and paged as the table's rows are, and open the record", async ({ page }) => {
    // Thirty ingredients, a page and a bit; the last five are below par.
    const herbs = Array.from({ length: 30 }, (_, index) => consumable(`Synthetic herb ${String(index + 1).padStart(2, "0")}`,
      { unit: "lb", onHand: index + 1, details: { parLevel: index < 25 ? null : 100 } }));
    await seedInventory({ items: herbs });
    await page.setViewportSize(phone);
    await page.goto("/#/kitchen/ingredients");
    await expect(cards(page)).toHaveCount(25);
    await expect(cards(page).first()).toContainText("Synthetic herb 01");

    for (const number of ["01", "02", "03"]) await page.getByRole("checkbox", { name: `Select Synthetic herb ${number}` }).check();
    const bar = page.getByRole("toolbar", { name: "Selected Rows" });
    await expect(bar).toContainText("3 Selected");
    await expectScreenWide(page);
    for (const number of ["01", "02", "03"]) await page.getByRole("checkbox", { name: `Select Synthetic herb ${number}` }).uncheck();
    await expect(bar).toHaveCount(0);

    // A number's first sort is the largest first, as on its header.
    await choose(page.getByRole("combobox", { name: "Sort By" }), "onHand");
    await expect(cards(page).first()).toContainText("Synthetic herb 30");
    await page.getByRole("button", { name: "Sort Ascending" }).click();
    await expect(cards(page).first()).toContainText("Synthetic herb 01");

    await page.getByRole("button", { name: "Next Page" }).click();
    await expect(cards(page)).toHaveCount(5);
    await expect(cards(page).first()).toContainText("Synthetic herb 26");

    await page.getByRole("textbox", { name: "Search ingredients" }).fill("herb 07");
    await expect(cards(page)).toHaveCount(1);
    await page.getByRole("textbox", { name: "Search ingredients" }).fill("");
    await (await openFilters(page)).getByRole("checkbox", { name: "Below Par Only" }).check();
    await showResults(page);
    await expect(cards(page)).toHaveCount(5);

    await cardOf(page, "Synthetic herb 28").locator(".phone-card-meta").click();
    await expect(page).toHaveURL(new RegExp(`/inventory/${herbs[27]!.id}$`));
  });
});

// A list's filters behind one button on a phone.
test.describe("filters in a sheet", () => {
  const cards = (page: Page) => page.locator(".table-phone-card");
  // Three ingredients; only the lemons are Produce, and lemons and butter are below par.
  const seedIngredients = () => seedInventory({ items: [
    consumable("Synthetic lemons", { unit: "lb", category: "Produce", onHand: 1, details: { parLevel: 10 } }),
    consumable("Synthetic butter", { unit: "oz", category: "Dairy", onHand: 2, details: { parLevel: 10 } }),
    consumable("Synthetic flour", { unit: "lb", category: "Dry Goods", onHand: 40, details: { parLevel: 10 } }),
  ] });
  // Opens Ingredients and puts two filters on it in the sheet.
  const openFiltered = async (page: Page) => {
    await seedIngredients();
    await page.setViewportSize(phone);
    await page.goto("/#/kitchen/ingredients");
    await expect(cards(page)).toHaveCount(3);
    const sheet = await openFilters(page);
    await choose(sheet.getByRole("combobox", { name: "Category", exact: true }), ["Produce"]);
    await sheet.getByRole("checkbox", { name: "Below Par Only" }).check();
    return sheet;
  };
  const expectFiltered = async (page: Page) => {
    await expect(filtersButton(page)).toHaveText("Filters 2");
    await expect(filterChips(page)).toHaveText(["Category: Produce", "Below Par Only"]);
    await expect(cards(page)).toHaveCount(1);
  };

  test("Ingredients, Inventory, Bar Inventory and Recipes show their first row on the first screen", async ({ page }) => {
    await seedInventory({ items: [
      consumable("Synthetic linen napkins", { subtype: "supply", unit: "each", onHand: 40 }),
      consumable("Synthetic rail vodka", { subtype: "bar", unit: "each", onHand: 3 }),
      consumable("Synthetic lemons", { unit: "lb" }),
    ] });
    await browserDb((db) => db.insert(s.recipes).values({ name: "Synthetic short rib", category: "Mains" }));
    await page.setViewportSize(phone);
    for (const path of ["/#/kitchen/ingredients", "/#/inventory", "/#/inventory/bar", "/#/recipes"]) {
      await page.goto(path);
      await expect(cards(page).filter({ hasText: "Synthetic" }).first()).toBeInViewport({ ratio: 0.95 });
      await expect(filtersButton(page)).toBeInViewport();
      await expectScreenWide(page);
    }
  });

  test("two filters show Filters 2 and two chips in one row; a chip's ✕ removes its filter and Clear removes the rest", async ({ page }) => {
    const sheet = await openFiltered(page);
    await expectScreenWide(page);
    // Every control is a finger tall and inside the sheet.
    const controls = await sheet.locator("button, .search-input, .checkbox-filter").evaluateAll((elements) => elements
      .filter((element) => !element.parentElement!.closest(".search-input"))
      .map((element) => ({ name: element.getAttribute("aria-label") ?? element.textContent, height: element.getBoundingClientRect().height, right: element.getBoundingClientRect().right }))
      .filter(({ height, right }) => height < 44 || right > window.innerWidth));
    expect(controls).toEqual([]);
    await showResults(page);
    await expectFiltered(page);
    await expect(async () => {
      const tops = await filterChips(page).evaluateAll((chips) => chips.map((chip) => Math.round(chip.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(1);
    }).toPass({ timeout: 5_000 });
    await expectScreenWide(page);

    await page.getByRole("button", { name: "Remove Category Filter" }).click();
    await expect(filterChips(page)).toHaveText(["Below Par Only"]);
    await expect(cards(page)).toHaveCount(2);
    await (await openFilters(page)).getByRole("button", { name: "Clear All Filters" }).click();
    await showResults(page);
    await expect(filtersButton(page)).toHaveText("Filters");
    await expect(filterChips(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(3);

    // A wider screen has the filters in a row, with no Filters button.
    await page.setViewportSize(desktop);
    await expect(page.getByRole("combobox", { name: "Category", exact: true })).toBeVisible();
    await expect(filtersButton(page)).toHaveCount(0);
  });

  test("a saved view chosen in the sheet applies its filters", async ({ page }) => {
    const sheet = await openFiltered(page);
    const views = sheet.getByRole("combobox", { name: "Saved Views" });
    await views.click();
    await page.getByRole("textbox", { name: "Name this view" }).fill("Synthetic low produce");
    await page.getByRole("button", { name: "Save View" }).click();
    await expect(views).toHaveText("Synthetic low produce");
    await sheet.getByRole("button", { name: "Clear All Filters" }).click();
    await expect(views).toHaveText("Saved Views");
    await choose(views, { label: "Synthetic low produce" });
    await showResults(page);
    await expectFiltered(page);
  });

  test("the sheet closes with ✕, Escape, a tap outside it and Back, and the filters stay", async ({ page }) => {
    await openFiltered(page);
    const close = [
      () => filterSheet(page).getByRole("button", { name: "Close Dialog" }).click(),
      () => page.keyboard.press("Escape"),
      () => page.locator(".dialog-overlay").click({ position: { x: 195, y: 30 } }),
      () => page.evaluate(() => window.history.back()),
    ];
    for (const [index, act] of close.entries()) {
      if (index) await openFilters(page);
      await act();
      await expect(filterSheet(page)).toHaveCount(0);
      await expectFiltered(page);
      await expect(page).toHaveURL(/#\/kitchen\/ingredients/);
    }
  });
});

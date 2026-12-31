import type { Page } from "@playwright/test";
import { test, expect, signedInUser } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb, seedInventory, seedRecords } from "../database";
import { consumable, fallGala, juniper } from "../fixtures";
import { block, editRecord } from "../record-page";
import { expectHiddenHeading, expectLastColumnInside, expectScreenWide } from "../screen-wide";
import * as s from "../../../worker/db/schema";
import { baseInvoiceContent } from "../../../shared/document-template";
import type { OrderLine } from "../../../shared/order-lists";

// Tables that stay tables on a phone (390×844): the page is never wider than
// the screen, a table wider than its card scrolls inside the card to its last
// column, and a column heading only screen readers get (Actions, Remove) is
// still a heading, drawn in its own column. Desktop (1280×800) keeps the same
// tables. The Proposals list is in phone-layout.spec.ts. Invented data only.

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

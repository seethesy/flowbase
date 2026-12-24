import { test, expect } from "../auth-fixture";
import type { Locator, Page } from "@playwright/test";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { browserDb, seedInventory, seedLeads, seedRecords } from "../database";
import { chairs, fallGala, juniper, lead } from "../fixtures";
import { invoices } from "../../../worker/db/schema";
import { baseInvoiceContent } from "../../../shared/document-template";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Page headers, tables that fit
// their page, empty states and one filter bar.

const header = (page: Page) => page.locator(".fixed-page-header");
const invoiceId = "e5400000-0000-4000-8000-000000000731";
// A Pending event two weeks out, with its lead at Closing: on the Events
// overview table (opened on its month) and in Leads.
const upcoming = () => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 14);
  return { ...fallGala(), id: "e0000000-0000-4000-8000-000000000731", title: "Winter social", status: "pending" as const,
    date, startTime: "12:00", startsAt: businessTimeToUtc(date, "12:00").toISOString() };
};
const box = async (locator: Locator) => (await locator.boundingBox())!;

async function editorOpenFits(page: Page, ...parts: Locator[]) {
  await startEditing(page);
  for (const part of parts) await expectNoCrowding(part);
  await cancelEditing(page);
}

test("Leads shows the Sales tabs, then its title once, and Skip to content only on Tab", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  const title = header(page).getByRole("heading", { name: "Leads", level: 1 });
  await expect(title).toBeVisible();
  await expect(header(page).locator(".eyebrow")).toHaveCount(0);
  const tabs = page.getByRole("navigation", { name: "Sales Pages" });
  // Its tab and its title.
  await expect(tabs.getByText("Leads", { exact: true })).toHaveCount(1);
  await expect(page.locator("#main-content").getByText("Leads", { exact: true })).toHaveCount(2);
  expect((await box(tabs)).y).toBeLessThan((await box(title)).y);

  // The skip link takes no room until focused.
  const skip = page.locator(".skip-link");
  expect((await box(skip)).width).toBeLessThanOrEqual(1);
  await page.locator("body").focus();
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  expect((await box(skip)).width).toBeGreaterThan(40);
  await page.keyboard.press("Escape");
  await editorOpenFits(page, header(page));
});

test("Company settings' tabs sit above Business settings", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company");
  const title = page.getByRole("heading", { name: "Business Settings", level: 1 });
  await expect(title).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Company Settings Pages" });
  expect((await box(tabs)).y + (await box(tabs)).height).toBeLessThanOrEqual((await box(title)).y + 1);
  await startEditing(page);
  await expectNoCrowdingInRow(tabs);
});

test("the six tables show their last column or a fade, and the pager is one line", async ({ page }) => {
  test.setTimeout(3 * 60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  // Rows in each table, so it draws its columns rather than an empty message.
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }, upcoming()] });
  await seedInventory({ items: [chairs()] });
  // Enough leads for a second page, so Leads shows its pager.
  await seedLeads(Array.from({ length: 30 }, (_, index) => lead({ name: `Inquiry ${index + 1}` })));
  await browserDb(async (db) => {
    await createTask(db, null, taskInputSchema.parse({ title: "Polish chafing dishes", assigneeIds: [seedUsers[0].id], managerIds: [] }));
    await db.insert(invoices).values({ id: invoiceId, eventId: fallGala().id, number: "INV-2001", amountTotal: 100000, balanceDue: 100000, method: "zelle", documentId: invoiceId,
      content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 100000 }], adjustments: [], paymentText: "Pay Example Catering" },
      template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
      eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com" });
  });
  for (const path of ["/leads", "/tasks/all", "/staff", "/inventory", `/events/overview?date=${upcoming().date}`, "/sales/invoices"]) {
    await page.goto(`/#${path}`);
    // The router keeps the last page on screen while the next page's code
    // loads, so measure only once the last page's table has gone.
    await expect(page.locator("[data-measured-page]"), path).toHaveCount(0);
    await expect(page.locator("tbody tr").first(), path).toBeVisible();
    const scroll = page.locator(".table-scroll").filter({ has: page.locator("tbody tr") }).first();
    await expect(scroll, path).toBeAttached();
    const fits = await scroll.evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1 || element.hasAttribute("data-scroll-more"));
    expect(fits, path).toBe(true);
    // The most lines a pager's "Rows per page" label takes, measured in one
    // pass, so a table that redraws can't hand back a label it has dropped.
    await expect.poll(() => page.locator(".pagination .table-page-size label").evaluateAll((labels) =>
      Math.max(0, ...labels.map((element) => {
        const style = getComputedStyle(element);
        const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4;
        return element.getBoundingClientRect().height / Math.max(line, 36);
      }))), path).toBeLessThan(1.5);
    await scroll.evaluate((element) => element.setAttribute("data-measured-page", ""));
  }
});

test("Bar says what belongs there, the filter message only with a filter, one filter row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/bar");
  await expect(page.getByText("No bar items yet.")).toBeVisible();
  await expect(page.getByText(/match these filters/)).toHaveCount(0);
  const row = page.locator('.filter-row[data-filter-row="inventory-lists.bar-list"]');
  // Bar has ten controls, more than one 1280 px row holds next to the sidebar:
  // the filters take two rows; Clear, the Admin's add-filter button and the
  // table's actions follow . Count the
  // filters' rows by their centres.
  const controls = await row.evaluate((element) =>
    [...element.querySelectorAll(".filter-bar .search-input, .filter-bar button.fb-select, .filter-bar .checkbox-filter")]
      .map((child) => child.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => ({ x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) })));
  const centre = (control: { y: number; h: number }) => control.y + control.h / 2;
  expect(controls.length).toBeGreaterThan(3);
  const rows: number[] = [];
  for (const control of controls) if (!rows.some((y) => Math.abs(y - centre(control)) < 16)) rows.push(centre(control));
  expect(rows.length, JSON.stringify(controls)).toBeLessThanOrEqual(2);
  // The Distributor text filter is the fixed-width pill.
  expect(Math.round((await box(row.locator(".filter-search-pill").last())).width)).toBe(170);
  await page.getByPlaceholder("Distributor").fill("Nobody");
  await expect(page.getByText("No bar items match these filters.")).toBeVisible();
  await expect(page.getByText("No bar items yet.")).toHaveCount(0);
  await editorOpenFits(page, row);
});

test("Contracts, Payment and Payroll say what belongs there", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["/leads/contracts", "/leads/payment"]) {
    await page.goto(`/#${path}`);
    await expect(page.locator(".empty-state").getByText("Signed proposals appear here")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to Proposals" })).toHaveAttribute("href", "#/proposals");
  }
  await page.goto("/#/staffing/payroll");
  await expect(page.locator(".filter-date-pill").first()).toBeVisible();
  // No uppercase FROM/TO form labels.
  await expect(page.locator("#main-content").getByText(/^(FROM|TO)$/)).toHaveCount(0);
  await editorOpenFits(page, page.locator(".filter-date-pill").first().locator(".."));
});

test("the notifications panel with nothing in it has no date & time toggle", async ({ page }) => {
  await page.goto("/#/");
  await page.getByRole("button", { name: /Notifications/ }).first().click();
  await expect(page.getByText("View Date & Time")).toHaveCount(0);
});

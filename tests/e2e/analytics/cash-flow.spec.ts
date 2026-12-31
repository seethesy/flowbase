import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../auth-fixture";
import { businessDay } from "../business-day";
import { openCard } from "../cards";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { paymentScheduleItems, payments } from "../../../worker/db/schema";
import { cashFlowReportSchema, type DueInstallment } from "../../../shared/cash-flow";

// Analytics › Overview's Cash Flow card: what clients still owe by week and by
// month, overdue apart, received beside it, and the payments behind each total.
const card = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Cash Flow", exact: true }) });
const table = (page: Page) => card(page).getByRole("table", { name: "Cash Flow" });
const row = (page: Page, name: RegExp) => table(page).getByRole("row", { name });
const showTable = (page: Page) => card(page).getByRole("radio", { name: "Table" }).click();
const IN_ONLY = "Payments due in only. Expenses are not included.";
const thisWeek = /Open the payments due the week of/;

const lunch = () => ({ ...fallGala(), id: "e0000000-0000-4000-8000-0000000000c2", title: "Harbor lunch" });
// The gala's deposit is paid, today; $1,000 of it is due today and $2,000 in four
// weeks. The lunch owes $600 since last week and a $400 deposit today.
async function seedSchedules() {
  const { today, date } = businessDay();
  await seedRecords({ clients: [juniper()], events: [fallGala(), lunch()] });
  await browserDb(async (db) => {
    await db.insert(paymentScheduleItems).values([
      { eventId: fallGala().id, kind: "deposit", amountCents: 150_000, dueDate: date(-10) },
      { eventId: fallGala().id, kind: "installment", label: "Second third", amountCents: 100_000, dueDate: today },
      { eventId: fallGala().id, kind: "balance", amountCents: 200_000, dueDate: date(28) },
      { eventId: lunch().id, kind: "balance", amountCents: 60_000, dueDate: date(-8) },
      { eventId: lunch().id, kind: "deposit", amountCents: 40_000, dueDate: today },
    ]);
    await db.insert(payments).values({ eventId: fallGala().id, method: "check", amountCents: 150_000, receivedOn: today });
  });
}

// An answer with something in every week and month, large amounts and a long name.
async function mockFullReport(page: Page) {
  const uuid = (n: number) => `c4000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const dates = [
    "2026-12-10", "2026-12-15", "2026-12-24", "2026-12-26", "2026-12-30", "2027-01-05", "2027-01-13", "2027-01-20", "2027-01-27", "2027-02-10", "2027-03-10", "2027-04-10", "2027-05-10",
  ];
  const installments = dates.map((dueDate, index): DueInstallment => ({
    id: uuid(index), eventId: uuid(100 + index), eventTitle: index % 3 ? `Synthetic event ${index}` : `Synthetic spring benefit and garden reception number ${index}`,
    kind: index % 2 ? "deposit" : "balance", label: index % 4 ? "" : "Second of three payments", dueDate,
    amountCents: 12_345_650 + index * 100_000, remainingCents: 11_345_650, overdue: dueDate < "2026-12-23", invoice: index % 2 ? { id: uuid(200 + index), number: `INV-12${10 + index}` } : null,
  }));
  const json = cashFlowReportSchema.parse({ today: "2026-12-23", installments, received: [{ date: "2026-12-22", cents: 4_200_000 }], undated: { invoices: 2, cents: 120_000 } });
  await page.route("**/api/analytics/cash-flow", (route) => route.fulfill({ json }));
}
// What inside `root` can be scrolled sideways.
const scrollsSideways = (root: Locator) => root.evaluate((element) => [element, ...element.querySelectorAll<HTMLElement>("*")]
  .filter((node) => ["auto", "scroll"].includes(getComputedStyle(node).overflowX) && node.scrollWidth > node.clientWidth + 1)
  .map((node) => `${node.tagName} ${node.getAttribute("class") ?? ""}`));
const pageFitsAcross = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("shows overdue, what is due and what was received apart, by week and by month, with no net figure", async ({ page }) => {
  await seedSchedules();
  await page.goto("/#/analytics/overview");
  await expect(card(page).getByText("$4,000 is still due: $3,400 in the next six weeks, and $600 overdue.")).toBeVisible();
  await expect(card(page).getByText(IN_ONLY)).toBeVisible();
  await expect(card(page).getByText("Received so far this week: $1,500.")).toBeVisible();
  await expect(page.getByText("Period does not apply to Cash Flow.")).toBeVisible();
  await expect(page.getByText("Event Type does not apply to Cash Flow.")).toBeVisible();

  await showTable(page);
  const received = async (name: RegExp, amount: string) => expect(row(page, name).getByRole("cell").last()).toContainText(amount);
  for (const by of ["By Week", "By Month"]) {
    await card(page).getByRole("radio", { name: by }).click();
    await expect(table(page).getByRole("row")).toHaveCount(9);
    await expect(table(page).getByRole("columnheader").last()).toContainText("Received");
    await expect(table(page).getByRole("row").nth(1)).toContainText("Overdue");
    await expect(row(page, /^Overdue/)).toContainText("$600");
    await received(/^Overdue/, "—");
    // What was received is in its own column only: the total is still $4,000.
    await expect(row(page, /^Total/)).toContainText("$4,000");
    await received(/^Total/, "$1,500");
    await expect(card(page).getByText(IN_ONLY)).toBeVisible();
    await expect(card(page)).not.toContainText(/\bnet\b/i);
  }
  await expect(card(page).getByText("$4,000 is still due: $3,400 in the next six months, and $600 overdue.")).toBeVisible();
});

test("opens the payments behind this week's total by mouse and by keyboard, and an event from there", async ({ page }) => {
  await seedSchedules();
  await page.goto("/#/analytics/overview");
  const total = card(page).getByRole("button", { name: thisWeek }).first();
  const dialog = page.getByRole("dialog", { name: /^Due the Week of/ });
  const expectThisWeek = async () => {
    await expect(dialog).toContainText("$1,400 still owed on 2 scheduled payments.");
    await expect(dialog.getByRole("listitem")).toHaveCount(2);
    await expect(dialog.getByRole("listitem").filter({ hasText: "Fall gala" })).toContainText("Second third");
    await expect(dialog.getByRole("listitem").filter({ hasText: "Harbor lunch" })).toContainText("$400");
  };
  await total.click();
  await expectThisWeek();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  await total.focus();
  await page.keyboard.press("Enter");
  await expectThisWeek();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(total).toBeFocused();

  // The table's total row has every one of them.
  await showTable(page);
  await row(page, /^Total/).getByRole("button", { name: /Open every payment still due/ }).click();
  const every = page.getByRole("dialog", { name: "Every Payment Still Due" });
  await expect(every.getByRole("listitem")).toHaveCount(4);
  await expect(every.getByRole("listitem").first()).toContainText("Overdue");
  await every.getByRole("link", { name: "Harbor lunch" }).first().click();
  await expect(page).toHaveURL(new RegExp(`#/events/${lunch().id}\\?tab=financials$`));
  await expect(every).toBeHidden();
});

test("doesn't crowd at 1280×800, with the page editor open too", async ({ page }) => {
  await mockFullReport(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/analytics/overview");
  await expect(card(page).getByText("2 invoices ask for $1,200 with no due date.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: thisWeek }).first()).toBeVisible();
  await expectNoCrowding(card(page));
  await startEditing(page);
  await expect(card(page).getByRole("radio", { name: "By Month" })).toBeVisible();
  await expectNoCrowding(card(page));
  await cancelEditing(page);
  await showTable(page);
  await expectNoCrowding(card(page));
});

test("fits a phone: nothing scrolls sideways, in the chart, the table or the payments behind a total", async ({ page }) => {
  await mockFullReport(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/analytics/overview");
  await openCard(page, "cash-flow");
  const expectFits = async () => {
    expect(await pageFitsAcross(page)).toBe(true);
    expect(await scrollsSideways(card(page))).toEqual([]);
    await expectNoCrowding(card(page));
  };
  await expect(card(page).getByRole("button", { name: thisWeek }).first()).toBeVisible();
  await expectFits();
  await card(page).getByRole("radio", { name: "By Month" }).click();
  await expectFits();
  await showTable(page);
  await expect(row(page, /^Overdue/)).toBeVisible();
  await expectFits();
  await card(page).getByRole("button", { name: /Open the overdue payments/ }).click();
  const dialog = page.getByRole("dialog", { name: "Overdue Payments" });
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  expect(await scrollsSideways(dialog)).toEqual([]);
  await expectNoCrowding(dialog);
});

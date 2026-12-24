import type { Locator } from "@playwright/test";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { CONTROL, expectNoCrowding } from "../no-crowding";
import { noFacts, type BookingFact, type EventFact } from "../../../shared/analytics";
import { scorecardOf, scorecardSchema } from "../../../shared/scorecard";
import { businessToday } from "../../../shared/time";
import { seedUsers } from "../../../worker/db/seed";

// Analytics › Overview's scorecard: five figures for the period, and one of them
// (or Revenue and Profit) as a chart or a table across the year or by event type.
// What is on show changes in place, and the page's Period and Event Type stay.
const scorecard = (page: Page) => page.locator(".scorecard");
const summary = (page: Page) => scorecard(page).locator(".scorecard__summary");
const tileButton = (page: Page, name: string) => scorecard(page).locator(".report-stat").getByRole("button", { name, exact: true });
const tile = (page: Page, name: string) => scorecard(page).locator(".report-stat").filter({ has: page.getByRole("button", { name, exact: true }) });
const card = (page: Page) => scorecard(page).locator("section.panel:not(.report-stat)");
const title = (page: Page) => card(page).getByRole("heading", { level: 2 });
const show = (page: Page) => card(page).getByRole("combobox", { name: "Show", exact: true });
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const option = (page: Page, group: "Show as" | "Group By" | "Compare By", name: string) =>
  card(page).getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name, exact: true });
const lastYear = (page: Page) => card(page).getByRole("switch", { name: "Compare With Last Year" });

const plot = (page: Page) => card(page).getByRole("application");
const tip = (page: Page) => card(page).getByRole("status");
const scale = (page: Page) => card(page).locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value");
const legend = (page: Page) => card(page).locator(".report-legend li");
// Each line's dashes; null is a solid one.
const dashes = (page: Page) => card(page).locator("path.recharts-line-curve").evaluateAll((lines) => lines.map((line) => line.getAttribute("stroke-dasharray")));

const table = (page: Page) => card(page).getByRole("table");
const headings = (page: Page) => table(page).getByRole("columnheader");
const cells = (page: Page, row: RegExp) => table(page).getByRole("row", { name: row }).getByRole("cell");
const expectCells = (page: Page, row: RegExp, values: string[]) => expect(cells(page, row)).toHaveText(values, { useInnerText: true });

const filters = (page: Page) => page.getByRole("group", { name: "Filters for every report" });
const period = (page: Page) => filters(page).getByRole("combobox", { name: "Period" });
const eventType = (page: Page) => filters(page).getByRole("combobox", { name: "Event Type" });
const day = (page: Page, name: "From" | "To") => filters(page).getByLabel(name, { exact: true });

// The invented year: April's weddings bring $8,000 at a profit of $2,000, against
// $10,000 and $1,500 last April. Amounts are in dollars.
const event = (date: string, eventType: string, revenue: number, cost: number): EventFact =>
  ({ date, eventType, finished: true, revenueCents: revenue * 100, costCents: cost * 100, costsComplete: true });
const booking = (date: string, eventType: string, value: number): BookingFact => ({ date, eventType, valueCents: value * 100 });
const facts = {
  ...noFacts,
  events: [
    event("2026-04-11", "Wedding", 5_000, 3_800), event("2026-04-25", "Wedding", 3_000, 2_200),
    event("2026-04-18", "Corporate", 4_000, 2_500), event("2026-04-28", "Private", 1_000, 900),
    event("2026-06-06", "Wedding", 20_000, 15_000), event("2026-12-12", "Wedding", 6_000, 4_500),
    event("2025-04-12", "Wedding", 10_000, 8_500), event("2025-04-19", "Corporate", 3_000, 2_000),
    event("2025-06-07", "Wedding", 16_000, 12_000), event("2025-12-13", "Wedding", 5_000, 4_000),
  ],
  bookings: [booking("2026-04-08", "Wedding", 9_000), booking("2026-04-21", "Wedding", 6_000), booking("2025-04-15", "Wedding", 7_000)],
};
const targets = { years: { 2026: { revenue: 5_000_000, profit: 1_200_000, margin: 30, bookings: 12, average_event_value: 800_000 } } };

// The scorecard's answer, worked out from that year for the dates and types the
// page asks for, as of December 23, 2026. Every other request reaches the Worker.
async function mockScorecard(page: Page) {
  await page.route("**/api/analytics/scorecard*", (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const json = scorecardSchema.parse(scorecardOf({
      range: { from: asked.get("from")!, to: asked.get("to")! }, types: asked.getAll("type"), today: "2026-12-23", facts, targets, hidden: [],
    }));
    return route.fulfill({ json });
  });
}
const APRIL = "/#/analytics/overview?from=2026-04-01&to=2026-04-30";
const APRIL_WEDDINGS = `${APRIL}&type=Wedding`;
async function open(page: Page, address: string) {
  await mockScorecard(page);
  await page.goto(address);
  // Written once the answer is in. This month may have no chart.
  await expect(summary(page)).not.toBeEmpty();
}
async function expectAprilWeddings(page: Page) {
  await expect(period(page)).toHaveText("Custom Range");
  await expect(day(page, "From")).toHaveValue("2026-04-01");
  await expect(day(page, "To")).toHaveValue("2026-04-30");
  await expect(eventType(page)).toHaveText("Wedding");
  await expect(filters(page)).toContainText("April 2026 · Wedding");
}

const pageFitsAcross = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// What inside `root` can be scrolled sideways.
const scrollsSideways = (root: Locator) => root.evaluate((element) => [element, ...element.querySelectorAll<HTMLElement>("*")]
  .filter((node) => ["auto", "scroll"].includes(getComputedStyle(node).overflowX) && node.scrollWidth > node.clientWidth + 1)
  .map((node) => `${node.tagName} ${node.getAttribute("class") ?? ""}`));
// The controls less than 44px tall. A tile is pressed anywhere in it, and a check
// or a date anywhere in its label.
const shortControls = (root: Locator) => root.evaluate((element, selector) => [...element.querySelectorAll(selector)].flatMap((control) => {
  const pressed = control.closest(".report-stat, label") ?? control;
  const { width, height } = pressed.getBoundingClientRect();
  return width && height && height < 43.5 ? [`${pressed.textContent?.trim().slice(0, 40)}: ${height}px`] : [];
}), CONTROL);

test("choosing Profit changes the title, the numbers, the scale and the summary in place, and Revenue brings the first back", async ({ page }) => {
  await open(page, APRIL_WEDDINGS);
  const revenue = async () => {
    await expect(title(page)).toHaveText("Revenue by Month");
    await expect(summary(page)).toHaveText("April revenue was $8,000, down $2,000 (20%) from last April. Event types: Wedding.");
    await expect(scale(page)).toHaveText(["$0", "$5K", "$10K", "$15K", "$20K"]);
    await expect(tileButton(page, "Revenue")).toHaveAttribute("aria-pressed", "true");
    await expect(tile(page, "Revenue")).toContainText("Shown");
    await expect(tileButton(page, "Profit")).toHaveAttribute("aria-pressed", "false");
    await expect(tile(page, "Profit")).not.toContainText("Shown");
    await plot(page).focus();
    await expect(tip(page)).toHaveText("April 2026Revenue$8,000");
    await expectAprilWeddings(page);
  };
  // April is the fourth month; the chart stays on it from here.
  await plot(page).focus();
  await expect(tip(page)).toContainText("January 2026");
  for (let month = 0; month < 3; month += 1) await page.keyboard.press("ArrowRight");
  await revenue();
  // A mark of this test's on the card: still there, the card was never replaced.
  await card(page).evaluate((element) => element.setAttribute("data-same", ""));

  await tileButton(page, "Profit").click();
  await expect(title(page)).toHaveText("Profit by Month");
  await expect(summary(page)).toHaveText("April profit was $2,000, up $500 (33.3%) from last April. Event types: Wedding.");
  await expect(scale(page)).toHaveText(["$0", "$2K", "$4K", "$6K"]);
  await expect(tileButton(page, "Profit")).toHaveAttribute("aria-pressed", "true");
  await expect(tile(page, "Profit")).toContainText("Shown");
  await expect(tileButton(page, "Revenue")).toHaveAttribute("aria-pressed", "false");
  await plot(page).focus();
  await expect(tip(page)).toHaveText("April 2026Profit$2,000");
  await expectAprilWeddings(page);
  // The dropdown has the same choice, and marks it in its list.
  await expect(show(page)).toHaveText("Profit");
  await show(page).click();
  const names = page.getByRole("listbox").getByRole("option");
  await expect(names).toHaveText(["Revenue", "Profit", "Margin", "Bookings", "Average Event Value"]);
  await expect(names.and(page.locator('[aria-selected="true"]'))).toHaveText(["Profit"]);
  await page.keyboard.press("Escape");

  // A margin is in percent, not in dollars.
  await choose(show(page), { label: "Margin" });
  await expect(title(page)).toHaveText("Margin by Month");
  await expect(summary(page)).toHaveText("April margin was 25%, up 10 points from last April. Event types: Wedding.");
  await expect(scale(page)).toHaveText(["0%", "10%", "20%", "30%"]);
  await expect(tile(page, "Margin")).toContainText("Shown");
  await expectAprilWeddings(page);

  await tileButton(page, "Revenue").click();
  await revenue();
  await expect(card(page)).toHaveAttribute("data-same", "");
});

test("compares Revenue and Profit for the same events on one scale, as a chart and as a table", async ({ page }) => {
  await open(page, APRIL_WEDDINGS);
  await tileButton(page, "Margin").click();
  await button(page, "Compare Revenue and Profit").click();
  const expectBoth = async () => {
    await expect(title(page)).toHaveText("Revenue and Profit by Month");
    await expect(plot(page)).toBeVisible();
    // Two lines, told apart by their dashes and named, on the one scale there is.
    await expect(legend(page)).toHaveText(["Revenue", "Profit", "April 2026"]);
    await expect(card(page).locator(".report-chart__names > span")).toHaveText(["Revenue", "Profit"]);
    expect(await dashes(page)).toEqual([null, "9 5"]);
    await expect(card(page).locator(".recharts-yAxis")).toHaveCount(1);
    await expect(scale(page)).toHaveText(["$0", "$5K", "$10K", "$15K", "$20K"]);
    await expectAprilWeddings(page);
  };
  await expectBoth();
  await expect(summary(page)).toHaveText("April revenue was $8,000 and profit was $2,000. Event types: Wedding.");
  for (const name of ["Revenue", "Profit"]) await expect(tileButton(page, name)).toHaveAttribute("aria-pressed", "true");
  await plot(page).focus();
  await expect(tip(page)).toContainText("January 2026");
  for (let month = 0; month < 3; month += 1) await page.keyboard.press("ArrowRight");
  await expect(tip(page)).toHaveText("April 2026Revenue$8,000Profit$2,000");

  await option(page, "Show as", "Table").click();
  await expect(headings(page)).toHaveText(["Month", "Revenue", "Profit"]);
  await expectCells(page, /^April 2026/, ["$8,000", "$2,000"]);
  await expectCells(page, /^June 2026/, ["$20,000", "$5,000"]);
  await expectAprilWeddings(page);

  await option(page, "Show as", "Chart").click();
  await expectBoth();
  await button(page, "Show One Metric").click();
  await expect(title(page)).toHaveText("Margin by Month");
  await expect(scale(page)).toHaveText(["0%", "10%", "20%", "30%"]);
  await expectAprilWeddings(page);
});

// The first visit: April's profit from weddings, then beside revenue, then the
// exact amounts, with April and Wedding entered once.
async function chooseAprilWeddings(page: Page) {
  await choose(period(page), { label: "Custom Range" });
  await day(page, "From").fill("2026-04-01");
  await day(page, "To").fill("2026-04-30");
  await choose(eventType(page), ["Wedding"]);
}
async function expectAprilProfit(page: Page) {
  await expect(title(page)).toHaveText("Profit by Month");
  await expect(tile(page, "Profit")).toContainText("$2,000");
  await expect(summary(page)).toContainText("April profit was $2,000, up $500 (33.3%) from last April.");
  await expectAprilWeddings(page);
}
async function expectExactFigures(page: Page) {
  await expect(headings(page)).toHaveText(["Month", "Revenue", "Profit"]);
  await expectCells(page, /^April 2026/, ["$8,000", "$2,000"]);
  await expectAprilWeddings(page);
}
test("a first visit by mouse: April's wedding profit, beside revenue, and the exact amounts", async ({ page }) => {
  await open(page, "/#/analytics/overview");
  await chooseAprilWeddings(page);
  await tileButton(page, "Profit").click();
  await expectAprilProfit(page);
  await button(page, "Compare Revenue and Profit").click();
  await expect(legend(page)).toHaveText(["Revenue", "Profit", "April 2026"]);
  await option(page, "Show as", "Table").click();
  await expectExactFigures(page);
});

// Moves the focus to `target` with the Tab key alone.
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
  for (let press = 0; press < 40; press += 1) {
    await page.keyboard.press(key);
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  await expect(target).toBeFocused();
}
test("a first visit by keyboard alone reaches the same amounts", async ({ page }) => {
  await open(page, "/#/analytics/overview");
  await period(page).focus();
  // Custom Range is the last choice.
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(period(page)).toHaveText("Custom Range");
  await tabTo(page, day(page, "From"));
  await page.keyboard.type("04012026");
  await tabTo(page, day(page, "To"));
  await page.keyboard.type("04302026");
  await tabTo(page, eventType(page));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("searchbox", { name: "Search options" })).toBeFocused();
  await page.keyboard.type("Wedd");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expectAprilWeddings(page);

  await tabTo(page, tileButton(page, "Profit"));
  await page.keyboard.press("Enter");
  await expectAprilProfit(page);
  await tabTo(page, button(page, "Compare Revenue and Profit"));
  await page.keyboard.press("Space");
  await expect(button(page, "Show One Metric")).toBeFocused();
  await expect(legend(page)).toHaveText(["Revenue", "Profit", "April 2026"]);
  await tabTo(page, option(page, "Show as", "Chart"), "Shift+Tab");
  await page.keyboard.press("ArrowRight");
  await expect(option(page, "Show as", "Table")).toBeFocused();
  await expectExactFigures(page);
});

test("a first visit on a phone reaches the same amounts, with controls big enough to tap and nothing to scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/#/analytics/overview");
  const expectFits = async () => {
    expect(await shortControls(filters(page))).toEqual([]);
    expect(await shortControls(scorecard(page))).toEqual([]);
    expect(await scrollsSideways(scorecard(page))).toEqual([]);
    expect(await pageFitsAcross(page)).toBe(true);
  };
  await chooseAprilWeddings(page);
  await tileButton(page, "Profit").click();
  await expectAprilProfit(page);
  await expectFits();
  await button(page, "Compare Revenue and Profit").click();
  await expect(legend(page)).toHaveText(["Revenue", "Profit", "April 2026"]);
  await expectFits();
  await option(page, "Show as", "Table").click();
  await expectExactFigures(page);
  await expectFits();
});

test("Compare With Last Year shows two named lines on one scale, and their differences in the table, by month, quarter and season", async ({ page }) => {
  await open(page, APRIL_WEDDINGS);
  // A fall has an arrow down and a minus sign.
  await expect(tile(page, "Revenue")).toContainText("-$2,000 (-20%)");
  await expect(tile(page, "Revenue").locator("svg.lucide-arrow-down")).toBeVisible();
  await expect(tile(page, "Revenue")).toContainText("April 2025: $10,000");
  await expect(tile(page, "Profit")).toContainText("+$500 (+33.3%)");
  await expect(tile(page, "Profit").locator("svg.lucide-arrow-up")).toBeVisible();

  await lastYear(page).check();
  await expect(legend(page)).toHaveText(["2026", "2025", "April 2026"]);
  await expect(card(page).locator(".report-chart__names > span")).toHaveText(["2026", "2025"]);
  expect(await dashes(page)).toEqual([null, "1 5"]);
  await expect(card(page).locator(".recharts-yAxis")).toHaveCount(1);
  await plot(page).focus();
  await expect(tip(page)).toContainText("January 2026");
  for (let month = 0; month < 3; month += 1) await page.keyboard.press("ArrowRight");
  await expect(tip(page)).toHaveText("April 20262026$8,0002025$10,000");

  await option(page, "Show as", "Table").click();
  await expect(headings(page)).toHaveText(["Month", "2026", "2025", "Change", "% Change"]);
  await expectCells(page, /^April 2026/, ["$8,000", "$10,000", "-$2,000", "-20%"]);
  await expectCells(page, /^June 2026/, ["$20,000", "$16,000", "+$4,000", "+25%"]);
  await expectAprilWeddings(page);

  await option(page, "Compare By", "Quarter").click();
  await expect(title(page)).toHaveText("Revenue by Quarter");
  await expect(headings(page)).toHaveText(["Quarter", "2026", "2025", "Change", "% Change"]);
  await expectCells(page, /^Q2 2026/, ["$28,000", "$26,000", "+$2,000", "+7.7%"]);
  await expectAprilWeddings(page);

  await option(page, "Compare By", "Season").click();
  await expect(title(page)).toHaveText("Revenue by Season");
  await expect(headings(page)).toHaveText(["Season", "This period", "The year before", "Change", "% Change"]);
  await expectCells(page, /^Spring 2026/, ["$8,000", "$10,000", "-$2,000", "-20%"]);
  await expectAprilWeddings(page);
});

test("a type opened from Group By Event Type becomes the page's filter, and Back to Overview returns to the view and filter before it", async ({ page }) => {
  await open(page, `${APRIL}&type=Wedding&type=Corporate`);
  await tileButton(page, "Profit").click();
  await option(page, "Group By", "Event Type").click();
  const byType = async () => {
    await expect(title(page)).toHaveText("Profit by Event Type");
    await expect(eventType(page)).toHaveText("2 Event Types");
    await expect(option(page, "Group By", "Event Type")).toBeChecked();
    // Every bar has its name and its amount, the largest first.
    await expect(card(page).getByRole("button", { name: /^Show only / })).toHaveText(["Wedding", "Corporate"]);
    await expect(card(page).locator(".report-chart__names > span")).toHaveText(["$2,000", "$1,500"]);
    await expect(card(page).locator('[data-bar="profit"]')).toHaveCount(2);
    await expect(button(page, "Back to Overview")).toHaveCount(0);
  };
  await byType();

  await button(page, "Show only Wedding").click();
  await expectAprilWeddings(page);
  await expect(page).toHaveURL(/from=2026-04-01&to=2026-04-30&type=Wedding$/);
  await expect(title(page)).toHaveText("Profit by Month");
  await expect(summary(page)).toContainText("April profit was $2,000");
  await expect(tile(page, "Profit")).toContainText("No target set for one event type.");
  await button(page, "Back to Overview").click();
  await byType();

  // The table's names open the same.
  await option(page, "Show as", "Table").click();
  await expect(headings(page)).toHaveText(["Event Type", "Profit"]);
  await button(page, "Show only Corporate").click();
  await expect(eventType(page)).toHaveText("Corporate");
  await expect(title(page)).toHaveText("Profit by Month");
  await button(page, "Back to Overview").click();
  await expect(eventType(page)).toHaveText("2 Event Types");
  await expect(title(page)).toHaveText("Profit by Event Type");
});

// The whole way through the Worker: the target saved is the one the tile shows.
test("an Admin sets a year's revenue target from Set Targets", async ({ page }) => {
  await page.goto("/#/analytics/overview?period=this-year");
  await expect(tile(page, "Revenue")).toContainText("No target set.");
  await scorecard(page).getByRole("button", { name: "Set Targets" }).click();
  const form = page.getByRole("dialog", { name: "Set Targets" });
  await expect(form.getByRole("combobox", { name: "Year" })).toHaveText(businessToday().slice(0, 4));
  for (const name of ["Profit for the Year ($)", "Bookings for the Year", "Margin (%)", "Average Event Value ($)"]) await expect(form.getByLabel(name)).toHaveValue("");
  await form.getByLabel("Revenue for the Year ($)").fill("120000");
  await form.getByRole("button", { name: "Save Targets" }).click();
  await expect(form).toBeHidden();
  await expect(tile(page, "Revenue")).toContainText("Target $120,000");
  await expect(tile(page, "Profit")).toContainText("No target set.");
});
databaseTest("a Sales Manager sees the scorecard without Set Targets", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await open(page, APRIL);
  await expect(tile(page, "Revenue")).toContainText("$13,000");
  await expect(page.getByRole("button", { name: "Set Targets" })).toHaveCount(0);
});

const comparing = (page: Page) => [
  tileButton(page, "Profit"), show(page), button(page, "Compare Revenue and Profit"), option(page, "Group By", "Event Type"), lastYear(page), option(page, "Show as", "Table"),
];
test("the controls don't crowd at 1280×800, compared with last year, with the page editor open too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, APRIL);
  const compare = async () => {
    await expect(plot(page)).toBeVisible();
    await lastYear(page).check();
    await expect(option(page, "Compare By", "Season")).toBeVisible();
    for (const control of comparing(page)) await expect(control).toBeVisible();
  };
  await compare();
  await expectNoCrowding(scorecard(page));

  await startEditing(page);
  await expect(plot(page)).toBeVisible();
  for (const control of comparing(page)) await expect(control).toBeVisible();
  await expectNoCrowding(scorecard(page));
  const room = await scorecard(page).evaluate((element) => {
    const { offsetWidth } = element as HTMLElement;
    return { width: offsetWidth, zoom: element.getBoundingClientRect().width / offsetWidth };
  });
  await cancelEditing(page);

  // The editor draws the page afresh and nothing in it answers a press, so the
  // comparison takes the size it has there: the editor's width, at its zoom.
  await compare();
  await scorecard(page).evaluate((element, { width, zoom }) => {
    Object.assign((element as HTMLElement).style, { boxSizing: "border-box", width: `${width}px`, transform: `scale(${zoom})`, transformOrigin: "0 0" });
  }, room);
  await expectNoCrowding(scorecard(page));
});

test("the controls don't crowd on a phone, compared with last year, as a chart or a table", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, APRIL);
  await lastYear(page).check();
  await expect(option(page, "Compare By", "Season")).toBeVisible();
  for (const control of comparing(page)) await expect(control).toBeVisible();
  for (const view of ["Chart", "Table"]) {
    await option(page, "Show as", view).click();
    await expect(view === "Chart" ? plot(page) : table(page)).toBeVisible();
    await expectNoCrowding(scorecard(page));
    expect(await shortControls(scorecard(page))).toEqual([]);
    expect(await scrollsSideways(scorecard(page))).toEqual([]);
    expect(await pageFitsAcross(page)).toBe(true);
  }
});

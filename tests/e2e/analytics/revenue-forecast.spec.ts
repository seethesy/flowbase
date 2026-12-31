import { eq } from "drizzle-orm";
import { expect, test, type Page } from "../auth-fixture";
import { businessDay } from "../business-day";
import { openCard } from "../cards";
import { browserDb } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { noFacts, type EventFact } from "../../../shared/analytics";
import { periodsIn } from "../../../shared/report-periods";
import { forecastOf, forecastRange, revenueForecastSchema, type OpenLead } from "../../../shared/revenue-forecast";
import { businessTimeToUtc, formatBusinessDate } from "../../../shared/time";
import * as s from "../../../worker/db/schema";

// Overview's Revenue Forecast: the same four numbers in its chart and its table,
// the leads behind its lines, and its room on a page and a phone.
const card = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Revenue Forecast", exact: true }) });
const pageFitsAcross = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

// In the third of the twelve months, a $10,000 booking and a $4,000 proposal at
// P Sent, which books 10 of 40; and two leads that are in no month.
async function seedForecast() {
  const day = businessDay();
  const month = periodsIn("month", forecastRange(day.today))[2];
  const eventDate = `${month.key}-15`;
  return browserDb(async (db) => {
    const [event] = await db.insert(s.events).values({
      title: "Synthetic gala", startsAt: businessTimeToUtc(eventDate, "18:00"), status: "preparation", eventType: "Gala",
    }).returning();
    await db.insert(s.eventFinancials).values({ eventId: event.id, revenueCents: 1_000_000 });
    const [priced, unpriced, undated] = await db.insert(s.leads).values([
      { eventName: "Synthetic wedding", eventType: "Wedding", status: "p_sent" as const, eventDate },
      { eventName: "Synthetic picnic", eventType: "Wedding", status: "pitching" as const, eventDate },
      { eventName: "Synthetic banquet", eventType: "Gala", status: "p_sent" as const, eventDate: null },
    ]).returning();
    for (const lead of [priced, undated]) {
      const [proposal] = await db.insert(s.proposals).values({ leadId: lead.id, title: "Synthetic proposal", active: true }).returning();
      const [version] = await db.insert(s.proposalVersions).values({
        proposalId: proposal.id, number: 1, status: "ready", completedAt: day.at("12:00", -2),
        docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
        pricing: { lines: [], percentRows: [], subtotalCents: 400_000, totalCents: 400_000 },
      }).returning();
      await db.update(s.proposals).set({ currentVersionId: version.id }).where(eq(s.proposals.id, proposal.id));
    }
    const decided = await db.insert(s.leads).values(Array.from({ length: 40 }, (_, index) => ({
      eventName: `Decided lead ${index + 1}`, eventType: "Wedding", status: index < 10 ? "closed" as const : "lost" as const, eventDate: day.date(-60),
    }))).returning();
    await db.insert(s.leadStatusHistory).values(decided.flatMap(({ id, status }) => [
      { leadId: id, fromStatus: null, toStatus: "p_sent" as const, createdAt: day.at("12:00", -2) },
      { leadId: id, fromStatus: "p_sent" as const, toStatus: status, createdAt: day.at("12:00", -1) },
    ]));
    return { month: formatBusinessDate(`${month.key}-01`).replace(" 1,", ""), unpriced: unpriced.id, undated: undated.id };
  });
}

test("the table shows each month's four numbers, the same as the chart's", async ({ page }) => {
  const { month } = await seedForecast();
  await page.goto("/#/analytics/overview");
  await expect(card(page)).toContainText("$11,000 is forecast for the next twelve months: $10,000 already booked and $1,000 expected from open proposals.");
  await expect(card(page)).toContainText("By Event Month");
  await expect(card(page)).toContainText("P Sent 25%, from 40 decided leads");

  // The third month, from the keyboard.
  await card(page).getByRole("application", { name: /^Revenue Forecast: chart/ }).focus();
  const tip = card(page).getByRole("status");
  await expect(tip).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(tip).toHaveText(`${month}Confirmed$10,000Open Proposals, Weighted$1,000Forecast$11,000`);

  await card(page).getByRole("radio", { name: "Table" }).click();
  const table = card(page).getByRole("table", { name: "Revenue Forecast" });
  await expect(table.getByRole("columnheader")).toHaveText(["Month", "Confirmed", "Open Proposals", "Open Proposals, Weighted", "Forecast"]);
  const numbers = (name: string) => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name, exact: true }) }).getByRole("cell");
  // In a narrow card each number follows its column's name.
  for (const row of [month, "Total"]) await expect(numbers(row)).toHaveText([/(^|\s)\$10,000$/, /(^|\s)\$4,000$/, /(^|\s)\$1,000$/, /(^|\s)\$11,000$/], { useInnerText: true });
  await expect(table.getByRole("rowheader")).toHaveCount(13);
});

test("a line under the chart lists the leads it counts, and each opens its lead", async ({ page }) => {
  const { unpriced, undated } = await seedForecast();
  await page.goto("/#/analytics/overview");
  await card(page).getByRole("button", { name: "1 open lead has no event date" }).click();
  const dialog = page.getByRole("dialog", { name: "Open Leads With No Event Date" });
  await expect(dialog.getByRole("link", { name: "Synthetic banquet" })).toHaveAttribute("href", new RegExp(`/leads/${undated}$`));
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await card(page).getByRole("button", { name: "1 open lead has no price" }).click();
  await page.getByRole("dialog", { name: "Open Leads With No Price" }).getByRole("link", { name: "Synthetic picnic" }).click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${unpriced}$`));
});

// Money in every month, every stage with a weight but one, and every line under
// the chart: as full as the card gets.
async function mockFullForecast(page: Page) {
  const { today } = businessDay();
  const months = periodsIn("month", forecastRange(today));
  let at = 0;
  const open = (values: Partial<OpenLead>): OpenLead => {
    at += 1;
    return { id: `c2300000-0000-4000-8000-${String(at).padStart(12, "0")}`, name: `Synthetic lead with a long name ${at}`, status: "p_sent", date: null, eventType: "Wedding", cents: 1_234_500, ...values };
  };
  const event = (date: string, revenueCents: number | null): EventFact => ({ date, eventType: "Wedding", finished: false, revenueCents, costCents: null, costsComplete: false });
  const answer = revenueForecastSchema.parse(forecastOf({
    today, types: [],
    booked: { ...noFacts, events: [...months.map(({ range }, index) => event(range.to, 1_000_000 * (index + 1))), event(months[1].range.to, null)], undated: [{ eventType: "Gala", finished: false }] },
    open: [
      ...months.map(({ range }) => open({ date: range.to })),
      open({ date: months[3].range.to, status: "closing", cents: 987_600 }),
      ...Array.from({ length: 12 }, () => open({ date: months[4].range.to, cents: null })),
      open({}), open({}), open({ date: "2026-01-10" }),
    ],
    decided: [{ reached: "inquiry", booked: false, leads: 60 }, { reached: "p_sent", booked: false, leads: 25 }, { reached: "negotiation", booked: false, leads: 6 }, { reached: "closed", booked: true, leads: 9 }],
  }));
  await page.route("**/api/analytics/forecast*", (route) => route.fulfill({ json: answer }));
}
const lines = ["12 open leads have no price", "2 open leads have no event date", "1 open lead has an event date that has passed"];

test("nothing in the card crowds at 1280×800, with the page editor open too", async ({ page }) => {
  await mockFullForecast(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/analytics/overview");
  await expect(card(page)).toContainText("Closing: $9,876 from 1 open lead, not weighted, too little history");
  for (const view of ["Table", "Chart"]) {
    await card(page).getByRole("radio", { name: view }).click();
    await expectNoCrowding(card(page));
  }
  await startEditing(page);
  await expect(card(page).locator("svg.recharts-surface")).toBeVisible();
  for (const name of lines) await expect(card(page).getByRole("button", { name })).toBeVisible();
  await expectNoCrowding(card(page));
  await cancelEditing(page);
});

test("on a phone nothing scrolls sideways: the chart, the table and a list of leads", async ({ page }) => {
  await mockFullForecast(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/analytics/overview");
  await openCard(page, "forecast");
  await expect(card(page).locator("svg.recharts-surface")).toBeVisible();
  for (const name of lines) await expect(card(page).getByRole("button", { name })).toBeVisible();
  expect(await pageFitsAcross(page)).toBe(true);
  await expectNoCrowding(card(page));

  await card(page).getByRole("radio", { name: "Table" }).click();
  const table = card(page).getByRole("table", { name: "Revenue Forecast" });
  await expect(table).toBeVisible();
  expect(await pageFitsAcross(page)).toBe(true);
  expect(await table.evaluate((element) => element.parentElement!.scrollWidth <= element.parentElement!.clientWidth + 1)).toBe(true);

  await card(page).getByRole("button", { name: lines[0] }).click();
  const dialog = page.getByRole("dialog", { name: "Open Leads With No Price" });
  await expect(dialog.getByRole("link")).toHaveCount(12);
  await expectNoCrowding(dialog);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await pageFitsAcross(page)).toBe(true);
});

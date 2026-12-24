import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { leadWithJourney, quoteLead, type LeadMoves } from "../../lead-with-journey";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// Analytics › Sales in a browser: each report's chart, its table and its own
// filters, from synthetic leads received in April 2026.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!.id;
const APRIL = "/#/analytics/sales?from=2026-04-01&to=2026-04-30";
const card = (page: Page, name: string) => page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
const showTable = (page: Page, name: string) => card(page, name).getByRole("radio", { name: "Table" }).click();
const cells = async (page: Page, name: string) => {
  const table = card(page, name).getByRole("table");
  await expect(table).toBeVisible();
  return table.locator("tbody tr").evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.lastChild?.textContent ?? "")));
};
const pageFitsAcross = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const at = (day: number) => `2026-04-${String(day).padStart(2, "0")}T14:00:00Z`;
const path: LeadMoves = [["pitching", at(2)], ["p_sent", at(6)], ["closing", at(9)], ["closed", at(14)]];
const lost = (moves: LeadMoves): LeadMoves => [...moves, ["lost", at(20)]];

// Twelve leads: four booked, two in Closing, three at Proposal Sent (one lost),
// two pitched and one never answered.
const seedJourneys = () => browserDb(async (db) => {
  const journeys = [path, path, path, path, path.slice(0, 3), path.slice(0, 3), path.slice(0, 2), path.slice(0, 2), lost(path.slice(0, 2)), path.slice(0, 1), path.slice(0, 1), []];
  for (const [index, moves] of journeys.entries())
    await leadWithJourney(db, "2026-04-02T13:00:00Z", moves, { source: index % 2 ? "Bark" : "Referral", assignedSalespersonId: index < 3 ? salesperson : null });
});

test("a stage's detail adds up to its leads, and the table has the chart's numbers", async ({ page }) => {
  await seedJourneys();
  await page.goto(APRIL);
  const funnel = card(page, "From Inquiry to Booked");
  await expect(funnel).toContainText("Inquiry to Closed: 33.3% (4 of 12). Proposal Sent to Closed: 44.4% (4 of 9).");
  const steps = funnel.getByRole("list", { name: "From Inquiry to Booked: Steps" });
  await expect(steps.locator("strong")).toHaveText(["12", "11", "9", "6", "4"]);
  const detail = funnel.locator(".report-detail");
  await steps.getByRole("button", { name: /Inquiry to First Response/ }).click();
  await expect(detail).toContainText("Inquiry to First Response");
  await steps.getByRole("button", { name: /Proposal Sent to Closing/ }).click();
  // Six moved on, two are open and one was lost: the nine at Proposal Sent.
  await expect(detail.locator("dd strong")).toHaveText(["6", "2", "1", "3 days"]);
  await expect(detail).toContainText("66.7% of 9");
  await showTable(page, "From Inquiry to Booked");
  expect(await cells(page, "From Inquiry to Booked")).toEqual([
    ["Inquiry", "12", "—", "1", "0", "—"],
    ["First Response", "11", "91.7%", "2", "0", "1 working hour"],
    ["Proposal Sent", "9", "81.8%", "2", "1", "4 days"],
    ["Closing", "6", "66.7%", "2", "0", "3 days"],
    ["Closed", "4", "66.7%", "—", "—", "5 days"],
  ]);
  await funnel.getByRole("button", { name: "More Filters" }).click();
  await choose(funnel.getByRole("combobox", { name: "Lead Source" }), ["Bark"]);
  await expect(funnel).toContainText("Based on 6 leads.");
  await expect(funnel).toContainText("Bark");
});

test("reply times show each group's booked rate and what it is out of, the same in the table", async ({ page }) => {
  const name = "Booked Rate By First Reply Time";
  await browserDb(async (db) => {
    const add = async (count: number, moves: LeadMoves) => { for (let index = 0; index < count; index += 1) await leadWithJourney(db, "2026-04-02T14:00:00Z", moves); };
    const soon = ["pitching", "2026-04-02T14:30:00Z"] as const;
    const later = ["pitching", "2026-04-02T17:00:00Z"] as const;
    await add(4, [soon, ["closed", at(9)]]);
    await add(1, [soon, ["lost", at(9)]]);
    await add(1, [later, ["closed", at(9)]]);
    await add(4, [later, ["lost", at(9)]]);
    await add(1, [later]);
    await add(2, [["lost", at(9)]]);
  });
  await page.goto(APRIL);
  const replies = card(page, name);
  await expect(replies).toContainText("Leads answered within an hour were booked more often: 80% of those decided, and 14.3% of the others.");
  await expect(replies.locator("[data-bar]")).toHaveCount(2);
  for (const words of ["80%", "of 5 decided, 0 open", "20%", "of 5 decided, 1 open", "2 decided, 0 open: too few to compare"])
    await expect(replies.locator(".report-chart__names > span", { hasText: words }).first()).toBeVisible();
  await showTable(page, name);
  expect(await cells(page, name)).toEqual([
    ["Under 1 Hour", "80%", "4", "1", "0"],
    ["1 to 4 Hours", "20%", "1", "4", "1"],
    ["4 to 8 Hours", "Too few to compare", "0", "0", "0"],
    ["1 to 2 Working Days", "Too few to compare", "0", "0", "0"],
    ["Over 2 Working Days", "Too few to compare", "0", "0", "0"],
    ["Not Answered", "Too few to compare", "0", "2", "0"],
  ]);
});

// Four lost leads: one quoted twice, one quoted once, two never quoted.
const seedLost = () => browserDb(async (db) => {
  const add = (values: Parameters<typeof leadWithJourney>[3]) => leadWithJourney(db, "2026-04-02T13:00:00Z", lost(path.slice(0, 2)), values);
  await quoteLead(db, await add({ lostCategory: "Price", lostCompetitor: "Example Catering" }), [[400_000, at(7)], [450_000, at(9)]]);
  await quoteLead(db, await add({ lostCategory: "Price", eventType: "Corporate", lostBudgetCents: 200_000 }), [[300_000, at(7)]]);
  await add({ lostCategory: "No Response", lostBudgetCents: 500_000 });
  await add({ lostReason: "Chose someone else" });
});

test("Lost Business has the same numbers in its chart and its table for each grouping", async ({ page }) => {
  await seedLost();
  await page.goto(APRIL);
  const name = "Lost Business";
  const business = card(page, name);
  await expect(business).toContainText("4 leads were lost. $7,500 had been quoted, and 2 had no quote.");
  await expect(business).toContainText("Not entered on these leads: Reason on 1, Competitor on 3, Budget on 2.");
  const none = (range: string) => [range, "$0", "0", "0", "—"];
  for (const [by, expected] of [
    ["Reason", [["Price", "$7,500", "2", "0", "$2,000"], ["No Response", "$0", "1", "1", "$5,000"], ["Unknown", "$0", "1", "1", "—"]]],
    ["Competitor", [["Example Catering", "$4,500", "1", "0", "—"], ["Unknown", "$3,000", "3", "2", "$7,000"]]],
    ["Budget Range", [["Under $2,500", "$3,000", "1", "0", "$2,000"], none("$2,500 to $4,999"), ["$5,000 to $9,999", "$0", "1", "1", "$5,000"], none("$10,000 and Over"), ["Unknown", "$4,500", "2", "1", "—"]]],
    ["Event Type", [["Wedding", "$4,500", "3", "2", "$5,000"], ["Corporate", "$3,000", "1", "0", "$2,000"]]],
  ] as const) {
    await choose(business.getByRole("combobox", { name: "Group By" }), { label: by });
    await expect(business.locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value")).toHaveText(expected.map(([label]) => label));
    // Each bar's number, then each bar's note.
    await expect(business.locator(".report-chart__names > span")).toHaveText([
      ...expected.map(([, value]) => value),
      ...expected.map(([, , leads, unquoted]) => `${leads} ${leads === "1" ? "lead" : "leads"}${unquoted === "0" ? "" : `, ${unquoted} unquoted`}`),
    ]);
    await showTable(page, name);
    await expect.poll(() => cells(page, name)).toEqual(expected);
    await business.getByRole("radio", { name: "Chart" }).click();
  }
});

// Booked on April 14, the event a number of days later; null has no date yet.
const seedBookings = () => browserDb(async (db) => {
  for (const [title, days, eventType] of [
    ["Same day", 0, "Wedding"], ["Ten days", 10, "Wedding"], ["Eighty days", 80, "Wedding"], ["Next year", 400, "Corporate"], ["Next week", 7, "Corporate"],
    ["Undated party", null, "Wedding"], ["Late booking", -3, "Corporate"],
  ] as const) {
    const leadId = await leadWithJourney(db, "2026-04-02T13:00:00Z", path, { eventName: title, eventType });
    const [event] = await db.insert(s.events).values({
      title, leadId, eventType, status: "preparation", dateTbd: days === null, startsAt: new Date(Date.parse("2026-04-14T18:00:00Z") + (days ?? 0) * 86_400_000),
    }).returning();
    await db.update(s.leads).set({ eventId: event.id }).where(eq(s.leads.id, leadId));
  }
});

test("Lead Time has the same numbers in its charts and its table, and lists what it leaves out", async ({ page }) => {
  await seedBookings();
  await page.goto(APRIL);
  const name = "Lead Time: Booking to Event";
  const times = card(page, name);
  await expect(times).toContainText("The median booking was made 10 days before its event.");
  await expect(times).toContainText("Based on 5 bookings. 2 left out.");
  const [medians, ahead] = [times.locator(".report-pair > div").first(), times.locator(".report-pair > div").last()];
  await expect(medians.locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value")).toHaveText(["Wedding", "Corporate"]);
  await expect(medians.locator(".report-chart__names > span")).toHaveText(["10 days", "3 bookings", "2 bookings: too few for a median"]);
  await expect(ahead.locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value")).toHaveText(["0 to 30", "31 to 60", "61 to 90", "91 to 180", "181 to 365", "Over 365"]);
  await expect(ahead.locator(".report-chart__names > span")).toHaveText(["3", "0", "1", "0", "0", "1"]);
  await times.getByRole("button", { name: /Left Out/ }).click();
  await expect(times.locator(".report-left-out dt")).toHaveText(["No event date", "Booked after the event"]);
  await showTable(page, name);
  expect(await cells(page, name)).toEqual([
    ["Wedding", "10 days", "3", "2", "0", "1", "0", "0", "0"],
    ["Corporate", "Too few for a median", "2", "1", "0", "0", "0", "0", "1"],
  ]);
  await expect(times.getByRole("table").locator("tfoot tr")).toContainText("10 days");
  await choose(times.getByRole("combobox", { name: "Group By" }), { label: "Season of the Event" });
  await expect(times.getByRole("table").locator("tbody th")).toHaveText(["Spring 2026", "Summer 2026", "Spring 2027"]);
  await times.getByRole("link", { name: "Undated party" }).click();
  await expect(page).toHaveURL(/#\/events\//);
  await expect(page.getByRole("heading", { name: "Undated party", level: 1 })).toBeVisible();
});

test("a period with no leads says so", async ({ page }) => {
  await seedJourneys();
  await page.goto("/#/analytics/sales?from=2026-03-01&to=2026-03-31");
  await expect(card(page, "From Inquiry to Booked")).toContainText("No leads received in this period.");
});

databaseTest("a salesperson's cards count their own leads and say so", async ({ page }) => {
  await mockBrowserAuth(page, { userId: salesperson });
  await seedJourneys();
  await page.goto(APRIL);
  await expect(card(page, "From Inquiry to Booked")).toContainText("April 2026 · Your leads only · By Date Received");
  await expect(card(page, "From Inquiry to Booked")).toContainText("Based on 3 leads.");
});

test("the stages stack on a phone, and nothing scrolls sideways", async ({ page }) => {
  await seedJourneys();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(APRIL);
  const boxes = card(page, "From Inquiry to Booked").locator(".report-funnel__step");
  await expect(boxes).toHaveCount(5);
  const places = await boxes.evaluateAll((all) => all.map((box) => box.getBoundingClientRect()).map(({ top, left }) => ({ top, left })));
  places.slice(1).forEach((place, index) => {
    expect(place.top).toBeGreaterThan(places[index].top);
    expect(place.left).toBe(places[0].left);
  });
  expect(await pageFitsAcross(page)).toBe(true);
});

test("the cards don't crowd at 1280×800, with the page editor open too", async ({ page }) => {
  await seedJourneys();
  await seedLost();
  await seedBookings();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(APRIL);
  const names = ["From Inquiry to Booked", "Booked Rate By First Reply Time", "Lost Business", "Lead Time: Booking to Event"];
  const check = async () => { for (const name of names) await expectNoCrowding(card(page, name)); };
  for (const name of names) {
    await expect(card(page, name)).toContainText(/Based on \d+/);
    const more = card(page, name).getByRole("button", { name: "More Filters" });
    if (await more.count()) await more.click();
    const out = card(page, name).getByRole("button", { name: /^Left Out/ });
    if (await out.count()) await out.click();
  }
  await check();
  await startEditing(page);
  await check();
  await cancelEditing(page);
  for (const name of names) await showTable(page, name);
  await check();
});

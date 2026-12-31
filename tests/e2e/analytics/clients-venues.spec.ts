import { clientFigures, clientsReportSchema, clientValues, repeatClients, type BookedEvent } from "../../../shared/analytics-clients";
import { bySource, byVenue, partnerFigures, partnersReportSchema, type LeadOutcome } from "../../../shared/analytics-partners";
import { expect, test, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Analytics › Clients & Venues in April 2026: Client Lifetime Value, and Venues
// and Referral Partners. The test database starts with no events or leads, so
// both reports answer from the invented records here, worked out by the same
// shared functions as the server's.
const april = { from: "2026-04-01", to: "2026-04-30" };
const juniper = { id: "a1000000-0000-4000-8000-000000000001", name: "Juniper Example" };
const alder = { id: "a1000000-0000-4000-8000-000000000002", name: "Alder Example" };
const hall = { id: "a2000000-0000-4000-8000-000000000001", name: "Example Hall" };
const event = (id: string, values: Partial<BookedEvent>): BookedEvent => ({
  id, title: `Synthetic event ${id}`, date: "2026-04-10", eventType: "Wedding", finished: true, revenueCents: 200_000, costCents: 50_000, costsComplete: true,
  client: juniper, venue: hall, source: "Planner", bookedOn: "2026-03-05", ...values,
});
const booked = [
  event("1", {}), event("2", { date: "2025-10-01" }),
  event("3", { date: "2027-01-05", finished: false, revenueCents: 300_000, costsComplete: false, bookedOn: "2026-04-05" }),
  event("4", { client: alder, date: "2025-05-01", revenueCents: 900_000 }),
];
const outcomes: LeadOutcome[] = ["booked", "booked", "lost", "lost", "lost", "open", "open", "open"];
const partners = {
  events: [event("5", { revenueCents: 500_000, costCents: 300_000 }), event("6", { venue: null, source: "", revenueCents: 900_000, costsComplete: false })],
  bookings: [{ id: "lead-0", name: "Synthetic lead 0", date: "2026-04-03", eventType: "Wedding", valueCents: 500_000, event: { id: "7", title: "Synthetic event 7" }, venue: hall, source: "Planner" }],
  leads: outcomes.map((outcome, i) => ({ id: `lead-${i}`, name: `Synthetic lead ${i}`, date: "2026-04-02", eventType: "Wedding", source: "Planner", outcome })),
};

const card = (page: Page, name: string) => page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
const clientValue = (page: Page) => card(page, "Client Lifetime Value");
const venuesAndPartners = (page: Page) => card(page, "Venues and Referral Partners");
const show = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
// The numbers of the row named, as they read on the page.
const expectRow = (report: ReturnType<typeof card>, name: string, cells: string[]) =>
  expect(report.getByRole("row").filter({ has: report.page().getByRole("rowheader", { name, exact: true }) }).getByRole("cell")).toHaveText(cells, { useInnerText: true });

async function mockReports(page: Page) {
  await page.route("**/api/analytics/clients**", (route) => route.fulfill({ json: clientsReportSchema.parse({
    asOf: "2026-12-23", costs: true, lifetime: clientValues(booked, clientFigures), period: clientValues(booked, clientFigures, april), repeat: repeatClients(booked, april),
  }) }));
  await page.route("**/api/analytics/partners**", (route) => route.fulfill({ json: partnersReportSchema.parse({
    costs: true, venues: byVenue(partners, partnerFigures), referrals: bySource(partners, partnerFigures),
  }) }));
}
const reports = `/#/analytics/clients-venues?from=${april.from}&to=${april.to}`;
async function openReports(page: Page) {
  await mockReports(page);
  await page.goto(reports);
  await expectBothTables(page);
}
async function expectBothTables(page: Page) {
  await expect(clientValue(page).getByRole("table")).toBeVisible();
  await expect(venuesAndPartners(page).getByRole("table")).toBeVisible();
}

test("Client Lifetime Value starts with all time, and Selected Period shows the period's activity until Lifetime is chosen again", async ({ page }) => {
  await openReports(page);
  const report = clientValue(page);
  const expectLifetime = async () => {
    await expect(show(page, "Lifetime")).toBeChecked();
    await expect(report.getByText("All time, as of December 23, 2026")).toBeVisible();
    await expect(report.getByRole("rowheader")).toHaveText(["Alder Example", "Juniper Example"]);
    await expectRow(report, "Juniper Example", ["$4,000", "$7,000", "$3,000", "3", "Apr 5, 2026"]);
  };
  await expectLifetime();
  await show(page, "Selected Period").click();
  await expect(report.getByText("Activity in April 2026, not lifetime")).toBeVisible();
  await expect(report.getByText("All time, as of")).toHaveCount(0);
  await expect(report.getByRole("rowheader")).toHaveText(["Juniper Example"]);
  await expectRow(report, "Juniper Example", ["$2,000", "$2,000", "$1,500", "1", "Mar 5, 2026"]);
  await show(page, "Lifetime").click();
  await expectLifetime();
});

test("Venues has no conversion rate and says why, Referrals has one with its counts, and a row opens its leads and events", async ({ page }) => {
  await openReports(page);
  const report = venuesAndPartners(page);
  const expectVenues = async () => {
    await expect(report.getByRole("columnheader", { name: "Venue", exact: true })).toBeVisible();
    await expectRow(report, "Example Hall", ["1", "1", "Not Collected", "$5,000", "$2,000", "40%"]);
    await expectRow(report, "Unattributed", ["1", "0", "Not Collected", "$9,000", "—", "—"]);
    await expectRow(report, "Total", ["2", "1", "Not Collected", "$14,000", "$2,000 1 of 2 events", "40% 1 of 2 events"]);
    await expect(report.getByText("Conversion by venue is not collected: a venue is recorded on booked events only")).toBeVisible();
  };
  await expectVenues();

  await show(page, "Referrals").click();
  await expect(report.getByRole("columnheader", { name: "Lead Source", exact: true })).toBeVisible();
  await expectRow(report, "Planner", ["8 3 open", "40% 2 of 5", "1", "$5,000", "$2,000", "40%"]);
  await report.getByRole("button", { name: "Planner", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Planner", exact: true });
  for (const heading of ["Leads Received 8", "Bookings 1", "Finished Events 1"]) await expect(dialog.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(10);
  await expect(dialog.getByRole("link", { name: "Synthetic lead 0", exact: true })).toHaveAttribute("href", "#/leads/lead-0");
  await expect(dialog.getByRole("link", { name: "Synthetic event 5", exact: true })).toHaveAttribute("href", "#/events/5");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await show(page, "Venues").click();
  await expectVenues();
});

test("neither report crowds at 1280×800, with the page editor open too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openReports(page);
  await expectNoCrowding(clientValue(page));
  await expectNoCrowding(venuesAndPartners(page));
  // Referrals has the most to a row.
  await show(page, "Referrals").click();
  await expect(venuesAndPartners(page).getByRole("columnheader", { name: "Lead Source", exact: true })).toBeVisible();
  await expectNoCrowding(venuesAndPartners(page));
  await startEditing(page);
  await expectBothTables(page);
  await expectNoCrowding(clientValue(page));
  await expectNoCrowding(venuesAndPartners(page));
  await cancelEditing(page);
});

test("on a phone the page doesn't scroll sideways, whichever view a report shows", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockReports(page);
  await page.goto(reports);
  const fitsAcross = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await expect(clientValue(page).getByRole("table")).toBeVisible();
  expect(await fitsAcross()).toBe(true);
  await show(page, "Selected Period").click();
  await openCard(page, "partners");
  await show(page, "Referrals").click();
  await expect(venuesAndPartners(page).getByRole("rowheader", { name: "Planner", exact: true })).toBeVisible();
  expect(await fitsAcross()).toBe(true);
});

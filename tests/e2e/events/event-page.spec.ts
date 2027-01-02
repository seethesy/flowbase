import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { boxOf } from "../box";
import { cardsOnPhone } from "../cards";
import { fallGala, juniper } from "../fixtures";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { editEvent, eventBasics, glanceTile, openEventHistory, openLeadPage, saveEvent } from "../event-page";
import { block } from "../record-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose, optionTexts } from "../dropdown";
import { chooseList } from "../lists";
import { baseInvoiceContent } from "../../../shared/document-template";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The event page: At a glance with the client, date, venue, lead, proposal and
// BEO, the status under the title, the cards in their columns, and Financials.
// These specs check the real fold defaults.
test.use({ openCards: false });

const card = (page: Page, title: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });
const eventStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Event Status" });

test("the client's name opens the client's page", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await glanceTile(page, "client").getByRole("link", { name: "Juniper & Co." }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
  await expect(page.locator(".back-link")).toHaveText("← Fall gala");
  // The back link names the event; the breadcrumb says where the client lives.
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Juniper & Co.");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).not.toContainText("Fall gala");
  await page.reload();
  await expect(page.locator(".back-link")).toHaveText("← Fall gala");
  await page.goBack();
  await glanceTile(page, "client").getByRole("link", { name: "Juniper & Co." }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
});

const glanceLabels = (page: Page) => page.locator(".glance-tile small");
const proposalId = "f0000000-0000-4000-8000-000000000899";
const seedProposal = () => browserDb((db) => db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true }));

test("At a glance shows Client, Date, Venue, Lead, Proposal and BEO in that order", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), endTime: "23:00" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator(".back-link")).toHaveText("← All Events");
  await expect(glanceLabels(page)).toHaveText(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]);
  const client = glanceTile(page, "client");
  await expect(client.getByRole("link", { name: "(202) 555-0101" })).toHaveAttribute("href", /^tel:/);
  await expect(client).toContainText("olivia@juniper.example");
  await expect(glanceTile(page, "date")).toContainText("Nov 14, 2026");
  await expect(glanceTile(page, "date")).toContainText("6:00 PM");
  await expect(glanceTile(page, "date")).toContainText("11:00 PM");
  await expect(glanceTile(page, "venue")).toContainText("100 Garden Way, Arlington, VA");
  await expect(glanceTile(page, "proposal").getByRole("button", { name: "Create Proposal" })).toBeVisible();
  await expect(glanceTile(page, "beo").getByRole("button", { name: "Create BEO" })).toBeVisible();
});

test("the lead, proposal and BEO chips open the lead, the Active proposal and the BEO", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await seedProposal();
  await browserDb(async (db) => {
    // An older proposal that isn't the Active one.
    await db.insert(s.proposals).values({ leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Older proposal", active: false });
    await db.insert(s.beos).values({ eventId: fallGala().id });
  });
  const open = async (field: string) => {
    await page.goto(`/#/events/${fallGala().id}`);
    await glanceTile(page, field).locator("a.record-bubble").first().click();
  };
  await open("lead");
  await expect(page).toHaveURL(new RegExp(`#/leads/${leadIdOf(fallGala().id)}$`));
  await open("proposal");
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`));
  await open("beo");
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/[0-9a-f-]+$`));
});

test("Create BEO makes the event's BEO, and the chip takes the button's place", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await glanceTile(page, "beo").getByRole("button", { name: "Create BEO" }).click();
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.beos).where(eq(s.beos.eventId, fallGala().id))).length)).toBe(1);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(glanceTile(page, "beo").locator('.record-bubble[data-record-kind="beo"]')).toHaveText("BEO");
  await expect(glanceTile(page, "beo").getByRole("button", { name: "Create BEO" })).toHaveCount(0);
});

test("Create Proposal starts the lead's proposal from the event", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await glanceTile(page, "proposal").getByRole("button", { name: "Create Proposal" }).click();
  const form = page.getByRole("dialog", { name: "Create Proposal" });
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Fall gala");
  await form.getByRole("button", { name: "Create Proposal" }).click();
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]+$/);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.proposals)).map((row) => row.leadId))).toEqual([leadIdOf(fallGala().id)]);
});

test("an internal event's At a glance shows Date, Venue and BEO", async ({ page }) => {
  const training = { ...fallGala(), id: "e0000000-0000-4000-8000-000000000897", title: "Server training", client: null, pocContactId: null, internal: true };
  await seedRecords({ clients: [juniper()], events: [training] });
  await page.goto(`/#/events/${training.id}`);
  await expect(page.getByRole("heading", { name: "Server training", level: 1 })).toBeVisible();
  await expect(glanceLabels(page)).toHaveText(["Date", "Venue", "BEO"]);
});

const goneCards = ["Event details", "Lead", "Client", "Venue", "Proposals", "Production", "Payments", "Inquiry", "Contact", "Source"];

test("the cards the page doesn't have aren't on it or in Cards", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await seedProposal();
  await page.goto(`/#/events/${fallGala().id}`);
  for (const title of ["Notes", "Guest Restrictions", "Menu", "Staffing", "Pull List", "Financials"]) await expect(card(page, title)).toBeVisible();
  for (const title of goneCards) await expect(page.getByRole("heading", { name: title, exact: true })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "More", exact: true }), "cards");
  const listed = await optionTexts(page.getByRole("combobox", { name: "Cards", exact: true }));
  for (const title of goneCards) expect(listed).not.toContain(title);
});

test("the page's Edit has no servings, dress code or production lead, and saving keeps the ones the event has", async ({ page }) => {
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  const kept = { servingsCount: 130, dressCode: "Black tie", productionLeadId: lead.id, serviceType: "Full Service", foodServiceStyle: "Plated" };
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), ...kept }] });
  await browserDb((db) => db.update(s.events).set({ arrivesAt: new Date("2026-11-14T20:00:00.000Z") }).where(eq(s.events.id, fallGala().id)));
  const stored = () => browserDb(async (db) => (await db.select().from(s.events).where(eq(s.events.id, fallGala().id)))[0]);
  const before = await stored();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await expect(eventBasics(page)).toBeVisible();
  for (const label of ["Event Type", "Service Type", "Food Service Style", "Guests", "Servings", "Dress Code", "Arrival At Venue", "Salespeople", "Production Lead", "Assistants"])
    await expect(page.locator("#main-content").getByLabel(label, { exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Event Name" }).fill("Winter gala");
  await saveEvent(page);
  await expect(page.getByRole("heading", { name: "Winter gala", level: 1 })).toBeVisible();
  const after = await stored();
  expect(after.title).toBe("Winter gala");
  for (const field of ["servingsCount", "dressCode", "productionLeadId", "serviceType", "foodServiceStyle", "arrivesAt", "guestCount", "eventType"] as const)
    expect(after[field], field).toEqual(before[field]);
  expect(after).toMatchObject({ servingsCount: 130, dressCode: "Black tie", productionLeadId: lead.id });
});

test("on a phone At a glance comes first, then a carousel for each column and Financials, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(async () => {
    expect(await cardsOnPhone(page)).toEqual(["at-a-glance", ["event-notes", "guest-restrictions", "kitchen-menu"], ["staff", "pull-list"], "financials"]);
    const tops = [];
    for (const id of ["at-a-glance", "event-notes", "staff", "financials"]) tops.push((await boxOf(block(page, id))).y);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
  }).toPass({ timeout: 10_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the status changes in the dropdown under the title, and History says so", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Status", exact: true })).toHaveCount(0);
  const status = eventStatus(page);
  await expect(status).toHaveAttribute("data-value", "preparation");
  const saved = page.waitForResponse((response) =>
    response.url().endsWith(`/api/events/${fallGala().id}/status`) && response.request().method() === "POST");
  await status.click();
  // Every event offers the same four statuses.
  await expect(page.getByRole("listbox").last().getByRole("option")).toHaveText(["Pending", "Confirmed", "Finished", "Canceled"]);
  await page.getByRole("listbox").last().getByRole("option", { name: "Finished", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(status).toHaveAttribute("data-value", "finished");
  await page.reload();
  await expect(status).toHaveAttribute("data-value", "finished");
  await expect((await openEventHistory(page)).getByText("changed Status from Confirmed to Finished")).toBeVisible();
});

databaseTest("a viewer who may not change the status sees the plain pill", async ({ page }) => {
  const manager = seedUsers.find((u) => u.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: null }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const heading = page.locator(".record-heading");
  await expect(heading.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(heading.locator(".status-pill")).toHaveText("Confirmed");
  await expect(heading.getByRole("combobox", { name: "Event Status" })).toHaveCount(0);
});

test("a client event made without a lead has no lead or proposal to open, and offers the same four statuses", async ({ page }) => {
  const supperClub = "e0000000-0000-4000-8000-000000000899";
  await seedRecords({ clients: [juniper()] });
  // As New event makes it: a Confirmed client event with no lead.
  await browserDb(async (db) => {
    await db.insert(s.events).values({ id: supperClub, title: "Supper club", startsAt: new Date("2026-12-05T23:00:00.000Z"), clientId: juniper().id, status: "preparation" });
  });
  await page.goto(`/#/events/${supperClub}`);
  await expect(page.getByRole("heading", { name: "Supper club", level: 1 })).toBeVisible();
  const status = eventStatus(page);
  await expect(status).toHaveAttribute("data-value", "preparation");
  await expect(card(page, "Notes")).toBeVisible();
  for (const field of ["lead", "proposal"]) await expect(glanceTile(page, field)).toContainText("None");
  await expect(glanceTile(page, "proposal").getByRole("button")).toHaveCount(0);
  expect(await optionTexts(status)).toEqual(["Pending", "Confirmed", "Finished", "Canceled"]);
});

test("picking Confirmed on a Pending event moves it, and its lead to Closed", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pending" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const status = eventStatus(page);
  await expect(status).toHaveAttribute("data-value", "pending");
  await status.click();
  await page.getByRole("listbox").last().getByRole("option", { name: "Confirmed", exact: true }).click();
  // Its lead moves to Closed, which asks about the missing payment first.
  await page.getByRole("alertdialog").getByRole("button", { name: "Already Sent" }).click();
  await expect(status).toHaveAttribute("data-value", "preparation");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await openLeadPage(page, fallGala().id);
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Lead Status" })).toHaveAttribute("data-value", "closed");
  await expect(page.locator("#main-content .back-link").first()).toHaveText("← Fall gala");
});

test("a Canceled event with a lead says why, and its lead opens from the Lead chip and leads back", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "canceled" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const heading = page.locator(".record-heading");
  await expect(heading.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(eventStatus(page)).toHaveAttribute("data-value", "canceled");
  const note = heading.getByRole("note");
  await expect(note).toContainText("Its lead moved back or was lost");
  // The Operations page's header follows the same rule.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.locator(".record-heading").getByRole("note")).toContainText("Its lead moved back or was lost");
  await expect(eventStatus(page)).toHaveAttribute("data-value", "canceled");
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(note.getByRole("link")).toHaveCount(0);
  await openLeadPage(page, fallGala().id);
  // The lead leads back to its event, canceled or not.
  await expect(page.locator("#main-content .back-link").first()).toHaveText("← Fall gala");
});

test("a layout saved with cards the page doesn't have opens at the page's default", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.uiLayout).values({
      pageKey: "events.detail",
      layout: { version: 1, blocks: [
        { kind: "builtin", id: "event-details", x: 0, y: 0, w: 12, h: 8 },
        { kind: "builtin", id: "lead-contact", x: 0, y: 8, w: 12, h: 8 },
        { kind: "builtin", id: "client", x: 0, y: 16, w: 12, h: 6 },
      ], tables: {}, fieldBoxes: {} },
    });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(glanceLabels(page)).toHaveText(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]);
  for (const title of ["Notes", "Guest Restrictions", "Menu", "Staffing", "Pull List", "Financials"]) await expect(card(page, title)).toBeVisible();
  for (const title of [...goneCards, "Lead contact"]) await expect(page.getByRole("heading", { name: title, exact: true })).toHaveCount(0);
});

test("the header and At a glance don't crowd at 1280×800, with the page editor open too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(glanceTile(page, "proposal").getByRole("button", { name: "Create Proposal" })).toBeVisible();
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "at-a-glance"));
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "at-a-glance"));
  await expectNoCrowding(block(page, "event-notes"));
  await cancelEditing(page);
});

// The Financials card: payment method, invoice and payments on every client
// event; revenue, costs and profit once it is Finished.
const notFinished = "Revenue, cost and profit appear when the event is Finished.";
const invoiceId = "e8810000-0000-4000-8000-000000000001";
const seedInvoice = (amountTotal: number) => browserDb((db) => db.insert(s.invoices).values({
  id: invoiceId, eventId: fallGala().id, number: "INV-1114", amountTotal, balanceDue: amountTotal, method: "zelle", documentId: invoiceId,
  content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: amountTotal }], adjustments: [], paymentText: "Pay Example Catering" },
  template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
  eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com",
}));
const addCost = async (page: Page, category: string, amount: string, note = "") => {
  const lines = card(page, "Financials").getByRole("table", { name: "Costs" }).locator("tbody tr");
  const before = await lines.count();
  await card(page, "Financials").getByRole("button", { name: "Add Cost" }).click();
  await expect(lines).toHaveCount(before + 1);
  const line = lines.last();
  await choose(line.getByRole("combobox", { name: "Category" }), { label: category });
  if (note) await line.getByRole("textbox", { name: "Note" }).fill(note);
  await line.getByRole("textbox", { name: "Amount" }).fill(amount);
  await line.getByRole("textbox", { name: "Amount" }).press("Enter");
};

test("Financials shows revenue, costs and profit once the event is Finished, and its costs come off the invoice's total", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "preparation" }] });
  await seedInvoice(1_248_000);
  await page.goto(`/#/events/${fallGala().id}`);
  const financials = card(page, "Financials");
  await expect(financials.getByRole("combobox", { name: "Payment Method" })).toBeVisible();
  await expect(financials.getByTestId("financials-invoice")).toBeVisible();
  await expect(financials).toContainText("Payment History");
  await expect(financials).toContainText(notFinished);
  await expect(financials.getByRole("textbox", { name: "Revenue" })).toHaveCount(0);
  await expect(financials.getByRole("table", { name: "Costs" })).toHaveCount(0);
  await choose(eventStatus(page), { label: "Finished" });
  await expect(financials.getByRole("textbox", { name: "Revenue" })).toHaveValue("$12,480.00");
  await expect(financials.getByTestId("financials-revenue")).toContainText("From the invoice");
  await expect(financials).not.toContainText(notFinished);

  await addCost(page, "Food", "3120", "Produce");
  await addCost(page, "Staff", "2,890.00");
  await expect(financials.getByTestId("financials-cost-total")).toHaveText("$6,010.00");
  await expect(financials.getByTestId("financials-profit")).toContainText("$6,470.00");
  await expect(financials.getByTestId("financials-profit")).toContainText("51.8% margin");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventCostLines)).map((line) => line.amountCents).sort())).toEqual([289_000, 312_000]);

  await page.reload();
  await expect(financials.getByTestId("financials-profit")).toContainText("$6,470.00");
  await expect(financials.getByRole("textbox", { name: "Note" }).first()).toHaveValue("Produce");
});

test("Costs complete is checked on a Finished event's Financials, stays checked after a reload, and can be taken off again", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const complete = card(page, "Financials").getByRole("checkbox", { name: "Costs Complete" });
  const saved = () => browserDb(async (db) => (await db.select().from(s.eventFinancials))[0]?.costsComplete);
  await expect(complete).not.toBeChecked();
  await complete.check();
  await expect.poll(saved).toBe(true);
  await page.reload();
  await expect(complete).toBeChecked();
  await complete.uncheck();
  await expect.poll(saved).toBe(false);
  await expect(complete).not.toBeChecked();
});

test("a typed revenue replaces the invoice's, and clearing it brings the invoice's back", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await seedInvoice(1_248_000);
  await page.goto(`/#/events/${fallGala().id}`);
  const revenue = card(page, "Financials").getByTestId("financials-revenue");
  const amount = revenue.getByRole("textbox", { name: "Revenue" });
  await expect(revenue).toContainText("From the invoice");
  await amount.fill("12000");
  await amount.press("Enter");
  await expect(amount).toHaveValue("$12,000.00");
  await expect(revenue).not.toContainText("From the invoice");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventFinancials))[0]?.revenueCents)).toBe(1_200_000);
  await page.reload();
  await expect(amount).toHaveValue("$12,000.00");
  await amount.fill("");
  await amount.press("Enter");
  await expect(amount).toHaveValue("$12,480.00");
  await expect(revenue).toContainText("From the invoice");
});

test("a category typed on a cost line joins the Cost Categories list in Settings, and stays on the line once removed there", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page, "Financials").getByRole("button", { name: "Add Cost" }).click();
  const category = card(page, "Financials").getByRole("combobox", { name: "Category" });
  await category.click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("Valet");
  await page.getByRole("option", { name: "Add “Valet” As a New Category" }).click();
  await expect(category).toHaveText("Valet");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventCostLines)).map((line) => line.category))).toEqual(["Valet"]);

  await page.goto("/#/company-settings/setup?tab=lists");
  await chooseList(page, "Cost Categories");
  await page.getByRole("list", { name: "Cost Categories" }).getByRole("button", { name: "Archive Valet", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Archived/ })).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(category).toHaveText("Valet");
});

test("the Financials card doesn't crowd at 1280×800, with the page editor open too, and the page never scrolls sideways on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await seedInvoice(1_248_000);
  await page.goto(`/#/events/${fallGala().id}`);
  await addCost(page, "Food", "3120", "Produce");
  await browserDb((db) => db.insert(s.paymentScheduleItems).values({ eventId: fallGala().id, kind: "deposit", label: "Deposit", amountCents: 50_000, dueDate: "2026-10-01" }));
  await page.reload();
  await expect(card(page, "Financials").getByRole("button", { name: "Edit Deposit", exact: true })).toBeVisible();
  await expectNoCrowding(block(page, "financials"));
  await startEditing(page);
  await expectNoCrowding(block(page, "financials"));
  await cancelEditing(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card(page, "Financials").getByRole("textbox", { name: "Amount" })).toBeVisible();
  await expectNoCrowding(block(page, "financials"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

databaseTest("kitchen staff who work a Finished event see its payment method, and no invoice, payments, profit or balance", async ({ page }) => {
  const kitchen = seedUsers.find((user) => user.role === "kitchen_staff")!.id;
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished", assistantLeadIds: [kitchen] }] });
  await seedInvoice(1_248_000);
  await mockBrowserAuth(page, { userId: kitchen });
  await page.goto(`/#/events/${fallGala().id}`);
  const financials = card(page, "Financials");
  await expect(financials).toContainText("Payment Method");
  await expect(financials.getByTestId("financials-invoice")).toHaveCount(0);
  for (const gone of ["Payment History", "Revenue", "Profit", "INV-1114", "$12,480"]) await expect(financials).not.toContainText(gone);
  await expect(page.getByText("Balance Due")).toHaveCount(0);
});

// What the client still owes shows beside a Finished event's status, on its
// pages and in the event list, until the final payment is recorded.
test("a closed-out event with money owed says so until its final payment is recorded", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await browserDb(async (db) => {
    await db.insert(s.eventCloseouts).values({ eventId: fallGala().id });
    await db.insert(s.paymentScheduleItems).values([
      { eventId: fallGala().id, kind: "deposit", amountCents: 150_000, dueDate: "2026-10-01" },
      { eventId: fallGala().id, kind: "balance", amountCents: 350_000, dueDate: "2026-11-20" },
    ]);
    await db.insert(s.payments).values({ eventId: fallGala().id, method: "check", amountCents: 150_000, receivedOn: "2026-10-01" });
  });
  await page.goto(`/#/events/overview?date=${fallGala().date}`);
  const listed = page.locator(".calendar-events-table tbody tr").filter({ hasText: "Fall gala" });
  await expect(listed).toContainText("Balance Due $3,500.00");
  await page.goto(`/#/events/${fallGala().id}/operations`);
  const due = page.locator(".record-heading").getByText("Balance Due $3,500.00");
  await expect(due).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(due).toBeVisible();
  await expect(eventStatus(page)).toHaveAttribute("data-value", "finished");
  await expectNoCrowding(page.locator(".record-page-heading"));
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await cancelEditing(page);

  await card(page, "Financials").getByRole("button", { name: "Record Payment", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel("Method"), { label: "Check" });
  await dialog.getByLabel("Amount ($)").fill("3500");
  await dialog.getByRole("button", { name: "Record Payment" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".record-heading").getByText("Balance Due")).toHaveCount(0);
  await expect(eventStatus(page)).toHaveAttribute("data-value", "finished");
  await page.goto(`/#/events/overview?date=${fallGala().date}`);
  await expect(listed).toBeVisible();
  await expect(listed).not.toContainText("Balance Due");
});

test("every card starts open, and each folds and unfolds with its arrow", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  for (const title of ["Notes", "Guest Restrictions", "Menu", "Staffing", "Pull List", "Financials"])
    await expect(card(page, title).getByRole("button", { name: `Fold ${title}`, exact: true })).toHaveAttribute("aria-expanded", "true");
  // Notes starts open, so its empty box says what to do.
  await expect(card(page, "Notes").getByText("No company notes yet")).toBeVisible();
  await card(page, "Notes").getByRole("button", { name: "Fold Notes" }).click();
  await expect(card(page, "Notes").getByText("No company notes yet")).toBeHidden();
  await card(page, "Notes").getByRole("button", { name: "Unfold Notes" }).click();
  await expect(card(page, "Notes").getByText("No company notes yet")).toBeVisible();
});

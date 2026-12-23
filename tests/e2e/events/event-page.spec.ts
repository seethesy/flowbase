import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { block } from "../record-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose, optionTexts } from "../dropdown";
import { baseInvoiceContent } from "../../../shared/document-template";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The event page links the client, changes the status under the
// title (the Status card is gone), shows its lead as one read-only card and
// folds every card. These specs check the real fold defaults.
test.use({ openCards: false });

const card = (page: Page, title: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });
const eventStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Event status" });

test("the client's name opens the client's page", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // The glance no longer repeats the client; its card links to it.
  await card(page, "Client").getByRole("link", { name: "Juniper & Co." }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
  await expect(page.locator(".back-link")).toHaveText("← Fall gala");
  // The back link names the event; the breadcrumb says where the client lives.
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Juniper & Co.");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).not.toContainText("Fall gala");
  await page.reload();
  await expect(page.locator(".back-link")).toHaveText("← Fall gala");
  await page.goBack();
  await card(page, "Client").getByRole("link", { name: "Juniper & Co." }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
});

// The date, time, address and guests are in one line under the
// name; Event details no longer repeats them.
test("the line under the event's name has its date, time, address and guests; Event details doesn't repeat them", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator(".back-link")).toHaveText("← All events");
  await expect(page.locator(".record-heading-meta")).not.toContainText("6:00 PM");
  const basics = page.locator(".record-heading").getByRole("list", { name: "Event basics" });
  await expect(basics).toContainText("Nov 14, 2026");
  await expect(basics).toContainText("6:00 PM");
  await expect(basics).toContainText("100 Garden Way, Arlington, VA");
  await expect(basics).toContainText("120 guests");
  await expect(card(page, "Event details")).not.toContainText("Date & time");
  await expect(card(page, "Event details")).not.toContainText("100 Garden Way");
});

// A dot only between two parts on the same line. Each part's dot
// sits just before it; a part that starts a line has its dot clipped away, so
// nothing is drawn (or hit) there and the part lines up with the title.
test("at 900 wide the line under the name wraps and no line of it starts with a dot", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), endTime: "23:00", address: "100 Garden Way, Synthetic Heights Office Park, Arlington, VA 22201" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const basics = page.locator(".record-heading").getByRole("list", { name: "Event basics" });
  await expect(basics).toContainText("120 guests");
  const title = (await page.locator(".record-heading h1").first().boundingBox())!;
  const parts = await basics.evaluate((list) => [...list.children].map((li, index, all) => {
    const box = li.getBoundingClientRect();
    const previous = index ? all[index - 1].getBoundingClientRect() : null;
    // Where the part's dot is drawn: the start of the part, half a dot in.
    const dot = { x: box.left + 12, y: box.top + box.height / 2 };
    const hit = document.elementFromPoint(dot.x, dot.y);
    const content = li.firstElementChild?.getBoundingClientRect() ?? box;
    return {
      text: li.textContent ?? "",
      startsLine: !previous || box.top >= previous.bottom - 1,
      dotShown: hit !== null && li.contains(hit),
      contentLeft: content.left,
    };
  }));
  // The line wrapped: at least two of its parts start a line.
  expect(parts.filter((part) => part.startsLine).length, JSON.stringify(parts)).toBeGreaterThanOrEqual(2);
  for (const part of parts) {
    // No dot at the start of a line; one between parts on the same line.
    expect(part.dotShown, part.text).toBe(!part.startsLine);
    if (part.startsLine) expect(Math.abs(part.contentLeft - title.x), part.text).toBeLessThanOrEqual(2);
  }
});

test("the status changes in the dropdown under the title; the Status card is gone", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Status", exact: true })).toHaveCount(0);
  const status = eventStatus(page);
  await expect(status).toHaveAttribute("data-value", "preparation");
  const saved = page.waitForResponse((response) =>
    response.url().endsWith(`/api/events/${fallGala().id}/status`) && response.request().method() === "POST");
  await status.click();
  // An event with a lead offers Pending, Preparation and Finished, and nothing else.
  await expect(page.getByRole("listbox").last().getByRole("option")).toHaveText(["Pending", "Preparation", "Finished"]);
  await page.getByRole("listbox").last().getByRole("option", { name: "Finished", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(status).toHaveAttribute("data-value", "finished");
  await page.reload();
  await expect(status).toHaveAttribute("data-value", "finished");
  // Event history remains reachable on Operations.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await card(page, "History").getByRole("button", { name: "Unfold History" }).click();
  await expect(page.getByRole("list", { name: "Status history" }).getByText("Preparation → Finished")).toBeVisible();
});

databaseTest("a viewer who may not change the status sees the plain pill", async ({ page }) => {
  const manager = seedUsers.find((u) => u.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: null }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const heading = page.locator(".record-heading");
  await expect(heading.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(heading.locator(".status-pill")).toHaveText("Preparation");
  await expect(heading.getByRole("combobox", { name: "Event status" })).toHaveCount(0);
});

// An event made from a lead shows that lead as one read-only card; the
// lead's own cards are on the lead's page.
test("an event made from a lead shows a Lead card with Open lead, and none of the lead's own cards", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const lead = card(page, "Lead");
  await expect(lead.locator(".status-pill")).toHaveText("Closed");
  for (const title of ["Inquiry", "Contact", "Source", "Lead contact", "Lead source", "Possible duplicates", "Source payload"])
    await expect(page.getByRole("heading", { name: title, exact: true })).toHaveCount(0);
  // The Operations page has no lead cards either.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  for (const title of ["Lead", "Lead contact", "Lead source", "Lead notes"])
    await expect(page.getByRole("heading", { name: title, exact: true })).toHaveCount(0);
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page, "Lead").getByRole("link", { name: "Open lead" }).click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${leadIdOf(fallGala().id)}$`));
});

test("the lead's proposal shows read-only on the event, and Open proposal opens it from the lead", async ({ page }) => {
  const proposalId = "f0000000-0000-4000-8000-000000000899";
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  const proposals = card(page, "Proposals");
  await expect(proposals).toContainText("Gala proposal");
  // A proposal has no status of its own.
  await expect(proposals.locator(".proposal-row .status-pill:not(.proposal-active)")).toHaveCount(0);
  await expect(proposals.getByRole("button", { name: "New proposal" })).toHaveCount(0);
  await expect(proposals.getByRole("button", { name: /Delete/ })).toHaveCount(0);
  await proposals.getByRole("link", { name: "Open proposal" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}/edit`));
});

test("an event made without a lead has no Lead card and no Proposals card, and its status is Preparation or Finished", async ({ page }) => {
  const supperClub = "e0000000-0000-4000-8000-000000000899";
  await seedRecords({ clients: [juniper()] });
  // As New event makes it: a client event in Preparation with no lead.
  await browserDb(async (db) => {
    await db.insert(s.events).values({ id: supperClub, title: "Supper club", startsAt: new Date("2026-12-05T23:00:00.000Z"), clientId: juniper().id, status: "preparation" });
  });
  await page.goto(`/#/events/${supperClub}`);
  await expect(page.getByRole("heading", { name: "Supper club", level: 1 })).toBeVisible();
  const status = eventStatus(page);
  await expect(status).toHaveAttribute("data-value", "preparation");
  await expect(card(page, "Event details")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Lead", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Proposals", exact: true })).toHaveCount(0);
  expect(await optionTexts(status)).toEqual(["Preparation", "Finished"]);
  // Neither card is offered in the Cards menu.
  await choose(page.getByRole("combobox", { name: "More", exact: true }), "cards");
  const cards = await optionTexts(page.getByRole("combobox", { name: "Cards", exact: true }));
  expect(cards).toContain("Venue");
  expect(cards).not.toContain("Lead");
  expect(cards).not.toContain("Proposals");
});

test("picking Preparation on a Pending event moves it, and its lead to Closed", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pending" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const status = eventStatus(page);
  await expect(status).toHaveAttribute("data-value", "pending");
  await expect(card(page, "Lead").locator(".status-pill")).toHaveText("Closing");
  await status.click();
  await page.getByRole("listbox").last().getByRole("option", { name: "Preparation", exact: true }).click();
  // Its lead moves to Closed, which asks about the missing payment first.
  await page.getByRole("alertdialog").getByRole("button", { name: "Already sent" }).click();
  await expect(status).toHaveAttribute("data-value", "preparation");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(card(page, "Lead").locator(".status-pill")).toHaveText("Closed");
  await page.goto(`/#/leads/${leadIdOf(fallGala().id)}`);
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Lead status" })).toHaveAttribute("data-value", "closed");
  await expect(page.getByRole("note", { name: "The lead's event" }).locator(".status-pill")).toHaveText("Preparation");
});

test("a Canceled event shows the Canceled pill and Open lead, with no status picker", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "canceled" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const heading = page.locator(".record-heading");
  await expect(heading.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(heading.locator(".record-heading-meta .status-pill")).toHaveText("Canceled");
  await expect(heading.getByRole("combobox", { name: "Event status" })).toHaveCount(0);
  const note = heading.getByRole("note");
  await expect(note).toContainText("Its lead moved back or was lost");
  // The Operations page's header follows the same rule.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.locator(".record-heading").getByRole("note")).toContainText("Its lead moved back or was lost");
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Event status" })).toHaveCount(0);
  await page.goto(`/#/events/${fallGala().id}`);
  await note.getByRole("link", { name: "Open lead" }).click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${leadIdOf(fallGala().id)}$`));
  await expect(page.getByRole("note", { name: "The lead's event" })).toContainText("Event canceled");
});

test("an event page with a saved layout that placed the old Contact card still opens, without that card", async ({ page }) => {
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
  await expect(card(page, "Event details")).toBeVisible();
  await expect(card(page, "Client")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Lead contact", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Contact", exact: true })).toHaveCount(0);
});

test("an event page with a Lead card doesn't crowd at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Lead")).toBeVisible();
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "lead"));
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "lead"));
  await expectNoCrowding(block(page, "proposal"));
  await cancelEditing(page);
});

// The Financials card: only on a Finished event, for whoever sees its payments.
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
  await card(page, "Financials").getByRole("button", { name: "Add cost" }).click();
  await expect(lines).toHaveCount(before + 1);
  const line = lines.last();
  await choose(line.getByRole("combobox", { name: "Category" }), { label: category });
  if (note) await line.getByRole("textbox", { name: "Note" }).fill(note);
  await line.getByRole("textbox", { name: "Amount" }).fill(amount);
  await line.getByRole("textbox", { name: "Amount" }).press("Enter");
};

test("an event gets its Financials card once it is Finished, and its costs come off the invoice's total", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "preparation" }] });
  await seedInvoice(1_248_000);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Payments")).toBeVisible();
  await expect(card(page, "Financials")).toHaveCount(0);
  await choose(eventStatus(page), { label: "Finished" });
  const financials = card(page, "Financials");
  await expect(financials.getByRole("textbox", { name: "Revenue" })).toHaveValue("$12,480.00");
  await expect(financials.getByTestId("financials-revenue")).toContainText("From the invoice");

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

test("a category typed on a cost line joins the Cost categories in Settings, and stays on the line once removed there", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page, "Financials").getByRole("button", { name: "Add cost" }).click();
  const category = card(page, "Financials").getByRole("combobox", { name: "Category" });
  await category.click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("Valet");
  await page.getByRole("option", { name: "Add “Valet” as a new category" }).click();
  await expect(category).toHaveText("Valet");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventCostLines)).map((line) => line.category))).toEqual(["Valet"]);

  await page.goto("/#/settings?view=events");
  const categories = card(page, "Cost categories");
  const valet = categories.getByRole("listitem").filter({ hasText: "Valet" });
  await expect(valet).toBeVisible();
  await valet.getByRole("button", { name: "Archive" }).click();
  await expect(categories.getByText("Valet archived.")).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(category).toHaveText("Valet");
});

test("the Financials card doesn't crowd at 1280×800, with the page editor open too, and the page never scrolls sideways on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await seedInvoice(1_248_000);
  await page.goto(`/#/events/${fallGala().id}`);
  await addCost(page, "Food", "3120", "Produce");
  await expectNoCrowding(block(page, "financials"));
  await startEditing(page);
  await expectNoCrowding(block(page, "financials"));
  await cancelEditing(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card(page, "Financials").getByRole("textbox", { name: "Amount" })).toBeVisible();
  await expectNoCrowding(block(page, "financials"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

databaseTest("kitchen staff who work a Finished event see no Financials card and no balance", async ({ page }) => {
  const kitchen = seedUsers.find((user) => user.role === "kitchen_staff")!.id;
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished", assistantLeadIds: [kitchen] }] });
  await seedInvoice(1_248_000);
  await mockBrowserAuth(page, { userId: kitchen });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Event details")).toBeVisible();
  await expect(card(page, "Financials")).toHaveCount(0);
  await expect(page.getByText("Balance due")).toHaveCount(0);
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
  await expect(listed).toContainText("Balance due $3,500.00");
  await page.goto(`/#/events/${fallGala().id}/operations`);
  const due = page.locator(".record-heading").getByText("Balance due $3,500.00");
  await expect(due).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(due).toBeVisible();
  await expect(eventStatus(page)).toHaveAttribute("data-value", "finished");
  await expectNoCrowding(page.locator(".record-page-heading"));
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await cancelEditing(page);

  await page.getByRole("button", { name: "Record payment" }).first().click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel("Method"), { label: "Check" });
  await dialog.getByLabel("Amount ($)").fill("3500");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".record-heading").getByText("Balance due")).toHaveCount(0);
  await expect(eventStatus(page)).toHaveAttribute("data-value", "finished");
  await page.goto(`/#/events/overview?date=${fallGala().date}`);
  await expect(listed).toBeVisible();
  await expect(listed).not.toContainText("Balance due");
});

test("Event details, Notes, Client and Proposals start open; the other cards start folded", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // Notes starts open, so its empty box says what to do.
  for (const title of ["Event details", "Notes", "Client", "Proposals", "Payments"])
    await expect(card(page, title).getByRole("button", { name: `Fold ${title}` })).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, "Venue").getByRole("button", { name: "Unfold Venue" })).toHaveAttribute("aria-expanded", "false");
  // Each folds and unfolds with its arrow.
  await card(page, "Notes").getByRole("button", { name: "Fold Notes" }).click();
  await expect(card(page, "Notes").getByText("No company notes yet")).toBeHidden();
  await card(page, "Notes").getByRole("button", { name: "Unfold Notes" }).click();
  await card(page, "Venue").getByRole("button", { name: "Unfold Venue" }).click();
  await expect(card(page, "Venue").getByRole("button", { name: "Fold Venue" })).toHaveAttribute("aria-expanded", "true");
});

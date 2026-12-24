import { choose, optionTexts } from "../dropdown";
import { test, expect, type Page } from "../auth-fixture";
import { fallGala, lead } from "../fixtures";
import { leadIdOf, seedLeads, seedRecords, type SeedEvent } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Each tab lists its own leads. Sales › Leads is Inquiry and Pitching
// only; Sales › Pipeline is every later status, with Lost behind the status
// filter. A row is a lead and opens the lead's page; its event, once it has
// one, shows in the Event column as a bubble with the event's status.
const leadRow = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
// A lead seeded with its event has no contact name: its row is found by what
// it asked for.
const rowOf = (page: Page, text: string) => page.locator(".lead-pipeline-table tbody tr").filter({ hasText: text });
const record = (index: number, title: string, status: SeedEvent["status"]): SeedEvent => ({
  ...fallGala(), id: `e0000000-0000-4000-8000-0000000009${String(index).padStart(2, "0")}`, title, status, client: null, pocContactId: null,
});

test("Sales › Leads lists Inquiry and Pitching, Sales › Pipeline the rest", async ({ page }) => {
  await seedLeads([
    lead({ name: "Iris Inquiry", status: "inquiry" }),
    lead({ name: "Pia Pitching", status: "pitching" }),
    lead({ name: "Sol Sent", status: "p_sent" }),
    lead({ name: "Lou Lost", status: "lost", lostReason: "Booked elsewhere" }),
    lead({ name: "Nia Negotiation", status: "negotiation" }),
    lead({ name: "Cal Closed", status: "closed" }),
  ]);

  await page.goto("/#/leads");
  await expect(leadRow(page, "Iris Inquiry")).toBeVisible();
  await expect(leadRow(page, "Pia Pitching")).toBeVisible();
  for (const name of ["Sol Sent", "Nia Negotiation", "Cal Closed", "Lou Lost"])
    await expect(leadRow(page, name)).toHaveCount(0);
  // The status filter offers only the tab's statuses.
  const leadStatuses = await optionTexts(page.getByLabel("Statuses", { exact: true }));
  expect(leadStatuses).toEqual(expect.arrayContaining(["Inquiry", "Pitching"]));
  for (const other of ["P Sent", "Negotiation", "Closed", "Lost"]) expect(leadStatuses).not.toContain(other);
  await page.keyboard.press("Escape");

  await page.goto("/#/sales/pipeline");
  await expect(leadRow(page, "Sol Sent")).toBeVisible();
  await expect(leadRow(page, "Nia Negotiation")).toBeVisible();
  await expect(leadRow(page, "Cal Closed")).toBeVisible();
  await expect(leadRow(page, "Iris Inquiry")).toHaveCount(0);
  await expect(leadRow(page, "Pia Pitching")).toHaveCount(0);
  // Lost is behind the status filter, hidden by default.
  await expect(leadRow(page, "Lou Lost")).toHaveCount(0);
  await choose(page.getByLabel("Statuses", { exact: true }), ["Lost"]);
  await expect(leadRow(page, "Lou Lost")).toBeVisible();
  await expect(leadRow(page, "Nia Negotiation")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/Workspace\s*\/\s*Sales\s*\/\s*Pipeline/);
});

test("a lead moved past Pitching in its row leaves Sales › Leads for Sales › Pipeline", async ({ page }) => {
  const target = lead({ name: "Cora Moving", status: "pitching", eventType: "Wedding" });
  await seedLeads([target]);
  await page.goto("/#/leads");
  const moved = page.waitForResponse((response) => response.url().includes(`/api/leads/${target.id}/status`) && response.request().method() === "POST");
  await choose(leadRow(page, "Cora Moving").getByRole("combobox"), "Negotiation");
  expect((await moved).ok()).toBeTruthy();
  await expect(leadRow(page, "Cora Moving")).toHaveCount(0);
  await page.goto("/#/sales/pipeline");
  await expect(leadRow(page, "Cora Moving")).toBeVisible();
  // The row opens the lead's page.
  await leadRow(page, "Cora Moving").getByRole("link", { name: "Cora Moving", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${target.id}$`));
});

test("a Closed lead shows its event with a Confirmed pill, and the bubble opens the event", async ({ page }) => {
  const booked = record(1, "Okafor wedding", "preparation");
  await seedRecords({ events: [booked, record(2, "Park Ave gala", "negotiation")] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/pipeline");
  const table = page.locator("table.lead-pipeline-table");
  for (const name of ["Lead", "Client", "Time & Date", "Source", "Salespeople", "Proposal Total", "Status", "Event"])
    await expect(table.locator("thead").getByRole("button", { name, exact: true })).toHaveCount(1);
  const row = rowOf(page, "Okafor wedding");
  await expect(row.getByRole("combobox")).toHaveAttribute("data-value", "closed");
  const event = row.locator(".lead-event");
  await expect(event.locator(".status-pill")).toHaveText("Confirmed");
  await expect(event.locator(".status-pill")).toHaveClass(/status-pill--preparation/);
  // A lead with no event yet has an empty Event cell.
  await expect(rowOf(page, "Park Ave gala").locator(".lead-event")).toHaveCount(0);
  // With the editor open the bubble and its pill don't crowd.
  await startEditing(page);
  await expect(rowOf(page, "Okafor wedding").locator(".lead-event")).toBeVisible();
  await expectNoCrowding(rowOf(page, "Okafor wedding").locator(".lead-event").locator(".."));
  await cancelEditing(page);
  await rowOf(page, "Okafor wedding").locator(".lead-event").getByRole("link", { name: "Okafor wedding" }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${booked.id}$`));
});

test("picking Closing in a row makes the lead's event, with an Event created toast, shown with Pending", async ({ page }) => {
  const open = record(3, "Delgado 40th birthday", "negotiation");
  await seedRecords({ events: [open] });
  await page.goto("/#/sales/pipeline");
  const row = rowOf(page, "Delgado 40th birthday");
  await expect(row.locator(".lead-event")).toHaveCount(0);
  const moved = page.waitForResponse((response) => response.url().includes(`/api/leads/${open.id}/status`) && response.request().method() === "POST");
  await choose(row.getByRole("combobox"), "Closing");
  // Closing asks for an optional payment method first.
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  const answer = await moved;
  expect(answer.ok()).toBeTruthy();
  const made = ((await answer.json()) as { eventCreated?: { id: string } | null }).eventCreated;
  expect(made?.id).toBeTruthy();
  // The lead page's toast, with Open going to the event.
  const toast = page.locator(".app-toast");
  await expect(toast).toContainText("Event created");
  await expect(toast.getByRole("link", { name: "Open" })).toHaveAttribute("href", new RegExp(`#/events/${made!.id}$`));
  await expect(row.locator(".lead-event .status-pill")).toHaveText("Pending");
  await expect(row.locator(".lead-event").getByRole("link")).toHaveAttribute("href", new RegExp(`#/events/${made!.id}$`));
});

test("moving two selected leads to Closing makes both events and says so once", async ({ page }) => {
  const first = record(5, "Quay supper", "negotiation");
  const second = record(6, "Park Ave gala", "negotiation");
  await seedRecords({ events: [first, second] });
  await page.goto("/#/sales/pipeline");
  for (const title of [first.title, second.title])
    await rowOf(page, title).getByRole("cell").nth(3).click({ modifiers: ["ControlOrMeta"] });
  const bar = page.getByRole("toolbar", { name: "Selected Rows" });
  await expect(bar).toContainText("2 Selected");
  await choose(bar.getByRole("combobox", { name: "Status" }), "closing");
  await expect(page.locator(".app-toast")).toContainText("2 events created");
  for (const title of [first.title, second.title])
    await expect(rowOf(page, title).locator(".lead-event .status-pill")).toHaveText("Pending");
});

test("Lost leads show behind the filter, with Canceled for the event they had", async ({ page }) => {
  const lost = record(4, "Harbor Lane rehearsal dinner", "canceled");
  await seedRecords({ events: [lost] });
  await seedLeads([lead({ name: "Lou Lost", status: "lost", lostReason: "Booked elsewhere" })]);
  await page.goto("/#/sales/pipeline");
  await expect(rowOf(page, "Harbor Lane rehearsal dinner")).toHaveCount(0);
  await choose(page.getByLabel("Statuses", { exact: true }), ["Lost"]);
  const row = rowOf(page, "Harbor Lane rehearsal dinner");
  await expect(row.getByRole("combobox")).toHaveAttribute("data-value", "lost");
  await expect(row.locator(".lead-event .status-pill")).toHaveText("Canceled");
  // A Lost lead that never had an event shows none.
  await expect(leadRow(page, "Lou Lost").locator(".lead-event")).toHaveCount(0);
  expect(leadIdOf(lost.id)).not.toBe(lost.id);
});

test("on a phone a lead's card shows its event as a line", async ({ page }) => {
  await seedRecords({ events: [record(5, "Brightside brunch", "pending")] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/sales/pipeline");
  const card = page.locator(".lead-phone-card").filter({ hasText: "Brightside brunch" });
  await expect(card.locator(".lead-phone-event")).toContainText("Event");
  await expect(card.locator(".lead-phone-event .status-pill")).toHaveText("Pending");
  await expect(card.locator(".lead-phone-event").getByRole("link", { name: "Brightside brunch" })).toBeVisible();
});

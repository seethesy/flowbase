import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { lead } from "../fixtures";
import { browserDb, seedLeads } from "../database";
import { block, cancelRecord, editRecord } from "../record-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The lead page, /leads/:id: the lead's cards, its status picker, its proposal
// and the banner to its event.
const pageKey = "leads.detail";
const card = (page: Page, title: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });
const leadStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Lead status" });
const eventBanner = (page: Page) => page.getByRole("note", { name: "The lead's event" });

test("a lead opens its own page, with its Inquiry, Contact and Source cards", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz", status: "pitching", eventName: "Ortiz wedding", message: "Plated dinner for 60.", budget: "$12,000" });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/leads/${maya.id}$`));
  await expect(leadStatus(page)).toHaveAttribute("data-value", "pitching");
  await expect(card(page, "Inquiry")).toContainText("Ortiz wedding");
  await expect(card(page, "Inquiry")).toContainText("Plated dinner for 60.");
  await expect(card(page, "Inquiry")).toContainText("$12,000");
  await expect(card(page, "Contact")).toContainText(maya.email);
  await expect(card(page, "Source")).toContainText("Bark");
  for (const title of ["Salesperson", "Notes", "Communication log", "Proposal"])
    await expect(card(page, title)).toBeVisible();
  await expect(eventBanner(page)).toHaveCount(0);
});

test("picking Closing makes the event: a toast with Open, and the lead page then shows the event's banner", async ({ page }) => {
  const nia = lead({ name: "Nia Negotiation", status: "negotiation", eventName: "Negotiation dinner" });
  await seedLeads([nia]);
  await page.goto(`/#/leads/${nia.id}`);
  const status = leadStatus(page);
  await expect(status).toHaveAttribute("data-value", "negotiation");
  await status.click();
  const options = page.getByRole("listbox").last().getByRole("option");
  await expect(options).toHaveText(["Inquiry", "Pitching", "P Creation", "P Sent", "Negotiation", "Closing", "Closed", "Lost"]);
  await options.filter({ hasText: /^Closing$/ }).click();
  // Closing asks for an optional payment method first.
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  const toast = page.locator(".app-toast");
  await expect(toast).toContainText("Event created");
  await expect(status).toHaveAttribute("data-value", "closing");
  await toast.getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/#\/events\/[0-9a-f-]{36}$/);
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Event status" })).toHaveAttribute("data-value", "pending");
  await page.goto(`/#/leads/${nia.id}`);
  await expect(eventBanner(page)).toContainText("Event:");
  await expect(eventBanner(page).locator(".status-pill")).toHaveText("Pending");
  await eventBanner(page).getByRole("link", { name: "Open event" }).click();
  await expect(page).toHaveURL(/#\/events\/[0-9a-f-]{36}$/);
});

test("moving to P Sent before the proposal is sent asks first: Dismiss keeps the status, Already sent moves it", async ({ page }) => {
  const sol = lead({ name: "Sol Sent", status: "pitching" });
  await seedLeads([sol]);
  await page.goto(`/#/leads/${sol.id}`);
  const status = leadStatus(page);
  await expect(status).toHaveAttribute("data-value", "pitching");
  const choosePSent = async () => {
    await status.click();
    await page.getByRole("listbox").last().getByRole("option", { name: "P Sent", exact: true }).click();
  };
  await choosePSent();
  const alert = page.getByRole("alertdialog");
  await expect(alert).toHaveText(/The proposal for this lead has not been sent\. Proceed\?/);
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);
  await expect(status).toHaveAttribute("data-value", "pitching");
  await choosePSent();
  await page.getByRole("alertdialog").getByRole("button", { name: "Already sent" }).click();
  await expect(status).toHaveAttribute("data-value", "p_sent");
});

test("Open proposal opens the proposal editor for the lead's proposal", async ({ page }) => {
  const pia = lead({ name: "Pia Proposal", status: "p_creation" });
  const proposalId = "f0000000-0000-4000-8000-000000000898";
  await seedLeads([pia]);
  await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: proposalId, leadId: pia.id, title: "Pia's proposal", stage: "p_creation", active: true });
  });
  await page.goto(`/#/leads/${pia.id}`);
  await expect(card(page, "Proposal")).toContainText("Pia's proposal");
  await expect(card(page, "Proposal").getByRole("button", { name: "New proposal" })).toBeVisible();
  await card(page, "Proposal").getByRole("link", { name: "Open proposal" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}/edit`));
});

test("a lead with no proposal: New proposal makes one on the lead and opens its page", async ({ page }) => {
  const lena = lead({ name: "Lena Lead", status: "inquiry", eventName: "Lena's brunch" });
  await seedLeads([lena]);
  await page.goto(`/#/leads/${lena.id}`);
  await expect(card(page, "Proposal")).toContainText("No proposal yet.");
  await expect(card(page, "Proposal").getByRole("link", { name: "Open proposal" })).toHaveCount(0);
  await card(page, "Proposal").getByRole("button", { name: "New proposal" }).click();
  const form = page.getByRole("dialog", { name: "New proposal" });
  await expect(form.getByLabel("Title *")).toHaveValue("Lena's brunch");
  await form.getByRole("button", { name: "Save proposal" }).click();
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]{36}$/);
  const rows = await browserDb((db) => db.select().from(s.proposals).where(eq(s.proposals.leadId, lena.id)));
  expect(rows).toHaveLength(1);
});

test("an old event link to a record that is a lead lands on the lead's page", async ({ page }) => {
  const olu = lead({ name: "Olu Oldlink", status: "pitching" });
  await seedLeads([olu]);
  await page.goto(`/#/events/${olu.id}`);
  await expect(page).toHaveURL(new RegExp(`#/leads/${olu.id}$`));
  await expect(page.getByRole("heading", { name: "Olu Oldlink", level: 1 })).toBeVisible();
});

databaseTest("a salesperson who can't see the lead gets the not-found page", async ({ page }) => {
  const seller = seedUsers.find((user) => user.role === "salesperson")!;
  const owner = seedUsers.find((user) => user.role === "sales_manager")!;
  const hidden = lead({ name: "Hana Hidden", status: "pitching", assignedSalespersonId: owner.id });
  await mockBrowserAuth(page, { userId: seller.id });
  await seedLeads([hidden]);
  await page.goto(`/#/leads/${hidden.id}`);
  await expect(page.getByRole("alert")).toContainText("Lead not found.");
  await expect(page.getByRole("heading", { name: "Hana Hidden" })).toHaveCount(0);
  await expect(page.locator(".back-link")).toHaveText("← All leads");
});

test("the lead page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const maya = lead({ name: "Maya Ortiz", status: "pitching", eventName: "Ortiz wedding", message: "Plated dinner for 60." });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
  const cards = ["inquiry", "proposal", "communication-log", "contact", "source", "salesperson", "notes"];
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  // In Edit the Notes card is the notes editor, whose toolbar keeps its own
  // 2px between buttons.
  for (const id of cards.filter((card) => card !== "notes")) await expectNoCrowding(block(page, id));
  await expectNoCrowding(block(page, "notes").getByRole("toolbar", { name: "Lead notes formatting" }), 2);
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});

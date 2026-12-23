import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { choose } from "../dropdown";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, leadIdOf, seedLeads, seedRecords } from "../database";
import { block, cancelRecord, editRecord } from "../record-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { utcToBusinessTime } from "../../../shared/time";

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

// A lead with an Active proposal of one version, and an older one beside it.
const proposalIds = { active: "f0000000-0000-4000-8000-000000001026", other: "f0000000-0000-4000-8000-000000001027", version: "a0000000-0000-4000-8000-000000001026" };
async function seedProposals(leadId: string) {
  await browserDb(async (db) => {
    await db.insert(s.proposals).values([
      { id: proposalIds.other, leadId, title: "Buffet proposal", active: false },
      { id: proposalIds.active, leadId, title: "Plated proposal", active: true },
    ]);
    await db.insert(s.proposalVersions).values({ id: proposalIds.version, proposalId: proposalIds.active, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/plated/v1/proposal.docx", fileName: "Plated.docx", contentType: DOCX_TYPE, size: 10 } });
    await db.update(s.proposals).set({ currentVersionId: proposalIds.version }).where(eq(s.proposals.id, proposalIds.active));
  });
}
const pickStatus = async (page: Page, name: string) => {
  await leadStatus(page).click();
  await page.getByRole("listbox").last().getByRole("option", { name, exact: true }).click();
};

test("moving to P Sent asks when and how it was sent, and keeps it on the Active proposal", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const sol = lead({ name: "Sol Sent", status: "pitching" });
  await seedLeads([sol]);
  await seedProposals(sol.id);
  await page.goto(`/#/leads/${sol.id}`);
  await expect(leadStatus(page)).toHaveAttribute("data-value", "pitching");
  await pickStatus(page, "P Sent");
  const form = page.getByRole("dialog", { name: "Record the proposal as sent" });
  await expect(form).toContainText("Plated proposal");
  await expectNoCrowding(form);
  // Cancel leaves the lead where it was.
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(leadStatus(page)).toHaveAttribute("data-value", "pitching");
  await pickStatus(page, "P Sent");
  await form.getByLabel("Sent date").fill("2026-11-03");
  await choose(form.getByRole("combobox", { name: "How it was sent" }), { label: "Google Docs" });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(leadStatus(page)).toHaveAttribute("data-value", "p_sent");
  const sent = await browserDb((db) => db.select({ id: s.proposals.id, at: s.proposals.sentAt, method: s.proposals.sentMethod }).from(s.proposals));
  const active = sent.find(({ id }) => id === proposalIds.active)!;
  expect(active.method).toBe("google_docs");
  expect(utcToBusinessTime(active.at!).date).toBe("2026-11-03");
  expect(sent.find(({ id }) => id === proposalIds.other)).toMatchObject({ at: null, method: null });
});

test("a lead with no proposal moves to P Sent with nothing asked", async ({ page }) => {
  const sol = lead({ name: "Sol Sent", status: "pitching" });
  await seedLeads([sol]);
  await page.goto(`/#/leads/${sol.id}`);
  await pickStatus(page, "P Sent");
  await expect(leadStatus(page)).toHaveAttribute("data-value", "p_sent");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("moving to Closed asks for the signed contract, listed in Leads › Contracts with its proposal", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pending" }] });
  const leadId = leadIdOf(fallGala().id);
  await seedProposals(leadId);
  await page.goto(`/#/leads/${leadId}`);
  await expect(leadStatus(page)).toHaveAttribute("data-value", "closing");
  await pickStatus(page, "Closed");
  // No payment is recorded yet: asked first, as before.
  await page.getByRole("alertdialog").getByRole("button", { name: "Already sent" }).click();
  const form = page.getByRole("dialog", { name: "Record signed contract" });
  // The proposal has no sent date, so the form asks for it too.
  await form.getByLabel("Sent date").fill("2026-11-03");
  await form.getByLabel("Client signed date").fill("2026-11-05");
  await form.getByLabel("Client signer").fill("Cleo Client");
  await form.getByLabel("Salesperson signer").fill("Sam Seller");
  await expectNoCrowding(form);
  await form.getByRole("button", { name: "Record booking" }).click();
  await expect(leadStatus(page)).toHaveAttribute("data-value", "closed");
  await page.goto("/#/leads/contracts");
  const row = page.getByRole("row", { name: /Fall gala/ });
  await expect(row).toContainText("Plated proposal");
  await expect(row).toContainText("Nov 5, 2026");
});

test("Open proposal opens the proposal editor for the lead's proposal", async ({ page }) => {
  const pia = lead({ name: "Pia Proposal", status: "p_creation" });
  const proposalId = "f0000000-0000-4000-8000-000000000898";
  await seedLeads([pia]);
  await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: proposalId, leadId: pia.id, title: "Pia's proposal", active: true });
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
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});

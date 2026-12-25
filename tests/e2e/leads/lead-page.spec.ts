import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { choose } from "../dropdown";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, leadIdOf, seedLeads, seedRecords } from "../database";
import { openLeadPage } from "../event-page";
import { block, cancelRecord, editRecord } from "../record-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { proposalsCard, submitProposal } from "../create-proposal";
import { builtin, row, rowsDoc, stacked, stackRow, viewGrid } from "../settings/page-grid-helpers";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { utcToBusinessTime } from "../../../shared/time";

// The lead page, /leads/:id: At a Glance, Notes, Communication Log and Emails
// beside Details and Proposals, its status picker and the way back to its event.
// These specs check the real fold defaults.
test.use({ openCards: false });

const pageKey = "leads.detail";
const card = (page: Page, title: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });
const leadStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Lead Status" });
const tile = (page: Page, key: string) => page.locator(`[data-glance="${key}"]`);
const backLink = (page: Page) => page.locator("#main-content .back-link").first();
const box = async (page: Page, id: string) => (await block(page, id).boundingBox())!;
const seller = seedUsers.find((user) => user.role === "salesperson")!;
const manager = seedUsers.find((user) => user.role === "sales_manager")!;

test("a lead's page is titled with its Event Name: At a Glance, then Notes, Communication Log and Emails beside Details and Proposals, with History folded under them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const maya = lead({ name: "Maya Ortiz", status: "pitching", eventName: "Ortiz wedding", rawPayload: { form: "synthetic" } });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(page.getByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/leads/${maya.id}$`));
  await expect(leadStatus(page)).toHaveAttribute("data-value", "pitching");
  await expect(backLink(page)).toHaveText("← All Leads");
  for (const title of ["Notes", "Communication Log", "Emails", "Details", "Proposals", "History", "Source Payload"])
    await expect(card(page, title)).toBeVisible();
  const [glance, notes, log, emails, details, proposals, history, payload] = await Promise.all(
    ["at-a-glance", "notes", "communication-log", "emails", "details", "proposal", "history", "payload"].map((id) => box(page, id)));
  expect(notes.y).toBeGreaterThanOrEqual(glance.y + glance.height);
  expect(Math.abs(details.y - notes.y)).toBeLessThanOrEqual(1);
  expect(details.x).toBeGreaterThanOrEqual(notes.x + notes.width);
  expect(log.y).toBeGreaterThanOrEqual(notes.y + notes.height);
  expect(Math.abs(log.x - notes.x)).toBeLessThanOrEqual(1);
  expect(emails.y).toBeGreaterThanOrEqual(log.y + log.height);
  expect(Math.abs(emails.x - notes.x)).toBeLessThanOrEqual(1);
  expect(proposals.y).toBeGreaterThanOrEqual(details.y + details.height);
  expect(Math.abs(proposals.x - details.x)).toBeLessThanOrEqual(1);
  expect(history.y).toBeGreaterThanOrEqual(Math.max(emails.y + emails.height, proposals.y + proposals.height));
  expect(payload.y).toBeGreaterThanOrEqual(history.y + history.height);
  // The two under the columns start folded; duplicates have no card without one.
  await expect(card(page, "History").getByRole("button", { name: "Unfold History" })).toBeVisible();
  await expect(card(page, "Source Payload").getByRole("button", { name: "Unfold Source Payload" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Possible Duplicates" })).toHaveCount(0);
});

test("At a glance has the lead's six fields in order, and Details the five facts of the inquiry", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding", message: "Plated dinner for 60.", budget: "$12,000", eventType: "Wedding", guestCount: 60 });
  await seedLeads([maya]);
  await browserDb((db) => db.update(s.leads).set({ foodServiceStyle: "Plated" }).where(eq(s.leads.id, maya.id)));
  await page.goto(`/#/leads/${maya.id}`);
  await expect(page.locator(".glance-tile .field-label")).toHaveText(["Client", "Date", "Venue", "Source", "Active Proposal", "Salesperson"]);
  await expect(tile(page, "name")).toContainText("Maya Ortiz");
  await expect(tile(page, "eventDate")).toContainText("Dec 5, 2026");
  await expect(tile(page, "location")).toContainText("Brooklyn, NY");
  const items = card(page, "Details").locator(".info-grid > div");
  await expect(items).toHaveText([/^Guests\s*60$/, /^Budget\s*\$12,000$/, /^Event Type\s*Wedding$/, /^Service Style\s*Plated$/, /^Client Notes\s*Plated dinner for 60\.$/]);
});

test("Source is a chip that opens the inquiry on its site in a new tab, and opens nothing without a link", async ({ page }) => {
  const linked = lead({ name: "Sam Example", source: "Bark", sourceLeadUrl: "https://www.bark.com/sellers/leads/7f3a9c21/" });
  const unlinked = lead({ name: "Casey Example", source: "Eventective", sourceLeadUrl: "" });
  await seedLeads([linked, unlinked]);
  await page.goto(`/#/leads/${linked.id}`);
  const open = tile(page, "source").getByRole("link", { name: "Open in Bark" });
  await expect(open).toHaveAttribute("href", "https://www.bark.com/sellers/leads/7f3a9c21/");
  await expect(open).toHaveAttribute("target", "_blank");
  await page.goto(`/#/leads/${unlinked.id}`);
  await expect(tile(page, "source")).toContainText("Eventective");
  await expect(tile(page, "source").getByRole("link")).toHaveCount(0);
  await tile(page, "source").getByText("Eventective").click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${unlinked.id}$`));
});

test("a second salesperson is added from the Add chip, at once and without a Save", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz", assignedSalespersonId: seller.id });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  const field = tile(page, "salespeople");
  await expect(field.getByRole("link")).toHaveText([seller.name]);
  await choose(field.getByRole("combobox", { name: "Add Salesperson" }), { label: manager.name });
  await expect(field.getByRole("link")).toHaveText([seller.name, manager.name]);
  await expect(page.getByRole("button", { name: "Save Changes" })).toHaveCount(0);
  await page.reload();
  await expect(field.getByRole("link")).toHaveText([seller.name, manager.name]);
  await field.getByRole("button", { name: `Remove ${manager.name}` }).click();
  await expect(field.getByRole("link")).toHaveText([seller.name]);
});

test("Email, right of Edit, opens a draft addressed to the client", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const maya = lead({ name: "Maya Ortiz", email: "maya@example.com", eventName: "Ortiz wedding" });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  const header = page.locator(`[data-page-header="${pageKey}"]`);
  const email = header.getByRole("button", { name: "Email", exact: true });
  const [edit, mail] = [(await header.getByRole("button", { name: "Edit", exact: true }).boundingBox())!, (await email.boundingBox())!];
  expect(mail.x).toBeGreaterThanOrEqual(edit.x + edit.width);
  expect(Math.abs(mail.y - edit.y)).toBeLessThanOrEqual(1);
  // window.open is replaced so the test reads the address without leaving.
  await page.evaluate(() => {
    const opened: string[] = [];
    (window as unknown as { opened: string[] }).opened = opened;
    window.open = ((url?: string | URL) => { opened.push(String(url)); return null; }) as typeof window.open;
  });
  await email.click();
  const draft = page.getByRole("dialog", { name: "Draft an Email" });
  await draft.getByRole("textbox", { name: "Subject" }).fill("Your inquiry");
  await draft.getByRole("textbox", { name: "Message" }).fill("Thank you for writing.");
  await draft.getByRole("button", { name: "Open in Gmail" }).click();
  const [opened] = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(new URL(opened).searchParams.get("to")).toBe("maya@example.com");
  await expect.poll(async () => (await browserDb((db) => db.select().from(s.communications).where(eq(s.communications.leadId, maya.id)))).map((row) => row.kind)).toEqual(["email"]);
});

test("a layout saved with the old cards opens as the default with the added card under it, and no empty row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding" });
  await seedLeads([maya]);
  await browserDb((db) => db.insert(s.uiLayout).values({
    pageKey,
    layout: rowsDoc([
      row([10000], 1000),
      row([6667, 3333], 9000, { stacks: [
        { x: 0, w: 1, rows: [stackRow([10000], 3000), stackRow([10000], 3000), stackRow([10000], 3000)] },
        { x: 1, w: 1, rows: [stackRow([10000], 3000), stackRow([10000], 3000), stackRow([10000], 3000)] },
      ] }),
      row([10000], 2000),
    ], [
      builtin("lead-facts", 0, 0),
      stacked("inquiry", 1, 0, 0), stacked("proposal", 1, 0, 1), stacked("communication-log", 1, 0, 2),
      stacked("contact", 1, 1, 0), stacked("source", 1, 1, 1), stacked("salesperson", 1, 1, 2),
      { kind: "text", variant: "text", id: "house-rules", text: "Call back within a day.", x: 0, y: 2, w: 1, h: 1 },
    ]),
  }));
  await page.goto(`/#/leads/${maya.id}`);
  await expect(page.getByText("Call back within a day.")).toBeVisible();
  const placed = await page.locator("#main-content .page-grid [data-block-id]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-block-id")));
  expect([...placed].sort()).toEqual(["at-a-glance", "communication-log", "details", "emails", "history", "house-rules", "notes", "proposal"]);
  const [details, notes, added, history] = await Promise.all(["details", "notes", "house-rules", "history"].map((id) => box(page, id)));
  expect(details.x).toBeGreaterThanOrEqual(notes.x + notes.width);
  expect(added.y).toBeGreaterThanOrEqual(history.y + history.height);
  // Every row left, and every line of a column, holds a card. (A card's own grid
  // is inside its row.)
  const lines = viewGrid(page, pageKey).locator("> .grid-line, > .grid-line > .grid-stack > .grid-subrow");
  expect(await lines.count()).toBeGreaterThan(4);
  const empty = await lines.evaluateAll((lines) => lines.filter((line) => !line.querySelector("[data-block-id]")).length);
  expect(empty).toBe(0);
});

test("at 390px the six fields stack and nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding", message: "Plated dinner for 60.", assignedSalespersonId: seller.id });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  const tiles = page.locator(".glance-tile");
  await expect(tiles).toHaveCount(6);
  const boxes = await tiles.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).map(({ x, y, bottom }) => ({ x, y, bottom })));
  for (const each of boxes) expect(Math.abs(each.x - boxes[0].x)).toBeLessThanOrEqual(1);
  for (const [index, each] of boxes.slice(1).entries()) expect(each.y).toBeGreaterThanOrEqual(boxes[index].bottom);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("picking Closing makes the event: a toast with Open, and the lead page then leads back to the event", async ({ page }) => {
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
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Event Status" })).toHaveAttribute("data-value", "pending");
  // The event's back link skips the lead, whose address opens the event, and
  // leads to the page above it.
  await expect(backLink(page)).toHaveText("← Leads");
  await tile(page, "lead").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${nia.id}$`));
  await expect(backLink(page)).toHaveText("← Negotiation dinner");
  await backLink(page).click();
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
  const form = page.getByRole("dialog", { name: "Record the Proposal As Sent" });
  await expect(form).toContainText("Plated proposal");
  await expectNoCrowding(form);
  // Cancel leaves the lead where it was.
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(leadStatus(page)).toHaveAttribute("data-value", "pitching");
  await pickStatus(page, "P Sent");
  await form.getByLabel("Sent Date").fill("2026-11-03");
  await choose(form.getByRole("combobox", { name: "How It Was Sent" }), { label: "Google Docs" });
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
  await openLeadPage(page, fallGala().id);
  await expect(leadStatus(page)).toHaveAttribute("data-value", "closing");
  await pickStatus(page, "Closed");
  // No payment is recorded yet: asked first, as before.
  await page.getByRole("alertdialog").getByRole("button", { name: "Already Sent" }).click();
  const form = page.getByRole("dialog", { name: "Record Signed Contract" });
  // The proposal has no sent date, so the form asks for it too.
  await form.getByLabel("Sent Date").fill("2026-11-03");
  await form.getByLabel("Client Signed Date").fill("2026-11-05");
  await form.getByLabel("Client Signer").fill("Cleo Client");
  await form.getByLabel("Salesperson Signer").fill("Sam Seller");
  await expectNoCrowding(form);
  await form.getByRole("button", { name: "Record Booking" }).click();
  await expect(leadStatus(page)).toHaveAttribute("data-value", "closed");
  await page.goto("/#/leads/contracts");
  const row = page.getByRole("row", { name: /Fall gala/ });
  await expect(row).toContainText("Plated proposal");
  await expect(row).toContainText("Nov 5, 2026");
});

test("Active Proposal is Create Proposal until there is one, then that proposal's chip", async ({ page }) => {
  const lena = lead({ name: "Lena Lead", status: "inquiry", eventName: "Lena's brunch" });
  await seedLeads([lena]);
  await page.goto(`/#/leads/${lena.id}`);
  await expect(proposalsCard(page)).toContainText("No proposal yet.");
  // The field's button and the card's open the same dialog.
  await tile(page, "activeProposal").getByRole("button", { name: "Create Proposal" }).click();
  const form = page.getByRole("dialog", { name: "Create Proposal" });
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Lena's brunch");
  await submitProposal(page);
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]{36}$/);
  const [made, ...more] = await browserDb((db) => db.select().from(s.proposals).where(eq(s.proposals.leadId, lena.id)));
  expect(more).toEqual([]);
  await page.goto(`/#/leads/${lena.id}`);
  const field = tile(page, "activeProposal");
  await expect(field.getByRole("link", { name: "Lena's brunch" })).toHaveAttribute("href", `#/proposals/${made.id}`);
  await expect(field.getByRole("button")).toHaveCount(0);
  await field.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${made.id}$`));
});

test("an old event link to a record that is a lead lands on the lead's page", async ({ page }) => {
  const olu = lead({ name: "Olu Oldlink", status: "pitching" });
  await seedLeads([olu]);
  await page.goto(`/#/events/${olu.id}`);
  await expect(page).toHaveURL(new RegExp(`#/leads/${olu.id}$`));
  await expect(page.getByRole("heading", { name: "Olu Oldlink", level: 1 })).toBeVisible();
});

databaseTest("a salesperson who can't see the lead gets the not-found page", async ({ page }) => {
  const hidden = lead({ name: "Hana Hidden", status: "pitching", assignedSalespersonId: manager.id });
  await mockBrowserAuth(page, { userId: seller.id });
  await seedLeads([hidden]);
  await page.goto(`/#/leads/${hidden.id}`);
  await expect(page.getByRole("alert")).toContainText("Lead not found.");
  await expect(page.getByRole("heading", { name: "Hana Hidden" })).toHaveCount(0);
  await expect(page.locator(".back-link")).toHaveText("← All Leads");
});

test("the lead page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const maya = lead({ name: "Maya Ortiz", status: "pitching", eventName: "Ortiz wedding", message: "Plated dinner for 60." });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(page.getByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeVisible();
  const cards = ["at-a-glance", "details", "proposal", "communication-log", "emails", "notes"];
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});

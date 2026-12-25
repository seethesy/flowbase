import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, seedLeads, seedRecords } from "../database";
import { glanceTile, openEventHistory, openLeadPage } from "../event-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { newNote, notesCard, noteText, typeNote } from "../notes-card";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { setTime } from "../time-input";
import { block, cancelRecord, editRecord, expectFullWidthBoxes, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";

// Working on a lead from its own page: the header's Edit turns the title, the
// At a glance fields and Details into boxes, Cancel discards, Lost keeps its reason, and a possible duplicate merges in.
// These specs check the real fold defaults.
test.use({ openCards: false });

const pageKey = "leads.detail";
const card = (page: Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
const title = (page: Page) => page.getByRole("textbox", { name: "Event Name", exact: true });
const tile = (page: Page, key: string) => page.locator(`[data-glance="${key}"]`);
// At a glance's fields, while the page is in Edit.
const glanceInputs = (page: Page) => block(page, "at-a-glance");
// A name with no client record, typed in the client box's search.
async function typeClientName(page: Page, name: string) {
  await glanceInputs(page).getByRole("combobox", { name: "Client Record or Name" }).click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill(name);
  await page.getByRole("option", { name: `Use “${name}”`, exact: true }).click();
}
const leadStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Lead Status" });

test("the page's Edit changes the title, At a glance and Details, and keeps them after a reload", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", budget: "$12,000", message: "Plated dinner." });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await editRecord(page, pageKey);
  await title(page).fill("Ortiz anniversary");
  const glance = glanceInputs(page);
  await typeClientName(page, "Maya O. Ortiz");
  await glance.getByRole("textbox", { name: "Email" }).fill("maya.o@example.com");
  await glance.getByLabel("Date", { exact: true }).fill("2026-12-12");
  await setTime(glance, "Start Time", "18:30");
  await glance.getByRole("combobox", { name: "Address" }).fill("7 Synthetic Lane, Arlington, VA");
  await choose(glance.getByRole("combobox", { name: "Source" }), { label: "Referral" });
  await glance.getByRole("textbox", { name: "Link to the Inquiry" }).fill("https://example.com/inquiry/7");
  const details = card(page, "Details");
  await details.getByRole("spinbutton", { name: "Guests" }).fill("75");
  // Any text.
  await details.getByRole("textbox", { name: "Budget" }).fill("$15–20k");
  await choose(details.getByRole("combobox", { name: "Service Style" }), { label: "Buffet" });
  await details.getByRole("textbox", { name: "Client Notes" }).fill("Buffet for 75.");
  await saveRecord(page, pageKey);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Ortiz anniversary", level: 1 })).toBeVisible();
  await expect(tile(page, "name")).toContainText("Maya O. Ortiz");
  await expect(tile(page, "name")).toContainText("maya.o@example.com");
  await expect(tile(page, "eventDate")).toContainText("Dec 12, 2026");
  await expect(tile(page, "eventDate")).toContainText("6:30 PM");
  await expect(tile(page, "location")).toContainText("7 Synthetic Lane");
  await expect(tile(page, "source").getByRole("link", { name: "Open in Referral" })).toHaveAttribute("href", "https://example.com/inquiry/7");
  for (const value of ["75", "$15–20k", "Buffet", "Buffet for 75."]) await expect(details).toContainText(value);
});

test("Cancel on the lead page asks, then discards the changes", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", eventName: "Ortiz wedding" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await editRecord(page, pageKey);
  await typeClientName(page, "Someone else");
  await title(page).fill("Another party");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(tile(page, "name")).toContainText("Maya Ortiz");
  await expect(page.getByText("Someone else")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeVisible();
  await expect(tile(page, "name")).toContainText("Maya Ortiz");
});

test("Edit boxes four fields of At a glance and Details, and the other two say where they are changed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", eventName: "Ortiz wedding" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  const header = page.locator(`[data-page-header="${pageKey}"]`);
  await expect(header.getByRole("button", { name: "Email", exact: true })).toBeVisible();
  await editRecord(page, pageKey);
  await expect(header.locator("[data-header-action]").getByRole("button")).toHaveText(["Cancel", "Save Changes"]);
  const boxes = (field: string) => tile(page, field).locator(".edit-box__label");
  await expect(boxes("name")).toHaveText(["Client Record or Name", "Phone", "Email"]);
  await expect(boxes("eventDate")).toHaveText(["Date", "Start", "End"]);
  await expect(boxes("location")).toHaveText(["Venue Record or Name", "Address"]);
  await expect(boxes("source")).toHaveText(["Source", "Link to the Inquiry"]);
  await expect(card(page, "Details").locator(".info-item--editing")).toHaveCount(5);
  await expect(boxes("activeProposal")).toHaveCount(0);
  await expect(tile(page, "activeProposal")).toContainText("Set in the Proposals card");
  await expect(boxes("salespeople")).toHaveCount(0);
  await expect(tile(page, "salespeople")).toContainText("Saves on its own");
  await expect(page.locator(".page-edit-note")).toHaveText(
    /^Editing\. Every boxed field can be changed, and nothing is saved until Save Changes\. Notes, the Communication Log and Proposals save on their own, as always\.$/);
});

test("a note added while the lead is in Edit saves by itself and keeps what is typed", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await editRecord(page, pageKey);
  await card(page, "Details").getByRole("spinbutton", { name: "Guests" }).fill("75");
  await newNote(page, notesCard(page), "First call");
  await typeNote(page, notesCard(page), "First call", "Wants a tent");
  await expect(card(page, "Details").getByRole("spinbutton", { name: "Guests" })).toHaveValue("75");
  await saveRecord(page, pageKey);
  await page.reload();
  await expect(card(page, "Details")).toContainText("75");
  await expect(noteText(notesCard(page), "First call")).toHaveText("Wants a tent");
});

test("a date and guest count changed on a lead reach its event", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openLeadPage(page, fallGala().id);
  await editRecord(page, pageKey);
  await glanceInputs(page).getByLabel("Date", { exact: true }).fill("2026-11-21");
  await card(page, "Details").getByRole("spinbutton", { name: "Guests" }).fill("140");
  await saveRecord(page, pageKey);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(glanceTile(page, "date")).toContainText("Nov 21, 2026");
  await openEventHistory(page);
  await expect(page.getByRole("dialog", { name: "History" })).toContainText("Guests from 120 to 140");
});

test("in Edit the lead page doesn't crowd at 1280×800 with the page editor open, and fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", eventName: "Ortiz wedding" });
  await seedLeads([seeded]);
  // A renamed document in its History, as a rename records it.
  await browserDb((db) => db.insert(s.auditLog).values({ entityType: "attachment", entityId: randomUUID(), action: "update", createdBy: signedInUser.id, changes: {
    file: { before: null, after: { name: "Final floor plan", kind: "document", docType: "other", group: "", recordType: "lead", recordId: seeded.id, recordName: "Ortiz wedding", on: [seeded.id] } },
    name: { before: "Floor plan", after: "Final floor plan" },
  } }));
  await page.goto(`/#/leads/${seeded.id}`);
  await card(page, "History").getByRole("button", { name: "Unfold History" }).click();
  await expect(card(page, "History")).toContainText("renamed the document Floor plan to Final floor plan");
  await editRecord(page, pageKey);
  await startEditing(page);
  await expect(glanceInputs(page).getByLabel("Date", { exact: true })).toBeVisible();
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["at-a-glance", "details", "history"]) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await editRecord(page, pageKey);
  await expectFullWidthBoxes(page);
  const details = card(page, "Details").locator(".info-grid");
  const widths = await details.evaluate((grid) => [...grid.children].map((item) => item.getBoundingClientRect().width - grid.getBoundingClientRect().width));
  for (const short of widths) expect(short).toBeGreaterThanOrEqual(-1);
});

test("a saved edit stays as the status moves, and Lost keeps its reason in History", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
  await editRecord(page, pageKey);
  await glanceInputs(page).getByRole("textbox", { name: "Phone" }).fill("2025550199");
  await saveRecord(page, pageKey);
  await expect(tile(page, "name")).toContainText("(202) 555-0199");
  await choose(leadStatus(page), { label: "Pitching" });
  await expect(leadStatus(page)).toHaveAttribute("data-value", "pitching");
  await choose(leadStatus(page), { label: "Lost" });
  const lost = page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" });
  await lost.getByRole("textbox", { name: "Note" }).fill("Booked another caterer");
  await lost.getByRole("button", { name: "Mark Lost", exact: true }).click();
  await expect(leadStatus(page)).toHaveAttribute("data-value", "lost");
  await card(page, "History").getByRole("button", { name: "Unfold History" }).click();
  await expect(card(page, "History")).toContainText("Booked another caterer");
  await expect(tile(page, "name")).toContainText("(202) 555-0199");
});

test("a lost lead's Details shows what is known of the loss and edits it, with no crowding at 1280×800", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", status: "lost", lostCategory: "Price", lostBudgetCents: 500_000, lostReason: "Went with a cheaper quote" });
  await seedLeads([seeded]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/leads/${seeded.id}`);
  const details = card(page, "Details");
  for (const shown of ["Price", "$5,000.00", "Went with a cheaper quote"]) await expect(details).toContainText(shown);
  await expectNoCrowding(block(page, "details"));
  await editRecord(page, pageKey);
  await startEditing(page);
  await expect(details.getByLabel("Budget When Lost", { exact: true })).toBeVisible();
  await expectNoCrowding(block(page, "details"));
  await cancelEditing(page);
  await choose(details.getByRole("combobox", { name: "Lost Reason" }), { label: "Chose Another Caterer" });
  await details.getByLabel("Competitor", { exact: true }).fill("Example Catering");
  await details.getByLabel("Budget When Lost", { exact: true }).fill("");
  await saveRecord(page, pageKey);
  await page.reload();
  await expect(details).toContainText("Chose Another Caterer");
  await expect(details).toContainText("Example Catering");
  await expect(details).not.toContainText("$5,000.00");
  expect((await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, seeded.id))))[0])
    .toMatchObject({ lostCategory: "Chose Another Caterer", lostCompetitor: "Example Catering", lostBudgetCents: null, lostReason: "Went with a cheaper quote" });
});

test("a possible duplicate can be merged from the lead page", async ({ page }) => {
  const bark = lead({ name: "Maya Ortiz", source: "Bark", sourceLeadId: "bark-77" });
  const thumbtack = lead({ name: "Maya O.", source: "Thumbtack", sourceLeadId: "tt-88", email: bark.email });
  await seedLeads([bark, thumbtack], [{ leadId: thumbtack.id, matchedLeadId: bark.id, reason: "email" }]);
  await page.goto(`/#/leads/${bark.id}`);
  const duplicates = card(page, "Possible Duplicates");
  // The other lead's name opens that lead's page.
  await expect(duplicates.getByRole("link", { name: "Maya O." })).toHaveAttribute("href", `#/leads/${thumbtack.id}`);
  await duplicates.getByRole("button", { name: "Merge Into This Lead" }).click();
  await expect(page.getByRole("heading", { name: "Possible Duplicates", exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/leads/${bark.id}$`));
  const [merged] = await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, thumbtack.id)));
  expect(merged.mergedIntoLeadId).toBe(bark.id);
});

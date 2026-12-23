import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { lead } from "../fixtures";
import { browserDb, seedLeads } from "../database";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { setTime } from "../time-input";
import { block, cancelRecord, editRecord, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";

// Working on a lead from its own page: the header's Edit turns the title, the
// At a glance fields and Details into inputs, Cancel discards, Lost keeps its reason, a possible duplicate merges in, and a logged
// conversation with a follow-up makes the lead's task.
const pageKey = "leads.detail";
const card = (page: Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
const title = (page: Page) => page.getByRole("textbox", { name: "Event Name", exact: true });
const tile = (page: Page, key: string) => page.locator(`[data-glance="${key}"]`);
// At a glance's fields, while the page is in Edit.
const glanceInputs = (page: Page) => block(page, "at-a-glance");
const leadStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Lead status" });

test("the page's Edit changes the title, At a glance and Details, and keeps them after a reload", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", budget: "$12,000", message: "Plated dinner." });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await editRecord(page, pageKey);
  await title(page).fill("Ortiz anniversary");
  const glance = glanceInputs(page);
  await glance.getByRole("textbox", { name: "Client Name" }).fill("Maya O. Ortiz");
  await glance.getByRole("textbox", { name: "Email" }).fill("maya.o@example.com");
  await glance.getByLabel("Date", { exact: true }).fill("2026-12-12");
  await setTime(glance, "Start Time", "18:30");
  await glance.getByRole("textbox", { name: "Address" }).fill("7 Synthetic Lane, Arlington, VA");
  await choose(glance.getByRole("combobox", { name: "Source" }), { label: "Referral" });
  await glance.getByRole("textbox", { name: "Source Link" }).fill("https://example.com/inquiry/7");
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
  await glanceInputs(page).getByRole("textbox", { name: "Client Name" }).fill("Someone else");
  await title(page).fill("Another party");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(tile(page, "name")).toContainText("Maya Ortiz");
  await expect(page.getByText("Someone else")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeVisible();
  await expect(tile(page, "name")).toContainText("Maya Ortiz");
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
  // A confirm dialog that asks why, not the browser's prompt.
  const lost = page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" });
  await lost.getByRole("textbox", { name: "Why was it lost?" }).fill("Booked another caterer");
  await lost.getByRole("button", { name: "Mark lost", exact: true }).click();
  await expect(leadStatus(page)).toHaveAttribute("data-value", "lost");
  await card(page, "History").getByRole("button", { name: "Unfold History" }).click();
  await expect(card(page, "History")).toContainText("Booked another caterer");
  await expect(tile(page, "name")).toContainText("(202) 555-0199");
});

test("a possible duplicate can be merged from the lead page", async ({ page }) => {
  const bark = lead({ name: "Maya Ortiz", source: "Bark", sourceLeadId: "bark-77" });
  const thumbtack = lead({ name: "Maya O.", source: "Thumbtack", sourceLeadId: "tt-88", email: bark.email });
  await seedLeads([bark, thumbtack], [{ leadId: thumbtack.id, matchedLeadId: bark.id, reason: "email" }]);
  await page.goto(`/#/leads/${bark.id}`);
  const duplicates = card(page, "Possible duplicates");
  // The other lead's name opens that lead's page.
  await expect(duplicates.getByRole("link", { name: "Maya O." })).toHaveAttribute("href", `#/leads/${thumbtack.id}`);
  await duplicates.getByRole("button", { name: "Merge into this lead" }).click();
  await expect(page.getByRole("heading", { name: "Possible duplicates", exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/leads/${bark.id}$`));
  const [merged] = await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, thumbtack.id)));
  expect(merged.mergedIntoLeadId).toBe(bark.id);
});

test("logging a call with a follow-up shows it in the lead's log and makes the lead's task", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  const log = card(page, "Communication log");
  await expect(log.getByText("Nothing logged yet.")).toBeVisible();

  // The form opens from "Log a conversation".
  await log.getByRole("button", { name: "Log a conversation" }).click();
  await log.getByRole("button", { name: "Log conversation" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter a summary." })).toBeVisible();
  await log.getByLabel("Summary *").fill("Wants a tasting before booking.");
  await log.getByLabel("Next follow-up").fill("2030-06-14");
  await log.getByRole("button", { name: "Log conversation" }).click();

  const entry = log.locator(".communication-log li");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Call");
  await expect(entry).toContainText("Wants a tasting before booking.");
  await expect(entry).toContainText("Follow-up Jun 14, 2030 · open");
  // On the lead's own log nothing is marked as coming from the lead.
  await expect(entry.getByText("On lead")).toHaveCount(0);
  // The follow-up task belongs to the lead, not to an event.
  const tasks = await browserDb((db) => db.select().from(s.tasks).where(eq(s.tasks.leadId, seeded.id)));
  expect(tasks.map((task) => [task.title, task.eventId])).toEqual([["Follow up: Maya Ortiz", null]]);
  await entry.getByRole("link", { name: "View task" }).click();
  await expect(page.getByRole("heading", { name: "Follow up: Maya Ortiz", level: 1 })).toBeVisible();
});

import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { lead } from "../fixtures";
import { browserDb, seedLeads } from "../database";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { cancelRecord, editRecord, saveRecord } from "../record-page";
import { setDateTime } from "../time-input";
import * as s from "../../../worker/db/schema";

// Working on a lead from its own page: the header's Edit turns the stored
// fields of every lead card into inputs (calculated values stay text), Cancel
// discards, Lost keeps its reason, a possible duplicate merges in, and a logged
// conversation with a follow-up makes the lead's task.
const pageKey = "leads.detail";
const card = (page: Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
const leadStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Lead status" });

test("the page's Edit changes a field in each lead card and keeps it after a reload", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", budget: "$12,000", message: "Plated dinner." });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await editRecord(page, pageKey);
  // First response is calculated: text, no input.
  const firstResponse = card(page, "Source").locator("[data-readonly]", { hasText: "First response" });
  await expect(firstResponse).toBeVisible();
  await expect(firstResponse.locator("input")).toHaveCount(0);

  await card(page, "Inquiry").getByRole("textbox", { name: "Event name" }).fill("Ortiz anniversary");
  // Any text.
  await card(page, "Inquiry").getByRole("textbox", { name: "Budget" }).fill("$15–20k");
  await card(page, "Inquiry").getByRole("textbox", { name: "Message" }).fill("Buffet for 60.");
  await card(page, "Contact").getByRole("textbox", { name: "Email" }).fill("maya.o@example.com");
  await choose(card(page, "Source").getByRole("combobox", { name: "Source" }), { label: "Referral" });
  await choose(card(page, "Source").getByRole("combobox", { name: "Channel" }), { label: "Manual" });
  await setDateTime(card(page, "Source"), "Received", "2026-10-05T09:30");
  await card(page, "Source").getByRole("textbox", { name: "Source lead", exact: true }).fill("ref-7");
  await card(page, "Notes").getByRole("textbox", { name: "Lead notes" }).fill("Call back Friday.");
  await saveRecord(page, pageKey);

  await page.reload();
  await expect(card(page, "Inquiry")).toContainText("Ortiz anniversary");
  await expect(card(page, "Inquiry")).toContainText("$15–20k");
  await expect(card(page, "Inquiry")).toContainText("Buffet for 60.");
  await expect(card(page, "Contact")).toContainText("maya.o@example.com");
  await expect(card(page, "Source")).toContainText("Referral");
  await expect(card(page, "Source")).toContainText("Manual");
  await expect(card(page, "Source")).toContainText("Oct 5, 2026");
  await expect(card(page, "Source")).toContainText("ref-7");
  await expect(card(page, "Notes")).toContainText("Call back Friday.");
});

// A lead from a site's email carries its link on the site.
test("the Source card opens the lead on its site in a new tab, and shows nothing without a link", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  const linked = lead({ name: "Sam Example", source: "Bark", sourceLeadId: "7f3a9c21", sourceLeadUrl: "https://www.bark.com/sellers/leads/7f3a9c21/" });
  const unlinked = lead({ name: "Casey Example", source: "Eventective", sourceLeadUrl: "" });
  await seedLeads([linked, unlinked]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/leads/${linked.id}`);
  const open = card(page, "Source").getByRole("link", { name: "Open on Bark ↗" });
  await expect(open).toHaveAttribute("href", "https://www.bark.com/sellers/leads/7f3a9c21/");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(card(page, "Source")).toContainText("7f3a9c21");
  // With the editor open the link stays visible and nothing in the card crowds.
  await startEditing(page);
  await expect(card(page, "Source").getByText("Open on Bark ↗")).toBeVisible();
  await expectNoCrowding(card(page, "Source").locator(".info-grid"));
  await cancelEditing(page);

  await page.goto(`/#/leads/${unlinked.id}`);
  await expect(card(page, "Source")).toContainText("Eventective");
  await expect(card(page, "Source").getByText(/Open on/)).toHaveCount(0);
});

test("Cancel on the lead page asks, then discards the changes", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await editRecord(page, pageKey);
  await card(page, "Contact").getByRole("textbox", { name: "Name", exact: true }).fill("Someone else");
  await choose(card(page, "Source").getByRole("combobox", { name: "Channel" }), { label: "Import" });
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(card(page, "Contact")).toContainText("Maya Ortiz");
  await expect(page.getByText("Someone else")).toHaveCount(0);
  await page.reload();
  await expect(card(page, "Source")).toContainText("Webhook");
  await expect(card(page, "Contact")).toContainText("Maya Ortiz");
});

test("a saved edit stays as the status moves, and Lost keeps its reason on the Source card", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark" });
  await seedLeads([seeded]);
  await page.goto(`/#/leads/${seeded.id}`);
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
  await editRecord(page, pageKey);
  await card(page, "Contact").getByRole("textbox", { name: "Phone" }).fill("2025550199");
  await saveRecord(page, pageKey);
  await expect(card(page, "Contact")).toContainText("(202) 555-0199");
  await choose(leadStatus(page), { label: "Pitching" });
  await expect(leadStatus(page)).toHaveAttribute("data-value", "pitching");
  await choose(leadStatus(page), { label: "Lost" });
  // A confirm dialog with an optional reason, not the browser's prompt.
  const lost = page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" });
  await lost.getByRole("textbox", { name: "Reason (optional)" }).fill("Booked another caterer");
  await lost.getByRole("button", { name: "Mark lost", exact: true }).click();
  await expect(leadStatus(page)).toHaveAttribute("data-value", "lost");
  await expect(card(page, "Source")).toContainText("Booked another caterer");
  await expect(card(page, "Contact")).toContainText("(202) 555-0199");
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
  const links = page.getByRole("list", { name: "Source links" });
  await expect(links.getByText("bark-77")).toBeVisible();
  await expect(links.getByText("tt-88")).toBeVisible();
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

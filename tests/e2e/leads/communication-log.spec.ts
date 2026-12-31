import { eq } from "drizzle-orm";
import { expect, signedInUser, test, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, seedLeads, seedRecords } from "../database";
import { openLeadPage } from "../event-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { block } from "../record-page";
import { setTime, shownTime, timeGroup } from "../time-input";
import * as s from "../../../worker/db/schema";
import { actorFor } from "../../../shared/access";
import type { CommunicationInput } from "../../../shared/communications";
import { logCommunication } from "../../../worker/records/sales/communications";

// The Communication Log card: its form, always open with a follow-up ready for
// tomorrow, and the entries under it. The browser's clock stands at 3:33 PM in
// New York on Tuesday, November 17, 2026.
const now = new Date("2026-11-17T20:33:00Z");
const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding", status: "pitching" });
const log = (page: Page) => block(page, "communication-log");
const form = (page: Page) => log(page).getByRole("form", { name: "Log Conversation" });
const entry = (page: Page, summary: string) => log(page).getByRole("listitem").filter({ hasText: summary });
const communications = () => browserDb((db) => db.select().from(s.communications).where(eq(s.communications.leadId, maya.id)));

async function openLead(page: Page) {
  await page.clock.setFixedTime(now);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(form(page)).toBeVisible();
}

const logged = (input: Omit<CommunicationInput, "leadId">) =>
  browserDb((db) => logCommunication(db, actorFor(signedInUser.id, "admin"), { leadId: maya.id, ...input }));

test("the form is ready without a press: Call, tomorrow, and the current time to the quarter hour", async ({ page }) => {
  await seedLeads([maya]);
  await openLead(page);
  await expect(log(page).getByText("Nothing logged yet.")).toBeVisible();
  await expect(form(page).getByRole("radio")).toHaveText(["Call", "Email", "Text", "Meeting", "Note"]);
  await expect(form(page).getByRole("radio", { name: "Call" })).toBeChecked();
  await expect(form(page).getByLabel("Next Follow-Up", { exact: true })).toHaveValue("2026-11-18");
  expect(await shownTime(form(page), "Follow-Up Time")).toBe("3:30 PM");
  // Nobody owns the lead, so the person logging gets the task.
  await expect(form(page)).toContainText("You get a follow-up task due Wed, Nov 18, 2026 at 3:30 PM.");
});

test("the time suggests quarter hours and takes any other, and the conversation is logged with its follow-up", async ({ page }) => {
  await seedLeads([maya]);
  await openLead(page);
  const minutes = timeGroup(form(page), "Follow-Up Time").locator("datalist").nth(1).locator("option");
  expect(await minutes.evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))).toEqual(["00", "15", "30", "45"]);

  await form(page).getByRole("button", { name: "Log Conversation" }).click();
  await expect(form(page).getByRole("alert")).toContainText("Enter a summary.");
  await form(page).getByRole("radio", { name: "Meeting" }).click();
  await form(page).getByLabel("Summary").fill("Wants a tasting before booking.");
  await setTime(form(page), "Follow-Up Time", "15:40");
  await expect(form(page)).toContainText("due Wed, Nov 18, 2026 at 3:40 PM.");
  await form(page).getByRole("button", { name: "Log Conversation" }).click();

  const made = entry(page, "Wants a tasting before booking.");
  await expect(made).toContainText("Meeting");
  await expect(made).toContainText(signedInUser.name);
  await expect(made).toContainText("Follow-Up Due Wed, Nov 18, 2026 · 3:40 PM");
  await expect(made.getByText("Overdue")).toHaveCount(0);
  // The form is back at its starting values.
  await expect(form(page).getByLabel("Summary")).toHaveValue("");
  await expect(form(page).getByRole("radio", { name: "Call" })).toBeChecked();
  await expect.poll(() => shownTime(form(page), "Follow-Up Time")).toBe("3:30 PM");
  // The follow-up belongs to the lead.
  const tasks = await browserDb((db) => db.select().from(s.tasks).where(eq(s.tasks.leadId, maya.id)));
  expect(tasks.map((task) => [task.title, task.dueAt?.toISOString()])).toEqual([["Follow up: Maya Ortiz", "2026-11-18T20:40:00.000Z"]]);
  await made.getByRole("link", { name: "View Task" }).click();
  await expect(page.getByRole("heading", { name: "Follow up: Maya Ortiz", level: 1 })).toBeVisible();
});

test("with the date cleared the form says no task will be made, and makes none", async ({ page }) => {
  await seedLeads([maya]);
  await openLead(page);
  await form(page).getByRole("button", { name: "No Follow-Up" }).click();
  await expect(form(page)).toContainText("No follow-up task will be made.");
  await form(page).getByLabel("Summary").fill("Left a message.");
  await form(page).getByRole("button", { name: "Log Conversation" }).click();
  await expect(entry(page, "Left a message.")).toBeVisible();
  await expect(entry(page, "Left a message.")).not.toContainText("Follow-Up");
  expect((await communications()).map((row) => [row.followUpDate, row.followUpTaskId])).toEqual([[null, null]]);
});

test("each entry shows its kind's icon, when, who and what was said, with its follow-up due, overdue or done", async ({ page }) => {
  await seedLeads([maya]);
  await logged({ kind: "note", summary: "Prefers email.", occurredAt: "2026-11-12T15:00:00.000Z" });
  const done = await logged({ kind: "email", summary: "Sent the menu.", occurredAt: "2026-11-13T15:00:00.000Z", followUpDate: "2026-11-14", followUpTime: "10:00" });
  await browserDb((db) => db.update(s.tasks).set({ status: "done", completedAt: new Date("2026-11-14T16:00:00Z"), completedBy: signedInUser.id }).where(eq(s.tasks.id, done.followUpTaskId!)));
  // Three minutes ago, and in an hour.
  await logged({ kind: "call", summary: "Asked for a quote.", occurredAt: "2026-11-15T15:00:00.000Z", followUpDate: "2026-11-17", followUpTime: "15:30" });
  await logged({ kind: "text", summary: "Running late.", occurredAt: "2026-11-16T15:00:00.000Z", followUpDate: "2026-11-17", followUpTime: "16:30" });
  await openLead(page);

  const rows = log(page).locator(".communication-log > li");
  await expect(rows).toHaveCount(4);
  await expect(rows.locator(".communication-log-summary")).toHaveText(["Running late.", "Asked for a quote.", "Sent the menu.", "Prefers email."]);
  expect(await rows.locator("[data-kind]").evaluateAll((icons) => icons.map((icon) => [icon.getAttribute("data-kind"), icon.querySelectorAll("svg").length])))
    .toEqual([["text", 1], ["call", 1], ["email", 1], ["note", 1]]);
  await expect(entry(page, "Asked for a quote.")).toContainText(`Nov 15, 2026, 10:00 AM · ${signedInUser.name}`);

  await expect(entry(page, "Running late.")).toContainText(`Follow-Up Due Tue, Nov 17, 2026 · 4:30 PM · ${signedInUser.name}`);
  await expect(entry(page, "Running late.").getByText("Overdue")).toHaveCount(0);
  await expect(entry(page, "Asked for a quote.")).toContainText("Follow-Up Due Tue, Nov 17, 2026 · 3:30 PM");
  await expect(entry(page, "Asked for a quote.").getByText("Overdue")).toBeVisible();
  await expect(entry(page, "Sent the menu.")).toContainText(`Follow-Up Done Sat, Nov 14, 2026 · ${signedInUser.name}`);
  await expect(entry(page, "Sent the menu.").getByText("Overdue")).toHaveCount(0);
  await expect(entry(page, "Prefers email.")).not.toContainText("Follow-Up");
});

test("on a phone the kinds stay inside the card, with the date and the time on one row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  await openCard(page, "communication-log");
  await expectNoCrowding(form(page));
  const box = async (at: ReturnType<typeof form>) => (await at.boundingBox())!;
  const date = await box(form(page).getByLabel("Next Follow-Up", { exact: true }));
  const time = await box(timeGroup(form(page), "Follow-Up Time"));
  const whole = await box(form(page));
  expect(Math.abs(date.y + date.height / 2 - (time.y + time.height / 2))).toBeLessThanOrEqual(4);
  expect(date.x + date.width).toBeLessThan(time.x);
  expect(time.x + time.width).toBeLessThanOrEqual(whole.x + whole.width);
});

test("the card doesn't crowd at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedLeads([maya]);
  await logged({ kind: "call", summary: "Asked for a quote.", followUpDate: "2026-11-17", followUpTime: "15:30" });
  await openLead(page);
  await expect(entry(page, "Asked for a quote.")).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(log(page));
  await cancelEditing(page);
});

test("a client's page and Event Operations have the same card", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.clock.setFixedTime(now);
  await page.goto(`/#/clients/${juniper().id}`);
  const onClient = block(page, "communications");
  await expect(onClient.getByRole("form", { name: "Log Conversation" }).getByLabel("Next Follow-Up", { exact: true })).toHaveValue("2026-11-18");
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(form(page)).toBeVisible();
  await form(page).getByLabel("Summary").fill("Confirmed load-in.");
  await form(page).getByRole("button", { name: "Log Conversation" }).click();
  await expect(entry(page, "Confirmed load-in.")).toContainText("Follow-Up Due Wed, Nov 18, 2026 · 3:30 PM");
});

test("a lead and its event share one log, whichever page the conversation was logged on", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.clock.setFixedTime(now);
  const add = async (summary: string) => {
    await form(page).getByLabel("Summary").fill(summary);
    await form(page).getByRole("button", { name: "Log Conversation" }).click();
    await expect(entry(page, summary)).toBeVisible();
  };
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await add("Confirmed load-in.");
  await openLeadPage(page, fallGala().id);
  await expect(entry(page, "Confirmed load-in.")).toBeVisible();
  await add("Asked about parking.");
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(log(page).locator(".communication-log > li")).toHaveCount(2);
  // Nothing says which page an entry came from.
  await expect(entry(page, "Asked about parking.")).not.toContainText(/on lead/i);
});

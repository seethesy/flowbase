import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { startEditing, saveAndExit, tableSettings } from "../live-edit";
import { eventWithRecordCard, putLayout } from "../settings/page-grid-helpers";
import { editEvent, saveEvent } from "../event-page";
import { pickSalespeople } from "../salespeople-picker";

// Event fixes on the real Worker and database:
// - Salespeople, Production Lead and Assistants change in the page's Edit on a
//   This record card an Admin added; a Salesperson sees the salespeople
//   read-only there.
// - Archive is back in the event page's More menu and as an Events
//   table column; Archive and Lost ask first, and Lost needs no reason.
// (search, audit and clear: event-page-batch.spec.ts.)

const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const kitchenLead = seedUsers.find((user) => user.role === "kitchen_lead")!;
const staffer = seedUsers.find((user) => user.role === "staff")!;
const eventRow = async (id = fallGala().id) => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, id))))[0];
// The seeded salesperson, renamed so the pickers can be searched by name.
const nameSalesperson = () => browserDb((db) => db.update(s.users).set({ name: "Jordan Ellis" }).where(eq(s.users.id, salesperson.id)));

// An Admin's card with the event's people, which the page has no card for.
const people = () => eventWithRecordCard("People", ["guestCount", "assignedSalespersonId", "productionLeadId", "assistantLeadIds"]);
const peopleCard = (page: Page) => page.locator('[data-card-id="card-1"]').first();

test("the page's Edit changes the salespeople, Production Lead and Assistants on a This record card, and the BEO names the lead", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await nameSalesperson();
  const [beo] = await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id }).returning());
  await page.goto(`/#/events/${fallGala().id}`);
  const saved = await putLayout(page, "events.detail", people());
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.reload();
  const card = peopleCard(page);
  await expect(card.locator("[data-box-id]")).toHaveCount(4);
  // No card Edit: the page's one Edit turns the boxes into pickers.
  await expect(card.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await editEvent(page);
  await pickSalespeople(card, ["Jordan Ellis"]);
  await choose(card.getByRole("combobox", { name: "Production Lead" }), { label: kitchenLead.name });
  await choose(card.getByRole("combobox", { name: "Assistants" }), [staffer.id]);
  await page.keyboard.press("Escape");
  await expectNoCrowding(card);
  await saveEvent(page);
  await expect.poll(async () => {
    const event = await eventRow();
    return [event.assignedSalespersonId, event.productionLeadId, event.assistantLeadIds];
  }).toEqual([salesperson.id, kitchenLead.id, [staffer.id]]);
  await page.reload();
  for (const name of ["Jordan Ellis", kitchenLead.name, staffer.name]) await expect(card).toContainText(name);
  // The BEO reads the same data.
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  await expect(page.locator('[data-block-id="document"] svg.document-preview-page').getByText(kitchenLead.name).first()).toBeVisible();
});

test("a Salesperson sees their salesperson read-only in Edit", async ({ page, browser }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: salesperson.id }] });
  await nameSalesperson();
  // An Admin adds the card; the salesperson then opens the event.
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await putLayout(page, "events.detail", people())).status).toBe(200);
  const context = await browser.newContext();
  const theirs = await context.newPage();
  await mockBrowserAuth(theirs, { userId: salesperson.id });
  await theirs.goto(`/#/events/${fallGala().id}`);
  await editEvent(theirs);
  await expect(peopleCard(theirs).getByRole("spinbutton", { name: "Guests" })).toBeVisible();
  await expect(theirs.getByRole("combobox", { name: "Salespeople" })).toHaveCount(0);
  await expect(peopleCard(theirs)).toContainText("Jordan Ellis");
  await context.close();
});

test("the lead page's Salesperson chips name the salesperson and add one at once", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz" });
  await seedLeads([maya]);
  await nameSalesperson();
  await page.goto(`/#/leads/${maya.id}`);
  const field = page.locator('[data-glance="salespeople"]');
  await choose(field.getByRole("combobox", { name: "Add Salesperson" }), { label: "Jordan Ellis" });
  await expect(field.getByRole("link", { name: "Jordan Ellis" })).toBeVisible();
  await expect(field).not.toContainText(salesperson.id);
  await expect.poll(async () => (await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, maya.id))))[0].assignedSalespersonId).toBe(salesperson.id);
});

test("More › Archive on the event page asks first, archives, then offers Restore", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const more = page.getByRole("combobox", { name: "More", exact: true });
  await choose(more, { label: "Archive" });
  const ask = page.getByRole("alertdialog", { name: "Archive Fall gala?" });
  await expect(ask).toContainText("It leaves Events and Sales lists. You can restore it later.");
  await expectNoCrowding(ask);
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  expect((await eventRow()).archivedAt).toBeNull();
  await choose(more, { label: "Archive" });
  await ask.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator(".record-heading-meta")).toContainText("Archived");
  await expect.poll(async () => (await eventRow()).archivedAt).not.toBeNull();
  await choose(more, { label: "Restore" });
  await expect.poll(async () => (await eventRow()).archivedAt).toBeNull();
  // 1280×800 with the editor open: the header's More menu doesn't crowd.
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="events.detail"]').first());
});

test("the Admin adds the Archive column to Events › Overview; a row's Archive asks, archives and can be restored", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const event = { ...fallGala(), date: "2026-09-17", startsAt: "2026-09-17T22:00:00.000Z" };
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const table = page.locator(".calendar-events-table");
  await expect(table.getByRole("row", { name: /Fall gala/ })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Archive", exact: true })).toHaveCount(0);
  await startEditing(page);
  const picker = await tableSettings(page);
  await picker.getByRole("checkbox", { name: "Show Archive", exact: true }).click();
  await saveAndExit(page);
  await expect(table.getByRole("columnheader", { name: "Archive", exact: true })).toBeVisible();
  await table.getByRole("button", { name: "Archive Fall gala" }).click();
  // The button never opens the row.
  await expect(page).toHaveURL(/#\/events\/overview/);
  await page.getByRole("alertdialog", { name: "Archive Fall gala?" }).getByRole("button", { name: "Archive", exact: true }).click();
  await expect(table.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  await expect.poll(async () => (await eventRow()).archivedAt).not.toBeNull();
  // Restored from the event page's More menu.
  await page.goto(`/#/events/${event.id}`);
  await choose(page.getByRole("combobox", { name: "More", exact: true }), { label: "Restore" });
  await expect.poll(async () => (await eventRow()).archivedAt).toBeNull();
});

test("Lost from the lead page asks why first, and keeps the reason", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const maya = lead({ name: "Maya Ortiz", status: "pitching" });
  await seedLeads([maya]);
  const leadRow = async (id: string) => (await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, id))))[0];
  // Cancel keeps the status, and so does an empty reason.
  await page.goto(`/#/leads/${maya.id}`);
  const status = page.locator("#main-content").getByRole("combobox", { name: "Lead Status" });
  await choose(status, { label: "Lost" });
  const ask = page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" });
  await expect(ask.getByRole("textbox", { name: "Why was it lost?" })).toBeVisible();
  await expectNoCrowding(ask);
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  expect((await leadRow(maya.id)).status).toBe("pitching");
  await choose(status, { label: "Lost" });
  await expect(ask.getByRole("button", { name: "Mark Lost", exact: true })).toBeDisabled();
  expect((await leadRow(maya.id)).status).toBe("pitching");
  await ask.getByRole("textbox", { name: "Why was it lost?" }).fill("Chose a smaller venue");
  await ask.getByRole("button", { name: "Mark Lost", exact: true }).click();
  await expect(status).toHaveAttribute("data-value", "lost");
  await expect.poll(async () => {
    const saved = await leadRow(maya.id);
    return [saved.status, saved.lostReason];
  }).toEqual(["lost", "Chose a smaller venue"]);
});

test("Lost from the lead inbox asks why first", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz" });
  await seedLeads([maya]);
  await page.goto("/#/leads");
  await choose(page.getByRole("combobox", { name: "Status for Maya Ortiz" }), { label: "Lost" });
  const ask = page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" });
  await ask.getByRole("textbox", { name: "Why was it lost?" }).fill("Booked elsewhere");
  await ask.getByRole("button", { name: "Mark Lost", exact: true }).click();
  await expect.poll(async () => (await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, maya.id))))[0].status).toBe("lost");
});

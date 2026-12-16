import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { select, startEditing, saveAndExit, tableSettings } from "../live-edit";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "../settings/page-grid-helpers";
import { defaultBoxGrid } from "../../../shared/page-grid";
import { editEvent, eventBasics, saveEvent } from "../event-page";
import { pickSalespeople } from "../salespeople-picker";

// Event fixes on the real Worker and database:
// - Salesperson, Production Lead and Assistants change in Event
//   details' Edit (default and saved layouts); a Salesperson sees the
//   salesperson read-only; the Operations lead section names the person.
// - Archive is back in the event page's More menu and as an Events
//   table column; Archive and Lost ask first, and Lost needs no reason.
// (search, audit and clear: event-page-batch.spec.ts.)

const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const kitchenLead = seedUsers.find((user) => user.role === "kitchen_lead")!;
const staffer = seedUsers.find((user) => user.role === "staff")!;
const eventRow = async (id = fallGala().id) => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, id))))[0];
// The seeded salesperson, renamed so the pickers can be searched by name.
const nameSalesperson = () => browserDb((db) => db.update(s.users).set({ name: "Jordan Ellis" }).where(eq(s.users.id, salesperson.id)));

test("with a saved Event details layout the page's Edit changes the salesperson, shown in its box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await nameSalesperson();
  await page.goto(`/#/events/${fallGala().id}`);
  const doc = {
    ...rowsDoc([row([6000, 4000], 2000), row([10000], 4000)], [builtin("event-details", 0, 0), builtin("client", 1, 0), builtin("event-notes", 0, 1)]),
    fieldBoxes: { "event-facts": defaultBoxGrid(["date", "guestCount", "assignedSalespersonId", "productionLeadId"]) },
  };
  const saved = await putLayout(page, "events.detail", doc);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.reload();
  const card = page.locator('[data-field-card="event-facts"]').first();
  await expect(card.locator('[data-box-id]')).toHaveCount(4);
  // No card Edit; the salesperson is picked in the line under the name.
  await expect(viewBlock(page, "events.detail", "event-details").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await editEvent(page);
  // The Salespeople picker.
  await pickSalespeople(eventBasics(page), ["Jordan Ellis"]);
  await saveEvent(page);
  await expect.poll(async () => (await eventRow()).assignedSalespersonId).toBe(salesperson.id);
  await page.reload();
  await expect(card).toContainText("Jordan Ellis");
});

test("Production Lead and Assistants change in Event details and show on the BEO", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const [beo] = await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id }).returning());
  await page.goto(`/#/events/${fallGala().id}`);
  const details = page.locator('[data-block-id="event-details"]').first();
  await expect(details).toContainText("Not named");
  await editEvent(page);
  await choose(details.getByRole("combobox", { name: "Production Lead" }), { label: kitchenLead.name });
  await choose(details.getByRole("combobox", { name: "Assistants" }), [staffer.id]);
  await page.keyboard.press("Escape");
  // 1280×800 with the card in Edit: the new inputs don't crowd.
  await expectNoCrowding(details);
  await saveEvent(page);
  await expect.poll(async () => {
    const saved = await eventRow();
    return [saved.productionLeadId, saved.assistantLeadIds];
  }).toEqual([kitchenLead.id, [staffer.id]]);
  await expect(details).toContainText(kitchenLead.name);
  await expect(details).toContainText(staffer.name);
  // The BEO reads the same data.
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  await expect(page.locator('[data-block-id="beo-facts"]')).toContainText(kitchenLead.name);
});

databaseTest("a Salesperson sees their salesperson read-only in Edit", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: salesperson.id }] });
  await nameSalesperson();
  await mockBrowserAuth(page, { userId: salesperson.id });
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await expect(eventBasics(page).getByRole("spinbutton", { name: "Guests" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Salespeople" })).toHaveCount(0);
  await expect(eventBasics(page)).toContainText("Jordan Ellis");
});

test("the lead page's Salesperson card names the salesperson and assigns with the picker", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz" });
  await seedLeads([maya]);
  await nameSalesperson();
  await page.goto(`/#/leads/${maya.id}`);
  const section = page.locator("section", { has: page.getByRole("heading", { name: "Salesperson", exact: true }) }).first();
  await expect(section.locator(".lead-salesperson")).toContainText("Unassigned");
  await pickSalespeople(section, ["Jordan Ellis"]);
  await expect(section.locator(".lead-salesperson")).toContainText("Jordan Ellis");
  await expect(section).not.toContainText(salesperson.id);
  await expect(section.getByText("Assign to (user ID)")).toHaveCount(0);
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

test("Lost from the lead page asks first; no reason is needed, and a typed one is kept", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const maya = lead({ name: "Maya Ortiz", status: "pitching" });
  const noah = lead({ name: "Noah Kim", status: "pitching" });
  await seedLeads([maya, noah]);
  const leadRow = async (id: string) => (await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, id))))[0];
  // Cancel keeps the status; an empty reason saves Lost.
  await page.goto(`/#/leads/${maya.id}`);
  const status = page.locator("#main-content").getByRole("combobox", { name: "Lead status" });
  await choose(status, { label: "Lost" });
  const ask = page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" });
  await expect(ask.getByRole("textbox", { name: "Reason (optional)" })).toBeVisible();
  await expectNoCrowding(ask);
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  expect((await leadRow(maya.id)).status).toBe("pitching");
  await choose(status, { label: "Lost" });
  await ask.getByRole("button", { name: "Mark lost", exact: true }).click();
  await expect(status).toHaveAttribute("data-value", "lost");
  await expect.poll(async () => (await leadRow(maya.id)).status).toBe("lost");
  // A typed reason is kept.
  await page.goto(`/#/leads/${noah.id}`);
  await choose(page.locator("#main-content").getByRole("combobox", { name: "Lead status" }), { label: "Lost" });
  const second = page.getByRole("alertdialog", { name: "Mark Noah Kim as Lost?" });
  await second.getByRole("textbox", { name: "Reason (optional)" }).fill("Chose a smaller venue");
  await second.getByRole("button", { name: "Mark lost", exact: true }).click();
  await expect.poll(async () => {
    const saved = await leadRow(noah.id);
    return [saved.status, saved.lostReason];
  }).toEqual(["lost", "Chose a smaller venue"]);
});

test("Lost from the lead inbox and a client's Events table asks first, with no reason", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz" });
  await seedLeads([maya]);
  await page.goto("/#/leads");
  await choose(page.getByRole("combobox", { name: "Status for Maya Ortiz" }), { label: "Lost" });
  await page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" }).getByRole("button", { name: "Mark lost", exact: true }).click();
  await expect.poll(async () => (await eventRow(maya.id)).status).toBe("lost");

  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pitching" }] });
  await page.goto(`/#/clients/${juniper().id}`);
  await choose(page.getByRole("combobox", { name: "Status for Fall gala" }), { label: "Lost" });
  const ask = page.getByRole("alertdialog", { name: "Mark Fall gala as Lost?" });
  await ask.getByRole("textbox", { name: "Reason (optional)" }).fill("Budget cut");
  await ask.getByRole("button", { name: "Mark lost", exact: true }).click();
  await expect.poll(async () => {
    const saved = await eventRow();
    return [saved.status, saved.lostReason];
  }).toEqual(["lost", "Budget cut"]);
});

// The Event details card's Edit with the page editor open at 1280×800.
test("Event details' Edit inputs don't crowd with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await startEditing(page);
  const details = page.locator('[data-block-id="event-details"]').first();
  await select(page, details, "Event details");
  await expect(details).toContainText("Production Lead");
  await expect(details).toContainText("Assistants");
  await expectNoCrowding(details);
});

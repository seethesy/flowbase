import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose, optionTexts } from "../dropdown";
import { answerDialog } from "../dialog";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editEvent, eventBasics, eventHeader, glanceTile, saveEvent } from "../event-page";
import { openEventWithRecordCard } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";

// Internal events: training, staff meals and pickups. An event is internal
// when its Event type is the built-in Internal. No client, proposal or
// invoice; the same four statuses as any event; an Internal tag on the page, the
// calendar and the Events table; off Leads, Pipeline and Sales. Invented data only.
const training = () => ({
  ...fallGala(),
  id: "e0000000-0000-4000-8000-000000000775",
  title: "Server training",
  date: "2026-09-17",
  startTime: "10:00",
  client: null,
  pocContactId: null,
  internal: true,
});
const gala = () => ({ ...fallGala(), date: "2026-09-17", startTime: "17:00", endTime: "22:00" });
const eventRow = async (id: string) => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, id))))[0];

test("New event: choosing Internal as the event type shows Internal as the client and makes an internal event at Confirmed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New Event" }).click();
  const form = page.getByRole("dialog", { name: "New Event" });
  // No Internal event switch, and the client picker has no Internal choice.
  await expect(form.getByRole("switch", { name: "Internal Event" })).toHaveCount(0);
  await expect(form.getByRole("switch", { name: "Show on Marketing › Events" })).toBeVisible();
  const client = form.getByRole("combobox", { name: "Client" });
  expect((await optionTexts(client)).some((text) => /Internal/.test(text))).toBe(false);
  // Internal is last in Event type, after the list's own values.
  const type = form.getByRole("combobox", { name: "Event Type" });
  const types = await optionTexts(type);
  expect(types.at(-1)).toBe("Internal");
  expect(types).toContain("Wedding");
  await choose(type, "Internal");
  // Client reads "Internal" and can't be changed; Create client hides.
  const box = form.getByRole("textbox", { name: "Client" });
  await expect(box).toHaveValue("Internal");
  await expect(box).toHaveAttribute("readonly", "");
  await expect(form.getByRole("button", { name: /New Client/ })).toHaveCount(0);
  await expect(form.getByText(/Status starts at Confirmed/)).toBeVisible();
  // At 1280×800 with Internal chosen, the labels and the Client box don't crowd.
  for (const label of await form.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expectNoCrowding(form.locator(".new-event__client"));

  await form.getByRole("textbox", { name: "Title" }).fill("Staff holiday meal");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await form.getByRole("combobox", { name: "Start Time hour" }).click();
  await page.keyboard.type("1");
  await page.keyboard.press("Tab");
  await page.keyboard.type("00");
  await page.keyboard.press("Tab");
  await page.keyboard.press("p");
  await form.getByRole("button", { name: "Create Event" }).click();

  await expect(page.getByRole("heading", { name: "Staff holiday meal", level: 1 })).toBeVisible();
  const [row] = await browserDb((db) => db.select().from(s.events).where(eq(s.events.title, "Staff holiday meal")));
  expect(row).toMatchObject({ internal: true, eventType: "Internal", status: "preparation", clientId: null });
});

test("New event: another type after Internal makes Client a picker again, empty", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New Event" }).click();
  const form = page.getByRole("dialog", { name: "New Event" });
  await choose(form.getByRole("combobox", { name: "Client" }), { label: "Juniper & Co." });
  await expect(form.locator(".picked-bubble")).toContainText("Juniper & Co.");
  const type = form.getByRole("combobox", { name: "Event Type" });
  await choose(type, "Internal");
  await expect(form.getByRole("textbox", { name: "Client" })).toHaveValue("Internal");
  await choose(type, "Wedding");
  await expect(form.getByRole("combobox", { name: "Client" })).toBeVisible();
  await expect(form.locator(".picked-bubble")).toHaveCount(0);
});

test("an internal event's page: Internal event name, the tag, the four statuses, no client cards and only the BEO in its BEO page's Documents", async ({ page }) => {
  await seedRecords({ events: [training()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${training().id}`);
  await expect(page.getByRole("heading", { name: "Server training", level: 1 })).toBeVisible();
  await expect(page.locator(".eyebrow").first()).toHaveText("Internal Event");
  const meta = page.locator(".record-heading-meta");
  await expect(meta.getByText("Internal", { exact: true })).toBeVisible();
  const status = meta.getByRole("combobox", { name: "Event Status" });
  await expect(status).toContainText("Confirmed");
  expect(await optionTexts(status)).toEqual(["Pending", "Confirmed", "Finished", "Canceled"]);
  // No client and nothing about payments for an internal event.
  await expect(page.getByText("Juniper & Co.")).toHaveCount(0);
  await expect(page.locator('[data-block-id="financials"]')).toHaveCount(0);

  const beo = await browserDb(async (db) => (await db.insert(s.beos).values({ eventId: training().id }).returning())[0]);
  await page.goto(`/#/events/${training().id}/beo/${beo.id}`);
  await page.getByRole("combobox", { name: "Documents", exact: true }).click();
  await expect(page.getByRole("option", { name: /^BEO/ })).toBeVisible();
  for (const name of [/^Active Proposal/, /^Contract/, /^Payment/, /^Invoice/])
    await expect(page.getByRole("option", { name })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto(`/#/events/${training().id}`);

  // Canceled asks about the event only: it has no lead, so no reason either.
  await choose(status, "Canceled");
  const ask = page.getByRole("alertdialog", { name: "Cancel this event?" });
  await expect(ask).not.toContainText("lead");
  await expect(ask.getByRole("textbox")).toHaveCount(0);
  await answerDialog(page, "Mark Canceled");
  await expect(status).toContainText("Canceled");
  expect((await eventRow(training().id)).status).toBe("canceled");

  await startEditing(page);
  await expectNoCrowding(meta);
  await cancelEditing(page);
});

test("Edit: Event type Internal on a client event with a proposal asks, names it, then archives it and clears the client", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await browserDb((db) => db.insert(s.proposals).values({ leadId: leadIdOf(gala().id), clientId: juniper().id, title: "Gala proposal" }));
  const kind = await openEventWithRecordCard(page, gala().id, "Kind of event", ["eventType"]);
  await editEvent(page);
  // No Internal event switch in Edit; Event type is the one way.
  await expect(eventHeader(page).getByRole("switch", { name: "Internal Event" })).toHaveCount(0);
  const client = eventBasics(page).getByRole("combobox", { name: "Client" });
  expect((await optionTexts(client)).some((text) => /Internal/.test(text))).toBe(false);
  const type = kind.getByRole("combobox", { name: "Event Type" });
  // Cancel leaves the type as it was.
  await choose(type, "Internal");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Make this an internal event?");
  await expect(confirm).toContainText("1 proposal will be archived.");
  await answerDialog(page, "Cancel");
  await expect(type).toContainText("Gala");
  await expect(client).toContainText("Juniper & Co.");
  await choose(type, "Internal");
  await answerDialog(page, "Archive and Make Internal");
  // An internal event has no client and no point of contact to pick.
  await expect(client).toHaveCount(0);
  await expect(eventBasics(page).getByRole("combobox", { name: "Point of Contact" })).toHaveCount(0);
  // At 1280×800 in Edit, the changed fields don't crowd.
  await expectNoCrowding(eventBasics(page));
  await expectNoCrowding(kind);
  await saveEvent(page);
  await expect(page.locator(".eyebrow").first()).toHaveText("Internal Event");
  await expect(page.locator(".record-heading-meta").getByText("Internal", { exact: true })).toBeVisible();
  // Its lead is archived with the proposal, so At a glance names neither.
  for (const field of ["lead", "proposal"]) await expect(glanceTile(page, field).locator(".record-bubble")).toHaveCount(0);
  expect(await eventRow(gala().id)).toMatchObject({ internal: true, eventType: "Internal", clientId: null, status: "preparation" });
  const [proposal] = await browserDb((db) => db.select().from(s.proposals).where(eq(s.proposals.leadId, leadIdOf(gala().id))));
  expect(proposal.archivedAt).not.toBeNull();
});

test("Edit: another Event type on an internal event asks to make it a client event, then a client can be picked", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [training()] });
  const kind = await openEventWithRecordCard(page, training().id, "Kind of event", ["eventType"]);
  await editEvent(page);
  const type = kind.getByRole("combobox", { name: "Event Type" });
  await choose(type, "Wedding");
  await expect(page.getByRole("alertdialog")).toContainText("Make this a client event?");
  // Keeping it internal changes nothing.
  await answerDialog(page, "Keep It Internal");
  await expect(type).toHaveText("Internal");
  const client = eventBasics(page).getByRole("combobox", { name: "Client" });
  await expect(client).toHaveCount(0);
  await choose(type, "Wedding");
  await answerDialog(page, "Make It a Client Event");
  await choose(client, { label: "Juniper & Co." });
  await expect(client).toContainText("Juniper & Co.");
  await saveEvent(page);
  await expect.poll(async () => (await eventRow(training().id)).internal).toBe(false);
  expect(await eventRow(training().id)).toMatchObject({ eventType: "Wedding", clientId: juniper().id });
});

test("the calendar and its table always show internal events, tagged, whatever an older link says", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala(), training()] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const day = page.locator('.fc-daygrid-day[data-date="2026-09-17"]');
  await expect(day.locator(".calendar-event", { hasText: "Server training" })).toContainText("Internal");
  const table = page.locator(".calendar-events-table");
  const row = table.getByRole("row", { name: /Server training/ });
  await expect(row).toContainText("Internal");
  await expect(row).toContainText("Confirmed");

  // A link from when the bar had Staff, Venue and Internal events filters.
  await page.goto(`/#/events/overview?date=2026-09-17&status=confirmed,pending&staff=me&venue=${juniper().id}&internal=hidden`);
  await expect(day).toContainText("Server training");
  await expect(day).toContainText("Fall gala");
  await expect(table.getByRole("row", { name: /Server training/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Fall gala/ })).toBeVisible();
});

test("an internal event stays off Leads and Pipeline", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...gala(), status: "negotiation" }, training()] });
  await page.goto("/#/sales/pipeline");
  await expect(page.getByRole("row").filter({ hasText: "Fall gala" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Server training" })).toHaveCount(0);
  await page.goto("/#/leads");
  await expect(page.getByRole("row").filter({ hasText: "Server training" })).toHaveCount(0);
});

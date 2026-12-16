import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { select, startEditing } from "../live-edit";
import { editEvent, eventBasics, eventHeader, saveEvent } from "../event-page";
import { chosenSalespeople, pickSalespeople } from "../salespeople-picker";

// The event form's salespeople and client choices on the real Worker and database:
// - the Salespeople picker (several people, the first marked Lead)
//   in the event page's Edit and New lead; tables and the Owner filter show
//   and match every salesperson; Kitchen Staff and Staff are never offered.
// - the client picker's "Internal (no client)" turns the Internal
//   switch on; the switch shows "Internal" in the client box; a real client
//   turns Internal off (asking first on an existing event); Internal on an
//   event with a proposal shows the archive confirmation at Save.

const [jamie, jenna] = seedUsers.filter((user) => user.role === "salesperson");
const kitchen = seedUsers.find((user) => user.role === "kitchen_staff")!;
const staffer = seedUsers.find((user) => user.role === "staff")!;
const nameSalespeople = () => browserDb(async (db) => {
  await db.update(s.users).set({ name: "Jamie Lee" }).where(eq(s.users.id, jamie.id));
  await db.update(s.users).set({ name: "Jenna Cho" }).where(eq(s.users.id, jenna.id));
});
const eventRow = async (id: string) => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, id))))[0];
const salespeopleOf = async (id: string) =>
  (await browserDb((db) => db.select().from(s.eventSalespeople).where(eq(s.eventSalespeople.eventId, id)).orderBy(s.eventSalespeople.position)))
    .map((row) => row.userId);
const training = () => ({
  ...fallGala(), id: "e0000000-0000-4000-8000-000000000795", title: "Server training", date: "2026-12-12", startTime: "09:00",
  client: null, pocContactId: null, internal: true, status: "closed" as const,
});

test("Edit picks Jamie and Jenna; both show as bubbles and Jamie is the Lead", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await nameSalespeople();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const basics = eventBasics(page);
  await pickSalespeople(basics, ["Jamie Lee", "Jenna Cho"]);
  expect(await chosenSalespeople(basics)).toEqual(["Jamie Lee", "Jenna Cho"]);
  await expect(basics.locator(".salespeople-bubble.is-lead")).toContainText("Jamie Lee");
  await expect(basics.locator(".salespeople-bubble.is-lead .salespeople-bubble__lead")).toHaveText("Lead");
  // The picker open at 1280×800 doesn't crowd the header.
  await expectNoCrowding(basics);
  await saveEvent(page);
  await expect.poll(() => salespeopleOf(fallGala().id)).toEqual([jamie.id, jenna.id]);
  expect((await eventRow(fallGala().id)).assignedSalespersonId).toBe(jamie.id);
  // Both as person bubbles in the line under the name.
  const bubbles = basics.locator('.record-bubble[data-record-kind="person"]');
  await expect(bubbles).toHaveCount(2);
  await expect(bubbles.nth(0)).toHaveAttribute("href", new RegExp(`/staff/${jamie.id}$`));
  await expect(bubbles.nth(1)).toHaveAttribute("href", new RegExp(`/staff/${jenna.id}$`));
  // Making Jenna the lead reorders the list.
  await editEvent(page);
  await basics.getByRole("button", { name: "Make Jenna Cho lead" }).click();
  expect(await chosenSalespeople(basics)).toEqual(["Jenna Cho", "Jamie Lee"]);
  await saveEvent(page);
  await expect.poll(() => salespeopleOf(fallGala().id)).toEqual([jenna.id, jamie.id]);
  // The event-details card in live edit at 1280×800.
  await startEditing(page);
  await select(page, page.locator('[data-block-id="event-details"]').first(), "Event details");
  await expectNoCrowding(page.locator('[data-block-id="event-details"]').first());
});

test("the Leads table shows both salespeople and Owner = Jenna lists the shared lead", async ({ page }) => {
  const shared = lead({ name: "Maya Ortiz", assignedSalespersonId: jamie.id });
  const own = lead({ name: "Noah Kim", assignedSalespersonId: jamie.id });
  await seedLeads([shared, own]);
  await nameSalespeople();
  await browserDb((db) => db.insert(s.eventSalespeople).values({ eventId: shared.id, userId: jenna.id, position: 1 }));
  await page.goto("/#/leads");
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Maya Ortiz", exact: true }) });
  await expect(row.getByRole("link", { name: "Jamie Lee" })).toBeVisible();
  await expect(row.getByRole("link", { name: "Jenna Cho" })).toBeVisible();
  // The Owner filter matches any salesperson.
  await page.goto(`/#/leads?owners=${jenna.id}`);
  await expect(page.getByRole("link", { name: "Maya Ortiz", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Noah Kim", exact: true })).toHaveCount(0);
  await page.goto(`/#/leads?owners=${jamie.id}`);
  await expect(page.getByRole("link", { name: "Maya Ortiz", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Noah Kim", exact: true })).toBeVisible();
});

test("New lead saves two salespeople; the picker offers no Kitchen Staff or Staff", async ({ page }) => {
  await nameSalespeople();
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead" }).click();
  const form = page.getByRole("dialog", { name: "New lead" });
  await form.getByLabel("Name", { exact: true }).fill("Priya Shah");
  // The list has salespeople, never Kitchen Staff or Staff.
  const search = form.getByRole("combobox", { name: "Salespeople" });
  await search.click();
  const list = page.locator(".salespeople-popover").getByRole("listbox");
  await expect(list.getByRole("option", { name: /Jamie Lee/ })).toBeVisible();
  await expect(list.getByRole("option", { name: new RegExp(kitchen.name.replace(/[()]/g, "\\$&")) })).toHaveCount(0);
  await expect(list.getByRole("option", { name: new RegExp(staffer.name.replace(/[()]/g, "\\$&")) })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pickSalespeople(form, ["Jenna Cho", "Jamie Lee"]);
  await form.getByRole("button", { name: "Create lead" }).click();
  await expect(form).toHaveCount(0);
  const [row] = await browserDb((db) => db.select().from(s.events).where(eq(s.events.title, "Priya Shah")));
  expect(row.assignedSalespersonId).toBe(jenna.id);
  expect(await salespeopleOf(row.id)).toEqual([jenna.id, jamie.id]);
});

test("New event's client picker offers Internal (no client) first; the switch shows Internal in the box", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  const internal = form.getByRole("switch", { name: "Internal event" });
  const client = form.getByRole("combobox", { name: "Client" });
  await client.click();
  const options = page.getByRole("listbox").last().getByRole("option");
  await expect(options.first()).toContainText("Internal (no client)");
  await expect(options.first()).toContainText("Training, staff meals, marketing events");
  await options.first().click();
  // The switch turns on and the box reads Internal.
  await expect(internal).toBeChecked();
  await expect(client).toHaveText("Internal");
  // The other way round: the switch alone also shows Internal; off clears it.
  await internal.uncheck();
  await expect(client).not.toHaveText("Internal");
  await internal.check();
  await expect(client).toHaveText("Internal");
  // A real client turns Internal off on a new event without asking.
  await client.click();
  await page.getByRole("listbox").last().getByRole("option", { name: /Juniper/ }).click();
  await expect(internal).not.toBeChecked();
  // The chosen client shows as its bubble; × clears it and brings the box back.
  await expect(form.locator(".picked-bubble")).toContainText("Juniper & Co.");
  await form.getByRole("button", { name: "Remove Juniper & Co." }).click();
  // Back to Internal, and create: an internal event with no client.
  await client.click();
  await page.getByRole("listbox").last().getByRole("option", { name: /Internal \(no client\)/ }).click();
  await form.getByRole("textbox", { name: "Title" }).fill("Staff holiday meal");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await form.getByRole("combobox", { name: "Start time hour" }).click();
  await page.keyboard.type("1");
  await page.keyboard.press("Tab");
  await page.keyboard.type("00");
  await page.keyboard.press("Tab");
  await page.keyboard.press("p");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByRole("heading", { name: "Staff holiday meal", level: 1 })).toBeVisible();
  const [row] = await browserDb((db) => db.select().from(s.events).where(eq(s.events.title, "Staff holiday meal")));
  expect(row).toMatchObject({ internal: true, status: "closed", clientId: null });
});

test("picking a client for an internal event asks first, then turns Internal off", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [training()] });
  await page.goto(`/#/events/${training().id}`);
  const details = page.locator('[data-block-id="event-details"]').first();
  await expect(details).toContainText("Internal");
  await editEvent(page);
  const internal = eventHeader(page).getByRole("switch", { name: "Internal event" });
  await expect(internal).toBeChecked();
  const client = details.getByRole("combobox", { name: "Client" });
  await expect(client).toHaveText("Internal");
  await client.click();
  await page.getByRole("listbox").last().getByRole("option", { name: /Juniper/ }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Make this a client event?");
  // Keeping it internal changes nothing.
  await answerDialog(page, "Keep it internal");
  await expect(internal).toBeChecked();
  await expect(client).toHaveText("Internal");
  await client.click();
  await page.getByRole("listbox").last().getByRole("option", { name: /Juniper/ }).click();
  await answerDialog(page, "Make it a client event");
  await expect(internal).not.toBeChecked();
  await expect(client).toContainText("Juniper & Co.");
  // The picker open at 1280×800 doesn't crowd the card.
  await expectNoCrowding(details);
  await saveEvent(page);
  await expect.poll(async () => (await eventRow(training().id)).internal).toBe(false);
  expect((await eventRow(training().id)).clientId).toBe(juniper().id);
});

test("Internal (no client) on an event with a proposal shows the archive confirmation at Save", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.proposals).values({ eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal" }));
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const details = page.locator('[data-block-id="event-details"]').first();
  const client = details.getByRole("combobox", { name: "Client" });
  await client.click();
  await page.getByRole("listbox").last().getByRole("option", { name: /Internal \(no client\)/ }).click();
  await expect(eventHeader(page).getByRole("switch", { name: "Internal event" })).toBeChecked();
  await expect(client).toHaveText("Internal");
  await eventHeader(page).getByRole("button", { name: "Save changes", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Make this an internal event?");
  await expect(confirm).toContainText("1 proposal will be archived.");
  await answerDialog(page, "Archive and make internal");
  await expect(page.locator(".eyebrow").first()).toHaveText("Internal event");
  expect(await eventRow(fallGala().id)).toMatchObject({ internal: true, clientId: null });
});

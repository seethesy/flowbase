import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";
import { setTime, timeGroup } from "../time-input";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { answerDialog } from "../dialog";
import { newNote, notesCard, noteText, typeNote } from "../notes-card";
import { cancelEvent, editEvent, eventBasics, eventHeader, glanceTile, saveEvent } from "../event-page";
import { eventWithRecordCard, putLayout } from "../settings/page-grid-helpers";
import { expectFullWidthBoxes } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The event page has one Edit, left of Operations, instead of an Edit on each
// card. It edits the name, At a glance's Client, Date and Venue, and the This
// record cards an Admin added; Save Changes saves them together. The other cards
// save by themselves.
// Invented data only.
const venueId = "a6940000-0000-4000-8000-000000000001";
const eventRow = async () => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, fallGala().id))))[0];
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) }).first();

// An Admin's card with fields the page has no card for.
const serviceCard = () => eventWithRecordCard("Service", ["serviceType", "foodServiceStyle", "dressCode"]);

async function seed() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.venues).values({ id: venueId, name: "Maple Hall", address: "120 Oak St, Springfield" }));
}

test("no card has its own Edit; the page has one Edit, left of Operations, then More", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(page.locator(".eyebrow").first()).toHaveText("Event");
  const actions = await eventHeader(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  // The record header rule: Edit, Operations and More, nothing else.
  expect(actions).toEqual(["events.detail.edit", "events.detail.operations", "record-header.more"]);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  for (const block of ["at-a-glance", "event-notes", "guest-restrictions", "kitchen-menu", "staff", "pull-list", "financials"])
    await expect(page.locator(`[data-block-id="${block}"]`).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  // Editing: the eyebrow says so, and Cancel and Save Changes take Edit's place.
  await editEvent(page);
  await expect(page.locator(".eyebrow").first()).toHaveText("Event · Editing");
  await expect(eventHeader(page).locator('[data-header-action="events.detail.edit"]').getByRole("button")).toHaveText(["Cancel", "Save Changes"]);
  await cancelEvent(page);
});

test("Edit, change the name, start time, venue and point of contact, Save: all four persist after a reload", async ({ page }) => {
  await seed();
  const contactId = "a6940000-0000-4000-8000-000000000002";
  await browserDb((db) => db.insert(s.clientContacts).values({ id: contactId, clientId: juniper().id, name: "Ruth Alder", role: "billing", email: "ruth@juniper.example", sortOrder: 1 }));
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await page.getByRole("textbox", { name: "Event name" }).fill("Garden Club Luncheon");
  const basics = eventBasics(page);
  await setTime(basics, "Start time", "11:30");
  await choose(basics.getByRole("combobox", { name: "Venue" }), { label: "Maple Hall" });
  await choose(basics.getByRole("combobox", { name: "Point of contact" }), contactId);
  await saveEvent(page);
  await expect.poll(async () => {
    const saved = await eventRow();
    return [saved.title, saved.venueId, saved.pocContactId];
  }).toEqual(["Garden Club Luncheon", venueId, contactId]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Garden Club Luncheon", level: 1 })).toBeVisible();
  await expect(glanceTile(page, "date")).toContainText("11:30 AM");
  await expect(glanceTile(page, "venue")).toContainText("Maple Hall");
  await expect(glanceTile(page, "client")).toContainText("ruth@juniper.example");
});

test("an empty Notes card shows the No company notes yet empty look; an empty field of a This record card shows a dash", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const empty = card(page, "Notes").locator(".empty-state");
  await expect(empty).toContainText("No company notes yet");
  await expect(empty.locator(".empty-state__icon")).toBeVisible();
  // The fixture has no service type or dress code.
  expect((await putLayout(page, "events.detail", serviceCard())).status).toBe(200);
  await page.reload();
  const service = card(page, "Service");
  await expect(service.locator(".layout-box--field strong")).toHaveText(["—", "—", "—"]);
});

test("a This record card's boxes are edited with the page and saved in the same Save", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await putLayout(page, "events.detail", serviceCard())).status).toBe(200);
  await page.reload();
  const service = card(page, "Service");
  await expect(service).toBeVisible();
  await editEvent(page);
  await page.getByRole("textbox", { name: "Event name" }).fill("Garden Club Luncheon");
  await choose(service.getByRole("combobox", { name: "Food service style" }), { label: "Plated" });
  await service.getByRole("combobox", { name: "Dress code" }).fill("Garden party");
  await saveEvent(page);
  await expect.poll(async () => {
    const saved = await eventRow();
    return [saved.title, saved.foodServiceStyle, saved.dressCode];
  }).toEqual(["Garden Club Luncheon", "Plated", "Garden party"]);
  await expect(service).toContainText("Plated");
  await expect(service).toContainText("Garden party");
});

test("Cancel after edits restores the page with nothing saved", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const before = await eventRow();
  await editEvent(page);
  await page.getByRole("textbox", { name: "Event name" }).fill("Something else");
  await eventBasics(page).getByRole("combobox", { name: "Address" }).fill("Nowhere in particular");
  await cancelEvent(page);
  await answerDialog(page, "Discard");
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(page.getByText("Nowhere in particular")).toHaveCount(0);
  expect((await eventRow()).updatedAt).toEqual(before.updatedAt);
});

// Agents workflow §4.3: 1280×800 with the page editor open, in view and after Edit.
test("the header doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await editEvent(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(eventBasics(page));
  await startEditing(page);
  await expect(eventBasics(page).getByLabel("Date", { exact: true })).toBeVisible();
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(eventBasics(page));
  await cancelEditing(page);
});

// In Edit, Cancel and Save Changes stay on the name's row, top right, and the
// boxes are under the labels of the fields they change; a time is one compact
// group with its own ×.
test("in Edit the name, Client, Date and Venue are boxes, Lead, Proposal and BEO stay, and a time is one compact group", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const header = eventHeader(page);
  const form = eventBasics(page);
  const boxes = (field: string) => glanceTile(page, field).locator(".edit-box__label");
  await expect(boxes("client")).toHaveText(["Client Record or Name", "Point of Contact", "Phone", "Email"]);
  await expect(boxes("date")).toHaveText(["Date", "Start", "End"]);
  await expect(boxes("venue")).toHaveText(["Venue Record or Name", "Address"]);
  for (const field of ["lead", "proposal", "beo"]) await expect(boxes(field)).toHaveCount(0);
  await expect(glanceTile(page, "lead").getByRole("link", { name: "Fall gala" })).toBeVisible();
  await expect(glanceTile(page, "lead")).toContainText("Opens the lead");
  await expect(glanceTile(page, "proposal")).toContainText("Set on the lead");
  await expect(page.locator("#main-content").getByRole("switch")).toHaveCount(0);
  const formBox = (await form.boundingBox())!;
  const name = (await header.getByRole("textbox", { name: "Event name" }).boundingBox())!;
  for (const label of ["Cancel", "Save Changes"]) {
    const button = (await header.getByRole("button", { name: label, exact: true }).boundingBox())!;
    // On the name's row, right of it, above the boxes.
    expect(button.x, label).toBeGreaterThan(name.x + name.width);
    expect(button.y + button.height, label).toBeLessThanOrEqual(formBox.y + 1);
  }
  // No box is narrower than its label or its value.
  const widths = await form.locator(".edit-box").evaluateAll((nodes) => nodes.map((node) => ({
    label: node.firstElementChild!.textContent, width: node.getBoundingClientRect().width,
    needs: Math.max(...[...node.children].map((child) => (child as HTMLElement).scrollWidth)),
  })));
  for (const box of widths) expect(box.width + 1, `${box.label} is wide enough`).toBeGreaterThanOrEqual(box.needs);
  // Start time is one group of at most 260px: hour, minute, AM, PM and its ×.
  const start = timeGroup(form, "Start time");
  const startBox = (await start.boundingBox())!;
  expect(startBox.width).toBeLessThanOrEqual(260);
  for (const part of [
    start.getByRole("combobox", { name: "Start time hour", exact: true }),
    start.getByRole("combobox", { name: "Start time minute", exact: true }),
    start.getByRole("button", { name: "AM", exact: true }),
    start.getByRole("button", { name: "PM", exact: true }),
    start.getByRole("button", { name: "Clear Start time", exact: true }),
  ]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(startBox.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(startBox.x + startBox.width + 1);
  }
  // The × clears its time: End set, then cleared.
  await setTime(form, "End time", "23:00");
  await timeGroup(form, "End time").getByRole("button", { name: "Clear End time", exact: true }).click();
  await expect(timeGroup(form, "End time").getByRole("combobox", { name: "End time hour", exact: true })).toHaveValue("");
  await expect(timeGroup(form, "End time").getByRole("button", { name: "Clear End time", exact: true })).toHaveCount(0);
  await cancelEvent(page);
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("the line under the header names the cards that save on their own, and a note added in Edit keeps what is typed", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await expect(page.locator(".page-edit-note")).toHaveText(
    /^Editing\. Every boxed field can be changed, and nothing is saved until Save Changes\. Notes, Guest restrictions, Menu, Staffing, Pull List and Financials save on their own, as always\.$/);
  await eventBasics(page).getByRole("combobox", { name: "Address" }).fill("7 Synthetic Lane");
  await newNote(page, notesCard(page), "Load-in");
  await typeNote(page, notesCard(page), "Load-in", "Ramp at the back");
  await expect(eventBasics(page).getByRole("combobox", { name: "Address" })).toHaveValue("7 Synthetic Lane");
  await saveEvent(page);
  await expect(glanceTile(page, "venue")).toContainText("7 Synthetic Lane");
  await page.reload();
  await expect(noteText(notesCard(page), "Load-in")).toHaveText("Ramp at the back");
});

test("a phone typed with a client record is saved on the client's own page", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await expect(glanceTile(page, "client")).toContainText("Saved to the client's record");
  await eventBasics(page).getByRole("textbox", { name: "Phone" }).fill("2025550199");
  await saveEvent(page);
  await expect(glanceTile(page, "client")).toContainText("(202) 555-0199");
  await page.goto(`/#/clients/${juniper().id}`);
  await expect(page.locator("#main-content")).toContainText("(202) 555-0199");
});

databaseTest("someone who may not change clients sees the phone and email as values", async ({ page }) => {
  await seed();
  await browserDb((db) => db.insert(s.rolePermissions).values({ role: "sales_manager", area: "clients", level: "read" })
    .onConflictDoUpdate({ target: [s.rolePermissions.role, s.rolePermissions.area], set: { level: "read" } }));
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const client = glanceTile(page, "client");
  await expect(client).toContainText("(202) 555-0101");
  await expect(client).toContainText("olivia@juniper.example");
  await expect(client.getByRole("textbox")).toHaveCount(0);
  await expect(client.getByRole("combobox", { name: "Client Record or Name" })).toBeVisible();
});

test("leaving the page in Edit asks about what was typed", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await page.getByRole("textbox", { name: "Event name" }).fill("Something else");
  await page.locator("#main-content .back-link").first().click();
  await answerDialog(page, "Keep editing");
  await expect(page.getByRole("textbox", { name: "Event name" })).toHaveValue("Something else");
  await page.locator("#main-content .back-link").first().click();
  await answerDialog(page, "Discard");
  await expect(page).toHaveURL(/#\/events\/overview/);
});

test("on a phone each box is the full width of its field, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await expectFullWidthBoxes(page);
});

// In Edit, "+ New client" beside the client picker is one line
// (the icon and the words share it) and as tall as the picker.
test("in Edit, New client beside the client picker is one line, as tall as the picker, at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const basics = eventBasics(page);
  const button = basics.getByRole("button", { name: "New client", exact: true });
  const picker = basics.getByRole("combobox", { name: "Client Record or Name" });
  const [buttonBox, pickerBox] = [(await button.boundingBox())!, (await picker.boundingBox())!];
  expect(Math.abs(buttonBox.height - pickerBox.height)).toBeLessThanOrEqual(1);
  const middles = await button.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0).map((rect) => rect.top + rect.height / 2);
  });
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(6);
  // On the picker's line, or under it at its left edge; never squeezed into it.
  expect(buttonBox.y >= pickerBox.y + pickerBox.height - 1 ? Math.abs(buttonBox.x - pickerBox.x) <= 1 : buttonBox.x >= pickerBox.x + pickerBox.width + 4).toBe(true);
  await expectNoCrowding(basics);
  await cancelEvent(page);
});

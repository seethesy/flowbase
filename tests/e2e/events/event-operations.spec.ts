import { test, expect, databaseTest, mockBrowserAuth, type Page } from "../auth-fixture";
import { cardsOnPhone } from "../cards";
import { browserDb, insertNote, seedRecords } from "../database";
import { editEvent, eventBasics, glanceTile, operationsHeader, saveEvent } from "../event-page";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, openPanel, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { newNote, notesCard, noteText, space, typeNote } from "../notes-card";
import { expectFullWidthBoxes } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// An event's Operations page: its facts, notes and conversations beside its
// tasks and timeline, and its files across the foot. Invented data only.
test.use({ openCards: false });

const eventPath = `/#/events/${fallGala().id}`;
const path = `${eventPath}/operations`;
const cards = ["at-a-glance", "event-notes", "communication-log", "tasks", "timeline", "files"];
const names = ["Notes", "Communication Log", "Tasks", "Timeline", "Content and Files"];
const grid = (page: Page) => page.locator('#main-content .page-grid[data-page-layout="events.operations"]');
const section = (page: Page, id: string) => page.locator(`[data-hub-section="${id}"]`).first();
const boxOf = async (page: Page, id: string) => (await section(page, id).boundingBox())!;

async function open(page: Page) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(section(page, "files")).toBeVisible();
}
const sectionIds = (page: Page) => page.locator("#main-content [data-hub-section]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-hub-section")));

test("the page has At a glance, Notes and Communication Log beside Tasks and Timeline, and Content and Files under them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  expect(await sectionIds(page)).toEqual(["event_notes", "communication_log", "tasks", "timeline", "files"]);
  // The boxes are read one after another, so a card still filling in between two
  // reads would set them against each other.
  await expect(async () => {
    const [notes, log, tasks, timeline, files] = [await boxOf(page, "event_notes"), await boxOf(page, "communication_log"),
      await boxOf(page, "tasks"), await boxOf(page, "timeline"), await boxOf(page, "files")];
    expect(log.x).toBe(notes.x);
    expect(log.y).toBeGreaterThanOrEqual(notes.y + notes.height);
    expect(tasks.x).toBeGreaterThan(notes.x + notes.width - 1);
    expect(timeline.x).toBe(tasks.x);
    expect(timeline.y).toBeGreaterThanOrEqual(tasks.y + tasks.height);
    expect(files.y).toBeGreaterThanOrEqual(Math.max(log.y + log.height, timeline.y + timeline.height));
    expect(files.width).toBeGreaterThan(notes.width + tasks.width - 1);
  }).toPass({ timeout: 5_000 });
  // The page editor lists the same cards and nothing crowds.
  await startEditing(page);
  await expect(page.locator('[data-grid-key="page:events.operations"][data-block-id]')).toHaveCount(cards.length);
  await expectNoCrowding(operationsHeader(page));
  await expectNoCrowding(page.locator(".at-a-glance"));
});

test("At a glance reads as on the event page", async ({ page }) => {
  await open(page);
  const tiles = page.locator(".at-a-glance .glance-tile");
  await expect(tiles.locator("small")).toHaveText(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]);
  await expect(glanceTile(page, "beo")).toContainText("Create BEO");
  // The client's phone and email come with their own load.
  await expect(glanceTile(page, "client")).toContainText("(202) 555-0101");
  const here = await tiles.allInnerTexts();
  await page.goto(eventPath);
  await expect.poll(() => tiles.allInnerTexts()).toEqual(here);
});

test("a note written here is on the event page, and one written there is here", async ({ page }) => {
  await open(page);
  await newNote(page, notesCard(page), "Load-In");
  await typeNote(page, notesCard(page), "Load-In", "Ramp at the back");
  await page.goto(eventPath);
  await expect(noteText(notesCard(page), "Load-In")).toHaveText("Ramp at the back");
  await browserDb((db) => insertNote(db, { title: "Rain plan", text: "Tent by noon", eventId: fallGala().id }));
  await page.goto(path);
  await page.reload();
  await expect(space(notesCard(page), "Company", 2)).toBeChecked();
  await notesCard(page).getByRole("tablist", { name: "Notes" }).getByRole("tab", { name: "Rain plan" }).click();
  await expect(noteText(notesCard(page), "Rain plan")).toHaveText("Tent by noon");
});

test("Edit changes the date here and on the event page", async ({ page }) => {
  await open(page);
  const header = operationsHeader(page);
  await editEvent(page, header);
  await eventBasics(page).getByLabel("Date", { exact: true }).fill("2026-11-21");
  await saveEvent(page, header);
  await expect(glanceTile(page, "date")).toContainText("Nov 21, 2026");
  await page.goto(eventPath);
  await expect(glanceTile(page, "date")).toContainText("Nov 21, 2026");
});

test("in Edit the page has the event page's boxes and names its own cards that save by themselves", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const header = operationsHeader(page);
  await editEvent(page, header);
  await expect(header.locator("[data-header-action]").getByRole("button")).toHaveText(["Cancel", "Save Changes"]);
  await expect(header.getByRole("link", { name: "Open Event" })).toHaveCount(0);
  const boxes = (field: string) => glanceTile(page, field).locator(".edit-box__label");
  await expect(boxes("client")).toHaveText(["Client Record or Name", "Point of Contact", "Phone", "Email"]);
  await expect(boxes("date")).toHaveText(["Date", "Start", "End"]);
  await expect(boxes("venue")).toHaveText(["Venue Record or Name", "Address"]);
  for (const field of ["lead", "proposal", "beo"]) await expect(boxes(field)).toHaveCount(0);
  await expect(page.locator(".page-edit-note")).toHaveText(
    /^Editing\. Every boxed field can be changed, and nothing is saved until Save Changes\. Notes, the Communication Log, Tasks, Timeline, and Content and Files save on their own, as always\.$/);
  await startEditing(page);
  await expect(eventBasics(page).getByLabel("Date", { exact: true })).toBeVisible();
  await expectNoCrowding(header);
  await expectNoCrowding(eventBasics(page));
  await cancelEditing(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await editEvent(page, header);
  await expectFullWidthBoxes(page);
});

test("a layout saved with cards the page doesn't have opens at the page's default", async ({ page }) => {
  await browserDb((db) => db.insert(s.uiLayout).values({
    pageKey: "events.operations",
    layout: { version: 1, blocks: ["event-notes", "beo", "staffing", "tasks", "equipment-holds", "closeout", "files"].map((id, index) =>
      ({ kind: "builtin", id, x: 0, y: index * 8, w: 12, h: 8 })), tables: {}, fieldBoxes: {} },
  }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  expect(await sectionIds(page)).toEqual(["event_notes", "communication_log", "tasks", "timeline", "files"]);
  expect((await boxOf(page, "tasks")).x).toBeGreaterThan((await boxOf(page, "event_notes")).x);
  // No row of the page is empty.
  expect(await grid(page).locator(":scope > .grid-line").evaluateAll((rows) => rows.filter((row) => !row.querySelector("[data-block-id]")).length)).toBe(0);
});

test("on a phone At a glance comes first, then a carousel for each column and the files, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(async () => {
    expect(await cardsOnPhone(page)).toEqual(["at-a-glance", ["event-notes", "communication-log"], ["tasks", "timeline"], "files"]);
    const tops = [(await page.locator(".at-a-glance").boundingBox())!.y];
    for (const id of ["event_notes", "tasks", "files"]) tops.push((await boxOf(page, id)).y);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
  }).toPass({ timeout: 10_000 });
  // A card out of view is out of the accessibility tree too.
  for (const name of names) await expect(grid(page).getByRole("heading", { name, exact: true, includeHidden: true })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

const stockCards = ["Equipment Holds", "Vendor Rental Requests", "Consumable Needs", "Truck Log", "Closeout and Returns"];

for (const role of ["admin", "sales_manager", "kitchen_lead", "staff"] as const)
  databaseTest(`the page has no stock, truck or closeout card for a ${role.replace("_", " ")}`, async ({ page }) => {
    const person = seedUsers.find((user) => user.role === role)!;
    await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assistantLeadIds: [person.id] }] });
    await mockBrowserAuth(page, { userId: person.id });
    await page.goto(path);
    await expect(section(page, "files")).toBeVisible();
    for (const name of stockCards) await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  });

test("an address or notification for a stock, truck or closeout card opens the page", async ({ page }) => {
  await open(page);
  for (const tab of ["trucks", "closeout", "inventory"]) {
    await page.goto(`${eventPath}?tab=${tab}`);
    await expect(page).toHaveURL(/\/operations/);
    await expect(section(page, "files")).toBeVisible();
  }
  const admin = seedUsers.find((user) => user.role === "admin")!;
  await browserDb((db) => db.insert(s.notifications).values({ userId: admin.id, type: "inventory_conflict", title: "Inventory conflict: Chiavari Chair",
    body: "Fall gala is 20 short.", link: `/events/${fallGala().id}/operations`, sourceKey: "inventory.conflict_detected:sample" }));
  await page.goto("/#/tasks");
  await page.getByRole("button", { name: /^Notifications/ }).first().click();
  await page.getByRole("dialog", { name: "Notifications" }).getByText("Inventory conflict: Chiavari Chair").click();
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/operations`));
  await expect(section(page, "files")).toBeVisible();
});

test("the page editor's Add and Deleted panels don't offer the stock, truck and closeout cards", async ({ page }) => {
  await open(page);
  await startEditing(page);
  for (const name of ["Add", "Deleted"] as const) {
    const panel = await openPanel(page, name);
    for (const card of stockCards) await expect(panel.getByText(card, { exact: true })).toHaveCount(0);
  }
});

test("a production task nobody has is asked about on the Tasks card", async ({ page }) => {
  await open(page);
  await browserDb((db) => db.insert(s.tasks).values({ eventId: fallGala().id,
    title: "Build balloon arch", type: "production", dueAt: new Date("2026-11-12T14:00:00.000Z") }));
  await page.reload();
  await expect(section(page, "tasks").getByRole("alert")).toContainText("Who is building the balloon arch?");
  await expect(section(page, "tasks").getByRole("button", { name: "Build balloon arch", exact: true })).toBeVisible();
});

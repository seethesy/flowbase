import { test, expect, type Page } from "../auth-fixture";
import { browserDb, insertNote, seedRecords } from "../database";
import { editEvent, eventBasics, glanceTile, operationsHeader, saveEvent } from "../event-page";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { newNote, notesCard, noteText, space, typeNote } from "../notes-card";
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
  const [notes, log, tasks, timeline, files] = [await boxOf(page, "event_notes"), await boxOf(page, "communication_log"),
    await boxOf(page, "tasks"), await boxOf(page, "timeline"), await boxOf(page, "files")];
  expect(log.x).toBe(notes.x);
  expect(log.y).toBeGreaterThanOrEqual(notes.y + notes.height);
  expect(tasks.x).toBeGreaterThan(notes.x + notes.width - 1);
  expect(timeline.x).toBe(tasks.x);
  expect(timeline.y).toBeGreaterThanOrEqual(tasks.y + tasks.height);
  expect(files.y).toBeGreaterThanOrEqual(Math.max(log.y + log.height, timeline.y + timeline.height));
  expect(files.width).toBeGreaterThan(notes.width + tasks.width - 1);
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
  const here = await tiles.allInnerTexts();
  await page.goto(eventPath);
  await expect(glanceTile(page, "beo")).toContainText("Create BEO");
  expect(await tiles.allInnerTexts()).toEqual(here);
});

test("a note written here is on the event page, and one written there is here", async ({ page }) => {
  await open(page);
  await newNote(page, notesCard(page), "Load-in");
  await typeNote(page, notesCard(page), "Load-in", "Ramp at the back");
  await page.goto(eventPath);
  await expect(noteText(notesCard(page), "Load-in")).toHaveText("Ramp at the back");
  await browserDb((db) => insertNote(db, { title: "Rain plan", text: "Tent by noon", eventId: fallGala().id }));
  await page.goto(path);
  await expect(space(notesCard(page), "Company", 2)).toBeChecked();
  await notesCard(page).getByRole("tablist", { name: "Notes" }).getByRole("tab", { name: "Rain plan" }).click();
  await expect(noteText(notesCard(page), "Rain plan")).toHaveText("Tent by noon");
});

test("Edit changes the date here and on the event page", async ({ page }) => {
  await open(page);
  const header = operationsHeader(page);
  await editEvent(page, header);
  await eventBasics(page, header).getByLabel("Date", { exact: true }).fill("2026-11-21");
  await saveEvent(page, header);
  await expect(glanceTile(page, "date")).toContainText("Nov 21, 2026");
  await page.goto(eventPath);
  await expect(glanceTile(page, "date")).toContainText("Nov 21, 2026");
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

test("on a phone the cards stack in order with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const tops = [(await page.locator(".at-a-glance").boundingBox())!.y];
  for (const id of ["event_notes", "communication_log", "tasks", "timeline", "files"]) tops.push((await boxOf(page, id)).y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  for (const name of names) await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

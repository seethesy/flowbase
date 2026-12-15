import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";
import { setTime } from "../time-input";
import { expectNoCrowding } from "../no-crowding";
import { select, startEditing } from "../live-edit";
import { answerDialog } from "../dialog";
import { cancelEvent, editEvent, eventBasics, eventHeader, saveEvent } from "../event-page";
import * as s from "../../../worker/db/schema";

// FLOW-694: the event page has one Edit, left of Documents, instead of an Edit
// on each card. It edits the name, the line under it and Event details (and
// Notes); Save changes saves them together. Invented data only.
const venueId = "a6940000-0000-4000-8000-000000000001";
const eventRow = async () => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, fallGala().id))))[0];
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) }).first();

async function seed() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.venues).values({ id: venueId, name: "Maple Hall", address: "120 Oak St, Springfield" }));
}

test("AC1: no card has its own Edit; the page has one Edit, left of Documents, then More", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(page.locator(".eyebrow").first()).toHaveText("Event");
  const actions = await eventHeader(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  // FLOW-825: the record header rule: Edit, Documents and More, nothing else.
  expect(actions).toEqual(["events.detail.edit", "events.docs.menu", "record-header.more"]);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  for (const block of ["event-details", "event-notes", "client", "venue", "staff"])
    await expect(page.locator(`[data-block-id="${block}"]`).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  // Editing: the eyebrow says so, and Cancel and Save changes take Edit's place.
  await editEvent(page);
  await expect(page.locator(".eyebrow").first()).toHaveText("Event · Editing");
  await expect(eventHeader(page).locator('[data-header-action="events.detail.edit"]').getByRole("button")).toHaveText(["Cancel", "Save changes"]);
  await cancelEvent(page);
});

test("AC2: Edit, change the name, start time, venue and food service style, Save: all four persist after a reload", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await page.getByRole("textbox", { name: "Event name" }).fill("Garden Club Luncheon");
  await setTime(eventBasics(page), "Start time", "11:30");
  await choose(eventBasics(page).getByRole("combobox", { name: "Venue" }), { label: "Maple Hall" });
  const details = card(page, "Event details");
  await choose(details.getByRole("combobox", { name: "Food service style" }), { label: "Plated" });
  await saveEvent(page);
  await expect.poll(async () => {
    const saved = await eventRow();
    return [saved.title, saved.venueId, saved.foodServiceStyle];
  }).toEqual(["Garden Club Luncheon", venueId, "Plated"]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Garden Club Luncheon", level: 1 })).toBeVisible();
  await expect(eventBasics(page)).toContainText("11:30 AM");
  await expect(eventBasics(page)).toContainText("Maple Hall");
  await expect(card(page, "Event details")).toContainText("Plated");
});

test("AC4: an empty Notes card shows the dashed No notes yet box; an empty field shows Not set", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const empty = card(page, "Notes").locator(".empty-box");
  await expect(empty).toContainText("No notes yet");
  await expect(empty).toHaveCSS("border-top-style", "dashed");
  // The fixture has no service type, dress code or arrival time.
  const details = card(page, "Event details");
  await expect(details.locator(".not-set").first()).toHaveText("Not set");
  await expect(details).not.toContainText("—");
});

test("AC5: Cancel after edits restores the page with nothing saved", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const before = await eventRow();
  await editEvent(page);
  await page.getByRole("textbox", { name: "Event name" }).fill("Something else");
  await card(page, "Event details").getByRole("combobox", { name: "Dress code" }).fill("Black tie");
  await cancelEvent(page);
  await answerDialog(page, "Discard");
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(page.getByText("Black tie")).toHaveCount(0);
  expect((await eventRow()).updatedAt).toEqual(before.updatedAt);
});

// Agents workflow §4.3: 1280×800 with the page editor open, in view and after Edit.
test("the header and Event details don't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await editEvent(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(card(page, "Event details"));
  await cancelEvent(page);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await select(page, page.locator('[data-block-id="event-details"]').first(), "Event details");
  await expectNoCrowding(page.locator('[data-block-id="event-details"]').first());
});

// FLOW-844 AC4: in Edit, "+ New client" beside the client picker is one line
// (the icon and the words share it) and as tall as the picker.
test("in Edit, New client beside the client picker is one line, as tall as the picker, at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const details = page.locator('[data-block-id="event-details"]').first();
  const button = details.getByRole("button", { name: "New client", exact: true });
  const picker = details.getByRole("combobox", { name: "Client" });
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
  await expectNoCrowding(details);
  await cancelEvent(page);
});

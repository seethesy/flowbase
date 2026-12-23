import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { beos, events, listValues, uiLayout } from "../../../worker/db/schema";
import { emptyLayout, type LayoutDoc } from "../../../shared/layout";
import { openPanel, saveAndExit, selectElement, startEditing } from "../live-edit";

// On the real Worker and database, every part of a built-in
// card is a layout item. What the card does stays in code; its hint, buttons,
// lists and words are moved within the card, restyled, hidden, deleted and
// restored, and the card still does its job in view mode.

const storedOf = async (pageKey: string) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout as LayoutDoc | undefined);
const deleted = { at: "2026-12-04T09:00:00.000Z", by: "Admin", name: "Restore" };
const tools = (page: Page, name: string | RegExp) => page.getByRole("toolbar", { name: typeof name === "string" ? `${name} tools` : name });

test("Event cards' Save moves up, its hint hides, and Save still saves", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/company-settings/events");
  await startEditing(page);
  await selectElement(page, "Save event cards");
  await tools(page, "Save event cards").getByRole("button", { name: "Move Save event cards up", exact: true }).click();
  await selectElement(page, /^Which cards an event page shows/);
  await tools(page, /^Which cards an event page shows.* tools$/).getByRole("button", { name: /^Hide / }).click();
  await saveAndExit(page);

  const row = (await storedOf("settings.events"))?.rows?.["settings.event-cards.title.parts"];
  expect(row?.order?.[0]).toBe("settings.event-cards.save");
  expect(row?.items?.["settings.event-cards.hint"]?.hidden).toBe(true);

  await page.reload();
  const card = page.locator('[data-block-id="event-cards"]').first();
  await expect(card.getByRole("button", { name: "Save event cards" })).toBeVisible();
  await expect(card).not.toContainText("Which cards an event page shows");
  // Moved first in the card, it still submits the card's form.
  await card.getByRole("checkbox").first().click();
  await card.getByRole("button", { name: "Save event cards" }).click();
  await expect(card.getByText("Event cards saved.")).toBeVisible();
});

test("the Lists card's deleted Restore leaves the archived rows and comes back from the Deleted panel", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await browserDb((db) => db.insert(listValues).values({ listKey: "staff_position", label: "Retired position", archivedAt: new Date() }));
  const doc: LayoutDoc = { ...emptyLayout(), rows: { "lists.archived-row": { items: { "settings.list-settings.restore": { deleted } } } } };
  await browserDb((db) => db.insert(uiLayout).values({ pageKey: "settings.lists", layout: doc }));
  await page.goto("/#/company-settings/lists");
  const lists = page.locator('[data-block-id="lists"]').first();
  await lists.locator("summary").click();
  await expect(lists.getByText("Retired position")).toBeVisible();
  await expect(lists.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);

  await startEditing(page);
  const tray = await openPanel(page, "Deleted");
  await tray.getByRole("button", { name: /^Restore / }).first().click();
  await saveAndExit(page);
  await expect((await storedOf("settings.lists"))?.rows?.["lists.archived-row"]?.items?.["settings.list-settings.restore"]?.deleted).toBeUndefined();
  await lists.locator("summary").click();
  await expect(lists.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
});

test("an Event's Upload moves into the Files card, the Notes body is restyled, and both stay after reload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await startEditing(page);
  await selectElement(page, "Upload");
  await tools(page, "Upload").getByRole("button", { name: "Move Upload into the card", exact: true }).click();
  await selectElement(page, "Notes body");
  await tools(page, "Notes body").getByRole("button", { name: "Size L: Notes body", exact: true }).click();
  await saveAndExit(page);

  const saved = await storedOf("events.operations");
  expect(saved?.rows?.["attachments.title.event-files.actions"]?.items?.["attachments.upload"]?.inCard).toBe(true);
  expect(saved?.rows?.["attachments.title.event-files.parts"]?.order?.[0]).toBe("attachments.upload");
  expect(saved?.rows?.["events.event-detail.notes.parts"]?.items?.["events.event-detail.notes-body"]?.style?.font?.size).toBe("large");

  await page.reload();
  const files = page.locator('[data-block-id="files"]').first();
  // In the card's body now, not its heading; it still opens the file picker's input.
  // Unstyled, a part draws no wrapper of its own in view mode.
  await expect(files.getByRole("button", { name: "Add files" })).toBeVisible();
  await expect(files.locator(".section-heading").getByRole("button", { name: "Add files" })).toHaveCount(0);
  await expect(files.getByLabel("Add to Event files")).toHaveCount(1);
  await expect(page.locator('[data-row-item="events.event-detail.notes-body"]')).toHaveCount(1);
});

test("on a Client page the Files hint hides and Upload is deleted, then Restore brings Upload back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedRecords({ clients: [juniper()] });
  const doc: LayoutDoc = { ...emptyLayout(), rows: {
    "attachments.title.client-files.parts": { items: { "attachments.hint": { hidden: true } } },
    "attachments.title.client-files.actions": { items: { "attachments.upload": { deleted: { ...deleted, name: "Upload" } } } },
  } };
  await browserDb((db) => db.insert(uiLayout).values({ pageKey: "clients.detail", layout: doc }));
  await page.goto(`/#/clients/${juniper().id}`);
  const files = page.locator('[data-block-id="files"]').first();
  await expect(files.getByRole("heading", { name: "Client files" })).toBeVisible();
  await expect(files.getByRole("button", { name: "Add files" })).toHaveCount(0);
  await expect(files).not.toContainText("No files yet.");

  await startEditing(page);
  const tray = await openPanel(page, "Deleted");
  await tray.getByRole("button", { name: /^Restore / }).first().click();
  await saveAndExit(page);
  await expect(files.getByRole("button", { name: "Add files" })).toBeVisible();
});

test("no built-in card says its content can't be changed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await startEditing(page);
  await expect(page.getByText("can't be changed here")).toHaveCount(0);
  await expect(page.locator(".layout-fixed-note")).toHaveCount(0);
});

test("Closeout's Close out event, moved above Final notes and enlarged, still closes out the event", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.update(events).set({ status: "preparation" }).where(eq(events.id, fallGala().id)));
  const CLOSE = "event-closeout.event-closeout-section.close-out-event";
  const doc: LayoutDoc = { ...emptyLayout(), rows: { "finish.parts": {
    order: [CLOSE, "event-closeout.event-closeout-section.final-notes"],
    items: { [CLOSE]: { style: { font: { size: "large" } } } },
  } } };
  await browserDb((db) => db.insert(uiLayout).values({ pageKey: "events.closeout", layout: doc }));
  await page.goto(`/#/events/${fallGala().id}/operations`);
  const finish = page.locator('[data-page-layout="events.closeout"] [data-block-id="finish"]').first();
  const close = finish.locator(`[data-row-item="${CLOSE}"]`);
  await expect(close.getByRole("button", { name: "Close out event" })).toBeVisible();
  // First in the card now: before the Final notes field.
  const first = await finish.locator("[data-row-item], .form-field").first().getAttribute("data-row-item");
  expect(first).toBe(CLOSE);
  await page.getByRole("textbox", { name: "Final notes" }).fill("All returned.");
  const posted = page.waitForResponse((response) => response.url().includes("/closeout") && response.request().method() === "POST");
  await close.getByRole("button", { name: "Close out event" }).click();
  expect((await posted).ok()).toBe(true);
});

test("a BEO section heading deleted on the BEO tab is gone there and comes back from the Deleted panel", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const doc: LayoutDoc = { ...emptyLayout(), rows: { "summary.parts": { items: { "event-beo.summary.heading": { deleted: { ...deleted, name: "Event summary heading" } } } } } };
  await browserDb((db) => db.insert(uiLayout).values({ pageKey: "events.beo", layout: doc }));
  // The BEO lives on its own page (the ops page shows a tile).
  const [beo] = await browserDb((db) => db.insert(beos).values({ eventId: fallGala().id }).returning());
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}/edit`);
  const summary = page.locator('[data-page-layout="events.beo"] [data-block-id="summary"]').first();
  await expect(summary.locator('.beo-section[data-section]')).toBeVisible();
  await expect(summary.locator(".beo-section > h3, .beo-section h3")).toHaveCount(0);

  await startEditing(page);
  const tray = await openPanel(page, "Deleted");
  await tray.getByRole("button", { name: /^Restore / }).first().click();
  await saveAndExit(page);
  await expect(summary.locator(".beo-section h3").first()).toBeVisible();
});

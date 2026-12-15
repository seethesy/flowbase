import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { startEditing } from "../live-edit";
import { optionTexts } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";

// The UI audit's event pages batch (FLOW-718 to FLOW-720): the ops page in
// day-of order with the lead folded last once booked, its inventory cards
// ending in rows, "None yet" or an error, and the event page's one title row.
// Invented data only.
test.use({ openCards: false });

// With no saved layout the ops page draws its cards in code order, without
// the grid's block frames: each card is an event-hub-section, named here by
// its block id.
const hubBlockIds: Record<string, string> = { event_notes: "event-notes", communication_log: "communication-log",
  holds: "equipment-holds", rentals: "rental-requests", needs: "consumable-needs" };
const opsBlocks = (page: Page) => page.locator("#main-content .event-hub-section");
const blockIds = (page: Page) => opsBlocks(page).evaluateAll((sections, names) => sections
  .filter((section) => !section.parentElement?.closest(".event-hub-section"))
  .map((section) => {
    const key = section.getAttribute("data-inventory-card") ?? section.getAttribute("data-hub-section") ?? "";
    return names[key] ?? key;
  }), hubBlockIds);
const opsCard = (page: Page, id: string) => {
  const inventory = Object.entries(hubBlockIds).find(([, block]) => block === id)?.[0];
  return page.locator(inventory && ["holds", "rentals", "needs"].includes(inventory)
    ? `[data-inventory-card="${inventory}"]` : `[data-hub-section="${inventory ?? id}"]`).first();
};

test("FLOW-718: a Closed event opens on Notes with the Lead folded last; no Event details or inline BEO", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(opsBlocks(page).first()).toBeVisible();
  // AC1: Notes first, then the day-of cards, the Lead last and folded.
  await expect.poll(() => blockIds(page)).toEqual(expect.arrayContaining(["event-notes", "beo", "tasks", "lead"]));
  const ids = await blockIds(page);
  expect(ids[0]).toBe("event-notes");
  expect(ids.at(-1)).toBe("lead");
  const order = ["event-notes", "beo", "staffing", "tasks", "timeline", "equipment-holds", "rental-requests", "consumable-needs", "trucks", "closeout", "files"]
    .filter((id) => ids.includes(id));
  expect(ids.filter((id) => order.includes(id!))).toEqual(order);
  const leadCard = opsCard(page, "lead");
  await expect(leadCard.getByRole("button", { name: "Unfold Lead", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(leadCard.getByRole("heading", { name: "Lead contact", exact: true })).toHaveCount(0);
  // AC2: no Event details card and no inline BEO; a BEO tile instead.
  expect(ids).not.toContain("event-details");
  await expect(page.locator(".beo-section")).toHaveCount(0);
  await expect(opsCard(page, "beo")).toContainText("BEO");
  // The header: title, status, then Edit (the lead cards), Documents and More
  // › Open event (FLOW-825); no Archive.
  const heading = page.locator(".record-heading");
  await expect(heading.getByRole("combobox", { name: "Event status" })).toBeVisible();
  await expect(heading.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  expect(await optionTexts(heading.getByRole("combobox", { name: "More", exact: true }))).toEqual(["Open event"]);
  await expect(heading.getByRole("button", { name: "Archive", exact: true })).toHaveCount(0);
  // The editor open at 1280×800 crowds nothing.
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="events.operations"]').first());
});

test("FLOW-718 AC3: an Inquiry still opens on its lead cards", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  const seeded = lead({ name: "Maya Ortiz", source: "Bark" });
  await seedLeads([seeded]);
  await page.goto(`/#/events/${seeded.id}/operations`);
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
  // The lead's own cards come first, above the event's cards; no folded Lead card.
  const contact = page.locator("section.panel", { has: page.getByRole("heading", { name: "Lead contact", exact: true }) }).first();
  await expect(contact).toBeVisible();
  await expect(opsBlocks(page).first()).toBeVisible();
  expect((await contact.boundingBox())!.y).toBeLessThan((await opsBlocks(page).first().boundingBox())!.y);
  expect(await blockIds(page)).not.toContain("lead");
});

test("FLOW-719: holds, rentals and consumables say None yet; Tasks is a table with headers", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.tasks).values({ eventId: fallGala().id, title: "Synthetic linens", type: "production",
    dueAt: new Date("2026-11-12T14:00:00.000Z") }));
  await page.goto(`/#/events/${fallGala().id}/operations`);
  // AC1: within 2 seconds, never a spinner.
  for (const id of ["equipment-holds", "rental-requests", "consumable-needs"]) {
    const card = opsCard(page, id);
    await card.scrollIntoViewIfNeeded();
    const fold = card.getByRole("button", { name: /^Unfold / });
    if (await fold.count()) await fold.first().click();
    await expect(card).toContainText("None yet", { timeout: 2000 });
  }
  // AC3: the shared task table's headers.
  const tasks = page.getByRole("region", { name: "Event tasks" });
  await expect(tasks.locator("thead th")).toContainText(["Task", "Due", "Status", "Assignee"]);
  await expect(tasks.getByRole("row", { name: /Synthetic linens/ })).toBeVisible();
});

test("FLOW-719 AC2: a failed inventory request shows its error", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.route(/\/api\/events\/[^/]+\/reservations$/, (route) =>
    route.fulfill({ status: 500, json: { error: { message: "Synthetic outage", requestId: "req-719" } } }));
  await page.goto(`/#/events/${fallGala().id}/operations`);
  const holds = opsCard(page, "equipment-holds");
  await holds.scrollIntoViewIfNeeded();
  const fold = holds.getByRole("button", { name: /^Unfold / });
  if (await fold.count()) await fold.first().click();
  await expect(holds.getByRole("alert")).toBeVisible();
  await expect(holds).not.toContainText("None yet");
});

test("FLOW-720: the event page's title row holds the actions, the client shows at most twice, and the back row is All events only", async ({ page, isMobile }) => {
  test.skip(isMobile, "The title row is the desktop layout.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = page.locator('[data-page-header="events.detail"]');
  const title = header.getByRole("heading", { name: "Fall gala", level: 1 });
  await expect(title).toBeVisible();
  // AC3: at 1280px the title and Edit, Documents and More share one row.
  const edit = header.getByRole("button", { name: "Edit", exact: true });
  await expect(edit).toBeVisible();
  const [titleBox, editBox] = [(await title.boundingBox())!, (await edit.boundingBox())!];
  expect(editBox.y).toBeLessThan(titleBox.y + titleBox.height);
  expect(editBox.y + editBox.height).toBeGreaterThan(titleBox.y);
  // Operations is in the header's More (FLOW-825); the back row is "← All events" only.
  expect(await optionTexts(header.getByRole("combobox", { name: "More", exact: true }))).toContain("Operations");
  const backRow = page.locator("#main-content .page-top-row").first();
  await expect(backRow.getByRole("link")).toHaveText(["← All events"]);
  // At a glance keeps Staff and Readiness.
  await expect(page.locator(".glance-tile small")).toHaveText(["Staff", "Readiness"]);
  // AC1: the client's name shows at most twice.
  expect(await page.locator("#main-content").getByText(juniper().name, { exact: true }).count()).toBeLessThanOrEqual(2);
  await startEditing(page);
  await expectNoCrowding(header);
});

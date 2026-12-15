import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose, optionTexts } from "../dropdown";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { edit, editBlock } from "../settings/page-grid-helpers";

// The event's Cards menu shows or hides each card on that event, for
// everyone; Settings › Records › Event cards sets the defaults.
const KEY = "events.detail";
const cardsMenu = (page: Page) => page.getByRole("combobox", { name: "Cards", exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const more = (page: Page) => page.getByRole("combobox", { name: "More", exact: true });
// The Cards menu is in More; its "Cards · N of M" item opens it.
async function openCards(page: Page) {
  await choose(more(page), "cards");
  await expect(cardsMenu(page)).toHaveAttribute("aria-expanded", "true");
}

test("hides the Kitchen menu on this event from the Cards menu, for good", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Menu").first()).toBeVisible();
  // More lists the Cards menu with its count; the header has no Cards menu of its own.
  await expect(cardsMenu(page)).toHaveCount(0);
  expect(await optionTexts(more(page))).toContainEqual(expect.stringMatching(/^Cards · \d+ of \d+$/));
  await openCards(page);
  const before = (await cardsMenu(page).textContent()) ?? "";
  await choose(cardsMenu(page), { label: "Menu" });
  await expect(heading(page, "Menu")).toHaveCount(0);
  await expect(cardsMenu(page)).not.toHaveText(before);
  // Event details is always shown and never listed.
  expect(await optionTexts(cardsMenu(page))).not.toContain("Event details");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventCardChoices))
    .map((row) => [row.cardId, row.shown]))).toEqual([["kitchen-menu", false]]);
  await page.reload();
  await expect(heading(page, "Event details")).toBeVisible();
  await expect(heading(page, "Menu")).toHaveCount(0);
  // Not recorded in History.
  const audit = await browserDb((db) => db.select().from(s.auditLog));
  expect(audit.some((row) => JSON.stringify(row.changes).includes("kitchen-menu"))).toBe(false);
});

databaseTest("shows the event's choice to everyone; a user without Events write gets no Cards menu", async ({ page }) => {
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), productionLeadId: lead.id }] });
  await browserDb((db) => db.insert(s.eventCardChoices).values({ eventId: fallGala().id, cardId: "kitchen-menu", shown: false }));
  await mockBrowserAuth(page, { userId: lead.id });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Event details")).toBeVisible();
  await expect(heading(page, "Menu")).toHaveCount(0);
  await expect(cardsMenu(page)).toHaveCount(0);
  // The API's 403 for a user without Events write: tests/db/events/drinks-and-cards.test.ts.
});

test("Settings › Records › Event cards sets which cards an event shows until the event says otherwise", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/settings?view=events");
  const settings = page.locator("section.panel", { has: heading(page, "Event cards") });
  await settings.scrollIntoViewIfNeeded();
  // Defaults: everything on except Drinks, Bar Pull List and Misc Pull List.
  await expect(settings.getByRole("checkbox", { name: "Drinks" })).not.toBeChecked();
  await expect(settings.getByRole("checkbox", { name: "Bar Pull List" })).toBeChecked();
  await expect(settings.getByRole("checkbox", { name: "Misc Pull List" })).toBeChecked();
  await expect(settings.getByRole("checkbox", { name: "Rental Pull List" })).toBeChecked();
  await settings.getByRole("checkbox", { name: "Menu" }).uncheck();
  await settings.getByRole("button", { name: "Save event cards" }).click();
  await expect(page.getByText("Event cards saved.")).toBeVisible();

  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Event details")).toBeVisible();
  await expect(heading(page, "Menu")).toHaveCount(0);
  // The event's own choice wins over the default.
  await openCards(page);
  await choose(cardsMenu(page), { label: "Menu" });
  await expect(heading(page, "Menu").first()).toBeVisible();
});

test("live edit shows a hidden card with a Hidden on this event badge", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.eventCardChoices).values({ eventId: fallGala().id, cardId: "kitchen-menu", shown: false }));
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Event details")).toBeVisible();
  await expect(heading(page, "Menu")).toHaveCount(0);
  await edit(page);
  await expect(editBlock(page, KEY, "kitchen-menu").getByText("Hidden on this event")).toBeVisible();
  await expect(editBlock(page, KEY, "event-details").getByText("Hidden on this event")).toHaveCount(0);
});

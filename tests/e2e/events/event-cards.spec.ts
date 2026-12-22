import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose, optionTexts } from "../dropdown";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { edit, editBlock } from "../settings/page-grid-helpers";
import { editEvent, eventHeader, saveEvent } from "../event-page";
import { pullListKeys } from "../../../shared/pull-list";

// The event's Cards menu shows or hides each card on that event, for
// everyone; Company settings › Records › Event cards sets the defaults.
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

test("Company settings › Records › Event cards sets which cards an event shows until the event says otherwise", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/company-settings/events");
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

// Influencers and Canva designs show only on events that use them.
const salesManager = () => seedUsers.find((user) => user.role === "sales_manager")!;
const influencersCard = (page: Page) => page.locator("section.panel", { has: heading(page, "Influencers") });

// Tags a synthetic influencer on an event, straight in the database.
async function tagInfluencer(eventId: string, name: string, handle: string) {
  await browserDb(async (db) => {
    const [person] = await db.insert(s.influencers).values({ name }).returning();
    await db.insert(s.influencerChannels).values({ influencerId: person.id, platform: "instagram", handle, followers: 1200 });
    await db.insert(s.eventInfluencers).values({ eventId, influencerId: person.id, roles: ["attended"] });
  });
}

test("no Influencers card on a non-marketing event until Marketing is switched on", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Event details")).toBeVisible();
  // Nobody tagged and not a marketing event: no card, and no gap where it was.
  await expect(heading(page, "Influencers")).toHaveCount(0);
  // Cards still lists it, unticked.
  await openCards(page);
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Influencers", exact: true })).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Escape");

  await editEvent(page);
  await eventHeader(page).getByRole("switch", { name: "Show on Marketing › Events" }).check();
  await saveEvent(page);
  await expect(heading(page, "Influencers")).toBeVisible();
  await expect(influencersCard(page)).toContainText("No influencers tagged");
  // The empty card is one short line.
  expect((await influencersCard(page).boundingBox())!.height).toBeLessThanOrEqual(120);
  // Nothing was stored on the event: the card follows the flag.
  expect(await browserDb((db) => db.select().from(s.eventCardChoices))).toEqual([]);
});

test("a tagged non-marketing event shows the card; unticking it hides it for good", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await tagInfluencer(fallGala().id, "Sunny Eats", "sunny.eats");
  await page.goto(`/#/events/${fallGala().id}`);
  // No stored choice, someone tagged: shown.
  await expect(influencersCard(page)).toContainText("Sunny Eats");

  await openCards(page);
  await choose(cardsMenu(page), { label: "Influencers" });
  await expect(heading(page, "Influencers")).toHaveCount(0);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventCardChoices))
    .map((row) => [row.cardId, row.shown]))).toEqual([["influencers", false]]);
  await page.reload();
  await expect(heading(page, "Event details")).toBeVisible();
  await expect(heading(page, "Influencers")).toHaveCount(0);
});

test("Cards lists Canva designs under Marketing, greyed until a design is tagged", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Event details")).toBeVisible();
  await expect(page.getByRole("list", { name: "Canva designs" })).toHaveCount(0);
  // The count leaves it out: it can't show here now. The pull lists load
  // after the page and add their cards to the count, so count once they're in.
  const total = (text: string) => Number(/of (\d+)$/.exec(text)![1]);
  const cardsTotal = async () => total((await optionTexts(more(page))).find((text) => text.startsWith("Cards · "))!);
  await expect(page.locator("[data-pull-list]")).toHaveCount(pullListKeys.length);
  const before = await cardsTotal();
  await openCards(page);
  const marketing = page.getByRole("listbox").last().getByRole("group", { name: "Marketing" });
  const canva = marketing.getByRole("option", { name: /^Canva designs/ });
  await expect(canva).toHaveAttribute("aria-disabled", "true");
  await expect(canva).toHaveAttribute("aria-selected", "false");
  await expect(canva).toContainText("Shows when a design is tagged with this event");
  await expect(marketing.getByRole("option", { name: "Influencers", exact: true })).toBeVisible();
  // It can't be ticked (clicking it: tests/events/event-cards.test.tsx).
  await page.keyboard.press("Escape");

  // Once a design is tagged, it shows and can be ticked like any card.
  await browserDb((db) => db.insert(s.canvaDesigns).values({
    title: "Gala poster", url: "https://www.canva.com/design/DAGala/view", tab: "events", eventId: fallGala().id,
  }));
  await page.reload();
  await expect(page.getByRole("list", { name: "Canva designs" })).toBeVisible();
  await expect(page.locator("[data-pull-list]")).toHaveCount(pullListKeys.length);
  await expect.poll(cardsTotal).toBe(before + 1);
  await openCards(page);
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Canva designs", exact: true })).toHaveAttribute("aria-selected", "true");
});

databaseTest("someone without Marketing read sees neither card, nor either in Cards", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), marketing: true }] });
  await tagInfluencer(fallGala().id, "Sunny Eats", "sunny.eats");
  await browserDb(async (db) => {
    await db.insert(s.canvaDesigns).values({ title: "Gala poster", url: "https://www.canva.com/design/DAGala/view", tab: "events", eventId: fallGala().id });
    // The Admin took Marketing away from Sales Managers.
    await db.insert(s.rolePermissions).values({ role: "sales_manager", area: "marketing_photos", level: "none" });
  });
  await mockBrowserAuth(page, { userId: salesManager().id });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Event details")).toBeVisible();
  // A marketing event: the Poster card is there, the two marketing cards aren't.
  await expect(heading(page, "Poster")).toBeVisible();
  await expect(heading(page, "Influencers")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Canva designs" })).toHaveCount(0);
  await openCards(page);
  const names = await optionTexts(cardsMenu(page));
  expect(names).toContain("Poster");
  expect(names.some((name) => name.startsWith("Canva designs") || name === "Influencers")).toBe(false);
});

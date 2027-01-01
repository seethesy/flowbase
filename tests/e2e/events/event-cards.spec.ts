import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose, optionTexts } from "../dropdown";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { edit, editBlock } from "../settings/page-grid-helpers";

// The event's Cards menu shows or hides each card on that event, for
// everyone; Company settings › Setup › Events › Event cards sets the defaults.
const KEY = "events.detail";
const cardsMenu = (page: Page) => page.getByRole("combobox", { name: "Cards", exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const more = (page: Page) => page.getByRole("combobox", { name: "More", exact: true });
// The Cards menu is in More; its Cards item opens it.
async function openCards(page: Page) {
  await choose(more(page), "cards");
  await expect(cardsMenu(page)).toHaveAttribute("aria-expanded", "true");
}

test("hides the Menu card on this event from the Cards menu, for good", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Menu").first()).toBeVisible();
  // More opens the Cards menu; the header has no Cards menu of its own.
  await expect(cardsMenu(page)).toHaveCount(0);
  await expect.poll(async () => (await optionTexts(more(page)))[0]).toBe("Cards");
  await openCards(page);
  await choose(cardsMenu(page), { label: "Menu" });
  await expect(heading(page, "Menu")).toHaveCount(0);
  // The menu itself carries no count; its list shows the card unticked.
  await expect(cardsMenu(page)).toHaveText("Cards");
  await expect(page.getByRole("option", { name: "Menu", exact: true })).toHaveAttribute("aria-selected", "false");
  // At a glance is always shown and never listed; cards the page doesn't have aren't either.
  const listed = await optionTexts(cardsMenu(page));
  for (const gone of ["At a Glance", "Event Details", "Lead", "Client", "Venue", "Proposals", "Production", "Payments", "Drinks", "Rental Pull List"])
    expect(listed).not.toContain(gone);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.eventCardChoices))
    .map((row) => [row.cardId, row.shown]))).toEqual([["kitchen-menu", false]]);
  await page.reload();
  await expect(heading(page, "Notes")).toBeVisible();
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
  await expect(heading(page, "Notes")).toBeVisible();
  await expect(heading(page, "Menu")).toHaveCount(0);
  await expect(cardsMenu(page)).toHaveCount(0);
  // The API's 403 for a user without Events write: tests/db/events/drinks-and-cards.test.ts.
});

test("Company settings › Setup › Events › Event cards sets which cards an event shows until the event says otherwise", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/company-settings/setup?tab=events");
  const settings = page.locator("section.panel", { has: heading(page, "Event Cards") });
  await settings.scrollIntoViewIfNeeded();
  // Defaults: every card on. The Menu and Pull List cards' tabs aren't cards.
  for (const name of ["Notes", "Guest Restrictions", "Menu", "Pull List", "Staffing", "Financials"])
    await expect(settings.getByRole("checkbox", { name, exact: true })).toBeChecked();
  for (const gone of ["Drinks", "Bar Pull List", "Misc Pull List", "Rental Pull List"])
    await expect(settings.getByRole("checkbox", { name: gone, exact: true })).toHaveCount(0);
  await settings.getByRole("checkbox", { name: "Menu", exact: true }).uncheck();
  await settings.getByRole("button", { name: "Save Event Cards" }).click();
  await expect(page.getByText("Event cards saved.")).toBeVisible();

  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Notes")).toBeVisible();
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
  await expect(heading(page, "Notes")).toBeVisible();
  await expect(heading(page, "Menu")).toHaveCount(0);
  await edit(page);
  await expect(editBlock(page, KEY, "kitchen-menu").getByText("Hidden on This Event")).toBeVisible();
  await expect(editBlock(page, KEY, "event-notes").getByText("Hidden on This Event")).toHaveCount(0);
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

test("an Influencers card shows on a marketing event, and on no other", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Notes")).toBeVisible();
  // Nobody tagged and not a marketing event: no card, and no gap where it was.
  await expect(heading(page, "Influencers")).toHaveCount(0);
  // Cards still lists it, unticked.
  await openCards(page);
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Influencers", exact: true })).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Escape");

  await browserDb((db) => db.update(s.events).set({ marketing: true }).where(eq(s.events.id, fallGala().id)));
  await page.reload();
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
  await expect(heading(page, "Notes")).toBeVisible();
  await expect(heading(page, "Influencers")).toHaveCount(0);
});

test("Cards lists Canva designs under Marketing, greyed until a design is tagged", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(heading(page, "Notes")).toBeVisible();
  await expect(page.getByRole("list", { name: "Canva Designs" })).toHaveCount(0);
  await openCards(page);
  const marketing = page.getByRole("listbox").last().getByRole("group", { name: "Marketing" });
  const canva = marketing.getByRole("option", { name: /^Canva Designs/ });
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
  await expect(page.getByRole("list", { name: "Canva Designs" })).toBeVisible();
  await openCards(page);
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Canva Designs", exact: true })).toHaveAttribute("aria-selected", "true");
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
  await expect(heading(page, "Notes")).toBeVisible();
  // A marketing event: the Poster card is there, the two marketing cards aren't.
  await expect(heading(page, "Poster")).toBeVisible();
  await expect(heading(page, "Influencers")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Canva Designs" })).toHaveCount(0);
  await openCards(page);
  const names = await optionTexts(cardsMenu(page));
  expect(names).toContain("Poster");
  expect(names.some((name) => name.startsWith("Canva Designs") || name === "Influencers")).toBe(false);
});

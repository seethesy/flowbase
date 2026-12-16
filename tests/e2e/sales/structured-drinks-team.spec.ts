import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import * as s from "../../../worker/db/schema";
import { insertItems } from "../../fixtures/inventory-tables";

// Drinks and The Team as the seeded Admin on the
// structured editor (New from template). The invented event: 45
// guests, 4 hours (18:00–22:00). Invented names only.

const gala = { proposal: "f0000000-0000-4000-8000-000000000519" };
const chef = "f0000000-0000-4000-8000-0000000005c1";
const server = "f0000000-0000-4000-8000-0000000005c2";

async function seed() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 45, endTime: "22:00" }] });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
    const [vodka] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Synthetic rail vodka", unit: "bottle" });
    const [lemonade] = await db.insert(s.recipes).values({ name: "Synthetic lemonade", category: "Drinks" }).returning();
    await db.insert(s.drinkPackages).values([
      { name: "Mocktail Duo", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 1_000 }, lines: [], menuItems: [lemonade.id] },
      { name: "Synthetic Rail Bar", type: "alcoholic", pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 },
        lines: [{ itemId: vodka.id, backups: [], amount: { type: "fixed", value: 4 } }] },
    ]);
    await db.insert(s.users).values([
      { id: chef, email: "", name: "Synthetic Chef", mobile: "202-555-7719", role: "part_time_staff", status: "active", hasAccount: false,
        positions: ["Chef"], proposalTitle: "Head Chef", proposalBio: "Cooks invented food for invented guests." },
      { id: server, email: "", name: "Synthetic Server", mobile: "202-555-7720", role: "part_time_staff", status: "active", hasAccount: false, positions: ["Server"] },
    ]);
  });
}

async function storage(page: Page) {
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
}

async function addPackage(page: Page, name: string) {
  const drinks = page.getByRole("region", { name: "DRINKS" });
  // Keyboard driven: the typed match is the active option; Enter adds it.
  await drinks.getByRole("combobox", { name: "Add drink package" }).fill(name.split(" ")[0]);
  await expect(page.getByRole("listbox", { name: "Add drink package" }).getByRole("option", { name: new RegExp(name) })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(drinks.getByRole("listitem", { name })).toBeVisible();
}

async function addHolidayPackage(page: Page) {
  const drinks = page.getByRole("region", { name: "DRINKS" });
  const search = drinks.getByRole("combobox", { name: "Add drink package" });
  const list = page.getByRole("listbox", { name: "Add drink package" });
  // Before anything is typed, Down lists every package, the create option last.
  await search.focus();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("option").last()).toHaveText("Create a custom package");
  await search.fill("Holiday");
  await expect(list.getByRole("option")).toHaveText(["Create a custom package"]);
  await page.keyboard.press("Enter");
  const form = page.getByRole("form", { name: "Custom package" });
  await form.getByLabel("Custom package name").fill("Holiday Signature Cocktails");
  // A new custom package starts Alcoholic, single package cost.
  await form.getByLabel("Custom package price").fill("300");
  for (const drink of ["Synthetic Spiced Mule", "Synthetic Cranberry Fizz", "Synthetic Pine Sour"]) {
    await form.getByRole("combobox", { name: "Add a drink to the custom package" }).click();
    await page.getByRole("textbox", { name: "Add option" }).fill(drink);
    await page.getByRole("textbox", { name: "Add option" }).press("Enter");
    await expect(form.getByRole("list", { name: "Custom package lines" })).toContainText(drink);
  }
  await form.getByRole("button", { name: "Add package" }).click();
  await expect(drinks.getByRole("listitem", { name: "Holiday Signature Cocktails" })).toContainText("Custom · this event");
}

test("adds two packages and a custom one: $450, $2,160, $300 and $2,910 in all, also on the breakdown", async ({ page }) => {
  await seed();
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  const drinks = page.getByRole("region", { name: "DRINKS" });
  await addPackage(page, "Mocktail Duo");
  await addPackage(page, "Synthetic Rail Bar");
  await addHolidayPackage(page);

  await expect(drinks.getByLabel("Mocktail Duo price")).toHaveText("$450.00");
  await expect(drinks.getByLabel("Synthetic Rail Bar price")).toHaveText("$2,160.00");
  await expect(drinks.getByLabel("Holiday Signature Cocktails price")).toHaveText("$300.00");
  await expect(drinks.getByLabel("Drinks total")).toHaveText("$2,910.00");
  await expect(drinks.getByRole("listitem", { name: "Synthetic Rail Bar" })).toContainText("servings/hr × 45 guests × 4 hrs");
  // Non-alcoholic packages show no servings fields.
  await expect(drinks.getByLabel("Mocktail Duo servings per guest per hour")).toHaveCount(0);
  await expect(drinks.getByRole("listitem", { name: "Mocktail Duo" })).toContainText("Non-alcoholic");

  const breakdown = page.getByRole("table", { name: "Estimated breakdown" });
  await expect(breakdown.getByRole("row", { name: /Drinks/ })).toContainText("$2,910.00");

  // With prices locked, Tab never lands on a package price.
  await expect(drinks.getByRole("textbox", { name: "Mocktail Duo unit price" })).toHaveCount(0);
  await drinks.getByRole("button", { name: "Remove Mocktail Duo" }).focus();
  for (let step = 0; step < 15; step += 1) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.classList.contains("price-input") ?? false)).toBe(false);
  }
  await drinks.getByRole("button", { name: "Unlock prices in Drinks" }).click();
  await expect(drinks.getByRole("textbox", { name: "Mocktail Duo unit price" })).toBeVisible();
});

test("saving writes the event's Drinks card, and a package removed there is gone when the editor opens again", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  await addPackage(page, "Mocktail Duo");
  await addPackage(page, "Synthetic Rail Bar");
  await addHolidayPackage(page);
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });

  const [saved] = await browserDb((db) => db.select({ value: s.eventDrinks.value }).from(s.eventDrinks).where(eq(s.eventDrinks.eventId, fallGala().id)));
  expect(saved.value.packages).toHaveLength(2);
  expect(saved.value.custom?.map((pack) => pack.name)).toEqual(["Holiday Signature Cocktails"]);

  // Removed on the event's Drinks card.
  await browserDb((db) => db.update(s.eventDrinks).set({ value: { ...saved.value, custom: [] } }).where(eq(s.eventDrinks.eventId, fallGala().id)));
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  const drinks = page.getByRole("region", { name: "DRINKS" });
  await expect(drinks.getByRole("listitem", { name: "Mocktail Duo" })).toBeVisible();
  await expect(drinks.getByRole("listitem", { name: "Synthetic Rail Bar" })).toBeVisible();
  await expect(drinks.getByRole("listitem", { name: "Holiday Signature Cocktails" })).toHaveCount(0);
});

test("adds team members with their profile's title and bio, warns for one with neither, and adds a person once", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  const team = page.getByRole("region", { name: "THE TEAM" });
  const search = team.getByRole("combobox", { name: "Add team member" });
  const list = page.getByRole("listbox", { name: "Add team member" });
  for (const name of ["Synthetic Chef", "Synthetic Server"]) {
    await search.fill(name.split(" ")[1]);
    await list.getByRole("option", { name: new RegExp(name) }).click();
  }
  await expect(team.getByRole("listitem", { name: "Synthetic Chef" })).toContainText("Synthetic Chef · Head Chef");
  await expect(team.getByRole("listitem", { name: "Synthetic Chef" })).toContainText("Cooks invented food for invented guests.");
  const warning = team.getByRole("listitem", { name: "Synthetic Server" }).getByRole("status");
  await expect(warning).toHaveText("No title or bio in Synthetic Server's profile. The client version shows the name only. Open profile");
  await expect(warning.getByRole("link", { name: "Open profile" })).toHaveAttribute("href", `#/staff/${server}`);

  // Added once.
  await search.fill("Chef");
  await expect(list.getByRole("option", { name: /Synthetic Chef/ })).toContainText("already added");
  await page.keyboard.press("Escape");

  // The client output (name only for Synthetic Server) is checked on the
  // renderer's model: tests/sales/structured-drinks-team.test.ts.
  await page.getByRole("button", { name: "Client preview" }).click();
  await expect(page.locator("svg.document-preview-page").first()).toBeVisible();
  await page.getByRole("button", { name: "Back to editor" }).click();

  // The warning never blocks saving.
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
});

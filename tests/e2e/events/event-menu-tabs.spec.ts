import type { Page } from "@playwright/test";
import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import { eventCard, openEventTab } from "../event-page";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The event page's Menu card: Food and Drinks on tabs an event has or doesn't
// have. Invented data only.
const menu = (page: Page) => eventCard(page, "kitchen-menu");
const tabs = (page: Page) => menu(page).getByRole("tab");
const removeTab = async (page: Page, tab: "Food" | "Drinks") => {
  await openEventTab(page, "kitchen-menu", tab);
  await choose(menu(page).getByRole("combobox", { name: `${tab} Tab Options`, exact: true }), { label: "Remove" });
};
const question = (page: Page, tab: "Food" | "Drinks") => page.getByRole("alertdialog", { name: `Remove ${tab} from this event?` });

// An event with one dish and one drink package; `event` changes the event.
async function seed(event: Partial<ReturnType<typeof fallGala>> = {}) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), ...event }] });
  await browserDb(async (db) => {
    const [risotto] = await db.insert(s.recipes).values({ name: "Mushroom risotto", category: "Mains", yieldServings: 10 }).returning();
    const [list] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: list.id, recipeId: risotto.id, course: "Mains", plannedQuantity: 120 });
    const [sodas] = await db.insert(s.drinkPackages).values({ name: "Synthetic sodas", type: "non_alcoholic", lines: [] }).returning();
    await db.insert(s.eventDrinks).values({ eventId: fallGala().id, value: { packages: [{ packageId: sodas.id, quantities: {}, removed: [] }], extras: [] } });
  });
}

test("the Menu card has Food and Drinks tabs, and the page has no Drinks card", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(tabs(page)).toHaveText(["Food", "Drinks"]);
  await expect(page.getByRole("heading", { name: "Drinks", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-block-id="drinks"]')).toHaveCount(0);
  await expect(menu(page).getByLabel("Servings of Mushroom risotto")).toHaveValue("120");
  await openEventTab(page, "kitchen-menu", "Drinks");
  await expect(menu(page)).toContainText("Synthetic sodas");
  await expect(menu(page).getByLabel("Servings of Mushroom risotto")).toHaveCount(0);
  // The arrow keys move between the tabs.
  await page.keyboard.press("ArrowLeft");
  await expect(menu(page).getByRole("tab", { name: "Food", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("removing both tabs leaves the empty card with Add, and adding one back brings its rows", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await removeTab(page, "Drinks");
  // It asks first, and Cancel keeps the tab.
  await question(page, "Drinks").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(tabs(page)).toHaveText(["Food", "Drinks"]);
  for (const tab of ["Drinks", "Food"] as const) {
    await removeTab(page, tab);
    await question(page, tab).getByRole("button", { name: "Remove", exact: true }).click();
    await expect(menu(page).getByRole("tab", { name: tab, exact: true })).toHaveCount(0);
  }
  await expect(menu(page)).toContainText("This event has no food or drinks.");
  const add = menu(page).getByRole("combobox", { name: "Add a Tab to Menu" });
  await expect(add).toBeVisible();
  await page.reload();
  await expect(menu(page)).toContainText("This event has no food or drinks.");
  await choose(add, { label: "Drinks" });
  await expect(tabs(page)).toHaveText(["Drinks"]);
  await expect(menu(page)).toContainText("Synthetic sodas");
});

databaseTest("someone who can't edit the event sees the tabs with no Add or Remove", async ({ page }) => {
  // An assistant on the event reads it.
  const staff = seedUsers.find((user) => user.role === "staff")!;
  await seed({ assistantLeadIds: [staff.id] });
  await browserDb((db) => db.update(s.events).set({ cardTabs: { misc: false } }));
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(tabs(page)).toHaveText(["Food", "Drinks"]);
  await expect(menu(page).getByRole("combobox", { name: /Tab Options$/ })).toHaveCount(0);
  await expect(menu(page).getByRole("combobox", { name: "Add a Tab to Menu" })).toHaveCount(0);
});

databaseTest("a Kitchen Lead's Food tab shows the kitchen's fuller menu", async ({ page }) => {
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await seed({ productionLeadId: lead.id });
  await mockBrowserAuth(page, { userId: lead.id });
  await page.goto(`/#/events/${fallGala().id}`);
  // Courses, how each dish is served, and when the food leaves.
  await expect(menu(page).getByRole("heading", { name: "Mains", exact: true })).toBeVisible();
  await expect(menu(page)).toContainText("Mushroom risotto");
  await expect(menu(page).getByRole("link", { name: /Method and ingredients/ })).toBeVisible();
  await expect(menu(page).getByRole("columnheader", { name: "Servings" })).toHaveCount(0);
});

test("on a phone the tabs and Add stay inside the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed();
  await browserDb((db) => db.update(s.events).set({ cardTabs: { drinks: false } }));
  await page.goto(`/#/events/${fallGala().id}`);
  await openCard(page, "kitchen-menu");
  await expect(tabs(page)).toHaveText(["Food"]);
  const edge = (await menu(page).boundingBox())!;
  for (const control of [tabs(page).first(), menu(page).getByRole("combobox", { name: "Add a Tab to Menu" })]) {
    await expect(control).toBeVisible();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(edge.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the tabs of the Menu and Pull List cards don't crowd at 1280×800, with the page editor open too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await browserDb((db) => db.update(s.events).set({ cardTabs: { drinks: false, misc: false } }));
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(tabs(page)).toHaveText(["Food"]);
  const cards = [menu(page), eventCard(page, "pull-list")];
  for (const card of cards) await expectNoCrowding(card);
  await startEditing(page);
  for (const card of cards) await expectNoCrowding(card);
  await cancelEditing(page);
});

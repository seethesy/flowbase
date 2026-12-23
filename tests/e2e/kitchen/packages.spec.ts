import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

const names = ["Synthetic soup", "Synthetic rice", "Synthetic beans"];
async function seedPackages() {
  return browserDb(async (db) => {
    const dishes = await db.insert(s.recipes).values(names.map((name, i) => ({ name, category: ["Starters", "Sides", "Mains"][i] }))).returning();
    const menuItems = dishes.map((dish) => dish.id);
    await db.insert(s.foodPackages).values([
      { name: "Winter lunch", menuItems, mode: "flat", priceCents: 25000 },
      { name: "Past lunch", menuItems, mode: "flat", priceCents: 15000, archivedAt: new Date() },
    ]);
    return menuItems;
  });
}

databaseTest("a kitchen lead cannot see or open package management", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "kitchen_lead")!.id });
  await page.goto("/#/kitchen/overview");
  const tabs = page.getByRole("navigation", { name: "Kitchen pages" });
  await expect(tabs).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Packages" })).toHaveCount(0);
  await page.goto("/#/kitchen/packages");
  await expect(page.getByText("You don't have access to packages.")).toBeVisible();
});

test("food packages keep ordered dishes, prices and archive warnings", async ({ page }) => {
  const ids = await seedPackages();
  await page.goto("/#/settings?view=inventory&card=drink-packages");
  await expect(page).toHaveURL(/kitchen\/packages$/);
  await page.getByRole("button", { name: "New food package" }).click();
  const form = page.getByRole("form", { name: "Food package" });
  await form.getByLabel("Food package name").fill("Autumn lunch");
  for (const name of names) {
    await form.getByLabel("Add package dish").fill(name);
    await form.getByRole("option", { name: new RegExp(name) }).click();
  }
  await form.getByLabel("Move Synthetic rice up").click();
  await form.getByLabel("Food package price").fill("12.50");
  await form.getByRole("button", { name: "Save package" }).click();
  const list = page.getByRole("list", { name: "Food packages" });
  const autumn = list.getByRole("button", { name: /Autumn lunch/ });
  await expect(autumn).toBeVisible();
  await page.reload();
  await autumn.click();
  await expect(form.getByLabel("Food package price")).toHaveValue("12.50");
  await expect(form.locator("li")).toHaveText([names[1], names[0], names[2]]);
  await choose(form.getByLabel("Food package pricing"), "flat");
  await form.getByRole("button", { name: "Save package" }).click();
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.foodPackages).where(eq(s.foodPackages.name, "Autumn lunch")))[0]?.mode)).toBe("flat");
  await form.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(autumn).toContainText("(archived)");
  await expect(list.getByRole("listitem").first()).toContainText("Winter lunch");
  await form.getByRole("button", { name: "Restore" }).click();
  await expect(list.getByRole("listitem").first()).toContainText("Autumn lunch");
  await browserDb((db) => db.update(s.recipes).set({ archivedAt: new Date() }).where(eq(s.recipes.id, ids[0])));
  await page.reload();
  await autumn.click();
  await expect(form.getByText(/Archived in the recipe book/)).toBeVisible();
});

test("both package editors fit on phones and with the inspector docked", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/kitchen/packages");
  await page.getByRole("button", { name: "New food package" }).click();
  await page.getByRole("button", { name: "New package", exact: true }).click();
  const forms = page.getByRole("form", { name: /^(Food|Drink) package$/ });
  await expect(forms).toHaveCount(2);
  for (const form of await forms.all()) expect(await form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
  await startEditing(page);
  for (const id of ["food-packages", "drink-packages"]) {
    const card = page.locator(`[data-block-id="${id}"]`);
    await expect(card.getByRole("button", { name: /New .*package/ })).toBeVisible();
    await expectNoCrowding(card);
  }
});

test("the event adds missing dishes as editable lines in package order", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const [first] = await seedPackages();
  await browserDb(async (db) => {
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: first, course: "Starters", plannedQuantity: 42 });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  const menu = page.locator('[data-block-id="kitchen-menu"]');
  const pick = menu.getByRole("combobox", { name: "Add a package" });
  await pick.click();
  await expect(page.getByRole("option", { name: "Winter lunch" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Past lunch" })).toHaveCount(0);
  await choose(pick, { label: "Winter lunch" });
  await expect(menu.locator("tbody tr td:first-child")).toHaveText(names);
  await expect(menu.getByLabel("Servings of Synthetic soup")).toHaveValue("42");
  await expect(menu.getByLabel("Servings of Synthetic rice")).toBeEditable();
  await startEditing(page);
  await expect(pick).toBeVisible();
  await expectNoCrowding(menu);
});

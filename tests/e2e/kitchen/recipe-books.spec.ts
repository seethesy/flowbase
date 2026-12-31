import { choose } from "../dropdown";
import type { Locator } from "@playwright/test";
import { databaseTest as test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedInventory } from "../database";
import { consumable } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { recipeInputSchema } from "../../../shared/recipes";

// These tables have no Open column; a click on a plain cell opens the row.
async function cellUnder(row: Locator, header: string) {
  await expect(row).toBeVisible();
  const headers = (await row.locator("xpath=ancestor::table[1]").locator("thead th").allTextContents()).map((text) => text.trim());
  expect(headers).not.toContain("Open");
  expect(headers).toContain(header);
  return row.getByRole("cell").nth(headers.indexOf(header));
}

async function seedDishes(count = 1) {
  const chicken = consumable("Chicken Breast", { details: { unitCostCents: 400 } });
  await seedInventory({ items: [chicken] });
  const admin = seedUsers[0];
  return browserDb(async (db) => {
    const dishes = [];
    for (let i = 0; i < count; i++) dishes.push(await createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({
      name: i === 0 ? "Tuscan Chicken" : `Dish ${i + 1}`,
      category: i === count - 1 && count > 1 ? "Sides" : "Mains",
      description: "A dish for your event", lines: [{ itemId: chicken.id, quantity: 10, unit: "each", prepNote: "Internal prep note" }],
      steps: ["Sear until golden."], finishingNote: "Internal finishing note",
      yield: { servings: 100, portionSize: "6 oz" }, allergens: ["Milk"], dietaryTags: ["Gluten-free"],
    })));
    return dishes;
  });
}

test("browses by category, ingredient, allergen and dietary tag and prints a kitchen card", async ({ page }) => {
  await mockBrowserAuth(page);
  const [dish] = await seedDishes();
  await page.goto("/#/recipes");
  await page.getByPlaceholder("Search recipes and menu items…").fill("chicken");
  await expect(page.getByRole("button", { name: "Tuscan Chicken", exact: true })).toBeVisible();
  await page.getByPlaceholder("Search recipes and menu items…").fill("breast");
  // The recipe list's filters pick any number of values.
  await choose(page.getByLabel("Category", { exact: true }), ["Mains"]);
  // The Allergen filter is "Free of …", so a dish with milk drops out.
  await choose(page.getByLabel("Allergen", { exact: true }), ["Milk"]);
  await expect(page.getByText("0 shown", { exact: true })).toBeVisible();
  await choose(page.getByLabel("Allergen", { exact: true }), []);
  await choose(page.getByLabel("Dietary Tag", { exact: true }), ["Vegan"]);
  await expect(page.getByText("0 shown", { exact: true })).toBeVisible();
  await choose(page.getByLabel("Dietary Tag", { exact: true }), ["Gluten-free"]);
  // A row click opens the recipe's page; its Kitchen card prints it.
  await (await cellUnder(page.getByRole("row", { name: /Tuscan Chicken/ }), "Updated")).click();
  await expect(page).toHaveURL(new RegExp(`#/recipes/${dish.id}$`));
  await choose(page.locator('[data-page-header="recipes.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Kitchen Card" });
  await expect(page).toHaveURL(new RegExp(`/print/recipes/${dish.id}`));
  await expect(page.locator(".print-document")).toContainText("Sear until golden.");
  await expect(page.locator(".print-document")).toContainText("Chicken Breast — 10 each");
  await expect(page.locator(".print-document")).not.toContainText("$40");
  await expect(page.locator(".print-document")).not.toContainText("Batch Cost");
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await page.getByRole("button", { name: "Print or save as PDF" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
});

test("part-time Kitchen Staff reads the method with no recipe costs", async ({ page }) => {
  const user = seedUsers.find((user) => user.role === "part_time_staff")!;
  await mockBrowserAuth(page, { userId: user.id });
  const [dish] = await seedDishes();
  await page.goto(`/#/recipes/${dish.id}`);
  await expect(page.getByText("Sear until golden.", { exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Cost", exact: true })).toHaveCount(0);
  await expect(page.getByText("Your role can't see costs.")).toBeVisible();
  await expect(page.locator("#main-content")).not.toContainText("$");
  await expect(page.locator('[data-glance="costPerServing"]')).toHaveCount(0);
  await page.getByRole("link", { name: "← Recipe Book" }).click();
  await expect(page.getByRole("columnheader", { name: "Cost Per Serving" })).toHaveCount(0);
});

test("a salesperson selects ten dishes and prints a branded client PDF or category", async ({ page, isMobile }, testInfo) => {
  const user = seedUsers.find((user) => user.role === "part_time_staff")!;
  await mockBrowserAuth(page, { userId: user.id });
  const dishes = await seedDishes(10);
  await page.goto("/#/recipes/client");
  await expect(page.getByRole("heading", { name: "Tuscan Chicken", exact: true })).toBeVisible();
  await expect(page.locator(".client-recipe-grid")).not.toContainText("Sear until golden.");
  await expect(page.locator(".client-recipe-grid")).not.toContainText("Internal");
  // The one Print button says what it prints.
  await expect(page.getByRole("button", { name: "Print All Dishes" })).toBeVisible();
  await page.getByRole("checkbox", { name: `Select ${dishes[0].name}`, exact: true }).check();
  await page.getByRole("checkbox", { name: `Select ${dishes[1].name}`, exact: true }).check();
  await expect(page.getByRole("button", { name: "Print 2 Selected" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Print All Dishes" })).toHaveCount(0);
  for (const dish of dishes.slice(2)) await page.getByRole("checkbox", { name: `Select ${dish.name}`, exact: true }).check();
  // Print opens the print dialog over this page, no new tab or page.
  const opened: string[] = [];
  page.context().on("page", (other) => opened.push(other.url()));
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await page.getByRole("button", { name: "Print 10 Selected" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await expect(page).toHaveURL(/#\/recipes\/client$/);
  const printedDocument = page.locator("body > .print-portal .print-document");
  await expect(printedDocument.locator("article")).toHaveCount(10);
  await expect(printedDocument.locator(".print-header strong")).not.toBeEmpty();
  await expect(printedDocument).not.toContainText("Sear until golden.");
  await expect(printedDocument).not.toContainText("Internal");
  await expect(printedDocument).not.toContainText("servings");
  await expect(printedDocument).not.toContainText("$40");
  await expect(printedDocument.locator("article").first()).toContainText("Chicken Breast");
  // On paper only the printout shows.
  await page.emulateMedia({ media: "print" });
  await expect(printedDocument).toBeVisible();
  await expect(page.locator("#root")).toBeHidden();
  // The desktop browser can make the PDF itself.
  const pdf = isMobile ? null : await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect(pdf?.subarray(0, 4).toString() ?? "%PDF").toBe("%PDF");
  if (pdf) await testInfo.attach("client-recipe-book.pdf", { body: pdf, contentType: "application/pdf" });
  await page.emulateMedia({ media: "screen" });
  // When the dialog closes the page is as it was.
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("body > .print-portal")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Print 10 Selected" })).toBeVisible();
  expect(opened).toEqual([]);
  await page.goto("/#/recipes/client");
  await choose(page.getByLabel("Category", { exact: true }), "Sides");
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await page.evaluate(() => { window.print = () => undefined; });
  await page.getByRole("button", { name: "Print Category" }).click();
  await expect(page.locator("body > .print-portal .print-document article")).toHaveCount(1);
  await expect(page.locator("body > .print-portal .print-document article")).toContainText("Dish 10");
});


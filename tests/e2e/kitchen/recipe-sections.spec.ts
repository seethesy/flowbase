import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { browserDb, seedInventory } from "../database";
import { consumable } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { block } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { recipeInputSchema } from "../../../shared/recipes";

// A recipe page's jump links (Ingredients, Directions, Notes, Photos,
// Associated items) and its sections in the same order; an empty section
// keeps its heading and empty line. Invented data only.
const admin = seedUsers[0];
const jumpLinks = (page: Page) => page.getByRole("navigation", { name: "Jump to a Section" });
const sections = [
  ["Ingredients", "recipe-ingredients"],
  ["Directions", "recipe-directions"],
  ["Notes", "recipe-notes"],
  ["Photos", "recipe-photos"],
  ["Associated Items", "recipe-associated-items"],
] as const;

async function seedRecipe() {
  const basil = consumable("Synthetic basil", { unit: "oz" });
  await seedInventory({ items: [basil] });
  return browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({
    name: "Synthetic pesto pasta", category: "Mains",
    lines: [{ itemId: basil.id, quantity: 4, unit: "oz", prepNote: "torn" }],
    steps: ["Blend the basil.", "Toss with the pasta."], yield: { servings: 40, portionSize: "6 oz" },
  })));
}

test("a recipe page's five jump links each scroll to their section, and there is no Links section or tab strip", async ({ page }) => {
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic pesto pasta", level: 1 })).toBeVisible();
  await expect(page.locator(".record-page-heading .recipe-kind-pill")).toHaveText("Recipe");
  // Yield with the portion size beneath.
  const yieldTile = page.locator('[data-glance="yield"]');
  await expect(yieldTile).toContainText("40 servings");
  await expect(yieldTile).toContainText("6 oz each");

  await expect(jumpLinks(page).getByRole("link")).toHaveText(sections.map(([name]) => name));
  // The sections follow in the same order down the page.
  const tops: number[] = [];
  for (const [, id] of sections) tops.push((await page.locator(`#${id}`).boundingBox())!.y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  for (const [name, id] of [...sections].reverse()) {
    const link = jumpLinks(page).getByRole("link", { name, exact: true });
    await link.click();
    await expect(page.locator(`#${id}`)).toBeInViewport();
    await expect(link).toHaveAttribute("aria-current", "location");
  }
  await expect(page.locator("#recipe-directions").getByRole("listitem")).toHaveText(["Blend the basil.", "Toss with the pasta."]);
  await expect(page.getByRole("heading", { name: "Links", exact: true })).toHaveCount(0);
  await expect(page.locator("main").getByRole("tablist")).toHaveCount(0);
});

test("a recipe with no photos or notes keeps those sections with their empty line, and the Photos link lands there", async ({ page }) => {
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic pesto pasta", level: 1 })).toBeVisible();
  await jumpLinks(page).getByRole("link", { name: "Photos", exact: true }).click();
  const photos = page.locator("#recipe-photos");
  await expect(photos).toBeInViewport();
  await expect(photos.getByRole("heading", { name: "Photos" })).toBeVisible();
  await expect(photos).toContainText("No photos yet.");
  // An empty Notes section offers its add action, which starts the page's Edit.
  const notes = page.locator("#recipe-notes");
  await expect(notes).toContainText("No notes yet.");
  await notes.getByRole("button", { name: "Add a Note" }).click();
  await expect(notes.getByRole("textbox", { name: "Finishing Note" })).toBeVisible();
});

test("on a phone the jump links are one row that scrolls sideways", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone only.");
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  const row = jumpLinks(page).getByRole("list");
  await expect(row).toBeVisible();
  const box = await row.evaluate((list) => ({ scroll: list.scrollWidth, client: list.clientWidth, wraps: list.getBoundingClientRect().height > 60 }));
  expect(box.wraps).toBe(false);
  expect(box.scroll).toBeGreaterThan(box.client);
  // Every section is reachable from the row.
  await jumpLinks(page).getByRole("link", { name: "Associated Items", exact: true }).click();
  await expect(page.locator("#recipe-associated-items")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the recipe page doesn't crowd at 1280×800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = await seedRecipe();
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic pesto pasta", level: 1 })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(page.locator(".jump-links"));
  await expectNoCrowding(block(page, "at-a-glance"));
  await expectNoCrowding(block(page, "notes"));
  await expectNoCrowding(block(page, "photos"));
});

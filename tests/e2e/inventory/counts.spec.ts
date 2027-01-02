import { test, expect } from "../auth-fixture";
import { choose } from "../dropdown";
import { consumable, defaultSections } from "../fixtures";
import { seedInventory } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Count mode is used on a phone in the storage area: pick
// the location, then − / + per item, each row saving on its own.
test.use({ viewport: { width: 390, height: 844 } });

const fridge = defaultSections[5];
const pantry = defaultSections[4];
async function seed() {
  await seedInventory({
    items: [
      consumable("Heavy Cream", { unit: "qt", category: "Dairy", onHand: 15, details: { parLevel: 6, storageOrder: 1 } }),
      consumable("Butter", { unit: "lb", category: "Dairy", onHand: 4, details: { storageOrder: 2 } }),
    ],
  });
}

// A count starts from Start stock count on the list, picking where.
test("counts with − / + on a phone, saves each row on its own and resumes", async ({ page }) => {
  await seed();
  const start = async () => {
    await page.goto("/#/kitchen/ingredients");
    await choose(page.getByRole("combobox", { name: "Start Stock Count" }), fridge.id);
  };
  await start();
  await expect(page.getByRole("heading", { name: `Count: ${fridge.name}` })).toBeVisible();
  const lines = page.locator(".count-line");
  await expect(lines.locator("strong")).toHaveText(["Heavy Cream", "Butter"]);
  await expect(page.getByText("0 of 2 counted")).toBeVisible();
  // In system and par stay hidden while counting.
  await expect(page.getByText(/In System/)).toHaveCount(0);

  // + and − change the number by 1; typing works.
  const cream = page.getByRole("listitem", { name: "Heavy Cream" });
  const creamCount = cream.getByRole("spinbutton", { name: "Count of Heavy Cream (qt)" });
  await creamCount.fill("11");
  await cream.getByRole("button", { name: "Increase Heavy Cream" }).click();
  await cream.getByRole("button", { name: "Increase Heavy Cream" }).click();
  await cream.getByRole("button", { name: "Decrease Heavy Cream" }).click();
  await expect(creamCount).toHaveValue("12");
  // Leaving the row saves it and shows Saved.
  await page.getByRole("listitem", { name: "Butter" }).getByRole("spinbutton").focus();
  await expect(cream.getByRole("status")).toHaveText("Saved");
  await expect(page.getByText("1 of 2 counted")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("listitem", { name: "Heavy Cream" }).getByRole("spinbutton")).toHaveValue("12");

  // Not counted hides what this count already counted; search narrows.
  await page.getByRole("button", { name: "Not Counted" }).click();
  await expect(page.getByRole("listitem", { name: "Heavy Cream" })).toHaveCount(0);
  await page.getByRole("button", { name: "All" }).click();
  await page.getByPlaceholder("Search items").fill("butter");
  await expect(lines).toHaveCount(1);
  await page.getByPlaceholder("Search items").fill("");

  // A reason from ⋯ is recorded with the count.
  const butter = page.getByRole("listitem", { name: "Butter" });
  await butter.getByRole("spinbutton", { name: "Count of Butter (lb)" }).fill("3");
  await butter.getByRole("button", { name: "More for Butter" }).click();
  await choose(butter.getByRole("combobox", { name: "Reason" }), { label: "Used" });
  await expect(butter.getByRole("status")).toHaveText("Saved");
  await expect(page.getByText("2 of 2 counted")).toBeVisible();

  // Every control fits a 390px screen without scrolling sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Resume: leave and come back to the same count.
  await page.getByRole("link", { name: "← Ingredients" }).click();
  await start();
  await expect(page.getByText("2 of 2 counted")).toBeVisible();

  // Finish lists each counted item with system, counted and difference.
  await page.getByRole("button", { name: "Finish" }).click();
  const summary = page.getByRole("dialog").getByRole("table", { name: "Counted Items" });
  await expect(summary.getByRole("row", { name: /Heavy Cream/ })).toContainText("15 qt");
  await expect(summary.getByRole("row", { name: /Heavy Cream/ })).toContainText("12 qt");
  await expect(summary.getByRole("row", { name: /Heavy Cream/ })).toContainText("−3");
  await page.getByRole("dialog").getByRole("button", { name: "Finish" }).click();
  await expect(page).toHaveURL(/#\/inventory$/);
});

test("filters a count by category on a phone without losing what was typed or hiding what Finish leaves out", async ({ page }) => {
  await seedInventory({
    items: [
      consumable("Heavy Cream", { unit: "qt", category: "Dairy", details: { storageOrder: 1 } }),
      consumable("Butter", { unit: "lb", category: "Dairy", details: { storageOrder: 2 } }),
      ...["Flour", "Rice", "Sugar"].map((name, index) =>
        consumable(name, { unit: "lb", category: "Dry Goods", details: { storageOrder: index + 3 } })),
      consumable("Mystery Jar", { details: { storageOrder: 6 } }),
    ],
  });
  await page.goto("/#/kitchen/ingredients");
  await choose(page.getByRole("combobox", { name: "Start Stock Count" }), fridge.id);
  await expect(page.getByText("0 of 6 counted")).toBeVisible();
  const lines = page.locator(".count-line");
  const category = page.getByRole("combobox", { name: "Category" });

  // A quantity typed before filtering is there once the filter is cleared.
  await page.getByRole("spinbutton", { name: "Count of Flour (lb)" }).fill("9");
  await choose(category, ["Dairy"]);
  await expect(lines.locator("strong")).toHaveText(["Heavy Cream", "Butter"]);
  await expect(page.getByText("0 of 2 counted in Dairy · 1 of 6 in all")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expectNoCrowding(page.locator(".count-controls"));
  await page.getByRole("button", { name: "Clear Filters" }).click();
  await expect(page.getByRole("spinbutton", { name: "Count of Flour (lb)" })).toHaveValue("9");

  // The filters are there after a visit elsewhere.
  await choose(category, ["Dairy"]);
  await page.getByRole("link", { name: "← Ingredients" }).click();
  await choose(page.getByRole("combobox", { name: "Start Stock Count" }), fridge.id);
  await expect(page.getByText("0 of 2 counted in Dairy · 1 of 6 in all")).toBeVisible();
  await expect(lines).toHaveCount(2);

  // Finish covers the whole count: three uncounted items are out of view.
  await page.getByRole("button", { name: "Finish" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("5 items weren't counted; their stock stays as it is.");
  await expect(dialog).toContainText("3 uncounted items are hidden by your filters.");
  await dialog.getByRole("button", { name: "Show Them" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(lines.locator("strong")).toHaveText(["Heavy Cream", "Butter", "Rice", "Sugar", "Mystery Jar"]);
});

test("the location dropdown switches to another location's count", async ({ page }) => {
  await seed();
  await page.goto("/#/kitchen/ingredients");
  await choose(page.getByRole("combobox", { name: "Start Stock Count" }), fridge.id);
  await expect(page.getByRole("heading", { name: `Count: ${fridge.name}` })).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Location" }), pantry.id);
  await expect(page.getByRole("heading", { name: `Count: ${pantry.name}` })).toBeVisible();
  await expect(page.getByRole("listitem", { name: "Heavy Cream" })).toHaveCount(0);
});

test("count mode with the editor open at 1280×800 is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto("/#/kitchen/ingredients");
  await choose(page.getByRole("combobox", { name: "Start Stock Count" }), fridge.id);
  // Starting the count saves it and then opens its page. Wait for that page:
  // while editing, a move to another page is blocked, so clicking
  // Edit page before the count opens leaves the editor on the ingredients list.
  await expect(page.getByRole("heading", { name: `Count: ${fridge.name}` })).toBeVisible();
  await startEditing(page);
  await expect(page.getByRole("button", { name: "Increase Heavy Cream" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Category" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Type" })).toBeVisible();
  await expectNoCrowding(page.locator(".count-controls"));
  await expectNoCrowding(page.getByRole("listitem", { name: "Heavy Cream" }).locator(".count-entry"));
});

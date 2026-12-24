import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { lead } from "../fixtures";
import { browserDb, seedLeads } from "../database";
import * as schema from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// Global search: the header search asks the API and opens the record.
test("global search finds a misspelled lead and opens it", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz" });
  await seedLeads([maya]);
  const queries: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/search")
      queries.push(url.searchParams.get("q") ?? "");
  });
  await page.goto("/#/");
  await page.getByRole("button", { name: "Search anything" }).click();
  const box = page.getByPlaceholder(
    "Search pages, clients, leads, events, venues, items, vendors, recipes…",
  );
  await box.fill("o");
  await expect(page.getByText("Everything, in one place")).toBeVisible();
  await box.fill("ortz");
  const result = page.getByRole("button", { name: /Maya Ortiz/ });
  await expect(result).toContainText("Lead · Bark");
  expect(queries).not.toContain("o");
  await result.click();
  await expect(
    page.getByRole("heading", { name: "Maya Ortiz", level: 1 }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Search anything" }).click();
  await box.fill("nobody");
  await expect(page.getByText("No matching pages or records")).toBeVisible();
});

// A recipe is found from the header search, typo and all, and opens.
test("global search finds a misspelled recipe and opens its page", async ({ page }) => {
  const [recipe] = await browserDb((db) =>
    db
      .insert(schema.recipes)
      .values({ name: "Tuscan Chicken", category: "Mains" })
      .returning({ id: schema.recipes.id }),
  );
  await page.goto("/#/");
  await page.getByRole("button", { name: "Search anything" }).click();
  await page
    .getByPlaceholder("Search pages, clients, leads, events, venues, items, vendors, recipes…")
    .fill("tuscan chiken");
  const result = page.getByRole("button", { name: /Tuscan Chicken/ });
  await expect(result).toContainText("Recipe · Mains");
  await result.click();
  await expect(page).toHaveURL(new RegExp(`#/recipes/${recipe.id}$`));
  await expect(
    page.getByRole("heading", { name: "Tuscan Chicken", level: 1 }),
  ).toBeVisible();
});

const openSearch = async (page: import("@playwright/test").Page) => {
  await page.getByRole("button", { name: "Search anything" }).click();
  return page.getByPlaceholder("Search pages, clients, leads, events, venues, items, vendors, recipes…");
};

test("global search finds the app's pages by name and opens them", async ({ page }) => {
  await page.goto("/#/");
  for (const [typed, name, address] of [
    ["contracts", "Contracts", /#\/leads\/contracts$/],
    ["pricing", "Pricing", /#\/sales\/pricing$/],
    ["clients", "Clients", /#\/sales\/network\?view=clients$/],
    ["past events", "Past Events", /#\/sales\/past-events$/],
  ] as const) {
    const box = await openSearch(page);
    await box.fill(typed);
    await page.getByRole("region", { name: "Pages" }).getByRole("button", { name: `${name} · Sales`, exact: true }).click();
    await expect(page, typed).toHaveURL(address);
    await expect(box).toHaveCount(0);
  }
});

test("a page and a record that match are both listed, pages first, and the arrow keys reach both", async ({ page }) => {
  await seedLeads([lead({ name: "Pricing Example" })]);
  await page.goto("/#/");
  const box = await openSearch(page);
  await box.fill("pricing");
  const results = page.locator(".search-result");
  await expect(results).toHaveCount(2);
  await expect(results.first()).toContainText("Pricing · Sales");
  await expect(results.nth(1)).toContainText("Pricing Example");
  await box.press("ArrowDown");
  await expect(results.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(results.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Pricing Example", level: 1 })).toBeVisible();
});

databaseTest("a role that can't open Pricing isn't offered it", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "part_time_staff")!.id });
  await page.goto("/#/");
  const box = await openSearch(page);
  await box.fill("pricing");
  await expect(page.getByText("No matching pages or records")).toBeVisible();
  await box.fill("time tracking");
  await expect(page.getByRole("region", { name: "Pages" })).toContainText("Time Tracking · Sales");
});

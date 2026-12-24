import { test, expect, type Page } from "../auth-fixture";
import { chairs } from "../fixtures";
import { seedInventory } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// A table's first load shows its header and still grey rows in the table's
// row height, busy and announced once, and the rows replace them in a card of
// the same height.

// Holds every matching API response until release() is called.
async function holdResponses(page: Page, pattern: string) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(pattern, async (route) => { await gate; await route.continue(); });
  return () => release();
}

const chair = (index: number) =>
  ({ ...chairs(), id: `c0000000-0000-4000-8000-00000000071${index}`, code: `CH-71${index}`, name: `Chair ${index}` });

test("Inventory: a slow first load shows the header and still grey rows, busy, and the rows take the same height", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [chair(1), chair(2), chair(3)] });
  await page.goto("/#/inventory");
  const card = page.locator(".table-card");
  await expect(card.locator("tbody tr")).toHaveCount(3);

  // Reloaded with a slow answer: the table draws the three rows it last showed.
  const release = await holdResponses(page, "**/api/inventory/items?**");
  await page.reload();
  const placeholder = card.locator("tbody.placeholder-body");
  await expect(placeholder).toHaveClass(/placeholder--shown/);
  await expect(placeholder.locator("tr")).toHaveCount(3);
  await expect(card.locator("thead")).toContainText("Name");
  await expect(card.locator("thead")).toContainText("On Hand");
  // One busy region with one status line; the grey rows are hidden from screen readers.
  await expect(card).toHaveAttribute("aria-busy", "true");
  await expect(card.getByRole("status")).toHaveCount(1);
  await expect(placeholder).toHaveAttribute("aria-hidden", "true");
  // Nothing in it moves.
  expect(await card.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await placeholder.locator(".placeholder-bar").first().evaluate((bar) => getComputedStyle(bar).animationName)).toBe("none");
  const before = (await card.boundingBox())!.height;

  release();
  await expect(placeholder).toHaveCount(0);
  await expect(card.locator("tbody tr")).toHaveCount(3);
  await expect(card).not.toHaveAttribute("aria-busy");
  const after = (await card.boundingBox())!.height;
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});

test("Inventory: the placeholder's header is not crowded with the editor open at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: [chair(1)] });
  const release = await holdResponses(page, "**/api/inventory/items?**");
  await page.goto("/#/inventory");
  await startEditing(page);
  const card = page.locator(".table-card");
  await expect(card.locator("tbody.placeholder-body.placeholder--shown")).toBeVisible();
  await expect(card.locator("thead")).toBeVisible();
  await expectNoCrowding(card.locator("thead"));
  release();
  await expect(card.locator("tbody tr")).toHaveCount(1);
});

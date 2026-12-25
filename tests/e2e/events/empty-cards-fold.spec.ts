import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { pageLoaded } from "../loading";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { boxOf, eventColumnsDoc, putLayout, viewBlock } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";

// A card with nothing in it (the Menu of an event with neither food nor drinks)
// keeps its place and shows the shared empty look, folded, unfolded and after a
// reload.
test.use({ openCards: false, viewport: { width: 1280, height: 800 } });

const KEY = "events.detail";
const cardOf = (page: Page, id: string) => viewBlock(page, KEY, id);
const all = (page: Page, name: "Collapse" | "Expand") => page.getByRole("button", { name, exact: true });

// The default page with Menu above Notes in the left column.
function menuFirst() {
  const doc = eventColumnsDoc();
  const sub: Record<string, number> = { "kitchen-menu": 0, "event-notes": 1, "guest-restrictions": 2 };
  return { ...doc, blocks: doc.blocks.map((block) => (block.id in sub ? { ...block, sub: sub[block.id] } : block)) };
}

test("an empty card stays in its place through folding, Collapse, Expand and a reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.update(s.events).set({ cardTabs: { food: false, drinks: false } }));
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator(".at-a-glance")).toBeVisible();
  expect((await putLayout(page, KEY, menuFirst())).status).toBe(200);
  await page.reload();
  await expect(cardOf(page, "kitchen-menu").getByRole("button", { name: "Fold Menu", exact: true })).toBeVisible();
  await pageLoaded(page);
  const empty = cardOf(page, "kitchen-menu");
  const other = cardOf(page, "event-notes");
  await expect(empty.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(empty.locator(".empty-state")).toContainText("This event has no food or drinks.");
  const open = await boxOf(empty);
  const below = async () => (await boxOf(other)).y - (await boxOf(empty)).y;
  const apart = await below();
  expect(open.height).toBeGreaterThan(120);

  await empty.getByRole("button", { name: "Fold Menu", exact: true }).click();
  await expect(empty.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(empty.locator(".empty-state")).toBeHidden();
  await empty.getByRole("button", { name: "Unfold Menu", exact: true }).click();
  await expect(empty.locator(".empty-state")).toBeVisible();
  await expect.poll(async () => Math.abs((await boxOf(empty)).height - open.height)).toBeLessThanOrEqual(1);
  await expect.poll(async () => Math.abs((await below()) - apart)).toBeLessThanOrEqual(1);

  await all(page, "Collapse").click();
  await expect(all(page, "Expand")).toBeVisible();
  await all(page, "Expand").click();
  await expect(empty.locator(".empty-state")).toBeVisible();
  await expect.poll(async () => Math.abs((await below()) - apart)).toBeLessThanOrEqual(1);

  // Folded, it is still there, folded, after a reload.
  await empty.getByRole("button", { name: "Fold Menu", exact: true }).click();
  await page.reload();
  await expect(empty.getByRole("button", { name: "Unfold Menu", exact: true })).toBeVisible();
  await expect(empty.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(empty.locator(".empty-state")).toBeHidden();
});

import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { boxOf, builtin, putLayout, row, rowsDoc, viewBlock } from "../settings/page-grid-helpers";

// A card with nothing in it (an event with no payment suggestions) keeps its
// place and shows the shared empty look, folded, unfolded and after a reload.
test.use({ openCards: false, viewport: { width: 1280, height: 800 } });

const KEY = "events.payments";
const ids = ["suggestions", "schedule"] as const;
const cardOf = (page: Page, id: string) => viewBlock(page, KEY, id);
const all = (page: Page, name: "Collapse" | "Expand") => page.getByRole("button", { name, exact: true });

async function openPayments(page: Page) {
  await expect(cardOf(page, "suggestions").getByRole("button", { name: /^(Fold|Unfold) Payment suggestions$/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

test("an empty card stays in its place through folding, Collapse, Expand and a reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator(".at-a-glance")).toBeVisible();
  expect((await putLayout(page, KEY, rowsDoc([row([10000], 3000), row([10000], 3000)], ids.map((id, y) => builtin(id, 0, y))))).status).toBe(200);
  await page.reload();
  // Payments itself starts folded with the event's other cards. Expand opens the
  // cards on the page, so the ones that load later (the pull lists) come first.
  await expect(viewBlock(page, "events.detail", "payments")).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (await all(page, "Expand").waitFor({ timeout: 10_000 }).then(() => true, () => false)) await all(page, "Expand").click();
  await openPayments(page);
  const empty = cardOf(page, "suggestions");
  const other = cardOf(page, "schedule");
  await expect(empty.getByRole("heading", { name: "Payment suggestions" })).toBeVisible();
  await expect(empty.locator(".empty-state")).toContainText("Nothing here yet.");
  const open = await boxOf(empty);
  const below = async () => (await boxOf(other)).y - (await boxOf(empty)).y;
  const apart = await below();
  expect(open.height).toBeGreaterThan(120);

  await empty.getByRole("button", { name: "Fold Payment suggestions", exact: true }).click();
  await expect(empty.locator(".organizer-fold__title")).toHaveText("Payment suggestions");
  await expect(empty.locator(".empty-state")).toBeHidden();
  await empty.getByRole("button", { name: "Unfold Payment suggestions", exact: true }).click();
  await expect(empty.locator(".empty-state")).toBeVisible();
  await expect.poll(async () => Math.abs((await boxOf(empty)).height - open.height)).toBeLessThanOrEqual(1);
  await expect.poll(async () => Math.abs((await below()) - apart)).toBeLessThanOrEqual(1);

  await all(page, "Collapse").click();
  await expect(all(page, "Expand")).toBeVisible();
  await all(page, "Expand").click();
  await expect(empty.locator(".empty-state")).toBeVisible();
  await expect.poll(async () => Math.abs((await below()) - apart)).toBeLessThanOrEqual(1);

  // Folded, it is still there, folded, after a reload.
  await empty.getByRole("button", { name: "Fold Payment suggestions", exact: true }).click();
  await page.reload();
  await expect(empty.getByRole("button", { name: "Unfold Payment suggestions", exact: true })).toBeVisible();
  await expect(empty.locator(".organizer-fold__title")).toHaveText("Payment suggestions");
});

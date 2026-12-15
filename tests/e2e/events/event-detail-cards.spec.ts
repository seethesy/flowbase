import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { boxOf, edit, namedBlock, save, viewBlock } from "../settings/page-grid-helpers";

// Event details, Notes and the Venue are three cards,
// each its own block: placed, folded and saved on its own.
const KEY = "events.detail";
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
// The lead's cards load after the event's and go above Event details, moving
// the other blocks down a row; wait for them before moving or measuring.
const settled = (page: import("@playwright/test").Page) => expect(card(page, "Client")).toBeVisible();

test("each card is its own block: Notes moves below the Venue and stays after reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Event details")).toBeVisible();
  await settled(page);
  await edit(page);
  for (const name of ["Event details", "Notes", "Venue"]) await expect(namedBlock(page, KEY, name)).toHaveCount(1);
  // The log dropped onto Notes' cell takes it, and Notes moves down
  // into a new row directly below.
  const logFrame = namedBlock(page, KEY, "Venue");
  await logFrame.focus();
  await logFrame.press("Space");
  await logFrame.press("ArrowUp");
  await logFrame.press("Enter");
  await save(page);
  await page.reload();
  await expect(viewBlock(page, KEY, "event-notes")).toBeVisible();
  await settled(page);
  const [details, log, moved] = await Promise.all([
    boxOf(viewBlock(page, KEY, "event-details")),
    boxOf(viewBlock(page, KEY, "venue")),
    boxOf(viewBlock(page, KEY, "event-notes")),
  ]);
  expect(log.y).toBeGreaterThan(details.y);
  expect(moved.y).toBeGreaterThan(log.y);
});

test("folding one of the three cards leaves the others open", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page, "Notes").getByRole("button", { name: "Fold Notes" }).click();
  await expect(card(page, "Notes").getByRole("button", { name: "Unfold Notes" })).toHaveAttribute("aria-expanded", "false");
  await expect(card(page, "Event details").getByRole("button", { name: "Fold Event details" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[data-block-id="venue"], [data-hub-section="communication_log"]').first()).toBeVisible();
});

// The Inventory section's cards are blocks of their own (there is
// no Bar plan card).
test("each Inventory card is its own block: Consumable needs moves above Equipment holds and stays after reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  // No Event details card on the ops page.
  await expect(card(page, "Event details")).toHaveCount(0);
  // Once booked the lead cards sit inside the one Lead card.
  await expect(card(page, "Lead contact").last()).toBeVisible();
  await edit(page);
  for (const name of ["Equipment holds", "Vendor rental requests", "Consumable needs"])
    await expect(namedBlock(page, "events.operations", name)).toHaveCount(1);
  await expect(namedBlock(page, "events.operations", "Bar plan")).toHaveCount(0);
  const needs = namedBlock(page, "events.operations", "Consumable needs");
  await needs.focus();
  await needs.press("Space");
  for (let step = 0; step < 2; step += 1) await needs.press("ArrowUp");
  await needs.press("Enter");
  // The cards' order as placed, top to bottom.
  const names = { "equipment-holds": "Equipment holds", "rental-requests": "Vendor rental requests",
    "consumable-needs": "Consumable needs" } as const;
  const ids = Object.keys(names) as (keyof typeof names)[];
  const order = async (box: (id: keyof typeof names) => Promise<{ y: number }>) => {
    const ys = await Promise.all(ids.map(async (id) => [id, (await box(id)).y] as const));
    return ys.sort((a, b) => a[1] - b[1]).map(([id]) => id);
  };
  const placed = await order((id) => boxOf(namedBlock(page, "events.operations", names[id])));
  expect(placed.indexOf("consumable-needs")).toBeLessThan(placed.indexOf("equipment-holds"));
  await save(page);
  await page.reload();
  // Once booked the lead cards sit inside the one Lead card.
  await expect(card(page, "Lead contact").last()).toBeVisible();
  await viewBlock(page, "events.operations", "consumable-needs").scrollIntoViewIfNeeded();
  // Kept after reload.
  expect(await order((id) => boxOf(viewBlock(page, "events.operations", id)))).toEqual(placed);
});

test("folding one Inventory card leaves the others as they were", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  // The lead's cards load last and re-mount the blocks around them; wait for
  // them before scrolling, as the test above does.
  await expect(card(page, "Lead contact").last()).toBeVisible();
  // The blocks can still re-mount after that, so scroll again until the
  // heading stays attached.
  await expect(async () => {
    await page.getByRole("heading", { name: "Consumable needs", exact: true }).scrollIntoViewIfNeeded({ timeout: 2_000 });
  }).toPass();
  // Specs see every card open (auth-fixture); folding Consumable needs folds only it.
  await card(page, "Consumable needs").getByRole("button", { name: "Fold Consumable needs" }).click();
  await expect(card(page, "Consumable needs").getByRole("button", { name: "Unfold Consumable needs" })).toHaveAttribute("aria-expanded", "false");
  for (const name of ["Equipment holds", "Vendor rental requests"])
    await expect(card(page, name).getByRole("button", { name: `Fold ${name}` })).toHaveAttribute("aria-expanded", "true");
});

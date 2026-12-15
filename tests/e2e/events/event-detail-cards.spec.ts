import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { boxOf, edit, editBlock, eventColumnsDoc, namedBlock, px, putLayout, save, viewBlock, viewGrid } from "../settings/page-grid-helpers";
import { cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// FLOW-429: Event details, Notes and the Venue are three cards,
// each its own block: placed, folded and saved on its own.
const KEY = "events.detail";
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
// The lead's cards load after the event's and go above Event details, moving
// the other blocks down a row; wait for them before moving or measuring.
const settled = (page: import("@playwright/test").Page) => expect(card(page, "Client")).toBeVisible();

test("each card is its own block: Notes moves below the Venue and stays after reload (AC1)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Event details")).toBeVisible();
  await settled(page);
  await edit(page);
  for (const name of ["Event details", "Notes", "Venue"]) await expect(namedBlock(page, KEY, name)).toHaveCount(1);
  // FLOW-591: the log dropped onto Notes' cell takes it, and Notes moves down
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

test("folding one of the three cards leaves the others open (AC3)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page, "Notes").getByRole("button", { name: "Fold Notes" }).click();
  await expect(card(page, "Notes").getByRole("button", { name: "Unfold Notes" })).toHaveAttribute("aria-expanded", "false");
  await expect(card(page, "Event details").getByRole("button", { name: "Fold Event details" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[data-block-id="venue"], [data-hub-section="communication_log"]').first()).toBeVisible();
});

// FLOW-452: the Inventory section's cards are blocks of their own (FLOW-487
// retired the Bar plan card).
test("each Inventory card is its own block: Consumable needs moves above Equipment holds and stays after reload (AC1)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  // FLOW-718: no Event details card on the ops page.
  await expect(card(page, "Event details")).toHaveCount(0);
  // FLOW-718: once booked the lead cards sit inside the one Lead card.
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
  // FLOW-718: once booked the lead cards sit inside the one Lead card.
  await expect(card(page, "Lead contact").last()).toBeVisible();
  await viewBlock(page, "events.operations", "consumable-needs").scrollIntoViewIfNeeded();
  // Kept after reload.
  expect(await order((id) => boxOf(viewBlock(page, "events.operations", id)))).toEqual(placed);
});

test("folding one Inventory card leaves the others as they were (AC3)", async ({ page }) => {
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

// FLOW-849: a card a saved layout never placed joins it at the foot of the
// right column, and nothing above it moves. The event page saved in its two
// columns without Influencers, opened on a marketing event (which shows it).
// Every card of the page's grid, in page coordinates, at one moment.
const placedBoxes = (page: import("@playwright/test").Page) =>
  viewGrid(page, KEY).evaluate((grid) => Object.fromEntries(
    [...grid.querySelectorAll(":scope > .grid-line > [data-block-id], :scope > .grid-line > .grid-stack > .grid-subrow > [data-block-id]")].map((element) => {
      const box = element.getBoundingClientRect();
      return [element.getAttribute("data-block-id")!, { x: box.x + window.scrollX, y: box.y + window.scrollY, width: box.width, height: box.height }];
    }),
  ));

test("FLOW-849 AC1, AC2: a new card joins a saved two-column layout last in the right column; nothing above the fold moves", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), marketing: true }] });
  await page.goto(`/#/events/${fallGala().id}`);
  // Before the card existed: the same layout with Influencers placed but hidden.
  expect((await putLayout(page, KEY, eventColumnsDoc({ hide: ["influencers"] }))).status).toBe(200);
  await page.reload();
  await settled(page);
  await expect(viewBlock(page, KEY, "staff")).toBeVisible();
  await expect(viewBlock(page, KEY, "influencers")).toHaveCount(0);
  const before = await placedBoxes(page);

  expect((await putLayout(page, KEY, eventColumnsDoc({ leave: ["influencers"] }))).status).toBe(200);
  await page.reload();
  await settled(page);
  const influencers = viewBlock(page, KEY, "influencers");
  await expect(influencers).toBeVisible();
  await expect(influencers).toContainText("No influencers tagged");
  const after = await placedBoxes(page);
  // AC1: in the right column (Client's), under every other card there.
  const joined = after.influencers;
  expect(Math.abs(joined.x - after.client.x)).toBeLessThanOrEqual(1);
  for (const [id, box] of Object.entries(after))
    if (id !== "influencers" && Math.abs(box.x - joined.x) <= 1) expect(joined.y, `under ${id}`).toBeGreaterThanOrEqual(box.y + box.height - 1);
  // The right column's last sub-row holds it.
  await expect(viewGrid(page, KEY).locator(":scope > .grid-line > .grid-stack").last().locator(":scope > .grid-subrow").last().locator('[data-block-id="influencers"]')).toHaveCount(1);
  // AC2: every card that started above the fold (800px) is where it was.
  const aboveFold = Object.entries(before).filter(([, box]) => box.y < 800);
  expect(aboveFold.length).toBeGreaterThan(2);
  for (const [id, box] of aboveFold) {
    expect(Math.abs(after[id].x - box.x), `${id} x`).toBeLessThanOrEqual(1);
    expect(Math.abs(after[id].y - box.y), `${id} y`).toBeLessThanOrEqual(1);
  }
});

// FLOW-850 R6: on a record page a card in a column is as tall as its own
// content, its line's set height at least, and isn't stretched to match the
// other column; the columns start level. With or without a saved layout.
// The top of each column's first card, at one moment.
const columnTops = (page: import("@playwright/test").Page) =>
  viewGrid(page, KEY).evaluate((grid) =>
    [...grid.querySelectorAll(":scope > .grid-line > .grid-stack")].map((stack) => stack.querySelector("[data-block-id]")!.getBoundingClientRect().y));

test("FLOW-850 AC3: with no saved layout Payments is as tall as its content, and the columns start level", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await settled(page);
  const payments = viewBlock(page, KEY, "payments");
  await expect(payments.getByText("No payments recorded.")).toBeVisible();
  // The other cards finish loading after Payments shows; measure together.
  await expect(async () => {
    const tops = await columnTops(page);
    expect(tops).toHaveLength(2);
    expect(Math.abs(tops[0] - tops[1])).toBeLessThanOrEqual(1);
    expect((await boxOf(payments)).height).toBeLessThanOrEqual(320);
  }).toPass({ timeout: 10_000 });
  // The card itself, not only its block, stops under its content.
  expect((await boxOf(card(page, "Payments"))).height).toBeLessThanOrEqual(320);
});

test("FLOW-850 AC7: a height set by hand in a saved layout is kept; the editor at 1280×800 isn't crowded", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // The page saved in its two columns, Payments' line set to 50% (450 px),
  // taller than its content.
  expect((await putLayout(page, KEY, eventColumnsDoc({ heights: { payments: 5000 } }))).status).toBe(200);
  await page.reload();
  await settled(page);
  const payments = viewBlock(page, KEY, "payments");
  await expect(payments.getByText("No payments recorded.")).toBeVisible();
  await expect(async () => {
    const tops = await columnTops(page);
    expect(tops).toHaveLength(2);
    expect(Math.abs(tops[0] - tops[1])).toBeLessThanOrEqual(1);
    // Payments keeps the height set for it, its card covering the whole line.
    const block = await boxOf(payments);
    expect(block.height).toBeGreaterThanOrEqual(px(5000) - 1);
    expect(Math.abs((await boxOf(card(page, "Payments"))).height - block.height)).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 10_000 });
  // The editor open on the same page: nothing in the Payments frame is crowded.
  await edit(page);
  const frame = editBlock(page, KEY, "payments");
  await expect(frame).toBeVisible();
  await expectNoCrowding(frame);
  await cancelEditing(page);
});

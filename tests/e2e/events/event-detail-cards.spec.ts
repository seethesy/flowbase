import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { boxOf, edit, editBlock, eventColumnsDoc, namedBlock, px, putLayout, save, viewBlock, viewGrid } from "../settings/page-grid-helpers";
import { cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Notes, Menu, Staffing, Pull List and Financials are blocks of their own:
// placed, folded and saved one by one.
const KEY = "events.detail";
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
// The Pull List card comes in once the event's pull lists have loaded, moving
// what is under it; wait for it before moving or measuring.
const settled = (page: import("@playwright/test").Page) => expect(card(page, "Pull List")).toBeVisible();

test("each card is its own block: Menu moves above Notes and stays after reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Notes")).toBeVisible();
  await settled(page);
  await edit(page);
  for (const name of ["Notes", "Menu", "Staffing", "Pull List", "Financials"]) await expect(namedBlock(page, KEY, name)).toHaveCount(1);
  // Menu dropped onto Notes' cell takes it, and Notes moves down into a new
  // row directly below.
  const menuFrame = namedBlock(page, KEY, "Menu");
  await menuFrame.focus();
  await menuFrame.press("Space");
  await menuFrame.press("ArrowUp");
  await menuFrame.press("Enter");
  await save(page);
  await page.reload();
  await expect(viewBlock(page, KEY, "event-notes")).toBeVisible();
  await settled(page);
  const [glance, menu, moved] = await Promise.all([
    boxOf(viewBlock(page, KEY, "at-a-glance")),
    boxOf(viewBlock(page, KEY, "kitchen-menu")),
    boxOf(viewBlock(page, KEY, "event-notes")),
  ]);
  expect(menu.y).toBeGreaterThan(glance.y);
  expect(moved.y).toBeGreaterThan(menu.y);
});

test("folding one card leaves the others open", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page, "Notes").getByRole("button", { name: "Fold Notes" }).click();
  await expect(card(page, "Notes").getByRole("button", { name: "Unfold Notes" })).toHaveAttribute("aria-expanded", "false");
  for (const name of ["Menu", "Staffing", "Pull List", "Financials"])
    await expect(card(page, name).getByRole("button", { name: `Fold ${name}`, exact: true })).toHaveAttribute("aria-expanded", "true");
});

// The Inventory section's cards are blocks of their own (there is
// no Bar plan card).
test("each Inventory card is its own block: Consumable needs moves above Equipment holds and stays after reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  // The lead's cards are on the lead's page, not here.
  await expect(card(page, "Consumable needs")).toBeVisible();
  await expect(card(page, "Lead contact")).toHaveCount(0);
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
  await expect(card(page, "Consumable needs")).toBeVisible();
  await viewBlock(page, "events.operations", "consumable-needs").scrollIntoViewIfNeeded();
  // Kept after reload.
  expect(await order((id) => boxOf(viewBlock(page, "events.operations", id)))).toEqual(placed);
});

test("folding one Inventory card leaves the others as they were", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  // The blocks can re-mount as the page loads, so scroll again until the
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

// A card a saved layout never placed joins it at the foot of the
// right column, and nothing above it moves. The event page saved without
// Influencers, opened on a marketing event (which shows it).
// Every card of the page's grid, in page coordinates, at one moment.
const placedBoxes = (page: import("@playwright/test").Page) =>
  viewGrid(page, KEY).evaluate((grid) => Object.fromEntries(
    [...grid.querySelectorAll(":scope > .grid-line > [data-block-id], :scope > .grid-line > .grid-stack > .grid-subrow > [data-block-id]")].map((element) => {
      const box = element.getBoundingClientRect();
      return [element.getAttribute("data-block-id")!, { x: box.x + window.scrollX, y: box.y + window.scrollY, width: box.width, height: box.height }];
    }),
  ));

test("a new card joins a saved two-column layout last in the right column; nothing above the fold moves", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), marketing: true }] });
  await page.goto(`/#/events/${fallGala().id}`);
  // The columns are set to end below the fold, so the rows under them are too.
  const heights = { "event-notes": 3500, "kitchen-menu": 4500, staff: 3500, "pull-list": 4500 };
  // Before the card existed: the same layout with Influencers placed but hidden.
  expect((await putLayout(page, KEY, eventColumnsDoc({ hide: ["influencers"], heights }))).status).toBe(200);
  await page.reload();
  await settled(page);
  await expect(viewBlock(page, KEY, "staff")).toBeVisible();
  await expect(viewBlock(page, KEY, "influencers")).toHaveCount(0);
  const before = await placedBoxes(page);

  expect((await putLayout(page, KEY, eventColumnsDoc({ leave: ["influencers"], heights }))).status).toBe(200);
  await page.reload();
  await settled(page);
  const influencers = viewBlock(page, KEY, "influencers");
  await expect(influencers).toBeVisible();
  await expect(influencers).toContainText("No influencers tagged");
  const after = await placedBoxes(page);
  // In the right column (Staffing's), under every other card there.
  const joined = after.influencers;
  expect(Math.abs(joined.x - after.staff.x)).toBeLessThanOrEqual(1);
  for (const [id, box] of Object.entries(after))
    if (id !== "influencers" && Math.abs(box.x - joined.x) <= 1) expect(joined.y, `under ${id}`).toBeGreaterThanOrEqual(box.y + box.height - 1);
  // The right column's last sub-row holds it.
  await expect(viewGrid(page, KEY).locator(":scope > .grid-line > .grid-stack").last().locator(":scope > .grid-subrow").last().locator('[data-block-id="influencers"]')).toHaveCount(1);
  // Every card that started above the fold (800px) is where it was.
  const aboveFold = Object.entries(before).filter(([, box]) => box.y < 800);
  expect(aboveFold.length).toBeGreaterThan(2);
  for (const [id, box] of aboveFold) {
    expect(Math.abs(after[id].x - box.x), `${id} x`).toBeLessThanOrEqual(1);
    expect(Math.abs(after[id].y - box.y), `${id} y`).toBeLessThanOrEqual(1);
  }
});

// The top and the bottom of each column, at one moment.
const columnEdges = (page: import("@playwright/test").Page) =>
  viewGrid(page, KEY).evaluate((grid) =>
    [...grid.querySelectorAll(":scope > .grid-line > .grid-stack")].map((stack) => {
      const cards = [...stack.querySelectorAll("section.panel")].map((element) => element.getBoundingClientRect());
      return { top: Math.min(...cards.map((box) => box.top)), bottom: Math.max(...cards.map((box) => box.bottom)) };
    }));

test("with no saved layout the two columns start and end level, and Financials spans the page under them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await settled(page);
  await expect(viewBlock(page, KEY, "financials")).toBeVisible();
  // The other cards finish loading after the page shows; measure together.
  await expect(async () => {
    const edges = await columnEdges(page);
    expect(edges).toHaveLength(2);
    expect(Math.abs(edges[0].top - edges[1].top)).toBeLessThanOrEqual(1);
    expect(Math.abs(edges[0].bottom - edges[1].bottom)).toBeLessThanOrEqual(1);
    const [notes, menu, staff, pull, financials] = await Promise.all(
      ["event-notes", "kitchen-menu", "staff", "pull-list", "financials"].map((id) => boxOf(viewBlock(page, KEY, id))));
    // Notes then Menu on the left, Staffing then Pull List on the right.
    expect(Math.abs(notes.x - menu.x)).toBeLessThanOrEqual(1);
    expect(menu.y).toBeGreaterThan(notes.y);
    expect(Math.abs(staff.x - pull.x)).toBeLessThanOrEqual(1);
    expect(pull.y).toBeGreaterThan(staff.y);
    expect(staff.x).toBeGreaterThan(notes.x + notes.width);
    // Financials runs from the left column's edge to the right one's.
    expect(financials.y).toBeGreaterThanOrEqual(menu.y + menu.height);
    expect(Math.abs(financials.x - notes.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(financials.x + financials.width - (staff.x + staff.width))).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 10_000 });
});

test("a height set by hand in a saved layout is kept; the editor at 1280×800 isn't crowded", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // The page saved in its two columns, the Pull List's line set to 50%
  // (450 px), taller than its content.
  expect((await putLayout(page, KEY, eventColumnsDoc({ heights: { "pull-list": 5000 } }))).status).toBe(200);
  await page.reload();
  await settled(page);
  const pull = viewBlock(page, KEY, "pull-list");
  await expect(async () => {
    const edges = await columnEdges(page);
    expect(edges).toHaveLength(2);
    expect(Math.abs(edges[0].top - edges[1].top)).toBeLessThanOrEqual(1);
    // The card keeps the height set for it and covers the whole line.
    const block = await boxOf(pull);
    expect(block.height).toBeGreaterThanOrEqual(px(5000) - 1);
    expect(Math.abs((await boxOf(card(page, "Pull List"))).height - block.height)).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 10_000 });
  // The editor open on the same page: nothing in the card's frame is crowded.
  await edit(page);
  const frame = editBlock(page, KEY, "pull-list");
  await expect(frame).toBeVisible();
  await expectNoCrowding(frame);
  await cancelEditing(page);
});

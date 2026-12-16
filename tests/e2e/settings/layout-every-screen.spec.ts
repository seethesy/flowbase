import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import type { Page } from "@playwright/test";
import { seedUsers } from "../../../worker/db/seed";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { halfWidthAndMove, gridRow } from "./page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { startEditing, saveAndExit, saveChanges, blockTab, inspectorTab, phoneToggle, styleSection } from "../live-edit";

// Against the real Worker and database, on the page grid
// (version 5): a block's row gets a second column (the block half
// width) and the block moves into it with the keyboard, the new style options
// save for everyone, and phones keep the arrangement while dropping the
// blocks hidden on phone.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const manager = seedUsers.find((user) => user.role === "sales_manager") ?? salesperson;

// The right column of two in its row, as the inline style the browser
// serializes.
const halfWidth = /grid-column: 2 \/ span 1;/;

const block = (page: Page, pageKey: string, id: string) =>
  page.locator(`.page-grid[data-page-layout="${pageKey}"] > .grid-line > [data-block-id="${id}"]`);

async function save(page: Page) {
  await saveAndExit(page);
}

const screens = [
  { title: "Events overview", path: "/#/events/overview", pageKey: "calendar.page", id: "calendar", name: "Calendar" },
  { title: "Tasks", path: "/#/tasks", pageKey: "tasks.dashboard", id: "my-tasks", name: "My tasks" },
  { title: "Recipes", path: "/#/recipes", pageKey: "recipes.list", id: "list", name: "List" },
  // /proposals is the file library; the Sales tracker moved to /sales.
  { title: "Proposals list", path: "/#/proposals", pageKey: "proposals.library", id: "files", name: "Proposal files" },
  { title: "Sales tracker", path: "/#/sales/analytics", pageKey: "sales.tracker", id: "table", name: "Sales table" },
];

for (const screen of screens)
  test(`moves and resizes a card on ${screen.title} for everyone`, async ({ page, browser, isMobile }) => {
    test.skip(isMobile, "The phone has its own 390px test.");
    await page.goto(screen.path);
    await startEditing(page);
    await halfWidthAndMove(page, screen.pageKey, screen.name);
    await save(page);
    await expect(block(page, screen.pageKey, screen.id)).toHaveAttribute("style", halfWidth);
    const placed = await block(page, screen.pageKey, screen.id).getAttribute("style");

    const context = await browser.newContext();
    const other = await context.newPage();
    await mockBrowserAuth(other, { userId: manager.id });
    await other.goto(screen.path);
    const seen = block(other, screen.pageKey, screen.id);
    await expect(seen).toHaveAttribute("style", halfWidth);
    expect(await seen.getAttribute("style")).toBe(placed);
    await context.close();
  });

test("moves a card on an event tab without moving the tab", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone has its own 390px test.");
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.update(s.events).set({ status: "preparation" }).where(eq(s.events.id, fallGala().id)));
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.getByRole("heading", { name: "Closeout and returns" })).toBeVisible();
  await startEditing(page);
  await halfWidthAndMove(page, "events.closeout", "Final notes");
  await save(page);
  await expect(block(page, "events.closeout", "finish")).toHaveAttribute("style", halfWidth);
  await page.reload();
  await expect(block(page, "events.closeout", "finish")).toHaveAttribute("style", halfWidth);
  await expect(page.getByRole("textbox", { name: "Final notes" })).toBeVisible();
});

test("saves the new style options and Default look restores the card", async ({ page, browser }) => {
  await page.goto("/#/recipes");
  await startEditing(page);
  const style = await blockTab(page, "List", "Style");
  await style.getByRole("group", { name: "Presets" }).getByRole("button", { name: "Stripe", exact: true }).click();
  const card = await styleSection(style, "Card");
  await card.getByRole("group", { name: "Corners" }).getByRole("button", { name: "0 px" }).click();
  // Changing an option below the preset shows it as Custom.
  await expect(style.getByRole("group", { name: "Presets" }).getByRole("status")).toHaveText("Custom");
  // Spacing lives in the Layout tab; Compact saves exact px.
  const layout = await inspectorTab(page, "Layout");
  await layout.getByRole("group", { name: "Spacing" }).getByRole("button", { name: "Compact" }).click();
  await inspectorTab(page, "Style");
  const title = await styleSection(style, "Title");
  await title.getByRole("group", { name: "Title size" }).getByRole("button", { name: "L", exact: true }).click();
  await (await styleSection(style, "Card")).getByRole("button", { name: "No border" }).click();
  // Low contrast is refused before saving.
  await styleSection(style, "Text");
  await style.getByRole("button", { name: "Pick text color", exact: true }).click();
  await style.getByRole("textbox", { name: "Text color hex" }).fill("#eef3ee");
  await expect(style.getByRole("alert")).toContainText("hard to read");
  await expect(saveChanges(page)).toBeDisabled();
  await style.getByRole("textbox", { name: "Text color hex" }).fill("#1f2a24");
  await expect(style.getByRole("alert")).toHaveCount(0);
  await save(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/recipes");
  const list = block(other, "recipes.list", "list");
  for (const name of ["layout-custom-radius", "layout-custom-padding", "layout-title-large", "layout-border-none", "layout-preset-stripe"])
    await expect(list).toHaveClass(new RegExp(name));
  await context.close();

  await startEditing(page);
  await (await blockTab(page, "List", "Style")).getByRole("button", { name: "Default look" }).click();
  await save(page);
  await expect(block(page, "recipes.list", "list")).not.toHaveClass(/layout-radius|layout-styled|layout-preset/);
});

test.describe("on a phone", () => {
  test("keeps the saved arrangement and drops only the blocks hidden on phone, their cells left empty", async ({ page, browser }) => {
    await page.goto("/#/tasks");
    await startEditing(page);
    // Two columns in My tasks' row (each row has its own columns):
    // My tasks half width on desktop and on a phone alike.
    const label = await page.locator("[data-grid-key][data-slot-key]").and(page.getByLabel(/^My tasks, row \d/)).first().getAttribute("aria-label");
    const row = /, row (\d+)/.exec(label ?? "")![1];
    await (await gridRow(page, row)).getByRole("button", { name: `Add a column to row ${row}`, exact: true }).click();
    await (await phoneToggle(page, "Managing")).click();
    await save(page);
    await expect(block(page, "tasks.dashboard", "overseeing")).toBeVisible();

    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await context.newPage();
    await mockBrowserAuth(phone);
    await phone.goto("/#/tasks");
    await expect(block(phone, "tasks.dashboard", "my-tasks")).toBeVisible();
    await expect(block(phone, "tasks.dashboard", "overseeing")).toBeHidden();
    // No stacking: the left column of two, as on desktop.
    const gridBox = await phone.locator('.page-grid[data-page-layout="tasks.dashboard"]').boundingBox();
    const box = await block(phone, "tasks.dashboard", "my-tasks").boundingBox();
    expect(Math.abs(box!.width - (gridBox!.width - 12) / 2)).toBeLessThanOrEqual(1);
    // The same cell; its minimum height is its row's share of each screen.
    const area = async (p: typeof page) => (await block(p, "tasks.dashboard", "my-tasks").getAttribute("style"))?.replace(/\s*min-height:[^;]*;/, "");
    expect(await area(phone)).toBe(await area(page));
    await context.close();
  });
});

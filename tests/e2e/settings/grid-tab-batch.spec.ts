import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { boxOf, builtin, editBlock, editGrid, putLayout, reloadWithLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { addCard, editorBar, inspector, inspectorTab, openPanel, saveAndExit, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// The Grid tab (actions on top, a layout map below; an organizer's Grid tab),
// merge down, drop rules, Fit content and Equal columns, and Page defaults on the
// real Worker and database, at 1280 × 800 with the editor open.

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);

async function seed(page: Page, first = row([5000, 5000], 3000), second = row([5000, 5000], 3000)) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
  const result = await putLayout(page, KEY, rowsDoc([first, second], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]));
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await reloadWithLayout(page, KEY);
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
}
const layoutMap = async (page: Page) => (await openPanel(page, "Grid")).getByRole("region", { name: "Layout Map" });

test("the Grid tab has actions on top and a map below; a map click selects; Merge down spans two rows", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const panel = await openPanel(page, "Grid");
  const actions = panel.getByRole("region", { name: "Grid Actions" });
  const map = panel.getByRole("region", { name: "Layout Map" });
  await expect(actions).toBeVisible();
  await expect(map).toBeVisible();
  // Actions above the map.
  expect((await boxOf(actions)).y).toBeLessThan((await boxOf(map)).y);
  await expect(map.getByRole("button", { name: "Row 1 in the Map" })).toBeVisible();
  await expect(map.getByRole("button", { name: "Row 2 in the Map" })).toBeVisible();

  // A click in the map selects the element on the page.
  const filters = map.locator(".grid-map-cell.is-filled").first();
  await filters.click();
  await expect(filters).toHaveAttribute("aria-pressed", "true");
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("data-selected", "true");
  await expectNoCrowding(actions);

  // Photo filters reaches down over the empty cell below it.
  await actions.getByRole("button", { name: "Merge Down" }).click();
  await expect(actions.getByRole("button", { name: "Unmerge Down" })).toBeVisible();
  await saveAndExit(page);
  const doc = (await stored())!;
  expect(doc.version).toBe(8);
  expect(doc.grid.rows[0].downs).toEqual([{ x: 0, w: 1, h: 2 }]);
  const spanning = await boxOf(viewBlock(page, KEY, "filters"));
  const beside = await boxOf(viewBlock(page, KEY, "gallery"));
  expect(spanning.height).toBeGreaterThan(beside.height * 1.5);
});

test("content dropped on an empty cell becomes a Card in that cell, not a new bottom row", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const empty = editGrid(page, KEY).locator("[data-empty-cell]").and(page.getByLabel(/Empty cell, row 2, column 2$/));
  await (await openPanel(page, "Add")).getByRole("button", { name: "Heading", exact: true }).dragTo(empty);
  await expect(editorBar(page).getByRole("status")).toContainText("goes into row 2, column 2");
  await saveAndExit(page);
  const doc = (await stored())!;
  expect(doc.grid.rows).toHaveLength(2);
  expect(doc.blocks.find((block) => block.kind === "card")).toMatchObject({ x: 1, y: 1 });
});

test("Equal columns evens every row and Fit content sizes rows to their content, from the top bar", async ({ page }) => {
  await seed(page, row([3000, 7000], 6000), row([2000, 8000], 3000));
  await startEditing(page);
  const whole = page.getByRole("group", { name: "Whole Page" });
  await expectNoCrowding(whole);
  await whole.getByRole("button", { name: "Equal Columns" }).click();
  await whole.getByRole("button", { name: "Fit Content" }).click();
  await saveAndExit(page);
  const doc = (await stored())!;
  expect(doc.grid.rows.map((each) => each.cols)).toEqual([[5000, 5000], [5000, 5000]]);
  // Row 1 was 6000 tall for content much shorter: Fit content shrinks it.
  expect(doc.grid.rows[0].height).toBeLessThan(6000);
});

test("Page defaults sets the organizer look live, keeps the Page title size for all pages, and saves with the page", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await addCard(page, "Card");
  await expect(page.locator(".page-zoom [data-selected='true']")).toHaveCount(1);
  await page.keyboard.press("Escape");
  const card = editGrid(page, KEY).locator("[data-block-id^=card-]").first();
  await editorBar(page).getByRole("button", { name: "Page Defaults ⌄" }).click();
  const panel = page.getByRole("region", { name: "Page Defaults" });
  await expect(panel).toBeVisible();
  // The Page title's size is set for all pages, not here.
  const title = panel.getByRole("group", { name: "Page Title Size" });
  await expect(title.getByRole("button", { name: "Set for All Pages" })).toBeVisible();
  await expect(title.getByRole("button", { name: /^Page Title [SML] / })).toHaveCount(0);
  // The new Card follows the page look, live.
  await panel.getByRole("group", { name: "Organizer Look" }).getByRole("button", { name: "Outline" }).click();
  await expect(card.locator(".layout-preset-outline").or(card.and(page.locator(".layout-preset-outline")))).toHaveCount(1);
  await panel.getByRole("button", { name: "Advanced ›" }).click();
  await expect(panel.getByRole("group", { name: "Body Text Advanced" })).toBeVisible();
  // The panel scrolls, so each of its groups is checked on its own.
  const groups = panel.locator("fieldset, [role=group]");
  for (let index = 0; index < (await groups.count()); index += 1) {
    await groups.nth(index).scrollIntoViewIfNeeded();
    await expectNoCrowding(groups.nth(index));
  }
  await panel.getByRole("checkbox", { name: "Body Text Bold" }).check();
  await page.keyboard.press("Escape");
  await saveAndExit(page);
  const doc = (await stored())!;
  expect(doc.defaults).toMatchObject({ preset: "outline", texts: { body: { bold: true } } });
  expect(doc.blocks.find((block) => block.kind === "card")?.style?.preset).toBeUndefined();
});

test("an organizer's inspector has a Grid tab with its rows, columns and map", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await addCard(page, "Card");
  const grid = await inspectorTab(page, "Grid");
  await expect(grid.getByRole("region", { name: "Inside This Organizer" })).toBeVisible();
  await expect(grid.getByRole("region", { name: "Layout Map" })).toBeVisible();
  await expectNoCrowding(inspector(page).getByRole("region", { name: "Grid Actions" }));
  await expect(await layoutMap(page)).toBeVisible();
});

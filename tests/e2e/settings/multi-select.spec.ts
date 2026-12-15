import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc, LayoutDocV5 } from "../../../shared/layout";
import { builtin, namedBlock, pressFrame, putLayout, row, rowsDoc } from "./page-grid-helpers";
import { editorBar, inspector, inspectorTab, openPanel, saveAndExit, select, startEditing, tool } from "../live-edit";

// On the real Worker and database: Shift-click (or Ctrl/Cmd+A)
// selects several elements; the mini toolbar and inspector act on them all
// as one Undo step, and locked ones are skipped.
const KEY = "events.detail";
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);
const status = (page: Page) => editorBar(page).getByRole("status");
const block = (page: Page, name: string) => namedBlock(page, KEY, name);
const shiftSelect = (page: Page, name: string) => pressFrame(block(page, name), true);
const groupTools = (page: Page, count: number) => page.getByRole("toolbar", { name: `${count} selected tools` });

async function open(page: Page, layout?: LayoutDocV5) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  if (layout) {
    expect((await putLayout(page, KEY, layout)).status).toBe(200);
    await page.reload();
    // Free blocks sit in their cell's free area, not straight in the row.
    await expect(page.locator(`.page-grid[data-page-layout="${KEY}"] [data-block-id="${layout.blocks[0].id}"]`)).toBeVisible();
  }
  await startEditing(page);
}

test("a Style preset on Client and Notes changes both, and one Undo reverts both", async ({ page }) => {
  await open(page);
  await select(page, block(page, "Client"), "Client");
  await shiftSelect(page, "Notes");
  await expect(groupTools(page, 2)).toBeVisible();
  await expect(inspector(page).locator(".editor-inspector-title")).toHaveText("2 selected");
  // Snapped elements: Align isn't offered, and says why.
  await expect(groupTools(page, 2).getByRole("button", { name: "Align 2 selected" })).toBeDisabled();
  await expect(groupTools(page, 2).getByRole("button", { name: "Align 2 selected" })).toHaveAttribute("title", /free elements only/);
  const style = await inspectorTab(page, "Style");
  // The four presets; Oreo gives both a title band.
  await style.getByRole("group", { name: "Presets" }).getByRole("button", { name: "Oreo", exact: true }).click();
  await expect(block(page, "Client")).toHaveClass(/layout-preset-oreo/);
  await expect(block(page, "Notes")).toHaveClass(/layout-preset-oreo/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block(page, "Client")).not.toHaveClass(/layout-preset-oreo/);
  await expect(block(page, "Notes")).not.toHaveClass(/layout-preset-oreo/);
});

test("three free cards aligned top line up exactly", async ({ page }) => {
  const free = (y: number, x: number) => ({ x, y, w: 3000, h: 3000, z: 0 });
  await open(page, rowsDoc([row([10000], 6000)], [
    builtin("event-details", 0, 0, 1, 1, { free: free(0, 0) }),
    builtin("event-notes", 0, 0, 1, 1, { free: { ...free(2000, 3400), z: 1 } }),
    builtin("venue", 0, 0, 1, 1, { free: { ...free(4000, 6800), z: 2 } }),
  ]));
  await select(page, block(page, "Event details"), "Event details");
  await shiftSelect(page, "Notes");
  await shiftSelect(page, "Venue");
  await expect(groupTools(page, 3)).toBeVisible();
  const layout = await inspectorTab(page, "Layout");
  await layout.getByRole("button", { name: "Align top" }).click();
  await expect(status(page)).toHaveText("Aligned top.");
  await saveAndExit(page);
  const tops = (await stored())!.blocks.filter((each) => ["event-details", "event-notes", "venue"].includes(each.id)).map((each) => each.free?.y);
  expect(tops).toEqual([0, 0, 0]);
});

test("deleting two selected cards asks once, and both go to Deleted items", async ({ page }) => {
  await open(page);
  await select(page, block(page, "Client"), "Client");
  await shiftSelect(page, "Notes");
  await groupTools(page, 2).getByRole("button", { name: "Delete 2 items" }).click();
  // One confirmation, naming the count.
  const confirm = page.getByRole("dialog", { name: "Delete 2 items?", exact: true });
  await expect(confirm).toContainText("Delete 2 items from this layout?");
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(status(page)).toContainText("Deleted 2 items.");
  // The Deleted panel lists them.
  const panel = await openPanel(page, "Deleted");
  await expect(panel.getByRole("heading", { name: "Deleted (2)", exact: true })).toBeVisible();
  const tray = panel.getByRole("list", { name: "Deleted on this page" });
  await expect(tray).toContainText("Client");
  await expect(tray).toContainText("Notes");
});

test("a locked card in the selection isn't deleted, and the message says 1 locked item skipped", async ({ page }) => {
  await open(page);
  await (await tool(page, "Notes", "Lock Notes")).click();
  await select(page, block(page, "Client"), "Client");
  await shiftSelect(page, "Notes");
  await groupTools(page, 2).getByRole("button", { name: "Delete 1 item" }).click();
  await page.getByRole("dialog", { name: "Delete 1 item?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(status(page)).toContainText("1 locked item skipped");
  await expect(block(page, "Notes")).toBeVisible();
  await expect(block(page, "Client")).toHaveCount(0);
});

test("Ctrl/Cmd+A selects every card of the grid, Shift-click takes one out and Esc clears", async ({ page }) => {
  await open(page);
  await select(page, block(page, "Client"), "Client");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(`[data-grid-key="page:${KEY}"][data-grouped="true"]`).first()).toBeVisible();
  const all = await page.locator(`[data-grid-key="page:${KEY}"][data-grouped="true"]`).count();
  expect(all).toBeGreaterThan(2);
  await shiftSelect(page, "Notes");
  await expect(page.locator(`[data-grid-key="page:${KEY}"][data-grouped="true"]`)).toHaveCount(all - 1);
  await page.keyboard.press("Escape");
  await expect(page.locator(`[data-grouped="true"]`)).toHaveCount(0);
});

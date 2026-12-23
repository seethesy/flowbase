import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { namedBlock, pressFrame } from "./page-grid-helpers";
import { editorBar, inspector, inspectorTab, openPanel, select, startEditing, tool } from "../live-edit";

// On the real Worker and database: Shift-click (or Ctrl/Cmd+A)
// selects several elements; the mini toolbar and inspector act on them all
// as one Undo step, and locked ones are skipped.
const KEY = "events.detail";
const status = (page: Page) => editorBar(page).getByRole("status");
const block = (page: Page, name: string) => namedBlock(page, KEY, name);
const shiftSelect = (page: Page, name: string) => pressFrame(block(page, name), true);
const groupTools = (page: Page, count: number) => page.getByRole("toolbar", { name: `${count} selected tools` });

async function open(page: Page) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await startEditing(page);
}

test("a Style preset on Staffing and Notes changes both, and one Undo reverts both", async ({ page }) => {
  await open(page);
  await select(page, block(page, "Staffing"), "Staffing");
  await shiftSelect(page, "Notes");
  await expect(groupTools(page, 2)).toBeVisible();
  await expect(inspector(page).locator(".editor-inspector-title")).toHaveText("2 selected");
  const style = await inspectorTab(page, "Style");
  // The four presets; Oreo gives both a title band.
  await style.getByRole("group", { name: "Presets" }).getByRole("button", { name: "Oreo", exact: true }).click();
  await expect(block(page, "Staffing")).toHaveClass(/layout-preset-oreo/);
  await expect(block(page, "Notes")).toHaveClass(/layout-preset-oreo/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block(page, "Staffing")).not.toHaveClass(/layout-preset-oreo/);
  await expect(block(page, "Notes")).not.toHaveClass(/layout-preset-oreo/);
});

test("deleting two selected cards asks once, and both go to Deleted items", async ({ page }) => {
  await open(page);
  await select(page, block(page, "Staffing"), "Staffing");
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
  await expect(tray).toContainText("Staffing");
  await expect(tray).toContainText("Notes");
});

test("a locked card in the selection isn't deleted, and the message says 1 locked item skipped", async ({ page }) => {
  await open(page);
  await (await tool(page, "Notes", "Lock Notes")).click();
  await select(page, block(page, "Staffing"), "Staffing");
  await shiftSelect(page, "Notes");
  await groupTools(page, 2).getByRole("button", { name: "Delete 1 item" }).click();
  await page.getByRole("dialog", { name: "Delete 1 item?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(status(page)).toContainText("1 locked item skipped");
  await expect(block(page, "Notes")).toBeVisible();
  await expect(block(page, "Staffing")).toHaveCount(0);
});

test("Ctrl/Cmd+A selects every card of the grid, Shift-click takes one out and Esc clears", async ({ page }) => {
  await open(page);
  await select(page, block(page, "Staffing"), "Staffing");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(`[data-grid-key="page:${KEY}"][data-grouped="true"]`).first()).toBeVisible();
  const all = await page.locator(`[data-grid-key="page:${KEY}"][data-grouped="true"]`).count();
  expect(all).toBeGreaterThan(2);
  await shiftSelect(page, "Notes");
  await expect(page.locator(`[data-grid-key="page:${KEY}"][data-grouped="true"]`)).toHaveCount(all - 1);
  await page.keyboard.press("Escape");
  await expect(page.locator(`[data-grouped="true"]`)).toHaveCount(0);
});

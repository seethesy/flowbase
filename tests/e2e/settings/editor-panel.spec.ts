import { test, expect, type Page } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { builtin, editGrid, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { editorBar, editorPanel, inspector, openPanel, startEditing } from "../live-edit";

// On the real Worker and database, at 1280×800 with the editor open:
// One editor panel with Inspector, Add, Grid and Deleted tabs,
// docked on the left, one Float button; no icon rail, Structure or Words panel.
// The top bar reads Undo, Redo, the Page dropdown (the page being
// edited) and Preview as; no breadcrumb and no status line; zoom's Fit width.
// (Reset wording in the Deleted tab, editor-panels.spec.ts.)

const KEY = "inventory.bar";
const PATH = "/#/inventory/bar";
const tabs = (page: Page) => page.getByRole("tablist", { name: "Editor Panel Tabs" });

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
  expect((await putLayout(page, KEY, rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("list", 1, 0)]))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "list")).toBeVisible();
}

test("one panel docked on the left with Inspector, Add, Grid and Deleted tabs, and no icon rail", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const panel = editorPanel(page);
  await expect(panel).toHaveAttribute("data-mode", "docked");
  await expect(tabs(page).getByRole("tab")).toHaveText(["Inspector", "Add", "Grid", "Deleted"]);
  await expect(tabs(page).getByRole("tab", { name: "Inspector" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("navigation", { name: "Editor tools" })).toHaveCount(0);
  await expect(page.locator(".editor-rail")).toHaveCount(0);
  // On the left edge, under the top bar, 360 px wide; the page sits to its right.
  const box = (await panel.boundingBox())!;
  const bar = (await editorBar(page).boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(1);
  expect(Math.abs(box.width - 360)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y - (bar.y + bar.height))).toBeLessThanOrEqual(2);
  expect((await editGrid(page, KEY).boundingBox())!.x).toBeGreaterThanOrEqual(box.x + box.width - 1);
  await expectNoCrowding(panel.locator(".editor-panel-head"));
  await expectNoCrowding(tabs(page));
});

test("clicking an organizer on the page switches the panel to Inspector and shows it", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const add = await openPanel(page, "Add");
  await add.getByRole("searchbox", { name: "Search elements" }).fill("table");
  await namedBlock(page, KEY, "List").click({ position: { x: 12, y: 12 } });
  await expect(tabs(page).getByRole("tab", { name: "Inspector" })).toHaveAttribute("aria-selected", "true");
  await expect(inspector(page).locator(".editor-inspector-title")).toHaveText("List");
  await expect(inspector(page).getByRole("tab", { name: "Layout" })).toBeVisible();
  // The Add tab kept its search while it was hidden.
  await expect((await openPanel(page, "Add")).getByRole("searchbox", { name: "Search elements" })).toHaveValue("table");
});

test("Float detaches the whole panel and Dock puts it back on the left", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const panel = editorPanel(page);
  await expect(panel.getByRole("button", { name: /^(Float|Dock) / })).toHaveCount(1);
  await panel.getByRole("button", { name: "Float Editor Panel" }).click();
  await expect(panel).toHaveAttribute("data-mode", "floating");
  // Every tab floats with it.
  await expect(panel.getByRole("tablist", { name: "Editor Panel Tabs" }).getByRole("tab")).toHaveCount(4);
  await expect(page.getByRole("separator", { name: "Resize Editor Panel" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Dock Editor Panel" }).click();
  await expect(panel).toHaveAttribute("data-mode", "docked");
  expect((await panel.boundingBox())!.x).toBeLessThanOrEqual(1);
  await expect(page.getByRole("separator", { name: "Resize Editor Panel" })).toHaveAttribute("aria-valuenow", "360");
});

test("no Structure or Words panel anywhere; words are still edited on the page by double-click", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  for (const name of ["Structure", "Words"]) {
    await expect(page.getByRole("tab", { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole("tabpanel", { name: `${name} panel` })).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: `${name} panel` })).toHaveCount(0);
  }
  await page.locator(".page-zoom").getByText("New Bar Item", { exact: true }).first().dblclick();
  await expect(page.getByRole("dialog", { name: "Edit Text" })).toBeVisible();
});

test("the left group reads Undo, Redo, the Page dropdown with the current page, and Preview as", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/notes");
  await startEditing(page);
  const left = editorBar(page).locator(".editor-top-left");
  const names = await left.locator(":scope > button, :scope > .editor-page-menu > button, :scope > label").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("aria-label") ?? element.querySelector("span")?.textContent?.trim() ?? ""));
  expect(names.slice(0, 4)).toEqual(["Undo", "Redo", "Page: Staffing › Notes", "Preview As"]);
  const button = editorBar(page).getByRole("button", { name: /^Page: / });
  await expect(button).toHaveText("Staffing › Notes");
  await expect(button).toHaveAttribute("title", "Staffing › Notes");
  expect(Math.abs((await button.boundingBox())!.width - 230)).toBeLessThanOrEqual(2);
  // A name longer than the button ends in "…": cut by the button, whole on hover (title).
  const cut = await button.locator(".editor-page-current").evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.textOverflow, style.whiteSpace, style.overflow];
  });
  expect(cut).toEqual(["ellipsis", "nowrap", "hidden"]);
  // The menu still checks the current page.
  await button.click();
  await expect(page.getByRole("dialog", { name: "Page Menu" }).getByRole("menuitemradio", { name: "Staffing › Notes" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expectNoCrowding(editorBar(page));
});

test("no breadcrumb or status line, even after a row resize; zoom's first option reads Fit width", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await expect(editorBar(page).getByRole("group", { name: "Zoom" }).getByRole("button").first()).toHaveText("Fit Width");
  const grid = await openPanel(page, "Grid");
  const height = grid.getByRole("textbox", { name: "Row 1 height (px)" });
  await height.fill("320");
  await height.press("Enter");
  await expect(editGrid(page, KEY).locator(".layout-row-label").first()).toContainText("320");
  await expect(page.locator("nav.editor-breadcrumb, .editor-crumb, p.editor-status")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Selection" })).toHaveCount(0);
  // The announcement reaches screen readers only.
  const status = editorBar(page).getByRole("status");
  await expect(status).toHaveClass(/sr-only/);
  expect(await status.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(1);
});

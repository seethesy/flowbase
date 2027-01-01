import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { choose } from "../dropdown";
import { builtin, editBlock, editGrid, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { cancelEditing, editorBar, editorPanel, editPage, openPanel, saveAndExit, select, startEditing } from "../live-edit";

// On the real Worker and database:
// The header's Edit page button is a round pencil, named "Edit page".
// The one editor panel docks on the left and resizes from
// its inner edge, and Ctrl+\ (or Hide panels) hides it.
// The page keeps the width staff see and is scaled to fit (Fit width,
// 100%, − and +, Ctrl+scroll, Ctrl+0); edits land the same at any zoom.
// Each edit session opens in the default view; nothing is kept.

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);
const panel = (page: Page) => editorPanel(page);
const resize = (page: Page) => page.getByRole("separator", { name: "Resize Editor Panel" });
const zoom = (page: Page) => editorBar(page).getByRole("group", { name: "Zoom" });
const level = (page: Page) => zoom(page).getByLabel("Zoom Level");
const status = (page: Page) => editorBar(page).getByRole("status");
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

// Filters and List side by side in one row (270 px).
async function seed(page: Page, doc = rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)])) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
  expect((await putLayout(page, KEY, doc)).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
}
// An edit session at this zoom (it lasts only for the session).
async function editAtZoom(page: Page, percent: number) {
  await startEditing(page);
  await zoom(page).getByRole("button", { name: "100%" }).click();
  const step = percent < 100 ? "Zoom Out" : "Zoom in";
  for (let at = 100; at !== percent; at += percent < 100 ? -10 : 10) await zoom(page).getByRole("button", { name: step }).click();
  await expect(level(page)).toHaveText(`${percent}%`);
}

// Phones and narrow tablets have no page editing (editor-width.spec.ts), so the
// narrow check is the editor's smallest width, 1024px.
test("a round pencil named Edit page opens the editor, at 1280px and at the 1024px minimum", async ({ page }) => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(viewport);
    await page.goto(PATH);
    const button = editPage(page);
    await expect(button).toBeVisible();
    await expect(button).toHaveText("");
    await expect(button).toHaveAttribute("title", "Edit Page");
    const { width, height } = (await button.boundingBox())!;
    expect(Math.abs(width - height), `${viewport.width}px: ${width}×${height}`).toBeLessThanOrEqual(1);
    expect(width).toBeLessThanOrEqual(40);
    // Nothing spills out of the circle.
    expect(await button.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await startEditing(page);
    await cancelEditing(page);
  }
});

// No sidebar at all while editing.
test("editing hides the sidebar and leaves at least 780 px for the page; Cancel and Save bring it back", async ({ page }) => {
  await seed(page);
  const sidebar = page.getByRole("navigation", { name: "Main" });
  await expect(sidebar).toBeVisible();
  await startEditing(page);
  await expect(sidebar).toHaveCount(0);
  await openPanel(page, "Add");
  expect((await box(page, "main#main-content")).width).toBeGreaterThanOrEqual(780);
  await cancelEditing(page);
  await expect(sidebar).toBeVisible();
  await startEditing(page);
  await expect(sidebar).toHaveCount(0);
  await namedBlock(page, KEY, "Photo Filters").focus();
  // Space picks an organizer up (Enter steps inside it).
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await saveAndExit(page);
  await expect(sidebar).toBeVisible();
});

test("dragging the docked panel's inner edge resizes it within 320–480 px for the session", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const edge = resize(page);
  await expect(edge).toHaveAttribute("aria-valuenow", "360");
  const start = (await edge.boundingBox())!;
  // Hovering first checks nothing covers the edge there.
  await edge.hover({ position: { x: start.width / 2, y: 200 } });
  const x = start.x + start.width / 2;
  await page.mouse.down();
  await page.mouse.move(x + 30, start.y + 200, { steps: 4 });
  await expect(edge).toHaveAttribute("aria-valuenow", "390");
  await page.mouse.move(x + 60, start.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect(edge).toHaveAttribute("aria-valuenow", "420");
  expect(Math.abs((await panel(page).boundingBox())!.width - 420)).toBeLessThanOrEqual(1);
  // Past either limit, it stops at 480 or 320.
  for (const [dx, limit] of [[300, 480], [-400, 320]] as const) {
    const at = (await edge.boundingBox())!;
    await edge.hover({ position: { x: at.width / 2, y: 200 } });
    await page.mouse.down();
    await page.mouse.move(at.x + dx, at.y + 200, { steps: 8 });
    await page.mouse.up();
    await expect(edge).toHaveAttribute("aria-valuenow", String(limit));
    expect(Math.abs((await panel(page).boundingBox())!.width - limit)).toBeLessThanOrEqual(1);
  }
  // The next session opens at the default width.
  await cancelEditing(page);
  await startEditing(page);
  await expect(edge).toHaveAttribute("aria-valuenow", "360");
});

test("Ctrl+\\ and Hide panels hide the editor panel, docked or floating; the selection still works", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await panel(page).getByRole("button", { name: "Float Editor Panel" }).click();
  await expect(panel(page)).toHaveAttribute("data-mode", "floating");
  await page.keyboard.press("Control+Backslash");
  await expect(panel(page)).toHaveCount(0);
  // The mini toolbar still shows for a selection.
  await select(page, namedBlock(page, KEY, "Photo Gallery"), "Photo Gallery");
  await page.keyboard.press("Control+Backslash");
  await expect(panel(page)).toHaveAttribute("data-mode", "floating");
  await panel(page).getByRole("button", { name: "Dock Editor Panel" }).click();
  const hide = editorBar(page).getByRole("button", { name: "Hide Panels" });
  await hide.click();
  await expect(panel(page)).toHaveCount(0);
  await expect(hide).toHaveAttribute("aria-pressed", "true");
  await hide.click();
  await expect(panel(page)).toHaveAttribute("data-mode", "docked");
});

test.describe("for a Software Engineer", () => {
  test.use({ signInAs: "software_engineer" });

  test("the editor has no Menu panel; who sees each heading is set in Developer › Navigation", async ({ page }) => {
    await seed(page);
    await startEditing(page);
    await expect(page.getByRole("tablist", { name: "Editor Panel Tabs" }).getByRole("tab", { name: "Menu", exact: true })).toHaveCount(0);
    await cancelEditing(page);
    await page.goto("/#/developer/navigation");
    const tree = page.getByRole("list", { name: "Sidebar Headings" });
    await tree.getByRole("button", { name: "Visible to: Sales", exact: true }).click();
    await expect(tree.getByRole("group", { name: "Visible to Sales" })).toBeVisible();
  });
});

test("at Fit width, cards side by side outside live edit stay side by side, at the width staff see", async ({ page }) => {
  await seed(page);
  const width = await page.locator(".page-zoom").evaluate((element) => (element as HTMLElement).offsetWidth);
  const [filters, list] = [(await viewBlock(page, KEY, "filters").boundingBox())!, (await viewBlock(page, KEY, "gallery").boundingBox())!];
  expect(Math.abs(filters.y - list.y)).toBeLessThanOrEqual(1);
  await startEditing(page);
  await expect(zoom(page).getByRole("button", { name: "Fit Width" })).toHaveAttribute("aria-pressed", "true");
  // Laid out at the same width, drawn smaller to fit beside the editor panel.
  expect(Math.abs((await page.locator(".page-zoom").evaluate((element) => (element as HTMLElement).offsetWidth)) - width)).toBeLessThanOrEqual(1);
  const [a, b] = [(await editBlock(page, KEY, "filters").boundingBox())!, (await editBlock(page, KEY, "gallery").boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1);
  expect(b.x).toBeGreaterThan(a.x + a.width - 1);
  const area = (await page.locator("main#main-content").boundingBox())!;
  const grid = (await editGrid(page, KEY).boundingBox())!;
  expect(grid.x + grid.width).toBeLessThanOrEqual(area.x + area.width + 1);
  expect(Number((await level(page).textContent())?.replace("%", ""))).toBeLessThan(100);
});

test("Fit width, 100%, − and +, Ctrl+scroll and Ctrl+0 change the zoom for the session", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await zoom(page).getByRole("button", { name: "100%" }).click();
  await expect(level(page)).toHaveText("100%");
  await zoom(page).getByRole("button", { name: "Zoom Out" }).click();
  await expect(level(page)).toHaveText("90%");
  await zoom(page).getByRole("button", { name: "Zoom in" }).click();
  await zoom(page).getByRole("button", { name: "Zoom in" }).click();
  await expect(level(page)).toHaveText("110%");
  const grid = (await editGrid(page, KEY).boundingBox())!;
  await page.mouse.move(grid.x + 40, grid.y + 40);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 120);
  await page.keyboard.up("Control");
  await expect(level(page)).toHaveText("100%");
  await page.keyboard.press("Control+0");
  await expect(zoom(page).getByRole("button", { name: "Fit Width" })).toHaveAttribute("aria-pressed", "true");
  await zoom(page).getByRole("button", { name: "100%" }).click();
  await zoom(page).getByRole("button", { name: "Zoom Out" }).click();
  await zoom(page).getByRole("button", { name: "Zoom Out" }).click();
  await expect(level(page)).toHaveText("80%");
  // At 80% the page is drawn at 80% of its layout width.
  const zoomed = await page.locator(".page-zoom").evaluate((element) => element.getBoundingClientRect().width / (element as HTMLElement).offsetWidth);
  expect(Math.abs(zoomed - 0.8)).toBeLessThan(0.01);
});

test("the editor reopens in its default view, after a cancel or a reload", async ({ page }) => {
  await seed(page);
  for (const reopen of ["cancel", "reload"] as const) {
    await editAtZoom(page, 70);
    // Within the session the panel widens and floats.
    const edge = resize(page);
    await edge.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(edge).toHaveAttribute("aria-valuenow", "408");
    await select(page, namedBlock(page, KEY, "Photo Gallery"), "Photo Gallery");
    await page.getByRole("button", { name: "Float Editor Panel" }).click();
    await expect(panel(page)).toHaveAttribute("data-mode", "floating");
    if (reopen === "cancel") await cancelEditing(page);
    else await page.reload();
    await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
    await startEditing(page);
    await expect(zoom(page).getByRole("button", { name: "Fit Width" })).toHaveAttribute("aria-pressed", "true");
    await expect(resize(page)).toHaveAttribute("aria-valuenow", "360");
    await expect(panel(page)).toHaveAttribute("data-mode", "docked");
    await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("flowbase.editor-prefs.")))).toEqual([]);
    await cancelEditing(page);
  }
});

// Drags row 1's lower edge down by `dy` screen px; returns the saved height.
async function dragRowEdge(page: Page, dy: number) {
  const edge = editGrid(page, KEY).getByRole("separator", { name: "Lower Edge of row 1" });
  await edge.scrollIntoViewIfNeeded();
  const at = (await edge.boundingBox())!;
  const x = at.x + 30;
  const y = at.y + at.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy / 2, { steps: 5 });
  await page.mouse.move(x, y + dy, { steps: 5 });
  await page.mouse.up();
  await expect(status(page)).toContainText("px tall");
  await saveAndExit(page);
  return (await stored())!.grid.rows[0].height;
}

test("at 70%, a 100 px drag of a row's edge changes its height as a 143 px drag does at 100%", async ({ page }) => {
  const doc = rowsDoc([row([10000], 3000), row([10000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 0, 1)]);
  await seed(page, doc);
  await editAtZoom(page, 100);
  const at100 = await dragRowEdge(page, 143);
  await seed(page, doc);
  // The zoom buttons step by 10%, so 70% is the nearest to 75%.
  await editAtZoom(page, 70);
  const at70 = await dragRowEdge(page, 100);
  // Seeded at 30% of the reference screen: 270 px.
  expect(at100).toBeGreaterThan(270);
  expect(Math.abs(at70 - at100), `${at70} vs ${at100}`).toBeLessThanOrEqual(2);
});

test("Preview as uses the zoom, and a drawer opened while zoomed is drawn at normal size", async ({ page }) => {
  await seed(page);
  await page.getByRole("button", { name: "Upload Photos" }).click();
  const drawer = page.getByRole("dialog").last();
  await expect(drawer).toBeVisible();
  const normal = (await drawer.boundingBox())!.width;
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await editAtZoom(page, 70);
  await choose(editorBar(page).getByRole("combobox", { name: "Preview As" }), { label: "Admin" });
  await expect(level(page)).toHaveText("70%");
  const scale = await page.locator(".page-zoom").evaluate((element) => element.getBoundingClientRect().width / (element as HTMLElement).offsetWidth);
  expect(Math.abs(scale - 0.7)).toBeLessThan(0.01);
  await page.getByRole("button", { name: "Upload Photos" }).click();
  await expect(page.getByRole("dialog").last()).toBeVisible();
  expect(Math.abs((await page.getByRole("dialog").last().boundingBox())!.width - normal)).toBeLessThanOrEqual(1);
});

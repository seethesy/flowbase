import { test, expect, type Page } from "../auth-fixture";
import { pageLoaded } from "../loading";
import { inspectorTab, saveAndExit, select, selectElement, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { builtin, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// A page whose cards sit in a single row (one table, or one row of cards)
// has no page Collapse / Expand and its cards don't fold, until an Admin
// turns either on in live editing. On the real Worker and database.
test.use({ openCards: false, viewport: { width: 1280, height: 800 } });

const pages = [
  ["/staffing/schedule", "Schedule"], ["/staff", "Staff"], ["/staffing/my-schedule", "My Schedule"], ["/sales/time-tracking", "Time Tracking"],
  ["/leads", "Leads"], ["/proposals", "Proposals"], ["/events/beos", "BEOs"],
] as const;
const foldAll = (page: Page) => page.locator(".fold-all");
// Every card's fold arrow, a table's or a note's own included.
const arrows = (page: Page) => page.locator(".section-fold");
const title = (page: Page) => page.locator(".fixed-page-header").getByRole("heading", { level: 1 });

test("no single-row page shows Collapse or a fold arrow on a card", async ({ page }) => {
  for (const [path, name] of pages) {
    await page.goto(`/#${path}`);
    await expect(title(page), path).toHaveText(new RegExp(`^${name}$`, "i"));
    await expect(page.locator("#main-content").locator("section.panel, table, .empty-state").first(), path).toBeVisible();
    await pageLoaded(page);
    await expect(foldAll(page), path).toHaveCount(0);
    await expect(arrows(page), path).toHaveCount(0);
  }
});

test("a saved layout that carries no collapse choice follows the page: Directory's table has no arrow", async ({ page }) => {
  await page.goto("/#/staff");
  await expect(title(page)).toHaveText("Staff");
  expect((await putLayout(page, "staff.list", rowsDoc([row([10000], 6000)], [builtin("list", 0, 0)]))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, "staff.list", "list").locator("table").first()).toBeVisible();
  await pageLoaded(page);
  await expect(arrows(page)).toHaveCount(0);
  await expect(foldAll(page)).toHaveCount(0);
});

test("on Staffing › Directory, Show collapse all on and Can collapse on bring both back after saving", async ({ page }) => {
  await page.goto("/#/staff");
  await expect(title(page)).toHaveText("Staff");
  await startEditing(page);
  await selectElement(page, "Header");
  const content = await inspectorTab(page, "Content");
  const showAll = content.getByRole("checkbox", { name: "Show Collapse All" });
  // Off by default here, and no card can collapse yet, which the note says.
  await expect(showAll).not.toBeChecked();
  await expect(content.getByText("No card on this page can collapse, so the button is hidden.")).toBeVisible();
  await expectNoCrowding(content);
  await showAll.check();
  await expect(showAll).toBeChecked();
  await expectNoCrowding(page.locator(".fixed-page-header"));

  await select(page, namedBlock(page, "staff.list", "List"), "List");
  const settings = (await inspectorTab(page, "Layout")).locator(".layout-fold-settings");
  const canCollapse = settings.getByRole("checkbox", { name: "Can Collapse" });
  await expect(canCollapse).not.toBeChecked();
  await expect(settings.getByRole("group", { name: "Starts" })).toHaveCount(0);
  await expectNoCrowding(settings);
  await canCollapse.check();
  await expect(settings.getByRole("group", { name: "Starts" })).toBeVisible();
  await expectNoCrowding(settings);
  await saveAndExit(page);

  await page.reload();
  const list = viewBlock(page, "staff.list", "list");
  await expect(list.getByRole("button", { name: "Fold List", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Collapse", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Collapse", exact: true }).click();
  await expect(list).toHaveAttribute("data-folded", "true");
  await expect(page.getByRole("button", { name: "Expand", exact: true })).toBeVisible();
});

import { eq } from "drizzle-orm";
import { test, databaseTest, expect, mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { dashboardLayouts, roleNavHidden, vendors } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import type { DashboardLayout } from "../../../shared/dashboard-layout";

// Customize's Add cards: cards from other pages on a person's own Dashboard,
// with the same live data as on their page. Invented records only.
const staff = seedUsers.find((user) => user.role === "staff")!;
const VENDOR = "Synthetic linen company";

const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Customize dashboard" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Add cards" });
const search = (page: Page) => dialog(page).getByPlaceholder("Find cards by name or page");
const chips = (page: Page) => dialog(page).getByRole("group", { name: "Pages" });
const tile = (page: Page, id: string) => dialog(page).locator(`[data-card="${id}"]`);
const onDashboard = (page: Page, id: string) => page.locator(`.dashboard-columns [data-block-id="${id}"]`);
const savedFor = (userId: string) =>
  browserDb(async (db) => (await db.select().from(dashboardLayouts).where(eq(dashboardLayouts.userId, userId)))[0]?.layout ?? null);
const saveFor = (userId: string, layout: DashboardLayout) => browserDb((db) => db.insert(dashboardLayouts).values({ userId, layout }));
const addVendor = () => browserDb((db) => db.insert(vendors).values({ name: VENDOR, type: "food_distributor" }));

async function openAddCards(page: Page) {
  await page.goto("/#/");
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await toolbar(page).getByRole("button", { name: "Add cards" }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(chips(page)).toBeVisible();
}

test("lists the cards of several pages with a chip for each, narrows by page or title, and offers none that needs a record", async ({ page }) => {
  await openAddCards(page);
  for (const name of ["All pages", "Marketing", "Inventory", "Documents", "Staffing", "Sales"])
    await expect(chips(page).getByRole("button", { name, exact: true })).toBeVisible();
  const orders = tile(page, "marketing.overview/open-orders");
  await expect(orders).toContainText("Open orders");
  await expect(orders).toContainText("Marketing › Overview");
  await expect(orders.locator(".add-cards__sketch")).toBeVisible();
  await expect(tile(page, "vendors.list/list")).toContainText("Inventory › Vendors");
  // An event's own cards need the event.
  await expect(dialog(page).locator("[data-card^='events.']")).toHaveCount(0);

  await chips(page).getByRole("button", { name: "Inventory", exact: true }).click();
  await expect(chips(page).getByRole("button", { name: "Inventory", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(orders).toHaveCount(0);
  await expect(tile(page, "vendors.list/list")).toBeVisible();
  await chips(page).getByRole("button", { name: "All pages" }).click();
  await search(page).fill("marketing");
  await expect(orders).toBeVisible();
  await expect(tile(page, "vendors.list/list")).toHaveCount(0);
  await search(page).fill("vendo");
  await expect(tile(page, "vendors.list/list")).toBeVisible();
  await expect(orders).toHaveCount(0);
  await search(page).fill("no such card anywhere");
  await expect(dialog(page)).toContainText("No cards match");
  await dialog(page).getByRole("button", { name: "Clear search" }).click();
  await expect(orders).toBeVisible();
});

test("an added card shows its page's live data, moves like any card and stays after a reload", async ({ page }) => {
  await addVendor();
  await openAddCards(page);
  await tile(page, "vendors.list/list").getByRole("button").click();
  await expect(tile(page, "vendors.list/list").getByRole("button")).toContainText("Added");
  await expect(dialog(page)).toContainText("1 card added");
  await dialog(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  // At the bottom of the first column, then moved to the second with the keyboard.
  const first = page.getByRole("group", { name: "Column 1", exact: true });
  await expect(first.locator(":scope > .dashboard-customize-card").last()).toHaveAttribute("data-block-id", "vendors.list/list");
  await page.getByRole("button", { name: "Move Vendors", exact: true }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await toolbar(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(toolbar(page)).toHaveCount(0);
  await expect.poll(async () => (await savedFor(signedInUser.id))?.columns[1]).toContain("vendors.list/list");

  await page.reload();
  const card = page.locator(".dashboard-column[data-column='2'] > [data-block-id='vendors.list/list']");
  await expect(card).toContainText(VENDOR);
  // Its filters stay its own: the Dashboard's address doesn't change.
  await expect(page).toHaveURL(/\/#\/$/);
  await card.getByRole("link", { name: "Inventory › Vendors" }).click();
  await expect(page).toHaveURL(/#\/vendors$/);
  await expect(page.locator("#main-content")).toContainText(VENDOR);
});

test("Cancel in Customize drops the added card, and Added takes a card off", async ({ page }) => {
  await openAddCards(page);
  await tile(page, "marketing.overview/open-orders").getByRole("button").click();
  await dialog(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(onDashboard(page, "marketing.overview/open-orders")).toBeVisible();
  await toolbar(page).getByRole("button", { name: "Cancel" }).click();
  await expect(toolbar(page)).toHaveCount(0);
  await expect(onDashboard(page, "marketing.overview/open-orders")).toHaveCount(0);
  expect(await savedFor(signedInUser.id)).toBeNull();

  await saveFor(signedInUser.id, { columns: [["my-tasks", "marketing.overview/open-orders"], ["all-tasks"]], hidden: ["my-leads", "upcoming-events", "working-staff", "approvals"] });
  await page.reload();
  await expect(onDashboard(page, "marketing.overview/open-orders")).toBeVisible();
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await toolbar(page).getByRole("button", { name: "Add cards" }).click();
  const added = tile(page, "marketing.overview/open-orders").getByRole("button");
  await expect(added).toContainText("Added");
  await added.click();
  await expect(dialog(page)).toContainText("1 card removed");
  await dialog(page).getByRole("button", { name: "Done", exact: true }).click();
  await toolbar(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(async () => (await savedFor(signedInUser.id))?.columns).toEqual([["my-tasks"], ["all-tasks"]]);
});

databaseTest("a person without Inventory sees no Inventory chip or cards, and one they had added leaves without an error", async ({ page }) => {
  await browserDb((db) => db.insert(roleNavHidden).values({ role: "staff", hidden: ["inventory"] })
    .onConflictDoUpdate({ target: roleNavHidden.role, set: { hidden: ["inventory"] } }));
  await saveFor(staff.id, { columns: [["my-tasks", "vendors.list/list"], ["upcoming-events"]], hidden: ["my-leads", "all-tasks", "approvals", "working-staff"] });
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto("/#/");
  await expect(onDashboard(page, "my-tasks")).toBeVisible();
  await expect(onDashboard(page, "vendors.list/list")).toHaveCount(0);
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await toolbar(page).getByRole("button", { name: "Add cards" }).click();
  await expect(chips(page).getByRole("button", { name: "Marketing", exact: true })).toBeVisible();
  await expect(chips(page).getByRole("button", { name: "Inventory", exact: true })).toHaveCount(0);
  await expect(tile(page, "vendors.list/list")).toHaveCount(0);
  await search(page).fill("inventory");
  await expect(dialog(page)).toContainText("No cards match");
});

test("at phone width the dialog fills the screen with one tile to a row, and Add and Done are in reach", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAddCards(page);
  const box = (await dialog(page).boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(1);
  expect(box.y).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThanOrEqual(389);
  expect(box.height).toBeGreaterThanOrEqual(843);
  const tiles = dialog(page).locator("[data-card]");
  const [one, two] = [(await tiles.nth(0).boundingBox())!, (await tiles.nth(1).boundingBox())!];
  expect(Math.abs(one.x - two.x)).toBeLessThan(2);
  expect(two.y).toBeGreaterThan(one.y + one.height - 1);
  await search(page).fill("open orders");
  await tile(page, "marketing.overview/open-orders").getByRole("button").click();
  const done = dialog(page).getByRole("button", { name: "Done", exact: true });
  await expect(done).toBeInViewport();
  await done.click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(onDashboard(page, "marketing.overview/open-orders")).toBeVisible();
});

test("the dialog and an added card are uncrowded at 1280×800, and so is the header with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await saveFor(signedInUser.id, { columns: [["my-tasks", "marketing.overview/open-orders"], ["my-leads"], ["upcoming-events", "all-tasks", "working-staff"]], hidden: [] });
  await openAddCards(page);
  await expectNoCrowding(chips(page));
  await expectNoCrowding(tile(page, "marketing.overview/open-orders"));
  await dialog(page).getByRole("button", { name: "Done", exact: true }).click();
  await expectNoCrowding(toolbar(page));
  await toolbar(page).getByRole("button", { name: "Cancel" }).click();
  await expect(onDashboard(page, "marketing.overview/open-orders")).toContainText("Open orders");
  await expectNoCrowding(onDashboard(page, "marketing.overview/open-orders"));
  // Live edit shows the shared layout, which holds no card of another page.
  await startEditing(page);
  await expect(page.locator("[data-block-id='marketing.overview/open-orders']")).toHaveCount(0);
  await expectNoCrowding(page.locator("[data-page-header='dashboard.home']"));
});

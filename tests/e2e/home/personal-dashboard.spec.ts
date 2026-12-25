import { eq } from "drizzle-orm";
import { test, databaseTest, expect, mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { dashboardLayouts, uiLayout } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { emptyLayout, type LayoutDoc } from "../../../shared/layout";
import { codeDefaultGrid } from "../../../shared/page-grid";
import type { DashboardLayout } from "../../../shared/dashboard-layout";

// Each person arranges their own Dashboard with Customize: 1 to 3
// columns, cards dragged or moved with the keyboard, cards hidden and shown,
// saved to their account. Invented people and no records.
const staff = seedUsers.find((user) => user.role === "staff")!;

const customize = (page: Page) => page.getByRole("button", { name: "Customize", exact: true });
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Customize Dashboard" });
const columnChoice = (page: Page, count: string) =>
  toolbar(page).getByRole("radiogroup", { name: "Columns" }).getByRole("radio", { name: count, exact: true });
const column = (page: Page, n: number) => page.getByRole("group", { name: `Column ${n}`, exact: true });
const card = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const announcement = (page: Page) => page.getByTestId("dashboard-move-announcement");
// The cards of a column as the person sees them, top to bottom.
const viewColumn = (page: Page, n: number) => page.locator(`.dashboard-columns .dashboard-column[data-column="${n}"] > [data-block-id]`);
const idsIn = async (page: Page, n: number) => viewColumn(page, n).evaluateAll((cards) => cards.map((each) => (each as HTMLElement).dataset.blockId));
const savedFor = (userId: string) =>
  browserDb(async (db) => (await db.select().from(dashboardLayouts).where(eq(dashboardLayouts.userId, userId)))[0]?.layout ?? null);
const saveFor = (userId: string, layout: DashboardLayout) => browserDb((db) => db.insert(dashboardLayouts).values({ userId, layout }));

async function openCustomize(page: Page) {
  await page.goto("/#/");
  await customize(page).click();
  await expect(toolbar(page)).toBeVisible();
}

// Drags a card by its handle onto a column's space with the mouse.
async function dragTo(page: Page, name: string, target: ReturnType<typeof column>) {
  const handle = page.getByRole("button", { name: `Move ${name}`, exact: true });
  const from = (await handle.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 30, { steps: 16 });
  await expect(target.locator(".dashboard-customize-card.is-placeholder")).toHaveCount(1);
  await page.mouse.up();
}

test("a person picks 3 columns, drags My Tasks to column 3 and hides Working Staff; it stays after a reload and on another browser, and nobody else's changes", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "Dragging between columns is a wide-screen layout.");
  await openCustomize(page);
  await columnChoice(page, "3").click();
  await expect(column(page, 3)).toContainText("Drag a card here.");
  await dragTo(page, "My Tasks", column(page, 3));
  await expect(column(page, 3).getByRole("group", { name: "My Tasks", exact: true })).toBeVisible();
  await expect(announcement(page)).toContainText("My Tasks, column 3, position 1 of 1");
  // The drag library swallows a click in the moment after a drop, so the
  // click is repeated until the card is gone.
  await expect(async () => {
    await page.getByRole("button", { name: "Hide Working Staff" }).click({ timeout: 1_000 });
    await expect(card(page, "Working Staff")).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 5_000 });
  const hiddenList = page.getByRole("region", { name: "Hidden Cards" });
  await expect(hiddenList).toContainText("Working Staff");
  // The card's content is dimmed and can't be clicked.
  await expect(card(page, "My Leads").locator(".dashboard-customize-card__content")).toHaveAttribute("inert", "");
  await toolbar(page).getByRole("button", { name: "Done" }).click();
  await expect(toolbar(page)).toHaveCount(0);

  await expect.poll(() => savedFor(signedInUser.id)).toMatchObject({ hidden: ["working-staff"] });
  expect((await savedFor(signedInUser.id))?.columns).toHaveLength(3);
  expect((await savedFor(signedInUser.id))?.columns[2]).toEqual(["my-tasks"]);

  await page.reload();
  await expect.poll(() => idsIn(page, 3)).toEqual(["my-tasks"]);
  await expect(page.locator(".dashboard-columns [data-block-id='working-staff']")).toHaveCount(0);
  await expect(page.locator(".dashboard-columns")).toHaveAttribute("data-columns", "3");

  // The same person in another browser sees the same layout.
  const elsewhere = await browser.newContext();
  const second = await elsewhere.newPage();
  await mockBrowserAuth(second);
  await second.goto("/#/");
  await expect.poll(() => idsIn(second, 3)).toEqual(["my-tasks"]);
  await expect(second.locator(".dashboard-columns [data-block-id='working-staff']")).toHaveCount(0);
  await elsewhere.close();

  // Someone else still sees the shared layout.
  const other = await browser.newContext();
  const staffPage = await other.newPage();
  await mockBrowserAuth(staffPage, { userId: staff.id });
  await staffPage.goto("/#/");
  await expect(staffPage.locator(".dashboard-card--my-tasks")).toBeVisible();
  await expect(staffPage.locator(".dashboard-columns")).toHaveCount(0);
  await other.close();
  expect(await savedFor(staff.id)).toBeNull();
});

test("moves a card between columns with only the keyboard, announcing each move", async ({ page }) => {
  await openCustomize(page);
  await columnChoice(page, "2").click();
  const handle = page.getByRole("button", { name: "Move My Tasks", exact: true });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(announcement(page)).toContainText("Picked up My Tasks, column 2, position 1 of 2");
  await page.keyboard.press("ArrowLeft");
  await expect(announcement(page)).toHaveText("My Tasks, column 1, position 1 of 4");
  await expect(handle).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(announcement(page)).toHaveText("My Tasks, column 1, position 2 of 4");
  await page.keyboard.press("Enter");
  await expect(announcement(page)).toHaveText("Dropped My Tasks, column 1, position 2 of 4.");
  await expect(column(page, 1).locator(":scope > .dashboard-customize-card").nth(1)).toHaveAttribute("data-block-id", "my-tasks");

  // Escape puts a picked-up card back, and leaves Customize only once nothing is picked up.
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(announcement(page)).toHaveText("My Tasks, column 2, position 2 of 2");
  await page.keyboard.press("Escape");
  await expect(announcement(page)).toHaveText("Put back My Tasks, column 1, position 2 of 4.");
  await expect(toolbar(page)).toBeVisible();

  await toolbar(page).getByRole("button", { name: "Done" }).click();
  // Waiting for your approval, empty now, keeps its place at the top.
  await expect.poll(async () => (await savedFor(signedInUser.id))?.columns[0]).toEqual(["approvals", "my-leads", "my-tasks", "upcoming-events", "working-staff"]);
  await page.reload();
  await expect.poll(() => idsIn(page, 1)).toEqual(["my-leads", "my-tasks", "upcoming-events", "working-staff"]);
});

test("Cancel and Escape leave Customize without saving; Reset to default asks, then shows the shared layout again", async ({ page }) => {
  await openCustomize(page);
  await page.getByRole("button", { name: "Hide My Leads" }).click();
  await page.keyboard.press("Escape");
  await expect(toolbar(page)).toHaveCount(0);
  await customize(page).click();
  await page.getByRole("button", { name: "Hide My Leads" }).click();
  await toolbar(page).getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".dashboard-card--leads")).toBeVisible();
  expect(await savedFor(signedInUser.id)).toBeNull();

  await saveFor(signedInUser.id, { columns: [["my-tasks"], ["upcoming-events"], ["all-tasks"]], hidden: ["my-leads", "working-staff"] });
  await page.reload();
  await expect(page.locator(".dashboard-columns")).toBeVisible();
  await expect(page.locator(".dashboard-card--leads")).toHaveCount(0);
  await customize(page).click();
  await toolbar(page).getByRole("button", { name: "Reset to Default" }).click();
  await answerDialog(page, "Reset");
  await expect(toolbar(page)).toHaveCount(0);
  await expect(page.locator(".dashboard-columns")).toHaveCount(0);
  await expect(page.locator(".dashboard-card--leads")).toBeVisible();
  await expect(page.locator(".dashboard-card--staff")).toBeVisible();
  await expect.poll(() => savedFor(signedInUser.id)).toBeNull();
});

databaseTest("a card the person's role can't see is neither shown nor offered, and keeps its place", async ({ page }) => {
  // The Admin limits Working Staff to Admins.
  const ids = ["my-leads", "my-tasks", "all-tasks", "upcoming-events", "working-staff"];
  const grid = codeDefaultGrid(ids.map((id) => ({ id, h: 12 })));
  const doc: LayoutDoc = {
    ...emptyLayout(),
    ...grid,
    blocks: grid.blocks.map((block) => (block.id === "working-staff" ? { ...block, visibleTo: ["admin"] } : block)),
  };
  await browserDb((db) => db.insert(uiLayout).values({ pageKey: "dashboard.home", layout: doc }));
  await saveFor(staff.id, { columns: [["working-staff", "my-tasks"], ["upcoming-events"]], hidden: ["my-leads", "all-tasks", "approvals"] });
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto("/#/");
  await expect.poll(() => idsIn(page, 1)).toEqual(["my-tasks"]);
  await expect(page.locator("[data-block-id='working-staff']")).toHaveCount(0);

  await customize(page).click();
  await expect(card(page, "My Tasks")).toBeVisible();
  await expect(card(page, "Working Staff")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Hidden Cards" })).not.toContainText("Working Staff");
  await page.getByRole("button", { name: "Hide My Tasks" }).click();
  await expect(page.getByRole("region", { name: "Hidden Cards" })).toContainText("My Tasks");
  await toolbar(page).getByRole("button", { name: "Done" }).click();
  // Working Staff stays where it was for when the role can see it.
  await expect.poll(async () => (await savedFor(staff.id))?.columns).toEqual([["working-staff"], ["upcoming-events"]]);
  expect((await savedFor(staff.id))?.hidden.sort()).toEqual(["all-tasks", "approvals", "my-leads", "my-tasks"]);
});

test("at phone width a 3-column layout shows as one column in column order, and Customize moves cards up and down", async ({ page }) => {
  await saveFor(signedInUser.id, { columns: [["my-leads"], ["my-tasks", "all-tasks"], ["upcoming-events", "working-staff"]], hidden: [] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/");
  const order = ["my-leads", "my-tasks", "all-tasks", "upcoming-events", "working-staff"];
  const boxes = [];
  for (const id of order) {
    const box = await page.locator(`.dashboard-columns [data-block-id='${id}']`).boundingBox();
    expect(box, id).not.toBeNull();
    boxes.push(box!);
  }
  for (let index = 1; index < boxes.length; index++) {
    expect(boxes[index].y, order[index]).toBeGreaterThan(boxes[index - 1].y + boxes[index - 1].height - 1);
    expect(Math.abs(boxes[index].x - boxes[0].x), order[index]).toBeLessThan(2);
  }

  await customize(page).click();
  await expect(columnChoice(page, "3")).toBeHidden();
  await page.getByRole("button", { name: "Move My Tasks Up" }).click();
  await expect(announcement(page)).toHaveText("My Tasks, column 1, position 2 of 2");
  await page.getByRole("button", { name: "Hide Working Staff" }).click();
  await toolbar(page).getByRole("button", { name: "Done" }).click();
  // Waiting for your approval, empty now, stays after My Leads.
  await expect.poll(() => savedFor(signedInUser.id)).toEqual({ columns: [["my-leads", "approvals", "my-tasks"], ["all-tasks"], ["upcoming-events"]], hidden: ["working-staff"] });
});

test("Customize with 3 columns is uncrowded at 1280×800, and the header's Customize button with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await openCustomize(page);
  await columnChoice(page, "3").click();
  await expectNoCrowding(toolbar(page));
  for (const tools of await page.locator(".dashboard-card-tools").all()) await expectNoCrowding(tools);
  await expectNoCrowding(page.getByRole("region", { name: "Hidden Cards" }));
  await toolbar(page).getByRole("button", { name: "Cancel" }).click();

  // The Admin's live edit shows and edits the shared layout, not their own.
  await saveFor(signedInUser.id, { columns: [["my-tasks"], ["my-leads"], ["upcoming-events", "all-tasks", "working-staff"]], hidden: [] });
  await page.reload();
  await expect(page.locator(".dashboard-columns")).toBeVisible();
  await startEditing(page);
  await expect(page.locator(".dashboard-columns")).toHaveCount(0);
  await expect(customize(page)).toBeVisible();
  await expectNoCrowding(page.locator("[data-page-header='dashboard.home']"));
});

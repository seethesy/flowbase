import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import type { LayoutBlock } from "../../../shared/layout";
import { recordPickerSearchPath } from "../../../shared/record-picker";
import { editBlock, putLayout, row, rowsDoc, save, viewBlock } from "./page-grid-helpers";
import { addCard, inspectorTab, select, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// On the real Worker and database: a Fields organizer off its
// source's record page lets each viewer pick the record it shows.

const DASHBOARD = "dashboard.home";
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
// An event of the salesperson's own, beside Fall gala, which isn't theirs.
const springBrunch = () => ({
  ...fallGala(),
  id: "e0000000-0000-4000-8000-0000000000b2",
  title: "Spring brunch",
  date: "2027-04-10",
  startsAt: "2027-04-10T15:00:00.000Z",
  guestCount: 45,
  assignedSalespersonId: salesperson.id,
});

const eventFields = (picker?: boolean) =>
  ({
    kind: "card", id: "event-pick", x: 0, y: 0, w: 1, h: 1,
    card: {
      title: "Event details", source: { type: "list", list: "events" }, limit: 1, filters: [], ...(picker && { picker }),
      display: {
        type: "boxes",
        grid: { rows: [{ height: 60, cols: [5000, 5000], merges: [], stacks: [] }] },
        boxes: [{ id: "title", kind: "field", field: "title", x: 0, y: 0, w: 1, h: 1 }, { id: "guests", kind: "field", field: "guestCount", x: 1, y: 0, w: 1, h: 1 }],
      },
    },
  }) as unknown as LayoutBlock;

async function seed(page: Page, pageKey: string, picker?: boolean) {
  const result = await putLayout(page, pageKey, rowsDoc([row([10000], 3000)], [eventFields(picker)]));
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}
const picker = (page: Page) => viewBlock(page, DASHBOARD, "event-pick").getByRole("combobox", { name: "Pick an event" });

test.beforeEach(async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala(), springBrunch()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/");
});

// People pick one is the default, so an organizer saved
// without the old picker switch shows the picker, not the first row.
test("an organizer saved with no picker shows it; typing part of a name and choosing it fills the fields, and a reload keeps it", async ({ page }) => {
  await seed(page, DASHBOARD);
  await page.reload();
  const card = viewBlock(page, DASHBOARD, "event-pick");
  await expect(card.getByRole("paragraph").filter({ hasText: "Pick an event" })).toBeVisible();
  await expect(card.locator(".layout-box--field")).toHaveCount(0);
  await expectNoCrowding(card.locator(".layout-record-picker"));
  await picker(page).click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("gal");
  await page.getByRole("option", { name: "Fall gala", exact: true }).click();
  await expect(picker(page)).toHaveText("Fall gala");
  await expect(card.locator(".layout-box--field").filter({ hasText: "Guests" })).toContainText("120");

  await page.reload();
  await expect(picker(page)).toHaveText("Fall gala");
  await expect(card.locator(".layout-box--field").filter({ hasText: "Guests" })).toContainText("120");
});

test("a new Fields organizer on the dashboard defaults to People pick one and shows the picker on the page", async ({ page }) => {
  await startEditing(page);
  const content = await addCard(page, "Fields");
  await expect(content.getByRole("radio", { name: "People pick one" })).toBeChecked();
  await expectNoCrowding(content.getByRole("group", { name: "Which record" }));
  await save(page);
  await expect(page.getByRole("combobox", { name: "Pick an event" })).toHaveCount(1);
  await expect(page.getByRole("paragraph").filter({ hasText: "Pick an event" })).toBeVisible();
});

test("a new Fields organizer defaults to People pick one; selected, its boxes show an example event's values", async ({ page }) => {
  await seed(page, DASHBOARD);
  await page.reload();
  await startEditing(page);
  await select(page, editBlock(page, DASHBOARD, "event-pick"), "Event details");
  const content = await inspectorTab(page, "Content");
  const which = content.getByRole("group", { name: "Which record" });
  await expect(which.getByRole("radio", { name: "People pick one" })).toBeChecked();
  await expect(which.getByRole("radio", { name: "Always the same one" })).not.toBeChecked();
  await expect(content.getByRole("group", { name: "Which rows" })).toHaveCount(0);
  await expect(content.getByRole("combobox", { name: "Sort by" })).toHaveCount(0);
  // Each field row reads "Show label".
  await expect(content.getByRole("list", { name: "Shown fields, in order" }).getByText("Show label", { exact: true })).toHaveCount(2);
  // Real values (the first event by name) and the line naming it, no "—".
  const inner = editBlock(page, DASHBOARD, "event-pick");
  await expect(inner.getByRole("note")).toHaveText("Showing while you edit: Fall gala");
  await expect(inner.locator(".layout-box--field").filter({ hasText: "Guests" })).toContainText("120");
  await expect(inner.locator(".layout-box--field").filter({ hasText: "—" })).toHaveCount(0);
  await expectNoCrowding(inner.locator(".layout-card-grid"));
  await expectNoCrowding(which);
});

test("Always the same one shows the Admin's event to every viewer", async ({ page, browser }) => {
  await seed(page, DASHBOARD);
  await page.reload();
  await startEditing(page);
  await select(page, editBlock(page, DASHBOARD, "event-pick"), "Event details");
  const content = await inspectorTab(page, "Content");
  await content.getByRole("radio", { name: "Always the same one" }).check();
  const pick = content.getByRole("combobox", { name: "Pick an event" });
  await pick.click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("brunch");
  await page.getByRole("option", { name: "Spring brunch", exact: true }).click();
  await expect(pick).toHaveText("Spring brunch");
  await expect(editBlock(page, DASHBOARD, "event-pick").getByRole("note")).toHaveText("Showing while you edit: Spring brunch");
  await save(page);

  const card = viewBlock(page, DASHBOARD, "event-pick");
  await expect(card.getByRole("combobox", { name: "Pick an event" })).toHaveCount(0);
  await expect(card.locator(".layout-box--field").filter({ hasText: "Guests" })).toContainText("45");

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const viewer = await context.newPage();
  await mockBrowserAuth(viewer, { userId: salesperson.id });
  await viewer.goto("/#/");
  const theirs = viewBlock(viewer, DASHBOARD, "event-pick");
  await expect(theirs.locator(".layout-box--field").filter({ hasText: "Guests" })).toContainText("45");
  await expect(theirs.getByRole("combobox", { name: "Pick an event" })).toHaveCount(0);
  await context.close();
});

test("an Events Fields organizer on an Event page has no Which record and shows that page's event", async ({ page }) => {
  await seed(page, "events.detail");
  await page.goto(`/#/events/${springBrunch().id}`);
  await expect(viewBlock(page, "events.detail", "event-pick").locator(".layout-box--field").filter({ hasText: "Guests" })).toContainText("45");
  await startEditing(page);
  await select(page, editBlock(page, "events.detail", "event-pick"), "Event details");
  const content = await inspectorTab(page, "Content");
  await expect(content.getByRole("combobox", { name: "Shows" })).toBeVisible();
  await expect(content.getByRole("group", { name: "Which record" })).toHaveCount(0);
  await expect(content.getByText("Shows this page's record.")).toBeVisible();
});

test("a salesperson's picker lists only their own events", async ({ page, browser }) => {
  await seed(page, DASHBOARD, true);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const viewer = await context.newPage();
  await mockBrowserAuth(viewer, { userId: salesperson.id });
  await viewer.goto("/#/");
  await picker(viewer).click();
  await expect(viewer.getByRole("option", { name: "Spring brunch", exact: true })).toBeVisible();
  await expect(viewer.getByRole("option", { name: "Fall gala", exact: true })).toHaveCount(0);
  // The picker's own search, as the salesperson, has no Fall gala either.
  const titles = await viewer.evaluate(async (path) => {
    const token = JSON.parse(localStorage.getItem("sb-test-auth-token") ?? "{}").access_token as string;
    const response = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
    return ((await response.json()) as { title: string }[]).map((row) => row.title);
  }, recordPickerSearchPath("events", ""));
  expect(titles).toContain("Spring brunch");
  expect(titles).not.toContain("Fall gala");
  await context.close();
});

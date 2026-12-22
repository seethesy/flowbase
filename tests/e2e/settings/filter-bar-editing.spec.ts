import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { inspectorTab, saveAndExit, selectElement, startEditing } from "../live-edit";
import { builtin, putLayout, row, rowsDoc } from "./page-grid-helpers";
import { seedUsers } from "../../../worker/db/seed";

// On the real Worker and database: in edit mode a filter bar lists every filter
// it shows, and each can be hidden, deleted and put back.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const calendar = "/#/events/overview?date=2026-09-17";
const event = (page: Page, title: string) => page.locator(".calendar-event", { hasText: title });

// The bar's filters, in its inspector's Content tab.
async function filtersList(page: Page) {
  await selectElement(page, "Filter bar");
  return (await inspectorTab(page, "Content")).getByRole("group", { name: "Filters", exact: true });
}

test("a Calendar filter deleted from the bar is off it for everyone and stops filtering, and works again once added back", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const owned = { ...fallGala(), date: "2026-09-17", assignedSalespersonId: salesperson.id };
  await seedRecords({
    clients: [juniper()],
    events: [{ ...owned, status: "preparation" }, { ...owned, id: "e0000000-0000-4000-8000-000000001071", title: "Garden dinner", status: "pending" }],
  });
  await page.goto(`${calendar}&status=preparation`);
  await expect(event(page, "Fall gala")).toBeVisible();
  await expect(event(page, "Garden dinner")).toHaveCount(0);

  await startEditing(page);
  let list = await filtersList(page);
  for (const name of ["Status", "Event type", "Owner", "Layers"]) {
    await expect(list.getByRole("button", { name: `Hide ${name} filter`, exact: true })).toBeVisible();
    await expect(list.getByRole("button", { name: `Delete ${name} filter`, exact: true })).toBeVisible();
  }
  await expectNoCrowding(page.locator('.filter-row[data-block="calendar"]'));
  await list.getByRole("button", { name: "Hide Owner filter", exact: true }).click();
  await list.getByRole("button", { name: "Delete Status filter", exact: true }).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("calendar-status")).toHaveCount(0);
  await saveAndExit(page);
  // Off the bar, neither filter narrows the calendar.
  await expect(page.getByTestId("calendar-type")).toBeVisible();
  await expect(page.getByTestId("calendar-status")).toHaveCount(0);
  await expect(page.getByTestId("calendar-owner")).toHaveCount(0);
  await expect(event(page, "Garden dinner")).toBeVisible();

  // The same for another role, also from a link that still names a status.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto(`${calendar}&status=preparation`);
  await expect(event(other, "Garden dinner")).toBeVisible();
  await expect(other.getByTestId("calendar-type")).toBeVisible();
  await expect(other.getByTestId("calendar-status")).toHaveCount(0);
  await context.close();

  await startEditing(page);
  list = await filtersList(page);
  await choose(list.getByRole("combobox", { name: "Add filter" }), { label: "Status" });
  await expect(page.getByTestId("calendar-status")).toBeVisible();
  await saveAndExit(page);
  await choose(page.getByTestId("calendar-status"), ["Preparation"]);
  await expect(event(page, "Garden dinner")).toHaveCount(0);
  await expect(event(page, "Fall gala")).toBeVisible();
});

// The bar's filters, left to right.
const barFilters = (page: Page) =>
  page.locator('.filter-row[data-block="calendar"] .filter-bar').getByRole("combobox").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));

test("the Calendar has no Staff, Venue or Internal events filter for the Admin or a salesperson, also in a layout saved with them", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(calendar);
  await expect(page.getByTestId("calendar-layers")).toBeVisible();
  expect(await barFilters(page)).toEqual(["Status", "Event type", "Owner", "Layers"]);

  const doc = rowsDoc([row([10000], 6000), row([5000, 5000], 2000), row([10000], 4000)],
    [builtin("calendar", 0, 0), builtin("this-week", 0, 1), builtin("next-week", 1, 1), builtin("events", 0, 2)]);
  const tableFilters = { "events.event-table": ["layers", "staff", "status", "venue", "internal", "type", "owner"].map((id) => ({ id })) };
  expect((await putLayout(page, "calendar.page", { ...doc, tableFilters })).status).toBe(200);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto(calendar);
  await page.reload();
  for (const each of [page, other]) {
    const filters = each.locator('[data-table-filters="events.event-table"] [data-filter-id]');
    await expect(filters).toHaveCount(4);
    expect(await barFilters(each)).toEqual(["Layers", "Status", "Event type", "Owner"]);
    // One unbroken row: each starts where the one before it ends, one bar gap on.
    const boxes = await filters.evaluateAll((all) => all.map((filter) => {
      const { left, right, top } = filter.getBoundingClientRect();
      return { left, right, top };
    }));
    for (const [index, box] of boxes.entries()) {
      if (!index) continue;
      expect(Math.abs(box.top - boxes[0].top)).toBeLessThanOrEqual(1);
      expect(box.left - boxes[index - 1].right).toBeLessThanOrEqual(16);
    }
  }
  await context.close();
  await startEditing(page);
  await expectNoCrowding(page.locator('.filter-row[data-block="calendar"]'));
});

// The filters other pages' bars show, and what follows a filter's name in its buttons.
const bars = [
  { title: "Production", at: "/#/production", names: ["Days", "Team", "Type", "Event"], hide: "Team", after: "" },
  { title: "Team tasks", at: "/#/tasks/all", names: ["Whose tasks", "Type", "Assignee", "Manager", "Event", "Due", "Status", "Include done"], hide: "Assignee", after: " filter" },
  { title: "Staff", at: "/#/staff", names: ["Search", "Position", "Role", "Skills", "Drives", "Has a car", "Show inactive"], hide: "Position", after: " filter" },
  { title: "Inventory", at: "/#/inventory", names: ["Inventory category", "Inventory type", "Vendor", "Location", "Below par only", "Show archived"], hide: "Vendor", after: " filter" },
];
for (const { title, at, names, hide, after } of bars)
  test(`${title}: the bar lists every filter, and hiding one takes it off the bar`, async ({ page }) => {
    await page.goto(at);
    await startEditing(page);
    const list = await filtersList(page);
    for (const name of names) await expect(list.getByRole("button", { name: `Hide ${name}${after}`, exact: true })).toBeVisible();
    const filter = page.locator("#main-content .filter-row").first().getByRole("combobox", { name: hide, exact: true });
    await expect(filter).toBeVisible();
    await list.getByRole("button", { name: `Hide ${hide}${after}`, exact: true }).click();
    await expect(filter).toHaveCount(0);
    await list.getByRole("button", { name: `Show ${hide}${after}`, exact: true }).click();
    await expect(filter).toBeVisible();
    await list.getByRole("button", { name: `Hide ${hide}${after}`, exact: true }).click();
    await saveAndExit(page);
    await expect(filter).toHaveCount(0);
  });

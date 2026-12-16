import type { Locator, Page } from "@playwright/test";
import { test, expect, databaseTest, mockBrowserAuth, signedInUser } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import type { FlowEvent } from "../../../shared/core-records";

// Tables with more than 8 rows get a Search box in their header bar
// that filters their rows in the browser. Paged tables send it to
// their list route, so the whole list is searched, within the viewer's scope.

const today = () => utcToBusinessTime(new Date()).date;
// A person's Rows per page for a table, as src/components/shared/page-size.ts
// keeps it (that module loads app code a spec can't import).
const pageSizeKey = (userId: string, tableKey: string) => `flowbase.page-size.${userId}.${tableKey}`;
const searchBox = (scope: Page | Locator) => scope.getByRole("textbox", { name: "Search", exact: true });
const addTasks = (titles: string[], extra: { eventId?: string } = {}) =>
  browserDb(async (db) => {
    for (const title of titles)
      await createTask(db, null, taskInputSchema.parse({ title, managerIds: [], ...extra }));
  });
const chores = ["Stack chairs", "Fold linens", "Polish trays", "Load the truck", "Count glasses", "Sweep the dock", "Charge radios", "Label coolers"];
// Events dated before today that reached Preparation: Sales › Past events.
const pastEvents = (titles: string[]): FlowEvent[] =>
  titles.map((title, index) => ({
    ...fallGala(),
    id: `e0000000-0000-4000-8000-${String(703000 + index).padStart(12, "0")}`,
    title,
    date: addLocalDays(today(), -(index + 2)),
    status: "preparation" as const,
  }));

test("a table gets a Search box at 9 rows; typing narrows its rows and Esc restores them", async ({ page }) => {
  await addTasks(chores);
  await page.goto("/#/tasks");
  const all = page.getByRole("region", { name: "All Tasks", exact: true });
  await expect(all.locator("tbody tr")).toHaveCount(8);
  await expect(searchBox(all)).toHaveCount(0);

  await addTasks(["Café order"]);
  await page.reload();
  await expect(all.locator("tbody tr")).toHaveCount(9);
  await expect(searchBox(all)).toBeVisible();
  // Case and accents don't matter.
  await searchBox(all).fill("CAFE");
  await expect(all.locator("tbody tr")).toHaveCount(1);
  await expect(all.getByRole("row", { name: /Café order/ })).toBeVisible();
  await searchBox(all).fill("nothing like this");
  await expect(all.getByText(/match these filters\./)).toBeVisible();
  await searchBox(all).press("Escape");
  await expect(searchBox(all)).toHaveValue("");
  await expect(all.locator("tbody tr")).toHaveCount(9);
});

test("the Leads page keeps its own search box only", async ({ page }) => {
  await page.goto("/#/leads");
  await expect(page.getByRole("textbox", { name: "Search leads" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Search/ })).toHaveCount(1);
});

test("Past events searches every event, not only the page shown, and clearing restores page 1", async ({ page }) => {
  const titles = [...Array.from({ length: 29 }, (_, index) => `Past party ${index + 1}`), "Quince anniversary"];
  await seedRecords({ clients: [juniper()], events: pastEvents(titles) });
  await page.addInitScript((key) => localStorage.setItem(key, "10"), pageSizeKey(signedInUser.id, "events.event-table"));
  await page.goto("/#/sales/past-events");
  const rows = page.locator("tbody tr");
  const pager = page.locator(".pagination");
  await expect(rows).toHaveCount(10);
  await expect(pager).toContainText("1–10 of 30");
  // Newest first: the oldest event is on page 3.
  await expect(page.getByRole("link", { name: "Quince anniversary" })).toHaveCount(0);
  const asked = page.waitForRequest((request) => /\/api\/events\?.*search=quince/.test(request.url()));
  await searchBox(page).fill("quince");
  await asked;
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Quince anniversary" })).toBeVisible();
  await expect(pager).toContainText("1–1 of 1");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(rows).toHaveCount(10);
  await expect(pager).toContainText("1–10 of 30");
  await expect(page.getByRole("link", { name: "Past party 1", exact: true })).toBeVisible();
});

databaseTest("a Salesperson's All tasks search finds only what their role can see", async ({ page }) => {
  const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
  // An event nobody assigned to them: they can't open it, though its task is on their list.
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), title: "Marigold gala", date: addLocalDays(today(), 5), status: "negotiation" }] });
  await addTasks(["Iron linens"], { eventId: fallGala().id });
  await addTasks(chores);
  await mockBrowserAuth(page, { userId: salesperson.id });
  await page.goto("/#/tasks/all");
  await expect(page.locator("tbody tr")).toHaveCount(9);
  const asked = page.waitForRequest((request) => /\/api\/tasks\?.*search=marigold/.test(request.url()));
  await searchBox(page).fill("marigold");
  await asked;
  await expect(page.getByText("No tasks match these filters.")).toBeVisible();
  await searchBox(page).fill("linens");
  await expect(page.getByRole("row", { name: /Iron linens/ })).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(2);
});

test("a card's table Search box fits its own bar at 1280 × 800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  // The card heading names the table, so the box has a bar of its own.
  await addTasks([...chores, "Café order"]);
  await page.goto("/#/tasks");
  await startEditing(page);
  const own = page.locator(".layout-table-bar--search").first();
  await expect(searchBox(own)).toBeVisible();
  await expectNoCrowding(own);
});

test("a page table's Search box fits at 1280 × 800 with the editor open (own bar when the name repeats the title)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: pastEvents(Array.from({ length: 9 }, (_, index) => `Past party ${index + 1}`)) });
  await page.goto("/#/sales/past-events");
  await startEditing(page);
  // The table's name ("Events") repeats the page title (Past events),
  // so its header bar starts hidden and the Search box sits in a bar of its own.
  await expect(page.locator(".layout-table-bar").filter({ has: page.locator(".layout-table-title") })).toHaveCount(0);
  const own = page.locator(".layout-table-bar--search").first();
  await expect(searchBox(own)).toBeVisible();
  await expectNoCrowding(own);
});

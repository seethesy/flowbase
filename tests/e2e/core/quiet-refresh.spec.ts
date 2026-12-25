import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb, seedInventory, seedLeads, seedRecords } from "../database";
import { chairs, fallGala, juniper, lead } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { fakeRealtime } from "../realtime";
import { caughtUp, requestEnded } from "../settled";
import { masterInventoryItems } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";

// A table refreshing in the background (a live update, the fallback timer)
// shows nothing: no dimming, no bar, and the rows, scroll, search, selection
// and an open cell editor all stay as the person left them. Only what another
// person changed changes. Realtime isn't in the test stack: the fallback timer
// (every 30 seconds while live updates are down) runs the background
// refreshes, and fakeRealtime stands in for the connection where a spec needs
// one.
test.use({ timezoneId: "America/Los_Angeles" });

// The lists' own requests, with or without a query string.
const LIST = /\/api\/inventory\/items(\?|$)/;
type Pattern = RegExp;
const pad = (index: number) => String(index).padStart(2, "0");
const chair = (index: number) => ({
  ...chairs(),
  id: `c0000000-0000-4000-8000-0000000007${pad(index)}`,
  code: `CH-7${pad(index)}`,
  name: `Chair ${pad(index)}`,
  item: `Chair ${pad(index)}`,
});
const chairRow = (page: Page, index: number) => page.locator(".table-card tbody tr").filter({ hasText: `Chair ${pad(index)}` });
const renameChair = (index: number, name: string) =>
  browserDb((db) => db.update(masterInventoryItems).set({ name, item: name, updatedAt: new Date() }).where(eq(masterInventoryItems.id, chair(index).id)));
const removeChair = (index: number) =>
  browserDb((db) => db.update(masterInventoryItems).set({ archivedAt: new Date() }).where(eq(masterInventoryItems.id, chair(index).id)));

// Holds every matching API response until release() is called.
async function holdResponses(page: Page, pattern: Pattern) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(pattern, async (route) => { await gate; await route.continue(); });
  return () => release();
}

// Runs the fallback timer's background refresh and waits for its answer.
async function backgroundRefresh(page: Page, pattern: Pattern = LIST) {
  const answered = page.waitForResponse(pattern);
  await page.clock.runFor(31_000);
  await answered;
}

// The table looks the same while a background request runs: rows at full
// strength, no bar, no busy state, no spinner.
async function expectQuietWhile(page: Page, card: ReturnType<Page["locator"]>, pattern: Pattern) {
  const release = await holdResponses(page, pattern);
  const asked = page.waitForRequest(pattern);
  await page.clock.runFor(31_000);
  await asked;
  // Past the 200 ms the bar and the dimming wait for.
  await page.clock.runFor(500);
  await expect(card).not.toHaveAttribute("aria-busy");
  await expect(card.locator("[data-refreshing]")).toHaveCount(0);
  expect(await card.locator("tbody").evaluate((body) => Number(getComputedStyle(body).opacity))).toBe(1);
  const answered = page.waitForResponse(pattern);
  release();
  await answered;
  await page.unroute(pattern);
}

const searchBox = (page: Page) => page.getByRole("textbox", { name: "Search", exact: true });

test("Inventory: a background refresh keeps the rows at full strength with no bar, also with the editor open; a search shows the bar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: Array.from({ length: 10 }, (_, index) => chair(index + 1)) });
  await page.clock.install();
  await page.goto("/#/inventory");
  const card = page.locator(".table-card");
  await expect(card.locator("tbody tr")).toHaveCount(10);
  await expectQuietWhile(page, card, LIST);
  await expect(card.locator("tbody tr")).toHaveCount(10);

  // Typing in the search box is the person's own: the bar shows.
  const release = await holdResponses(page, LIST);
  await searchBox(page).fill("Chair 02");
  await expect(card.locator("[data-refreshing]")).toBeVisible();
  release();
  await expect(card.locator("tbody tr")).toHaveCount(1);
  await expect(card.locator("[data-refreshing]")).toHaveCount(0);
  await page.unroute(LIST);
  await searchBox(page).fill("");
  await expect(card.locator("tbody tr")).toHaveCount(10);

  // The editor open at 1280×800: still quiet, and the table's controls fit.
  await startEditing(page);
  await expectQuietWhile(page, card, LIST);
  await expect(card.locator("tbody tr")).toHaveCount(10);
  await expectNoCrowding(card.locator("thead"));
});

test("Inventory: a background refresh keeps scroll, search and selection, updates a changed row in place and drops a removed one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedInventory({ items: Array.from({ length: 24 }, (_, index) => chair(index + 1)) });
  await page.clock.install();
  await page.goto("/#/inventory");
  const card = page.locator(".table-card");
  await expect(card.locator("tbody tr")).toHaveCount(24);
  // A search set, three rows selected, the table scrolled down.
  const search = searchBox(page);
  // The search finds the same 24 rows, so its answer doesn't show: the rename
  // below waits for it, or an answer from before the rename would count as the
  // background refresh's.
  const searched = requestEnded(page, (request) => LIST.test(request.url()) && request.url().includes("search=Chair"));
  await search.fill("Chair");
  await searched;
  await caughtUp(page);
  await expect(card.locator("tbody tr")).toHaveCount(24);
  for (const index of [14, 15, 16])
    await chairRow(page, index).getByRole("cell").filter({ hasText: "Rental" }).first().click({ modifiers: ["ControlOrMeta"] });
  const bar = page.getByRole("toolbar", { name: "Selected Rows" });
  await expect(bar).toContainText("3 Selected");
  await chairRow(page, 22).scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  const pointed = chairRow(page, 18);
  const before = (await pointed.boundingBox())!;

  // Another person renamed a row: it changes in place, nothing moves.
  await renameChair(20, "Chair 20 renamed");
  await backgroundRefresh(page);
  await expect(chairRow(page, 20)).toContainText("Chair 20 renamed");
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
  expect(Math.abs((await pointed.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
  await expect(search).toHaveValue("Chair");
  await expect(bar).toContainText("3 Selected");
  await expect(card.locator("tbody tr")).toHaveCount(24);

  // Another person removed a selected row above the pointer: it leaves, the
  // selection counts the rest, and the row under the pointer moves by at
  // most one row.
  const rowHeight = before.height;
  await removeChair(15);
  await backgroundRefresh(page);
  await expect(chairRow(page, 15)).toHaveCount(0);
  await expect(bar).toContainText("2 Selected");
  expect(Math.abs((await pointed.boundingBox())!.y - before.y)).toBeLessThanOrEqual(rowHeight + 1);
  await expect(search).toHaveValue("Chair");
  await expect(card).not.toHaveAttribute("aria-busy");
});

test("Inventory: a background refresh leaves a cell being edited with its typed text and focus", async ({ page }) => {
  await seedInventory({ items: [chair(1), chair(2)] });
  await page.clock.install();
  await page.goto("/#/inventory");
  await chairRow(page, 2).getByRole("button", { name: "Chair 02" }).first().click();
  const input = page.locator(".table-card tbody").getByRole("textbox");
  await input.fill("Chair 02 typed");
  await renameChair(2, "Chair 02 fresh");
  await backgroundRefresh(page);
  await expect(input).toHaveValue("Chair 02 typed");
  await expect(input).toBeFocused();
  // Cancelling shows the other person's value.
  await page.keyboard.press("Escape");
  await expect(chairRow(page, 2)).toContainText("Chair 02 fresh");
});

test("Inventory: a failed background refresh shows no error and keeps the rows", async ({ page }) => {
  await seedInventory({ items: [chair(1), chair(2)] });
  await page.clock.install();
  await page.goto("/#/inventory");
  const card = page.locator(".table-card");
  await expect(card.locator("tbody tr")).toHaveCount(2);
  await page.route(LIST, (route) => route.fulfill({ status: 503, json: { error: { code: "DOWN", message: "Down.", requestId: "test" } } }));
  await backgroundRefresh(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(card.locator("tbody tr")).toHaveCount(2);
  // The next one tries again.
  await page.unroute(LIST);
  await renameChair(1, "Chair 01 renamed");
  await backgroundRefresh(page);
  await expect(chairRow(page, 1)).toContainText("Chair 01 renamed");
});

test("Inventory: an idle page with live updates connected asks for its list no more in 60 seconds", async ({ page }) => {
  await seedInventory({ items: [chair(1)] });
  const realtime = await fakeRealtime(page);
  await page.clock.install();
  await page.goto("/#/inventory");
  await expect(chairRow(page, 1)).toBeVisible();
  await realtime.connected();
  const requests: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/inventory/items")) requests.push(request.url()); });
  // In steps, so the socket's heartbeats are answered as they come.
  for (let second = 0; second < 60; second += 1) await page.clock.runFor(1_000);
  expect(requests).toEqual([]);
  // A ping for another area asks nothing either.
  realtime.ping(["events", "leads"]);
  for (let second = 0; second < 3; second += 1) await page.clock.runFor(1_000);
  expect(requests).toEqual([]);
});

test("Inventory: a change saved by a second person shows within 5 seconds", async ({ page, browser }) => {
  await seedInventory({ items: [chair(1), chair(2)] });
  const realtime = await fakeRealtime(page);
  await page.goto("/#/inventory");
  await expect(chairRow(page, 1)).toBeVisible();
  await realtime.connected();

  const other = await browser.newContext();
  try {
    const editor = await other.newPage();
    await mockBrowserAuth(editor);
    await editor.goto("/#/inventory");
    await editor.locator(".table-card tbody tr").filter({ hasText: "Chair 01" }).getByRole("button", { name: "Chair 01" }).first().click();
    const saved = editor.waitForResponse((response) => response.url().includes("/api/inventory/") && response.request().method() !== "GET");
    await editor.locator(".table-card tbody").getByRole("textbox").fill("Chair 01 by Sam");
    await editor.keyboard.press("Enter");
    expect((await saved).ok()).toBe(true);
  } finally {
    await other.close();
  }
  // The Worker's ping for the save (Supabase isn't in the test stack).
  realtime.ping(["inventory", "vendors"]);
  await expect(chairRow(page, 1)).toContainText("Chair 01 by Sam", { timeout: 5_000 });
});

// The same quiet refresh on the other lists.
test("Leads, Events and Tasks: a background refresh keeps the rows with no bar or dimming", async ({ page }) => {
  await seedLeads([lead({ name: "Amy", source: "Referral", receivedAt: "2026-10-03T14:00:00.000Z" })]);
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), date: "2026-09-17", startTime: "17:00", endTime: "22:00" }] });
  await browserDb((db) => createTask(db, null, taskInputSchema.parse({ managerIds: [], title: "Stack chairs", assigneeIds: [seedUsers[0].id] })));
  await page.clock.install();

  await page.goto("/#/leads");
  const leads = page.locator(".lead-pipeline-table");
  await expect(leads.locator("tbody tr").first()).toContainText("Amy");
  await expectQuietWhile(page, page.locator(".table-card").filter({ has: leads }), /\/api\/leads(\?|$)/);
  await expect(leads.locator("tbody tr").first()).toContainText("Amy");

  await page.goto("/#/events/overview?date=2026-09-17");
  const events = page.locator(".calendar-events-table");
  await expect(events.locator("tbody tr")).toHaveCount(1);
  await expectQuietWhile(page, events.locator(".table-card"), /\/api\/events(\?|$)/);
  await expect(events.locator("tbody tr")).toHaveCount(1);

  await page.goto("/#/tasks/all");
  const tasks = page.locator(".table-card").filter({ hasText: "Stack chairs" });
  await expect(tasks.getByRole("row", { name: /Stack chairs/ })).toBeVisible();
  await expectQuietWhile(page, tasks, /\/api\/tasks(\?|$)/);
  await expect(tasks.getByRole("row", { name: /Stack chairs/ })).toBeVisible();
});

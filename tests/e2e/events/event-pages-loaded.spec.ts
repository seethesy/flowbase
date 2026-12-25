import { test, expect, type Page } from "../auth-fixture";
import { watchOnceLoaded } from "../loading";
import { browserDb, insertNote, seedRecords } from "../database";
import { choose } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { notesCard } from "../notes-card";
import { fakeRealtime } from "../realtime";
import * as s from "../../../worker/db/schema";

// An event's page and its Operations page load together and stay loaded, so
// going from one to the other shows it at once. Invented data only.
test.use({ openCards: false });

const gala = fallGala;
const picnic = () => ({ ...gala(), id: "e0000000-0000-4000-8000-000000000984", title: "Park picnic", date: "2026-11-20" });
const eventPath = (id: string) => `/#/events/${id}`;
const section = (page: Page, id: string) => page.locator(`#main-content [data-hub-section="${id}"]`).first();
const operations = (page: Page) => page.getByRole("link", { name: "Operations", exact: true });
const openEvent = (page: Page) => page.getByRole("link", { name: "Open Event", exact: true });
const status = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Event Status" });

// The page's own reads: what the event's cards ask for, not the app shell's.
const reads = /^\/api\/(events|tasks|communications|content|notes|layout|attachments|staff|clients)(\/|$)/;
function watchReads(page: Page) {
  const asked: string[] = [];
  let open = 0;
  let last = Date.now();
  const mine = (url: string) => reads.test(new URL(url).pathname);
  page.on("request", (request) => {
    if (request.method() !== "GET" || !mine(request.url())) return;
    asked.push(new URL(request.url()).pathname);
    open += 1;
    last = Date.now();
  });
  const done = (request: { method: () => string; url: () => string }) => {
    if (request.method() !== "GET" || !mine(request.url())) return;
    open -= 1;
    last = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return {
    asked,
    // Every read answered, and none started for a while: both pages are loaded.
    quiet: async (path: RegExp) => {
      await expect.poll(() => asked.some((each) => path.test(each)), { message: `asked for ${path}` }).toBe(true);
      await expect.poll(() => open <= 0 && Date.now() - last > 700, { timeout: 15_000 }).toBe(true);
    },
  };
}
const timelineRead = /\/events\/[^/]+\/timeline$/;
const cardsRead = /\/events\/[^/]+\/cards$/;

// Notes every loading state drawn in the page from now on.
const watchLoading = (page: Page) => page.evaluate(() => {
  const seen: string[] = [];
  (window as unknown as { loadingSeen: string[] }).loadingSeen = seen;
  const look = () => document.querySelectorAll("#main-content :is([data-loading], [data-placeholder], [data-route-loading]), [data-loading-bar]")
    .forEach((element) => seen.push(element.outerHTML.slice(0, 160)));
  new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
});
const loadingSeen = (page: Page) => page.evaluate(() => (window as unknown as { loadingSeen: string[] }).loadingSeen);

test("Operations and Open Event switch between the loaded pages with no request and no loading state, also after a list", async ({ page }) => {
  const live = await fakeRealtime(page);
  await seedRecords({ clients: [juniper()], events: [gala()] });
  const watched = watchReads(page);
  await page.goto(eventPath(gala().id));
  await expect(section(page, "staff")).toBeVisible();
  await live.connected();
  await watched.quiet(timelineRead);

  await watchOnceLoaded(page, watchLoading);
  watched.asked.length = 0;
  await operations(page).click();
  for (const id of ["event_notes", "tasks", "timeline", "files"]) await expect(section(page, id)).toBeVisible();
  await openEvent(page).click();
  for (const id of ["event_notes", "staff"]) await expect(section(page, id)).toBeVisible();
  expect(watched.asked).toEqual([]);
  expect(await loadingSeen(page)).toEqual([]);

  // Away to a list and back.
  await page.getByRole("link", { name: "← Events" }).click();
  await expect(page).toHaveURL(/#\/events\/overview/);
  await watched.quiet(/./);
  await page.evaluate(() => { (window as unknown as { loadingSeen: string[] }).loadingSeen.length = 0; });
  await page.goBack();
  await expect(section(page, "staff")).toBeVisible();
  await operations(page).click();
  await expect(section(page, "timeline")).toBeVisible();
  expect(await loadingSeen(page)).toEqual([]);
});

test("opening the Operations page first loads the event page too", async ({ page }) => {
  await fakeRealtime(page);
  await seedRecords({ clients: [juniper()], events: [gala()] });
  const watched = watchReads(page);
  await page.goto(`${eventPath(gala().id)}/operations`);
  await expect(section(page, "files")).toBeVisible();
  await watched.quiet(cardsRead);
  await watchOnceLoaded(page, watchLoading);
  watched.asked.length = 0;
  await openEvent(page).click();
  for (const id of ["event_notes", "kitchen_menu", "staff", "financials"]) await expect(section(page, id)).toBeVisible();
  expect(watched.asked).toEqual([]);
  expect(await loadingSeen(page)).toEqual([]);
});

test("a status changed on one page shows on the other straight after switching", async ({ page }) => {
  // An internal event's status asks nothing about a lead.
  await seedRecords({ events: [{ ...gala(), internal: true, client: null, pocContactId: null }] });
  const watched = watchReads(page);
  await page.goto(eventPath(gala().id));
  await expect(status(page)).toHaveText("Confirmed");
  await watched.quiet(timelineRead);
  await choose(status(page), "pending");
  await expect(status(page)).toHaveText("Pending");
  await operations(page).click();
  await expect(openEvent(page)).toBeVisible();
  expect(await status(page).innerText()).toBe("Pending");
  await choose(status(page), "preparation");
  await expect(status(page)).toHaveText("Confirmed");
  await openEvent(page).click();
  await expect(operations(page)).toBeVisible();
  expect(await status(page).innerText()).toBe("Confirmed");
});

test("someone else's note and task show after switching, without a reload", async ({ page }) => {
  const live = await fakeRealtime(page);
  await seedRecords({ clients: [juniper()], events: [gala()] });
  const watched = watchReads(page);
  await page.goto(eventPath(gala().id));
  await live.connected();
  await watched.quiet(timelineRead);
  watched.asked.length = 0;
  await browserDb(async (db) => {
    await insertNote(db, { title: "Rain plan", text: "Tent by noon", eventId: gala().id });
    await db.insert(s.tasks).values({ eventId: gala().id, title: "Order the tent", dueAt: new Date("2026-11-12T14:00:00.000Z") });
  });
  live.ping(["notes", "tasks"]);
  // The Operations page's own data catches up while the event page is on screen.
  await watched.quiet(/^\/api\/tasks$/);
  await operations(page).click();
  await expect(notesCard(page).getByRole("tablist", { name: "Notes" }).getByRole("tab", { name: "Rain plan" })).toBeVisible();
  await expect(section(page, "tasks").getByText("Order the tent")).toBeVisible();
});

test("another event's Operations page shows that event, never the first one's", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala(), picnic()] });
  await browserDb((db) => db.insert(s.tasks).values([
    { eventId: gala().id, title: "Hang the drapes" }, { eventId: picnic().id, title: "Pack the baskets" }]));
  const watched = watchReads(page);
  await page.goto(eventPath(gala().id));
  await watched.quiet(timelineRead);
  await page.goto(eventPath(picnic().id));
  await expect(page.getByRole("heading", { name: "Park picnic", level: 1 })).toBeVisible();
  await operations(page).click();
  await expect(section(page, "tasks").getByText("Pack the baskets")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Park picnic", level: 1 })).toBeVisible();
  await expect(page.getByText("Hang the drapes")).toHaveCount(0);
  await expect(page.locator(".at-a-glance")).toContainText("Nov 20, 2026");
});

test("a background load that fails shows nothing on the event page, and Operations loads when opened", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  const failing = (url: URL) => timelineRead.test(url.pathname) || url.pathname.startsWith("/api/content/events/");
  await page.route(failing, (route) => route.fulfill({ status: 500, json: { error: { code: "INTERNAL", message: "Out of order" } } }));
  const watched = watchReads(page);
  await page.goto(eventPath(gala().id));
  await expect(section(page, "staff")).toBeVisible();
  await watched.quiet(timelineRead);
  await expect(page.locator("#main-content").getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".app-toast")).toHaveCount(0);
  await page.unroute(failing);
  await operations(page).click();
  await expect(section(page, "timeline")).toBeVisible();
  await expect(section(page, "files")).toBeVisible();
  await expect(page.locator("#main-content").getByRole("alert")).toHaveCount(0);
});

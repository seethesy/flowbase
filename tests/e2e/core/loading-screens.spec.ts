import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { builtin, putLayout, row, rowsDoc } from "../settings/page-grid-helpers";

// Every screen's first load shows the shared placeholder shaped like it: list
// pages their table's columns over grey rows, the Dashboard one placeholder per
// card, a record page its saved card layout under a still header, a drawer its
// form; the shell stays on screen while the content area loads.

// Holds every matching API response until release() is called.
async function holdResponses(page: Page, pattern: string | RegExp) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(pattern, async (route) => { await gate; await route.continue(); });
  return () => release();
}

// A table placeholder: DataTable's grey body, or a TablePlaceholder's region.
const tablePlaceholder = (page: Page) => page.locator("tbody.placeholder-body, [data-placeholder='table']").first();
const placeholderTable = (page: Page) => page.locator("table:has(tbody.placeholder-body), [data-placeholder='table'] table").first();

const lists: { name: string; path: string; api: RegExp; column: string }[] = [
  { name: "Leads", path: "/leads", api: /\/api\/leads(\?|$)/, column: "Lead" },
  { name: "Events", path: "/events/overview", api: /\/api\/events(\?|$)/, column: "Event" },
  { name: "Tasks", path: "/tasks", api: /\/api\/tasks\/dashboard/, column: "Task" },
  { name: "Inventory", path: "/inventory", api: /\/api\/inventory\/items(\?|$)/, column: "Name" },
  { name: "Recipes", path: "/recipes", api: /\/api\/recipes(\?|$)/, column: "Dish" },
  { name: "Proposals", path: "/proposals", api: /\/api\/proposals\/files/, column: "File" },
  { name: "Staffing", path: "/staff", api: /\/api\/staff(\?|$)/, column: "Positions" },
];

for (const list of lists) {
  test(`${list.name}: a slow first load shows a table placeholder with its own columns`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const release = await holdResponses(page, list.api);
    await page.goto(`/#${list.path}`);
    await expect(tablePlaceholder(page)).toBeVisible();
    await expect(placeholderTable(page).locator("thead")).toContainText(list.column);
    expect(await page.locator(".loading-spinner").count()).toBe(0);
    release();
    await expect(page.locator("tbody.placeholder-body, [data-placeholder='table']")).toHaveCount(0);
  });

  test(`${list.name}: at 390px a slow first load shows a placeholder shaped like the phone layout`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const release = await holdResponses(page, list.api);
    await page.goto(`/#${list.path}`);
    const placeholder = page.locator(".placeholder-phone-card, tbody.placeholder-body, [data-placeholder='table'] tbody").first();
    await expect(placeholder).toBeVisible();
    // Phone cards, or the table in its own sideways scroll, never wider than the screen.
    const box = (await page.locator(".table-card:has(.placeholder-phone-card), .table-card:has(tbody.placeholder-body), [data-placeholder='table'] .table-card").first().boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(391);
    release();
  });
}

test("Leads at 390px: the placeholder is the phone cards", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await holdResponses(page, /\/api\/leads(\?|$)/);
  await page.goto("/#/leads");
  await expect(page.locator(".placeholder-phone-card").first()).toBeVisible();
  await expect(page.locator("[data-placeholder='table'] table")).toHaveCount(0);
  release();
});

test("Dashboard: each card shows its header over its own placeholder, then its content, uncrowded with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const release = await holdResponses(page, /\/api\/home\/dashboard\/(leads|tasks|events|staff|approvals)$/);
  await page.goto("/#/");
  const cards = page.locator(".dashboard-card");
  await expect(cards.first().locator("[data-placeholder='card'].placeholder--shown")).toBeVisible();
  const count = await cards.count();
  expect(count).toBeGreaterThanOrEqual(3);
  await expect(page.locator(".dashboard-card [data-placeholder='card']")).toHaveCount(count);
  // Each card has its real header while it loads, and is busy on its own.
  await expect(cards.filter({ hasText: "My Tasks" }).locator("h2")).toBeVisible();
  await expect(page.locator(".dashboard-card [aria-busy='true']")).toHaveCount(count);
  await startEditing(page);
  await expect(page.locator(".dashboard-card [data-placeholder='card']").first()).toBeVisible();
  await expectNoCrowding(page.locator(".dashboard-cards"));
  release();
  await expect(page.locator(".dashboard-card [data-placeholder='card']")).toHaveCount(0);
});

test("Dashboard: a card fills as soon as its own data is in, while a slower card keeps its placeholder", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const release = await holdResponses(page, /\/api\/home\/dashboard\/events$/);
  await page.goto("/#/");
  const events = page.locator(".dashboard-card--events");
  const tasks = page.locator(".dashboard-card--my-tasks");
  await expect(events.locator("[data-placeholder='card']")).toBeVisible();
  await expect(tasks.locator("[data-placeholder='card']")).toHaveCount(0);
  await expect(tasks.locator(".dashboard-card__scroll")).toBeVisible();
  await expect(events.locator("[data-placeholder='card']")).toBeVisible();
  release();
  await expect(events.locator("[data-placeholder='card']")).toHaveCount(0);
  await expect(events.locator(".dashboard-card__scroll")).toBeVisible();
});

test("Event page: the record placeholder follows the saved layout and the header stays put when the event arrives", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  const saved = await putLayout(page, "events.detail",
    rowsDoc([row([6000, 4000], 2000), row([10000], 4000)], [builtin("event-details", 0, 0), builtin("client", 1, 0), builtin("event-notes", 0, 1)]));
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);

  const release = await holdResponses(page, new RegExp(`/api/events/${fallGala().id}/hub`));
  await page.reload();
  const placeholder = page.locator("[data-placeholder='record']");
  await expect(placeholder).toHaveClass(/placeholder--shown/);
  await expect(placeholder).toHaveAttribute("aria-busy", "true");
  const block = (id: string) => placeholder.locator(`.page-grid-block[data-placeholder-block="${id}"]`);
  // Event details and Client side by side, Event notes below, as saved.
  const details = (await block("event-details").boundingBox())!;
  const client = (await block("client").boundingBox())!;
  const notes = (await block("event-notes").boundingBox())!;
  expect(Math.abs(details.y - client.y)).toBeLessThanOrEqual(1);
  expect(client.x).toBeGreaterThan(details.x + details.width - 1);
  expect(notes.y).toBeGreaterThan(details.y);
  const headerTop = (await placeholder.locator(".placeholder-record-header").boundingBox())!.y;

  release();
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(placeholder).toHaveCount(0);
  const heading = (await page.locator(".event-page-heading").boundingBox())!;
  expect(Math.abs(heading.y - headerTop)).toBeLessThanOrEqual(1);
  const real = (await page.locator('.page-grid-block[data-block-id="event-details"]').first().boundingBox())!;
  expect(Math.abs(real.x - details.x)).toBeLessThanOrEqual(1);
});

test("A drawer that fetches shows the form placeholder", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  const release = await holdResponses(page, /\/api\/email-templates/);
  const more = page.locator("[data-page-header]").first().getByRole("combobox", { name: "More", exact: true });
  await choose(more, { label: "Email" });
  const drawer = page.getByRole("dialog", { name: "Draft an email" });
  const form = drawer.locator("[data-placeholder='form']");
  await expect(form).toHaveClass(/placeholder--shown/);
  await expect(form.locator(".placeholder-field")).toHaveCount(4);
  await expect(form).toContainText("Template");
  release();
  await expect(drawer.getByRole("combobox", { name: "Template" })).toBeVisible();
  await expect(form).toHaveCount(0);
});

test("Going from one list page to another keeps the sidebar and header on screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory");
  await expect(page.locator(".table-card").first()).toBeVisible();
  await page.evaluate(() => {
    const seen = window as unknown as { shellGone: number };
    seen.shellGone = 0;
    new MutationObserver((changes) => {
      for (const change of changes)
        for (const node of change.removedNodes)
          if (node instanceof Element && (node.matches("aside.sidebar, .top-header") || node.querySelector("aside.sidebar, .top-header"))) seen.shellGone += 1;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const release = await holdResponses(page, /\/api\/recipes(\?|$)/);
  await page.goto("/#/recipes");
  await expect(tablePlaceholder(page)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.locator(".top-header")).toBeVisible();
  release();
  await expect(page.locator("tbody.placeholder-body")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { shellGone: number }).shellGone)).toBe(0);
});

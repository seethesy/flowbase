import { readFile, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { test, expect, type Page } from "../auth-fixture";
import { buildGallery } from "../gallery/build";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editGrid } from "../settings/page-grid-helpers";

// The report building blocks in a browser: one of every chart form and every
// state on the gallery page (../gallery/main.tsx), which is built here and
// answered at an address of the app's own, under the app's own security policy.
const base = "/__gallery/";
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff" };
let folder = "";
test.beforeAll(async () => {
  test.setTimeout(120_000);
  folder = await buildGallery(base);
});
test.afterAll(async () => { if (folder) await rm(folder, { recursive: true, force: true }); });

async function openGallery(page: Page, { dark = false } = {}) {
  const policy = (await page.request.get("/")).headers()["content-security-policy"];
  await page.route(`**${base}**`, async (route) => {
    const file = new URL(route.request().url()).pathname.slice(base.length) || "index.html";
    await route.fulfill({ body: await readFile(join(folder, file)), contentType: types[extname(file)], headers: { "content-security-policy": policy } });
  });
  await page.goto(`${base}${dark ? "?dark" : ""}`);
  // The charts come in after the page, with their library.
  for (const name of charts) await expect(plot(page, name)).toBeVisible();
}
const charts = ["line", "line-target", "line-single", "line-joined", "grouped", "bar", "stacked", "rows", "rows-grouped", "rows-noted"];
const example = (page: Page, name: string) => page.locator(`[data-example="${name}"]`);
const plot = (page: Page, name: string) => example(page, name).locator("svg.recharts-surface");
const fitsAcross = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const dark of [false, true]) {
  test(`every chart form and every state draws in ${dark ? "dark" : "light"}, series in the order of the chart colors`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openGallery(page, { dark });
    const drawn = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      const token = (name: string) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
      const paint = (selector: string, property: "stroke" | "fill") =>
        [...new Set([...document.querySelectorAll(selector)].map((mark) => getComputedStyle(mark)[property]))];
      const found = {
        slots: ["--chart-1", "--chart-2", "--chart-3"].map(token), others: ["--chart-other", "--surface"].map(token),
        lines: paint('[data-example="line"] .recharts-line-curve', "stroke"),
        bars: paint('[data-example="grouped"] [data-bar]', "fill"),
        legend: [...document.querySelectorAll<HTMLElement>('[data-example="line"] .report-legend .report-swatch')].map((swatch) => getComputedStyle(swatch).backgroundColor),
      };
      probe.remove();
      return found;
    });
    expect(new Set([...drawn.slots, ...drawn.others]).size).toBe(5);
    expect(drawn.lines).toEqual(drawn.slots);
    expect(drawn.bars).toEqual(drawn.slots);
    expect(drawn.legend).toEqual(drawn.slots);
    await expect(example(page, "funnel").getByRole("list", { name: "From lead to booking: steps" }).getByRole("listitem")).toHaveCount(5);

    // A report with no number says why, and draws nothing.
    for (const [state, words] of [
      ["zero", "$0"], ["no_records", "No finished events in this period."], ["not_enough_data", "Not enough data to calculate."],
      ["not_collected", "Not collected."], ["not_allowed", "You don't have access to this report."], ["failed", "Couldn't load this report."],
    ]) {
      await expect(example(page, state)).toContainText(words);
      await expect(plot(page, state)).toHaveCount(0);
    }
    expect(await fitsAcross(page)).toBe(true);
  });
}

test("a line chart shows a crosshair and every series' value on hover, and by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openGallery(page);
  const card = example(page, "line");
  const tip = card.getByRole("status");
  const crosshair = card.locator(".recharts-tooltip-cursor");
  await expect(tip).toHaveCount(0);
  await plot(page, "line").scrollIntoViewIfNeeded();
  const box = (await plot(page, "line").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // A straight upright line has no width, so it is never "visible".
  await expect(crosshair).toHaveCount(1);
  for (const name of ["Weddings", "Corporate", "Social"]) await expect(tip).toContainText(new RegExp(`${name}\\$[\\d,]+`));
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);

  await card.getByRole("application", { name: /^Revenue by month: chart/ }).focus();
  await expect(tip).toContainText("JanWeddings$12,000Corporate$22,000Social$4,000");
  await expect(crosshair).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await expect(tip).toContainText("FebWeddings$14,500");
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  // Coming back to the chart opens it again, where it was.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(tip).toContainText("FebWeddings$14,500");
});

test("a line's first and last labels are whole", async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await openGallery(page);
    for (const name of ["line", "line-target", "line-single", "line-joined"])
      expect(await plot(page, name).evaluate((svg) => {
        const box = svg.getBoundingClientRect();
        return [...svg.querySelectorAll(".recharts-cartesian-axis-tick-value")].filter((label) => {
          const { left, right } = label.getBoundingClientRect();
          return left < box.left - 0.5 || right > box.right + 0.5;
        }).map((label) => label.textContent);
      }), `${name} at ${width}`).toEqual([]);
  }
});

test("the name of a bar across stays on one line", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openGallery(page);
  for (const name of ["rows", "rows-noted", "pair"]) {
    const names = example(page, name).locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value");
    expect(await names.evaluateAll((all) => all.map((each) => each.querySelectorAll("tspan").length)), name).toEqual((await names.all()).map(() => 1));
  }
});

test("on a phone nothing scrolls sideways, charts or tables, and the legend is under its chart", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openGallery(page);
  expect(await fitsAcross(page)).toBe(true);
  for (const name of ["line", "grouped", "stacked", "rows-grouped"]) {
    const chart = (await plot(page, name).boundingBox())!;
    const legend = (await example(page, name).locator(".report-legend").boundingBox())!;
    expect(legend.y, name).toBeGreaterThanOrEqual(chart.y + chart.height);
    expect(chart.x + chart.width, name).toBeLessThanOrEqual(390);
  }
  for (const name of [...charts, "pair", "funnel"]) await example(page, name).getByRole("radio", { name: "Table" }).click();
  await expect(page.getByRole("table")).toHaveCount(charts.length + 2);
  expect(await fitsAcross(page)).toBe(true);
  // The table scrolls in no box of its own either.
  expect(await page.getByRole("table").evaluateAll((tables) => tables.filter((table) => table.parentElement!.scrollWidth > table.parentElement!.clientWidth + 1).length)).toBe(0);
});

// The app has no page with every report yet, so the gallery takes the size a
// page's reports have in the editor: as wide as Analytics' Overview, drawn at
// the editor's zoom.
test("reports don't crowd in the room a page has at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/analytics/overview");
  await startEditing(page);
  const room = await editGrid(page, "analytics.overview").evaluate((grid) => {
    const { offsetWidth } = grid as HTMLElement;
    return { width: offsetWidth, zoom: grid.getBoundingClientRect().width / offsetWidth };
  });
  expect(room.width).toBeGreaterThan(400);
  await openGallery(page);
  const gallery = page.locator("main.gallery");
  await gallery.evaluate((main, { width, zoom }) => {
    Object.assign(main.style, { boxSizing: "border-box", width: `${width}px`, padding: "0", transform: `scale(${zoom})`, transformOrigin: "0 0" });
  }, room);
  for (const name of [...charts, "pair", "funnel"]) await expect(example(page, name)).toBeVisible();
  await expect(plot(page, "pair")).toHaveCount(2);
  for (const card of await page.locator("[data-example]").all()) await expectNoCrowding(card);
  for (const name of [...charts, "pair", "funnel"]) await example(page, name).getByRole("radio", { name: "Table" }).click();
  for (const open of await page.getByRole("button", { name: /^How Is This Calculated|^More Filters/ }).all()) await open.click();
  for (const card of await page.locator("[data-example]").all()) await expectNoCrowding(card);
});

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
const charts = ["line", "line-target", "line-single", "line-joined", "line-styles", "grouped", "bar", "stacked", "stacked-totals", "rows", "rows-grouped", "rows-noted", "rows-pick"];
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
        // A line's swatch is a stroke, drawn as the line is.
        legend: [...document.querySelectorAll('[data-example="line"] .report-legend .report-swatch')].map((swatch) => getComputedStyle(swatch).borderTopColor),
        styled: [...document.querySelectorAll('[data-example="line-styles"] .recharts-line-curve')].map((line) => ({ color: getComputedStyle(line).stroke, dashes: line.getAttribute("stroke-dasharray") })),
        swatches: [...document.querySelectorAll('[data-example="line-styles"] .report-legend .report-swatch--line')].map((swatch) => getComputedStyle(swatch).borderTopStyle),
        muted: token("--muted"),
        band: getComputedStyle(document.querySelector('[data-example="line-styles"] .report-chart__marked')!).backgroundColor, soft: token("--soft"),
        moves: [...document.querySelectorAll('[data-example^="tile-"] [data-move]')].map((move) => getComputedStyle(move).color), good: token("--success"), bad: token("--warning"),
      };
      probe.remove();
      return found;
    });
    expect(new Set([...drawn.slots, ...drawn.others]).size).toBe(5);
    expect(drawn.lines).toEqual(drawn.slots);
    expect(drawn.bars).toEqual(drawn.slots);
    expect(drawn.legend).toEqual(drawn.slots);

    // Lines told apart by their dashes as well as their colors, the target's
    // own beside them, over a band that shows on the card.
    const [now, plan, before] = drawn.slots;
    expect(drawn.styled).toEqual([{ color: drawn.muted, dashes: "6 4" }, { color: now, dashes: null }, { color: plan, dashes: "9 5" }, { color: before, dashes: "1 5" }]);
    expect(drawn.swatches).toEqual(["solid", "dashed", "dotted"]);
    expect(drawn.band).toBe(drawn.soft);
    expect(drawn.band).not.toBe(drawn.others[1]);
    await expect(example(page, "line-styles").locator(".report-chart__marked")).toBeVisible();
    await expect(example(page, "line-styles").locator(".report-legend li")).toHaveText(["Revenue", "Plan", "2025", "Target", "March to May"]);
    expect((await plot(page, "line-styles").boundingBox())!.height).toBeGreaterThan((await plot(page, "line").boundingBox())!.height);

    // Tiles that choose what a report shows: the chosen one says so, a rise is
    // the good color and a fall the other, each with its arrow and sign.
    const [chosen, other] = [example(page, "tile-chosen"), example(page, "tile-other")];
    await expect(chosen.getByRole("button", { name: "Profit" })).toHaveAttribute("aria-pressed", "true");
    await expect(other.getByRole("button", { name: "Average Event Value" })).toHaveAttribute("aria-pressed", "false");
    await expect(chosen.getByText("Shown", { exact: true })).toBeVisible();
    await expect(other.getByText("Shown", { exact: true })).toHaveCount(0);
    for (const words of ["+$500 (+33.3%)", "2025: $1,500", "Target $10,000 · $8,000 to go", "By event date"]) await expect(chosen).toContainText(words);
    for (const words of ["-$900 (-10.8%)", "2025: $8,300", "No target set.", "By event date"]) await expect(other).toContainText(words);
    await expect(chosen.locator("[data-move] .lucide-arrow-up")).toBeVisible();
    await expect(other.locator("[data-move] .lucide-arrow-down")).toBeVisible();
    expect(drawn.moves).toEqual([drawn.good, drawn.bad]);
    expect(drawn.good).not.toBe(drawn.bad);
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

test("a stack's total, a row's name and a tile are buttons that open what is behind them, by mouse and by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openGallery(page);
  const opened = page.locator("[data-opened]");
  await expect(opened).toHaveText("Opened: nothing");
  const openers = (name: string) => example(page, name).getByRole("button", { name: /^Open / });
  const press = (name: string, button: string) => example(page, name).getByRole("button", { name: button, exact: true }).click();
  const enter = async (name: string, button: string) => {
    await example(page, name).getByRole("button", { name: button, exact: true }).focus();
    await page.keyboard.press("Enter");
  };

  // Every stack that comes to something has its total over it; an empty one has none.
  await expect(openers("stacked-totals")).toHaveText(["$10K", "$2.5K", "$20.5K", "$9K", "$18K"]);
  await press("stacked-totals", "Open Mar 16: $20,500");
  await expect(opened).toHaveText("Opened: Mar 16");
  await enter("stacked-totals", "Open Mar 23: $9,000");
  await expect(opened).toHaveText("Opened: Mar 23");
  // Pressing the bars opens their week too.
  const bar = example(page, "stacked-totals").locator('[data-bar="balances"]').last();
  await bar.hover();
  await expect(example(page, "stacked-totals").getByRole("status")).toContainText("Apr 6");
  await bar.click();
  await expect(opened).toHaveText("Opened: Apr 6");

  // The row with nothing to open is named, and is no button.
  await expect(openers("rows-pick")).toHaveText(["Wedding", "Corporate holiday party", "Bar and bat mitzvah", "Cocktail reception", "Drop-off"]);
  await expect(plot(page, "rows-pick").getByText("No event type")).toBeVisible();
  await press("rows-pick", "Open Wedding");
  await expect(opened).toHaveText("Opened: Wedding");
  await enter("rows-pick", "Open Cocktail reception");
  await expect(opened).toHaveText("Opened: Cocktail reception");

  // Anywhere on a tile is its button.
  await example(page, "tile-other").locator(".report-stat").click();
  await expect(opened).toHaveText("Opened: Average Event Value");
  await enter("tile-chosen", "Profit");
  await expect(opened).toHaveText("Opened: Profit");

  // The tables open the same things, and the total of them all.
  for (const name of ["stacked-totals", "rows-pick"]) await example(page, name).getByRole("radio", { name: "Table" }).click();
  await expect(openers("stacked-totals")).toHaveText(["$10,000", "$2,500", "$20,500", "$9,000", "$18,000", "$60,000"]);
  await press("stacked-totals", "Open Mar 9: $2,500");
  await expect(opened).toHaveText("Opened: Mar 9");
  await press("stacked-totals", "Open every week: $60,000");
  await expect(opened).toHaveText("Opened: every week");
  await expect(openers("rows-pick")).toHaveCount(5);
  await enter("rows-pick", "Open Drop-off");
  await expect(opened).toHaveText("Opened: Drop-off");
});

test("a line's first and last labels are whole", async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await openGallery(page);
    for (const name of ["line", "line-target", "line-single", "line-joined", "line-styles"])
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
  for (const name of ["line", "line-styles", "grouped", "stacked", "stacked-totals", "rows-grouped"]) {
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

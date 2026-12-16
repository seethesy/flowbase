import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { halfWidthAndMove, gridRow } from "./page-grid-helpers";
import { startEditing, saveAndExit } from "../live-edit";

const sections = [
  ["events.trucks", "assignments", "Truck assignments"],
  ["events.payments", "summary", "Payment summary"],
  ["events.timeline", "timeline", "Event timeline"],
  ["events.activity", "history", "Event history"],
  ["events.beo", "summary", "Event summary"],
] as const;
for (const [pageKey, id, name] of sections) {
  test(`${pageKey} saves independently for another user`, async ({ page, browser }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await browserDb((db) => db.update(s.events).set({ status: "preparation" }).where(eq(s.events.id, fallGala().id)));
    // The BEO's blocks are on its own page (the ops page has a tile).
    const beo = pageKey === "events.beo"
      ? (await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id }).returning()))[0]
      : null;
    const path = beo ? `/#/events/${fallGala().id}/beo/${beo.id}/edit`
      : `/#/events/${fallGala().id}${pageKey === "events.payments" ? "" : "/operations"}`;
    await page.goto(path);
    await startEditing(page);
    // A second column in its row: the block is half width, then moves.
    await halfWidthAndMove(page, pageKey, name);
    await saveAndExit(page);
    const selector = `.page-grid[data-page-layout="${pageKey}"] > .grid-line > [data-block-id="${id}"]`;
    await expect(page.locator(selector)).toHaveCSS("grid-column-end", "span 1");
    const placed = await page.locator(selector).getAttribute("style");
    const context = await browser.newContext();
    const other = await context.newPage();
    await mockBrowserAuth(other, { userId: seedUsers.find((u) => u.role === "sales_manager")!.id });
    await other.goto(path);
    await expect(other.locator(selector)).toHaveCSS("grid-column-end", "span 1");
    expect(await other.locator(selector).getAttribute("style")).toBe(placed);
    await expect(other.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await context.close();
  });
}
// Staff and Inventory keep their filters inside their List; the
// Photos pages still have a Filters block beside their gallery.
for (const [path, pageKey] of [["inventory/photos", "inventory.photos"], ["kitchen/photos", "kitchen.photos"]]) {
  test(`${path} preserves the saved gallery id and moves filters`, async ({ page }) => {
    await browserDb((db) => db.insert(s.uiLayout).values({ pageKey, updatedBy: seedUsers[0].id,
      layout: { version: 1, blocks: [{ kind: "builtin", id: "gallery", x: 0, y: 0, w: 12, h: 24 }], tables: {}, fieldBoxes: {} } }));
    await page.goto(`/#/${path}`);
    await expect(page.locator(`.page-grid[data-page-layout="${pageKey}"] > .grid-line > [data-block-id="gallery"]`)).toBeVisible();
    await startEditing(page);
    // The saved version 1 layout reads as a page grid: a second
    // column in Filters' row makes it half width.
    const label = (await page.locator(`[data-grid-key="page:${pageKey}"][data-block-id="filters"]`).getAttribute("aria-label")) ?? "";
    const rowNumber = /, row (\d+)/.exec(label)?.[1] ?? "1";
    await (await gridRow(page, rowNumber)).getByRole("button", { name: `Add a column to row ${rowNumber}`, exact: true }).click();
    await saveAndExit(page);
    await page.reload();
    const filters = page.locator(`.page-grid[data-page-layout="${pageKey}"] > .grid-line > [data-block-id="filters"]`);
    await expect(filters).toHaveCSS("grid-column-end", "span 1");
    expect(await filters.evaluate((element) => getComputedStyle(element.parentElement!).gridTemplateColumns.split(" ").length)).toBe(2);
    await expect(page.locator(`.page-grid[data-page-layout="${pageKey}"] > .grid-line > [data-block-id="gallery"]`)).toBeVisible();
  });
}


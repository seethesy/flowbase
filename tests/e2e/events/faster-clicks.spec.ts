import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { caughtUp } from "../settled";
import { chairs, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { eventCard } from "../event-page";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";

// A pull line's check shows at once, before the save answers; a
// failed save puts it back; one click fetches the pull list at most once.

const card = (page: Page) => eventCard(page, "pull-list");
const check = (page: Page) => page.getByRole("button", { name: "Cross Off Chiavari Chair" });
const statusPath = /\/api\/events\/[^/]+\/pull-list\/lines\/[^/]+\/status$/;

async function seedLine() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await seedInventory({ items: [chairs()] });
  await browserDb(async (db) => {
    const [list] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values({ pullListId: list.id, list: "rental", itemId: chairs().id, name: "Chiavari Chair", quantity: 40 });
  });
}

async function openPullList(page: Page) {
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page).scrollIntoViewIfNeeded();
  await expect(check(page)).toHaveAttribute("aria-pressed", "false");
}

// With the API 1.5 s slow, the check shows within 100 ms and stays after the save.
test("checks a pull line at once while the save is slow, and keeps it after the save", async ({ page }) => {
  await seedLine();
  await page.route((url) => statusPath.test(url.pathname), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });
  await openPullList(page);
  const saved = page.waitForResponse((response) => statusPath.test(new URL(response.url()).pathname));
  // Timed in the page: from the click to aria-pressed="true".
  const elapsed = await check(page).evaluate((button) => new Promise<number>((resolve) => {
    const start = performance.now();
    const row = button.closest("li")!;
    const observer = new MutationObserver(() => {
      if (row.querySelector(".pull-check")?.getAttribute("aria-pressed") === "true") {
        observer.disconnect();
        resolve(performance.now() - start);
      }
    });
    observer.observe(row, { attributes: true, subtree: true, attributeFilter: ["aria-pressed"] });
    (button as HTMLButtonElement).click();
  }));
  expect(elapsed).toBeLessThan(100);
  await saved;
  await expect(check(page)).toHaveAttribute("aria-pressed", "true");
  await expect(check(page)).toHaveAttribute("title", /Pulled by Test Admin/);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.pullListLines))[0].status)).toBe("pulled");
});

// A failed save puts the line back to unchecked and says so.
test("returns the line to unchecked and shows an error when the save fails", async ({ page }) => {
  await seedLine();
  await page.route((url) => statusPath.test(url.pathname), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Synthetic save failure." }) });
  });
  await openPullList(page);
  await check(page).click();
  await expect(check(page)).toHaveAttribute("aria-pressed", "true");
  await expect(check(page)).toHaveAttribute("aria-pressed", "false");
  await expect(card(page).getByRole("alert")).toBeVisible();
  expect((await browserDb((db) => db.select().from(s.pullListLines)))[0].status).toBe("to_pull");
});

// After one click the pull list is fetched at most once, not twice.
test("fetches the pull list at most once after a check", async ({ page }) => {
  await seedLine();
  await openPullList(page);
  const listPath = `/api/events/${fallGala().id}/pull-list`;
  let fetches = 0;
  page.on("request", (request) => {
    if (request.method() === "GET" && new URL(request.url()).pathname === listPath) fetches += 1;
  });
  const saved = page.waitForResponse((response) => statusPath.test(new URL(response.url()).pathname));
  await check(page).click();
  await saved;
  await expect(check(page)).toHaveAttribute("title", /Pulled by Test Admin/);
  // A follow-up load would start as the page takes the save's answer.
  await caughtUp(page);
  expect(fetches).toBeLessThanOrEqual(1);
});

// The pull list card is uncrowded at 1280×800 with the editor open.
test("the pull list card is uncrowded at 1280×800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedLine();
  await openPullList(page);
  await check(page).click();
  await expect(check(page)).toHaveAttribute("aria-pressed", "true");
  await startEditing(page);
  await expectNoCrowding(card(page).locator(".pull-lines"));
});

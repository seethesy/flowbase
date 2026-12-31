import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { fakeRealtime } from "../realtime";
import type { DesignTab } from "../../../shared/marketing";

// Which requests the Canva designs make: their numbers, their rows and each
// picture on its own, counted in a browser because only a browser scrolls.
// Synthetic designs only.
const picture = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const replaced = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const title = (n: number) => `Synthetic design ${String(n).padStart(2, "0")}`;
const tile = (page: Page, n: number) => page.getByRole("list", { name: "Canva Designs" }).getByRole("listitem").filter({ hasText: title(n) });

// Design 1 is the newest, so it is the first tile. The second has no picture.
const seedDesigns = (count: number, tab: DesignTab = "overview", eventId: string | null = null) => browserDb(async (db) => {
  const rows = await db.insert(s.canvaDesigns).values(Array.from({ length: count }, (_, index) => ({
    title: title(index + 1), url: `https://canva.link/synthetic-${index + 1}`, tab, eventId, preview: index === 1 ? null : picture,
    createdAt: new Date(Date.UTC(2026, 10, 2, 12, -index)),
  }))).returning();
  const ids = new Map(rows.map((row) => [row.title, row.id]));
  return (n: number) => ids.get(title(n))!;
});
// Someone changes a design in another browser.
const change = (id: string, values: Partial<typeof s.canvaDesigns.$inferInsert>) =>
  browserDb((db) => db.update(s.canvaDesigns).set({ ...values, updatedAt: new Date() }).where(eq(s.canvaDesigns.id, id)));

function watchDesigns(page: Page) {
  const asked = { lists: [] as string[], pictures: [] as string[], again: () => asked.pictures.filter((id, index) => asked.pictures.indexOf(id) !== index) };
  page.on("request", (request) => {
    const { pathname, search } = new URL(request.url());
    const design = /^\/api\/marketing\/designs\/([^/]+)\/preview$/.exec(pathname)?.[1];
    if (design) asked.pictures.push(design);
    else if (pathname === "/api/marketing/designs") asked.lists.push(search);
  });
  return asked;
}

test("a Marketing tab asks for the number of its designs and for no design", async ({ page }) => {
  await fakeRealtime(page);
  await seedDesigns(2, "events");
  const asked = watchDesigns(page);
  await page.goto("/#/marketing/events");
  const links = page.locator(".page-heading .marketing-tab-links").getByRole("link");
  await expect(links).toHaveText(["Designs (2)"]);
  await page.goto("/#/marketing/orders");
  await expect(page.getByRole("heading", { name: "Orders", level: 1 })).toBeVisible();
  await expect(links).toHaveCount(0);
  expect(asked.lists).toEqual([]);
  expect(asked.pictures).toEqual([]);
});

test("an event's page asks for its designs without pictures, and for a tile's picture near view", async ({ page }) => {
  await fakeRealtime(page);
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const id = await seedDesigns(30, "socials", fallGala().id);
  const asked = watchDesigns(page);
  const answer = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/marketing/designs");
  await page.goto(`/#/events/${fallGala().id}`);
  expect(await (await answer).text()).not.toContain("data:image");
  await tile(page, 1).scrollIntoViewIfNeeded();
  await expect(tile(page, 1).locator("img")).toHaveAttribute("src", picture);
  expect(asked.pictures).not.toContain(id(30));
  await tile(page, 30).scrollIntoViewIfNeeded();
  await expect(tile(page, 30).locator("img")).toHaveAttribute("src", picture);
  expect(asked.again()).toEqual([]);
  expect([...new Set(asked.lists)]).toEqual([`?eventId=${fallGala().id}`]);
});

test("Overview asks for the pictures of the tiles near view, each once, and again only for a design that changed", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const live = await fakeRealtime(page);
  const id = await seedDesigns(60);
  const asked = watchDesigns(page);
  await page.goto("/#/marketing/overview");
  await live.connected();
  await tile(page, 1).scrollIntoViewIfNeeded();
  await expect(tile(page, 1).locator("img")).toHaveAttribute("src", picture);
  await expect(tile(page, 60)).toHaveCount(1);
  expect(asked.pictures).not.toContain(id(60));
  await tile(page, 60).scrollIntoViewIfNeeded();
  await expect(tile(page, 60).locator("img")).toHaveAttribute("src", picture);

  // Away and back: the ones it has show again without a request.
  await page.goto("/#/marketing/orders");
  await expect(page.getByRole("heading", { name: "Orders", level: 1 })).toBeVisible();
  await page.goto("/#/marketing/overview");
  await tile(page, 1).scrollIntoViewIfNeeded();
  await expect(tile(page, 1).locator("img")).toHaveAttribute("src", picture);
  expect(asked.again()).toEqual([]);

  // A list that just loaded waits up to ten seconds before a ping loads it again.
  await change(id(3), { url: "https://canva.link/synthetic-moved" });
  live.ping(["marketing"]);
  await expect(tile(page, 3).getByRole("link")).toHaveAttribute("href", "https://canva.link/synthetic-moved", { timeout: 20_000 });
  await expect(tile(page, 3).locator("img")).toHaveAttribute("src", picture);
  expect(asked.again()).toEqual([id(3)]);

  await change(id(1), { preview: replaced });
  live.ping(["marketing"]);
  await expect(tile(page, 1).locator("img")).toHaveAttribute("src", replaced, { timeout: 20_000 });
  expect(asked.again()).toEqual([id(3), id(1)]);

  // No picture: the Canva icon, and nothing asked for.
  await expect(tile(page, 2).locator(".canva-design__placeholder")).toBeVisible();
  expect(asked.pictures).not.toContain(id(2));
});

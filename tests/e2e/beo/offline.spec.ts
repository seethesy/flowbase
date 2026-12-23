import { Buffer } from "node:buffer";
import { test as base, expect, type Page } from "../security-fixture";
import { mockBrowserAuth, signedInUser } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { LOGO_PNG } from "../../fixtures/proposals/synthetic-proposal-template";
import { choose } from "../dropdown";
import { defaultSections, fallGala, juniper } from "../fixtures";
import { browserDb, resetBrowserDatabase, seedRecords } from "../database";
import { blobBytes, drawnHeadings, drawnLines, keepBlobs, pdfHeadings } from "./printed-sections";

// Offline BEO access (ADR-18), in WebKit: Safari is the browser the crew
// uses. The service worker keeps the app available, and a BEO made available
// offline is read from the copy saved in IndexedDB. This spec turns the service
// worker on (see the webkit-offline project) and goes offline mid-test, so the
// shared "every API response matches its contract" check is replaced by plain
// assertions.
const test = base.extend<{ workspace: void }>({
  workspace: [
    async ({ page }, use) => {
      await resetBrowserDatabase(defaultSections);
      await mockBrowserAuth(page);
      await use();
    },
    { auto: true },
  ],
});

// The events whose BEOs are saved on this device.
const savedBeos = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open("flowbase-offline");
        open.onerror = () => resolve([]);
        open.onsuccess = () => {
          const db = open.result;
          const finish = (titles: string[]) => {
            db.close();
            resolve(titles);
          };
          if (!db.objectStoreNames.contains("beos")) return finish([]);
          const rows = db.transaction("beos").objectStore("beos").getAll();
          rows.onsuccess = () => finish((rows.result as { event: { title: string } }[]).map((row) => row.event.title).sort());
          rows.onerror = () => finish([]);
        };
      }),
  );

const winter = { id: "e0000000-0000-4000-8000-000000009941", title: "Winter dinner" };
const ids = {
  gala: "b0000000-0000-4000-8000-000000009941",
  winter: "b0000000-0000-4000-8000-000000009942",
  patio: "a0000000-0000-4000-8000-000000009941",
};

// Two events two days from now, each with a BEO; the gala's has a layout area
// with a photo. The page has been open once, so the app itself is cached.
async function seed(page: Page) {
  const date = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  await seedRecords({ clients: [juniper()], events: [
    { ...fallGala(), date, productionLeadId: signedInUser.id },
    { ...fallGala(), ...winter, date, productionLeadId: signedInUser.id },
  ] });
  await browserDb(async (db) => {
    await db.insert(s.beos).values([
      { id: ids.gala, eventId: fallGala().id, additionalNotes: "Synthetic: bring extra ice" },
      { id: ids.winter, eventId: winter.id },
    ]);
    await db.insert(s.beoAreas).values({ id: ids.patio, beoId: ids.gala, eventId: fallGala().id, kind: "layout", name: "Synthetic patio" });
    await db.insert(s.attachments).values({
      recordType: "beo_area", recordId: ids.patio, group: "image", fileName: "patio.png", status: "ready",
      variants: [{ name: "original", key: `beo_area/${ids.patio}/patio.png`, contentType: "image/png", size: LOGO_PNG.length }],
    });
  });
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: 200, body: Buffer.from(LOGO_PNG), contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
}

const beoUrl = (event: string, beo: string) => `/#/events/${event}/beo/${beo}`;
const makeOffline = (page: Page) => page.getByRole("button", { name: "Make available offline" });
const available = (page: Page) => page.getByRole("combobox", { name: /^Available offline · / });

test("a BEO made available offline opens with its photos and PDF with the network off; no other BEO is saved", async ({ page, context }) => {
  await keepBlobs(page);
  await seed(page);
  // Looking at a BEO doesn't save it.
  await page.goto(beoUrl(winter.id, ids.winter));
  await expect(makeOffline(page)).toBeVisible();
  await page.goto(beoUrl(fallGala().id, ids.gala));
  expect(await savedBeos(page)).toEqual([]);
  // Its sections with something in them: no menu, timeline or equipment.
  const online = page.locator('[data-block-id="document"]');
  await expect(online).toContainText("Synthetic patio");
  const lines = await drawnLines(online);
  const printed = ["EVENT SUMMARY", "STAFF", "LAYOUT", "ADDITIONAL NOTES"];
  expect(await drawnHeadings(online)).toEqual(printed);

  await makeOffline(page).click();
  await expect(available(page)).toBeVisible({ timeout: 30_000 });
  expect(await savedBeos(page)).toEqual(["Fall gala"]);

  await context.setOffline(true);
  await page.goto("/");
  await expect(page).toHaveURL(/#\/offline$/);
  await expect(page.getByRole("heading", { name: "BEOs available offline" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Fall gala" })).toContainText("· saved ");
  await expect(page.getByRole("link", { name: winter.title })).toHaveCount(0);
  await page.getByRole("link", { name: "Fall gala" }).click();
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(page.getByTestId("offline-saved")).toContainText("· saved ");
  const beo = page.getByRole("region", { name: "Banquet event order" });
  await expect(beo.getByText("Synthetic patio").first()).toBeVisible();
  await expect(beo.getByText("Synthetic: bring extra ice").first()).toBeVisible();
  await expect(beo.locator("svg image").first()).toHaveAttribute("href", /^data:image\/png|^blob:/);
  const openPdf = page.getByRole("link", { name: "Open PDF" });
  await expect(openPdf).toHaveAttribute("href", /^blob:/);
  // The copy and its PDF are the page's document, section for section.
  expect(await drawnLines(beo)).toEqual(lines);
  expect(await pdfHeadings(await blobBytes(page, (await openPdf.getAttribute("href"))!))).toEqual(printed);
  // It is read-only offline.
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
});

test("Remove from this device takes the copy away, and so does signing out", async ({ page }) => {
  await seed(page);
  await page.goto(beoUrl(fallGala().id, ids.gala));
  await makeOffline(page).click();
  await expect(available(page)).toBeVisible({ timeout: 30_000 });
  await choose(available(page), { label: "Remove from this device" });
  await expect(makeOffline(page)).toBeVisible();
  expect(await savedBeos(page)).toEqual([]);

  await makeOffline(page).click();
  await expect(available(page)).toBeVisible({ timeout: 30_000 });
  expect(await savedBeos(page)).toEqual(["Fall gala"]);
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect.poll(() => savedBeos(page), { timeout: 10_000 }).toEqual([]);
});

test("a BEO whose photo can't be downloaded isn't called available offline", async ({ page }) => {
  await seed(page);
  await page.route(/\.storage\.supabase\.co\//, (route) => route.fulfill({ status: 500, headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto(beoUrl(fallGala().id, ids.gala));
  await makeOffline(page).click();
  await expect(page.getByRole("alert")).toContainText("Part of this BEO couldn't be downloaded, so it isn't saved.");
  await expect(makeOffline(page)).toBeVisible();
  await expect(available(page)).toHaveCount(0);
  expect(await savedBeos(page)).toEqual([]);
});

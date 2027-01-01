import { Buffer } from "node:buffer";
import { test as base, expect, type Page } from "../security-fixture";
import { mockBrowserAuth, signedInUser } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { LOGO_PNG } from "../../fixtures/proposals/synthetic-proposal-template";
import { choose } from "../dropdown";
import { defaultSections, fallGala, juniper } from "../fixtures";
import { browserDb, resetBrowserDatabase, seedRecords } from "../database";
import { sampleRestrictions, saveRestrictions } from "../restrictions";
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
const makeOffline = (page: Page) => page.getByRole("button", { name: "Make Available Offline" });
const available = (page: Page) => page.getByRole("combobox", { name: /^Available Offline · / });

test("a BEO made available offline opens with its photos and PDF with the network off; no other BEO is saved", async ({ page, context }) => {
  await keepBlobs(page);
  await seed(page);
  // Looking at a BEO doesn't save it.
  await page.goto(beoUrl(winter.id, ids.winter));
  await expect(makeOffline(page)).toBeVisible();
  await page.goto(beoUrl(fallGala().id, ids.gala));
  expect(await savedBeos(page)).toEqual([]);
  // Its sections with something in them: no food, schedule or pull list.
  const online = page.locator('[data-block-id="document"]');
  await expect(online).toContainText("Synthetic patio");
  const lines = await drawnLines(online);
  const printed = ["GUEST RESTRICTIONS", "EVENT SUMMARY", "DRINKS", "STAFF", "LAYOUT", "ADDITIONAL NOTES"];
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

// Whether the saved copy of the gala is marked as having new guest restrictions.
const marked = (page: Page) =>
  page.evaluate(
    (eventId) =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open("flowbase-offline");
        open.onsuccess = () => {
          const row = open.result.transaction("beos").objectStore("beos").get(eventId);
          row.onsuccess = () => { open.result.close(); resolve(Boolean((row.result as { restrictionsUpdated?: boolean } | undefined)?.restrictionsUpdated)); };
        };
      }),
    fallGala().id,
  );

test("an offline copy has the guest restrictions, and is marked Updated once they change until it is opened", async ({ page, context }) => {
  test.setTimeout(120_000);
  await seed(page);
  await saveRestrictions(fallGala().id);
  await page.goto(beoUrl(fallGala().id, ids.gala));
  await makeOffline(page).click();
  await expect(available(page)).toBeVisible({ timeout: 30_000 });

  const openCopy = async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "BEOs available offline" })).toBeVisible();
    await page.getByRole("link", { name: "Fall gala" }).click();
    await expect(page.getByTestId("offline-saved")).toContainText("· saved ");
    return drawnLines(page.getByRole("region", { name: "Banquet event order" }));
  };
  const mark = page.getByText("Updated", { exact: true });
  await context.setOffline(true);
  const first = await openCopy();
  for (const word of [...sampleRestrictions.guestAllergies, ...sampleRestrictions.guestDietary]) expect(first).toContain(word);
  await expect(mark).toHaveCount(0);

  // They change while the device is away; the copy follows when it is back.
  await saveRestrictions(fallGala().id, { ...sampleRestrictions, guestAllergies: ["Peanuts", "Sesame"] });
  await context.setOffline(false);
  await page.goto("/#/");
  await page.reload();
  await expect.poll(() => marked(page), { timeout: 30_000 }).toBe(true);

  await context.setOffline(true);
  await page.goto("/");
  await expect(page.getByRole("listitem").filter({ hasText: "Fall gala" }).getByText("Updated", { exact: true })).toBeVisible();
  const second = await openCopy();
  await expect(mark).toBeVisible();
  expect(second).toContain("Sesame");
  expect(second).not.toContain("Shellfish");

  // Opened once: the mark is gone from the list and from the page.
  await page.getByRole("link", { name: "BEOs available offline" }).click();
  await expect(page.getByRole("link", { name: "Fall gala" })).toBeVisible();
  await expect(mark).toHaveCount(0);
  await openCopy();
  await expect(mark).toHaveCount(0);
});

test("on a phone the copy opens in Details, and a line checked there reaches the event once the signal is back", async ({ page, context }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await browserDb(async (db) => {
    const [pull] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values({ pullListId: pull.id, list: "rental", name: "Synthetic Chair", quantity: 120 });
  });
  const status = () => browserDb(async (db) => (await db.select().from(s.pullListLines))[0].status);
  await page.goto(beoUrl(fallGala().id, ids.gala));
  await makeOffline(page).click();
  await expect(available(page)).toBeVisible({ timeout: 30_000 });

  await context.setOffline(true);
  await page.goto("/");
  await page.getByRole("link", { name: "Fall gala" }).click();
  const details = page.locator(".beo-details");
  await expect(details.getByRole("heading", { name: "Event Summary", level: 2 })).toBeVisible();
  const chair = details.getByRole("checkbox", { name: "Pulled: Synthetic Chair" });
  const toPullList = () => details.getByRole("navigation").getByRole("link", { name: "Pull List" }).click();
  await toPullList();
  await expect(chair).not.toBeChecked();
  await chair.click();
  await expect(chair).toBeChecked();
  // It stays on the copy when that is opened again.
  await page.reload();
  await toPullList();
  await expect(chair).toBeChecked();
  expect(await status()).toBe("to_pull");

  // Nobody opens Flowbase again: the page sends it by itself.
  await context.setOffline(false);
  await expect.poll(status, { timeout: 60_000 }).toBe("pulled");
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
});

test("Remove from this device takes the copy away, and so does signing out", async ({ page }) => {
  await seed(page);
  await page.goto(beoUrl(fallGala().id, ids.gala));
  await makeOffline(page).click();
  await expect(available(page)).toBeVisible({ timeout: 30_000 });
  await choose(available(page), { label: "Remove From This Device" });
  await expect(makeOffline(page)).toBeVisible();
  expect(await savedBeos(page)).toEqual([]);

  await makeOffline(page).click();
  await expect(available(page)).toBeVisible({ timeout: 30_000 });
  expect(await savedBeos(page)).toEqual(["Fall gala"]);
  await page.getByRole("button", { name: "Open Profile Menu" }).click();
  await page.getByRole("button", { name: "Sign Out" }).click();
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

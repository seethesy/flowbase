import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { consumable, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { expectPdfPrinted, stubPdfFramePrint } from "../print";
import { colorsIn } from "../../fixtures/documents/pdf-colors";
import { blobBytes, keepBlobs } from "./printed-sections";

// The printed BEO: its sections in order and contacts by role. The print view
// draws the pages that the PDF has.

const seedBeo = async () => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    const [beo] = await db
      .insert(s.beos)
      .values({ eventId: fallGala().id, components: "food, drinks, staffing", setupStart: "15:00", setupEnd: "17:00", additionalNotes: "Synthetic: bring extra ice" })
      .returning();
    await db.insert(s.beoAreas).values({ beoId: beo.id, eventId: fallGala().id, kind: "layout", name: "Ballroom", notes: "Synthetic: stage on the north wall" });
    await db.insert(s.beoChecklistItems).values({ beoId: beo.id, eventId: fallGala().id, section: "Load-out", label: "Strip linens" });
    // A pull line, printed in its list's table with its Unload area.
    const [pull] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values({ pullListId: pull.id, list: "rental", name: "Synthetic chafers", quantity: 4, unload: "buffet", status: "loaded" });
  });
};

const printView = () => `/#/print/events/${fallGala().id}/beo`;
// The lines on the drawn pages, top to bottom.
async function printed(page: Page) {
  await expect(page.locator("svg.document-preview-page").first()).toBeVisible();
  return page.locator("svg.document-preview-page text").allTextContents();
}

test("the print view shows every part of the BEO in order", async ({ page }) => {
  await seedBeo();
  await page.goto(printView());
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  const lines = await printed(page);
  const headings = ["GUEST RESTRICTIONS", "EVENT SUMMARY", "DRINKS", "PULL LIST", "LAYOUT", "ADDITIONAL NOTES", "CLEANUP CHECKLIST"];
  expect(lines.filter((line) => headings.includes(line))).toEqual(headings);
  const text = lines.join(" ");
  for (const part of ["food, drinks, staffing", "3:00 PM – 5:00 PM", "Ballroom", "stage on the north wall", "Strip linens", "Synthetic chafers", "buffet", "Synthetic: bring extra ice", "(202) 555-0101"])
    expect(text).toContain(part);
});

test("the print view prints in color or black and white, and its files stay in color", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  // Drawing the pages' PDF takes longer than a usual step.
  test.setTimeout(120_000);
  await seedBeo();
  await stubPdfFramePrint(page);
  await keepBlobs(page);
  await page.goto(printView());
  await printed(page);
  await choose(page.getByRole("combobox", { name: "Print", exact: true }), "black-and-white");
  await expectPdfPrinted(page);
  const gray = await colorsIn(await blobBytes(page, (await page.locator("iframe.print-pdf-frame").getAttribute("src"))!));
  expect(gray.operators.filter((one) => !["g", "G"].includes(one))).toEqual([]);

  const menu = page.locator(".offline-page .download-menu");
  const download = async (format: string) => {
    await menu.getByLabel("Download BEO Fall gala", { exact: true }).click();
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), menu.getByRole("button", { name: format }).click()]);
    return readFile((await file.path())!);
  };
  expect((await colorsIn(await download("PDF"))).operators).toContain("rg");
  const word = strFromU8(unzipSync(await download("Word (.docx)"))["word/document.xml"]);
  const fills = [...word.matchAll(/w:fill="([0-9a-f]{6})"/gi)].map(([, hex]) => hex.toLowerCase());
  expect(fills.some((hex) => hex.slice(0, 2) !== hex.slice(2, 4) || hex.slice(2, 4) !== hex.slice(4))).toBe(true);
});

test("a phone-sized print view does not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedBeo();
  await page.goto(printView());
  await printed(page);
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    return [...document.querySelectorAll("body *")]
      .filter((el) => el.getBoundingClientRect().right > limit + 1)
      .slice(0, 5)
      .map((el) => `${el.tagName}.${el.getAttribute("class")}:${Math.round(el.getBoundingClientRect().right)}>${limit}`);
  });
  expect(wide).toEqual([]);
});

databaseTest("a part-time user's printout has no client or venue contact details", async ({ page }) => {
  const staff = seedUsers.find((u) => u.role === "part_time_staff")!;
  await seedBeo();
  await browserDb((db) =>
    db.update(s.events).set({ productionLeadId: staff.id }).where(eq(s.events.id, fallGala().id)),
  );
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto(printView());
  const text = (await printed(page)).join(" ");
  expect(text).toContain("Strip linens");
  expect(text).not.toContain("olivia@juniper.example");
  expect(text).not.toMatch(/202.{0,2}555.{0,2}0101/);
});

// The Drinks tab's packages and items on the BEO, naming a backup in use, with what
// a package's number of servings comes to for the event.
test("lists each drink package with its servings and its drinks on the BEO, and says there are none when its tab is removed", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 30, endTime: "22:00", endsAt: "2026-11-15T03:00:00.000Z" }] });
  await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id }));
  const prosecco = consumable("Synthetic prosecco", { subtype: "bar", unit: "each", onHand: 3 });
  const cava = consumable("Synthetic cava", { subtype: "bar", unit: "each", onHand: 10 });
  await seedInventory({ items: [prosecco, cava] });
  await browserDb(async (db) => {
    const [pack] = await db.insert(s.drinkPackages).values({ name: "Premium Open Bar", servingsPerGuestPerHour: 2, lines: [
      { itemId: prosecco.id, backups: [cava.id], amount: { type: "per_guests", value: 6 } },
    ] }).returning();
    await db.insert(s.eventDrinks).values({ eventId: fallGala().id, value: { packages: [{ packageId: pack.id, quantities: {}, removed: [] }], extras: [] } });
  });
  await page.goto(printView());
  const shown = await printed(page);
  expect(shown).toContain("DRINKS");
  for (const part of ["Premium Open Bar", "2 per guest per hour", "240 servings", "Synthetic prosecco", "Synthetic cava", "backup for Synthetic prosecco"]) expect(shown.join(" ")).toContain(part);

  await browserDb((db) => db.update(s.events).set({ cardTabs: { drinks: false } }).where(eq(s.events.id, fallGala().id)));
  await page.reload();
  const removed = await printed(page);
  expect(removed).toContain("EVENT SUMMARY");
  expect(removed).toEqual(expect.arrayContaining(["DRINKS", "No Drinks Added"]));
  expect(removed.join(" ")).not.toContain("Synthetic prosecco");
});

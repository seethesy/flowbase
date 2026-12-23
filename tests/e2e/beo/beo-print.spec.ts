import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { consumable, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { expectPdfPrinted, stubPdfFramePrint, watchNewPages } from "../print";

// The printed BEO: its sections in order, contacts by role, and Print over the
// BEO page. The print view draws the pages that the PDF has.

const seedBeo = async () => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  return browserDb(async (db) => {
    const [beo] = await db
      .insert(s.beos)
      .values({ eventId: fallGala().id, components: "food, drinks, staffing", setupStart: "15:00", setupEnd: "17:00", additionalNotes: "Synthetic: bring extra ice" })
      .returning();
    await db.insert(s.beoAreas).values({ beoId: beo.id, eventId: fallGala().id, kind: "layout", name: "Ballroom", notes: "Synthetic: stage on the north wall" });
    await db.insert(s.beoChecklistItems).values({ beoId: beo.id, eventId: fallGala().id, section: "Load-out", label: "Strip linens" });
    // A pull line, printed under its location with its Unload area.
    const [pull] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values({ pullListId: pull.id, list: "rental", name: "Synthetic chafers", quantity: 4, unload: "buffet", status: "loaded" });
    return beo;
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
  const headings = ["EVENT SUMMARY", "LAYOUT", "CLEANUP CHECKLIST", "INVENTORY PULL LISTS", "ADDITIONAL NOTES"];
  expect(lines.filter((line) => headings.includes(line))).toEqual(headings);
  const text = lines.join(" ");
  for (const part of ["food, drinks, staffing", "3:00 PM–5:00 PM", "Ballroom", "stage on the north wall", "Strip linens", "Synthetic chafers", "buffet", "Synthetic: bring extra ice", "olivia@juniper.example"])
    expect(text).toContain(part);
});

// Print opens the print dialog over the page, with the PDF drawn in the browser;
// no new tab, no print page.
test("Print on the BEO's page prints its PDF in place", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  const beo = await seedBeo();
  await stubPdfFramePrint(page);
  const opened = watchNewPages(page);
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  await expect(page.getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
  // Print is under the header's More.
  await choose(page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print" });
  await expectPdfPrinted(page);
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${beo.id}$`));
  expect(opened).toEqual([]);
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

// The Drinks card's packages and items on the BEO, naming a
// backup in use; hidden on the event, the BEO leaves Drinks out.
test("lists each drink package with its items on the BEO, and leaves Drinks out when it is hidden", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 30 }] });
  await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id }));
  const prosecco = consumable("Synthetic prosecco", { subtype: "bar", unit: "each", onHand: 3 });
  const cava = consumable("Synthetic cava", { subtype: "bar", unit: "each", onHand: 10 });
  await seedInventory({ items: [prosecco, cava] });
  await browserDb(async (db) => {
    const [pack] = await db.insert(s.drinkPackages).values({ name: "Premium Open Bar", lines: [
      { itemId: prosecco.id, backups: [cava.id], amount: { type: "per_guests", value: 6 } },
    ] }).returning();
    await db.insert(s.eventDrinks).values({ eventId: fallGala().id, value: { packages: [{ packageId: pack.id, quantities: {}, removed: [] }], extras: [] } });
    await db.insert(s.eventCardChoices).values({ eventId: fallGala().id, cardId: "drinks", shown: true });
  });
  await page.goto(printView());
  const shown = await printed(page);
  expect(shown).toContain("DRINKS");
  for (const part of ["Premium Open Bar", "Synthetic prosecco × 3", "Synthetic cava × 2 (backup for Synthetic prosecco)"]) expect(shown.join(" ")).toContain(part);

  await browserDb((db) => db.update(s.eventCardChoices).set({ shown: false }).where(eq(s.eventCardChoices.eventId, fallGala().id)));
  await page.reload();
  const hidden = await printed(page);
  expect(hidden).toContain("EVENT SUMMARY");
  expect(hidden).not.toContain("DRINKS");
  expect(hidden.join(" ")).not.toContain("Synthetic prosecco");
});

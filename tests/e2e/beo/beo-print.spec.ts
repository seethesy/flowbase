import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { beoPartLabels, beoParts } from "../../../shared/beo";
import { seedUsers } from "../../../worker/db/seed";
import { consumable, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";

// The printable BEO (FLOW-149): sections in order, role-limited contacts, and a
// footer with the BEO status and the time it was printed. Printing is done by the
// browser, so the checks are on the print view as the print stylesheet renders it.

const approvedBeo = async () => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  return browserDb(async (db) => {
    const [beo] = await db
      .insert(s.beos)
      .values({ eventId: fallGala().id, status: "approved", approvedAt: new Date() })
      .returning();
    await db.insert(s.beoAreas).values({ beoId: beo.id, eventId: fallGala().id, kind: "layout", name: "Ballroom" });
    await db.insert(s.beoChecklistItems).values({
      beoId: beo.id,
      eventId: fallGala().id,
      section: "Load-out",
      label: "Strip linens",
    });
    // FLOW-361: a pull line, printed under its location with its Unload area.
    const [pull] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values({ pullListId: pull.id, list: "rental", name: "Synthetic chafers", quantity: 4, unload: "buffet", status: "loaded" });
    await db.update(s.beos).set({ components: "food, drinks, staffing", setupStart: "15:00", setupEnd: "17:00" }).where(eq(s.beos.id, beo.id));
    return beo;
  });
};

test("the printed BEO follows the team's layout and has a status and print-time footer (FLOW-361)", async ({ page }) => {
  await approvedBeo();
  await page.goto(`/#/print/events/${fallGala().id}/beo`);
  await expect(page.getByRole("heading", { name: "BEO Fall gala", level: 1 })).toBeVisible();
  await page.emulateMedia({ media: "print" });
  // FLOW-361 AC2: the sample BEO's sections, in its order.
  const headings = await page.locator(".beo-print-section > h2").allTextContents();
  expect(headings).toEqual(beoParts.filter((part) => part !== "header").map((part) => beoPartLabels[part].toUpperCase()));
  await expect(page.locator(".beo-print-section").nth(0)).toHaveAttribute("data-section", "summary");
  const summary = page.locator('[data-section="summary"]');
  await expect(summary).toContainText("food, drinks, staffing");
  await expect(summary).toContainText("3:00 PM–5:00 PM Set Up");
  // AC5: the schedule as a list and as a Time / Event / Details table.
  await expect(page.getByTestId("beo-schedule-list")).toBeAttached();
  await expect(page.getByTestId("beo-schedule-table").locator("thead th")).toHaveText(["TIME", "EVENT", "DETAILS"]);
  // AC6: the pull list by location with Left / Arrived / Qty / Item / Unload.
  const pull = page.getByTestId("beo-pull-list");
  await expect(pull.locator("thead th")).toHaveText(["Left", "Arrived", "Qty", "Item", "Unload"]);
  await expect(pull.getByRole("row", { name: /Synthetic chafers/ })).toContainText("☑");
  await expect(pull.getByRole("row", { name: /Synthetic chafers/ })).toContainText("buffet");
  await expect(page.getByText("Strip linens")).toBeVisible();
  // The print button is not printed; the footer repeats on every page.
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".print-page > tfoot")!).display)).toBe(
    "table-footer-group",
  );
  // AC3: status and print time.
  await expect(page.getByTestId("beo-print-footer")).toHaveText(/BEO status: Approved · Printed at .+/);
  // Full-time Admin sees contact details.
  await expect(page.getByText("olivia@juniper.example").first()).toBeVisible();
});

// FLOW-682 AC2: Print on an older BEO's page opens the print dialog over the
// page with the printout drawn beside the app; no new tab, no print page.
// FLOW-683 AC2: its company header is on page 1 only, the footer on every page.
test("Print on an older BEO's page prints in place, header on page 1 only (FLOW-682, FLOW-683)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  const beo = await approvedBeo();
  // Enough checklist lines for three pages.
  await browserDb((db) => db.insert(s.beoChecklistItems).values(Array.from({ length: 160 }, (_, index) => ({
    beoId: beo.id, eventId: fallGala().id, section: "Load-out", label: `Synthetic task ${index + 1}`,
  }))));
  const opened: string[] = [];
  page.context().on("page", (other) => opened.push(other.url()));
  // FLOW-604: Print is on the BEO page, not the Event page.
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  await expect(page.getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
  await page.evaluate(() => { window.scrollTo(0, 300); window.print = () => { document.body.dataset.printed = "yes"; }; });
  const scrolled = await page.evaluate(() => window.scrollY);
  // FLOW-826: Print is under the header's More.
  await choose(page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print" });
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${beo.id}$`));
  const printout = page.locator("body > .print-portal.beo-print-portal");
  await expect(printout.getByTestId("beo-print-footer")).toHaveText(/BEO status: Approved · Printed at .+/);
  await page.emulateMedia({ media: "print" });
  await expect(printout.locator(".print-header")).toBeVisible();
  await expect(page.locator("#root")).toBeHidden();
  // The header is above the table, not in its repeated head; the footer repeats.
  expect(await printout.locator(".print-page > thead").count()).toBe(0);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".beo-print-portal .print-page > tfoot")!).display)).toBe("table-footer-group");
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const pages = pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? [];
  expect(pages.length).toBeGreaterThanOrEqual(3);
  await page.emulateMedia({ media: "screen" });
  // AC4: closing the dialog leaves the page as it was.
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("body > .print-portal")).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  expect(opened).toEqual([]);
});

test("a phone-sized print view does not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await approvedBeo();
  // The print view stays as a preview page.
  await page.goto(`/#/print/events/${fallGala().id}/beo`);
  await expect(page.getByTestId("beo-print-footer")).toBeVisible();
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    return [...document.querySelectorAll("body *")]
      .filter((el) => el.getBoundingClientRect().right > limit + 1)
      .slice(0, 5)
      .map((el) => `${el.tagName}.${el.className}:${Math.round(el.getBoundingClientRect().right)}>${limit}`);
  });
  expect(wide).toEqual([]);
});

databaseTest("a part-time user's printout has no client or venue contact details", async ({ page }) => {
  const staff = seedUsers.find((u) => u.role === "part_time_staff")!;
  await approvedBeo();
  await browserDb((db) =>
    db.update(s.events).set({ productionLeadId: staff.id }).where(eq(s.events.id, fallGala().id)),
  );
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto(`/#/print/events/${fallGala().id}/beo`);
  await expect(page.getByTestId("beo-print-footer")).toBeVisible();
  await expect(page.getByText("Your role can't see phone numbers and emails.")).toBeVisible();
  const text = await page.locator(".print-document").innerText();
  expect(text).not.toContain("olivia@juniper.example");
  expect(text).not.toContain("202-555-0101");
});

// FLOW-491 AC5: the Drinks card's packages and items on the BEO, naming a
// backup in use; hidden on the event, the BEO leaves Drinks out.
test("lists each drink package with its items on the BEO, and leaves Drinks out when it is hidden (FLOW-491 AC5)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 30 }] });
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
  await page.goto(`/#/print/events/${fallGala().id}/beo`);
  const drinks = page.locator('[data-section="drinks"]');
  await expect(drinks.locator('[data-drink-package="Premium Open Bar"]')).toContainText("Synthetic prosecco × 3");
  await expect(drinks).toContainText("Synthetic cava × 2 (backup for Synthetic prosecco)");

  await browserDb((db) => db.update(s.eventCardChoices).set({ shown: false }).where(eq(s.eventCardChoices.eventId, fallGala().id)));
  await page.reload();
  await expect(page.getByRole("heading", { name: "BEO Fall gala", level: 1 })).toBeVisible();
  await expect(page.locator('[data-section="drinks"]')).toHaveCount(0);
  await expect(page.locator('[data-section="menu"]')).toBeVisible();
});

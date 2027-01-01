import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { boxOf } from "../box";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { test, expect } from "../auth-fixture";
import { browserDb, insertNote, seedRecords } from "../database";
import { blockColumn, confirmer, confirmNone, restrictionsBlock, sampleLine, sampleRestrictions, saveRestrictions } from "../restrictions";
import { fallGala, juniper } from "../fixtures";
import { insertItems } from "../../fixtures/inventory-tables";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import * as s from "../../../worker/db/schema";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { paragraphsDoc } from "../../../shared/rich-text-plain";
import { editorBar, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose, optionTexts } from "../dropdown";
import { notesCard, typeNote } from "../notes-card";

// Kitchen › Overview lists the upcoming events; a row opens the event's Kitchen
// BEO, which prints without the app around it. Invented names and data only.
const today = utcToBusinessTime(new Date()).date;
const sales = seedUsers.find((user) => user.role === "salesperson")!;
const later = { ...fallGala(), id: "e0000000-0000-4000-8000-000000006211", title: "Synthetic harvest lunch", date: addLocalDays(today, 3), startTime: "12:00" };
const farOff = { ...fallGala(), id: "e0000000-0000-4000-8000-000000006212", title: "Synthetic far-off dinner", date: addLocalDays(today, 30) };
const course = (page: Page | Locator, name: string) => page.getByRole("region", { name, exact: true });
const line = (page: Page | Locator, dish: string) => page.locator("[data-kitchen-line]").filter({ hasText: dish });
const fact = (page: Page | Locator, id: string) => page.locator(`[data-kitchen-fact="${id}"] dd`);
const notesBox = (page: Page | Locator) => course(page, "Notes");
const drinksList = (page: Page | Locator) => page.getByRole("list", { name: "Non-Alcoholic Drinks" });
const restriction = "Severe nut allergy: pack items separately and be mindful of cross contamination";

async function seed() {
  await seedRecords({
    clients: [juniper()],
    events: [
      { ...fallGala(), date: today, startTime: "18:00", guestCount: 80, servingsCount: 75, assignedSalespersonId: sales.id, eventNotes: paragraphsDoc(restriction) },
      later,
      farOff,
    ],
  });
  return browserDb(async (db) => {
    const [rib] = await db.insert(s.recipes).values({ name: "Synthetic short rib", category: "Mains", allergens: ["Milk"], dietaryTags: ["Gluten-free"] }).returning();
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id, leavesKitchenAt: businessTimeToUtc(today, "16:30") }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: rib.id, course: "Mains", plannedQuantity: 75, notes: "Sauce on the side", display: "plated" });
    const [cola] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Synthetic cola", unit: "each" });
    const [vodka] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Synthetic vodka", unit: "each" });
    const [soft, bar] = await db.insert(s.drinkPackages).values([
      { name: "Synthetic sodas", type: "non_alcoholic", lines: [{ itemId: cola.id, backups: [], amount: { type: "fixed", value: 24 } }] },
      { name: "Synthetic bar", type: "alcoholic", lines: [{ itemId: vodka.id, backups: [], amount: { type: "fixed", value: 4 } }] },
    ]).returning();
    await db.insert(s.eventDrinks).values({ eventId: fallGala().id, value: { packages: [
      { packageId: soft.id, quantities: {}, removed: [] }, { packageId: bar.id, quantities: {}, removed: [] },
    ], extras: [] } });
    return { rib, soft, cola };
  });
}

test("the overview lists upcoming events and opens one's Kitchen BEO", async ({ page, isMobile }) => {
  test.skip(isMobile, "The same pages on phones; one viewport is enough.");
  const { rib } = await seed();
  await page.goto("/#/kitchen/overview");
  // Four columns, upcoming events only, today's first and marked.
  await expect(page.getByRole("columnheader")).toHaveText(["Event", "Date", "Food Ready By", "Sales Manager"]);
  const rows = page.getByRole("row").filter({ has: page.getByRole("cell") });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Fall gala");
  await expect(rows.first()).toContainText("Today");
  await expect(rows.first()).toContainText("4:30 PM");
  await expect(rows.first()).toContainText(sales.name);
  await expect(rows.nth(1)).toContainText("Synthetic harvest lunch");
  await expect(rows.nth(1)).toContainText("12:00 PM");
  await expect(page.getByText("Synthetic far-off dinner")).toHaveCount(0);
  // Sortable: Event sorts the rows by name.
  await page.getByRole("columnheader", { name: "Event" }).click();
  await expect(rows.first()).toContainText("Fall gala");
  // Search.
  await page.getByPlaceholder("Search events").fill("harvest");
  await expect(rows).toHaveCount(1);
  await page.getByPlaceholder("Search events").fill("");
  await expect(rows).toHaveCount(2);

  await page.getByRole("row", { name: /Fall gala/ }).getByRole("cell").first().click();
  await expect(page).toHaveURL(new RegExp(`#/kitchen/events/${fallGala().id}$`));
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  // The place under the name, the facts, the course, the non-alcoholic drinks and the notes.
  await expect(fact(page, "food-ready-by")).toHaveText("4:30 PM");
  await expect(fact(page, "servings")).toHaveText("75");
  await expect(fact(page, "event")).toContainText("6:00 PM");
  await expect(fact(page, "sales-manager")).toContainText(sales.name);
  await expect(notesBox(page).locator(".rich-text")).toHaveText(restriction);
  await expect(course(page, "Mains").locator(".section-heading")).toContainText("Plated");
  const dish = line(page, "Synthetic short rib");
  await expect(dish.locator(".kitchen-line__quantity")).toHaveText("75servings");
  await expect(dish.locator('[data-tag-tone="allergy"]')).toHaveText(["Milk"]);
  await expect(dish.locator('[data-tag-tone="dietary"]')).toHaveText(["Gluten-free"]);
  await expect(dish).toContainText("Sauce on the side");
  await expect(drinksList(page)).toContainText("Synthetic cola");
  await expect(drinksList(page)).toContainText("24");
  await expect(page.getByText("Synthetic vodka")).toHaveCount(0);
  // The dish's name opens its recipe.
  await dish.getByRole("link", { name: "Synthetic short rib" }).click();
  await expect(page).toHaveURL(new RegExp(`#/recipes/${rib.id}$`));

  // An event without drinks and notes has neither card, and no food ready time yet.
  await page.goto(`/#/kitchen/events/${later.id}`);
  await expect(restrictionsBlock(page)).toContainText("Guest restrictions not reviewed");
  await expect(fact(page, "food-ready-by")).toHaveText("TBD");
  await expect(notesBox(page)).toHaveCount(0);
  await expect(drinksList(page)).toHaveCount(0);
});

// The Kitchen BEO at a desk and on a phone: where each part stands.
test("the restrictions are across the page, the courses beside the facts, drinks and notes, and on a phone the facts come first", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sets its own sizes.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await saveRestrictions(fallGala().id);
  // A dish counted in pieces beside one counted in servings.
  await browserDb(async (db) => {
    const [shrimp] = await db.insert(s.recipes).values({
      name: "Synthetic shrimp with a long name that wraps on a phone", category: "Appetizers", allergens: ["Shellfish", "Wheat"], piecesPerGuest: 2,
    }).returning();
    const [menu] = await db.select().from(s.kitchenMenus);
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: shrimp.id, course: "Cocktail Hour", plannedQuantity: 80, plannedGuests: 80, display: "passed" });
    await db.update(s.events).set({ address: "100 Synthetic Garden Way" }).where(eq(s.events.id, fallGala().id));
  });
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await expect(page.locator(".kitchen-event-place")).toContainText("100 Synthetic Garden Way");
  const shrimp = line(page, "Synthetic shrimp");
  await expect(shrimp.locator(".kitchen-line__quantity")).toHaveText("160pieces");
  await expect(line(page, "Synthetic short rib").locator(".kitchen-line__quantity")).toHaveText("75servings");
  // A guest's allergen is filled and comes first; another is outlined.
  await expect(shrimp.locator('[data-tag-mark="warning"]')).toHaveText(["Shellfish"]);
  await expect(shrimp.locator('[data-tag-mark="plain"]')).toHaveText(["Wheat"]);
  const fill = (mark: string) => shrimp.locator(`[data-tag-mark="${mark}"]`).evaluate((tag) => getComputedStyle(tag).backgroundColor);
  expect(await fill("warning")).not.toBe(await fill("plain"));

  const parts = () => Promise.all([restrictionsBlock(page), course(page, "Cocktail Hour"), course(page, "Mains"), course(page, "Event Facts"), drinksList(page), notesBox(page)].map(boxOf));
  const [band, cocktail, mains, facts, drinks, notes] = await parts();
  expect(band.y + band.height).toBeLessThanOrEqual(Math.min(cocktail.y, facts.y));
  expect(facts.x).toBeGreaterThan(cocktail.x + cocktail.width - 1);
  expect(Math.abs(facts.y - cocktail.y)).toBeLessThanOrEqual(2);
  expect(band.x + band.width).toBeGreaterThan(facts.x + facts.width - 2);
  expect(cocktail.width).toBeGreaterThan(facts.width * 1.5);
  expect(mains.y).toBeGreaterThan(cocktail.y + cocktail.height - 1);
  expect(drinks.y).toBeGreaterThan(facts.y + facts.height - 1);
  expect(notes.y).toBeGreaterThan(drinks.y + drinks.height - 1);
  // Food Ready By is in the largest type of the page's parts.
  const size = (at: Locator) => at.first().evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(await size(fact(page, "food-ready-by"))).toBeGreaterThan(await size(fact(page, "servings")));
  expect(await size(fact(page, "food-ready-by"))).toBeGreaterThan(await size(page.locator(".kitchen-line__quantity strong")));

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(async () => {
    const tops = (await parts()).map((box) => box.y);
    const [top, first, second, ready, soft, last] = tops;
    expect([top, ready, first, second, soft, last]).toEqual([...tops].sort((a, b) => a - b));
  }).toPass({ timeout: 5_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // The quantity stays on its dish's line, whose name wraps beside it.
  const [quantity, name] = await Promise.all([shrimp.locator(".kitchen-line__quantity"), shrimp.getByRole("link")].map(boxOf));
  expect(name.x).toBeGreaterThan(quantity.x + quantity.width - 1);
  expect(quantity.y).toBeLessThan(name.y + name.height);
  expect(name.y).toBeLessThan(quantity.y + quantity.height);
});

test("notes edited on the event show read-only on the kitchen page", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await typeNote(page, notesCard(page), "Event notes", ". Two vegan guests");
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await page.reload();
  const box = notesBox(page);
  await expect(box.locator(".rich-text")).toHaveText(`${restriction}. Two vegan guests`);
  await expect(box.getByRole("textbox")).toHaveCount(0);
  await expect(box).toContainText("1 note · updated");
});

// The guests' tags are apart from the dishes' and the notes, in each state.
test("the restrictions show in two columns of large tags, not reviewed, or none reported", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sets its own sizes.");
  await seed();
  await saveRestrictions(fallGala().id);
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  const block = restrictionsBlock(page);
  const allergies = blockColumn(page, "allergy");
  const dietary = blockColumn(page, "dietary");
  await expect(allergies.getByRole("listitem")).toHaveText(sampleRestrictions.guestAllergies);
  await expect(dietary.getByRole("listitem")).toHaveText(sampleRestrictions.guestDietary);
  await expect(block.locator(".guest-tag svg")).toHaveCount(6);
  await expect(block).toContainText(sampleRestrictions.restrictionsDetail);
  // Nothing of the notes, and no number, in the block.
  expect(await block.textContent()).not.toMatch(/\d|Severe nut allergy/);
  const [left, right] = await Promise.all([allergies, dietary].map(boxOf));
  expect(right.x).toBeGreaterThan(left.x + left.width - 1);
  // The guests' tags are larger than a dish's.
  const size = (scope: typeof block) => scope.locator(".guest-tag").first().evaluate((tag) => parseFloat(getComputedStyle(tag).fontSize));
  expect(await size(block)).toBeGreaterThan(await size(course(page, "Mains")));

  // On a phone Allergies come first, then Dietary, and nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(async () => {
    expect((await dietary.boundingBox())!.y).toBeGreaterThan((await allergies.boundingBox())!.y + 20);
  }).toPass({ timeout: 5_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  await confirmNone(later.id);
  await page.goto(`/#/kitchen/events/${later.id}`);
  await expect(block).toContainText("No guest restrictions reported");
  await expect(block).toContainText(`Confirmed by ${confirmer.name}, Dec 14.`);
  await page.goto(`/#/kitchen/events/${farOff.id}`);
  await expect(block).toContainText("Nobody has entered allergies or dietary needs for this event.");
});

test("long notes show their first lines until Show all", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await browserDb((db) => insertNote(db, { title: "Load-In", text: Array.from({ length: 30 }, (_, line) => `Synthetic step ${line}`).join("\n"), eventId: fallGala().id }));
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  const box = notesBox(page);
  await expect(box).toContainText("2 notes · updated");
  const height = async () => (await boxOf(box)).height;
  const folded = await height();
  await box.getByRole("button", { name: "Show All" }).click();
  await expect.poll(height).toBeGreaterThan(folded + 100);
  await box.getByRole("button", { name: "Show Less" }).click();
  await expect.poll(height).toBeLessThan(folded + 5);
});

// The printed pages, read back from the browser's own PDF: each page's text, and
// how far its text reaches, in points from the left edge.
type PdfPage = { text: string; left: number; right: number };
async function pdfPages(page: Page): Promise<PdfPage[]> {
  await expect(page.locator('.kitchen-paper[aria-busy="false"]')).toBeAttached();
  const pdf = await pdfjs.getDocument({ data: Uint8Array.from(await page.pdf({ preferCSSPageSize: true, printBackground: true })) }).promise;
  return Promise.all(Array.from({ length: pdf.numPages }, async (_, index) => {
    const sheet = await pdf.getPage(index + 1);
    // US Letter, upright.
    expect([sheet.view[2], sheet.view[3]]).toEqual([612, 792]);
    const items = (await sheet.getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item] : []));
    return {
      text: items.map((item) => item.str).join("").replace(/\s+/g, ""),
      left: Math.min(...items.map((item) => item.transform[4] as number)),
      right: Math.max(...items.map((item) => (item.transform[4] as number) + item.width)),
    };
  }));
}
const squeezed = (text: string) => text.replace(/\s+/g, "");
const openPrintout = (page: Page) => page.goto(`/#/print/kitchen/events/${fallGala().id}`);

test("a short Kitchen BEO prints on one page inside the margins, with its tags readable without colour", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  const { rib } = await seed();
  await saveRestrictions(fallGala().id);
  // One allergen of a guest's, one of nobody's.
  await browserDb((db) => db.update(s.recipes).set({ allergens: ["Milk", "Wheat"] }).where(eq(s.recipes.id, rib.id)));
  // Names as long as they come, with nowhere to break.
  const [venue, address] = [`Synthetic${"hall".repeat(28)}`.slice(0, 120), `100 Synthetic ${"garden".repeat(20)}`.slice(0, 120)];
  await browserDb(async (db) => {
    const [hall] = await db.insert(s.venues).values({ name: venue }).returning();
    await db.update(s.events).set({ venueId: hall.id, address }).where(eq(s.events.id, fallGala().id));
  });
  await openPrintout(page);
  await expect(page.locator(".kitchen-paper__head")).toContainText(`${venue}, ${address}`);
  // Every tag has its picture, its word and a dark outline; a guest's allergen a heavy one and a warning sign.
  const tags = page.locator(".kitchen-sheet .guest-tag");
  expect(await tags.evaluateAll((all) => all.every((tag) => Boolean(tag.querySelector("svg") && tag.textContent)
    && getComputedStyle(tag).borderTopStyle === "solid" && getComputedStyle(tag).borderTopColor === "rgb(0, 0, 0)"))).toBe(true);
  const edge = (mark: string) => page.locator(`.kitchen-sheet [data-tag-mark="${mark}"]`).first().evaluate((tag) => Number.parseFloat(getComputedStyle(tag).borderTopWidth));
  expect(await edge("warning")).toBeGreaterThan(await edge("plain") + 1);
  await expect(page.locator('.kitchen-sheet [data-tag-mark="warning"]').first().getByRole("img", { name: "Guest Allergy" })).toBeVisible();

  const [sheet, ...more] = await pdfPages(page);
  expect(more).toEqual([]);
  for (const text of ["Fall gala", venue, address, "4:30 PM", "Synthetic short rib", "Synthetic cola", restriction, sampleLine, "Page 1 of 1"]) expect(sheet.text).toContain(squeezed(text));
  expect(sheet.left).toBeGreaterThanOrEqual(35.5);
  expect(sheet.right).toBeLessThanOrEqual(576.5);
});

test("a long menu prints over several pages: no dish split, the course's heading again, the restrictions and the page's number on each", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seed();
  await saveRestrictions(fallGala().id);
  const dishes = Array.from({ length: 30 }, (_, index) => ({ name: `Synthetic dish ${String(index).padStart(2, "0")}`, note: `Synthetic note ${String(index).padStart(2, "0")}: ${"keep warm and serve at once ".repeat(index % 4)}`.trim() }));
  await browserDb(async (db) => {
    const recipes = await db.insert(s.recipes).values(dishes.map(({ name }) => ({ name, category: "Mains" }))).returning();
    const [menu] = await db.select().from(s.kitchenMenus);
    await db.insert(s.kitchenMenuLines).values(recipes.map((recipe, index) => ({ menuId: menu.id, recipeId: recipe.id, course: "Mains", plannedQuantity: 75, plannedGuests: 75, notes: dishes[index].note })));
  });
  await openPrintout(page);
  const pages = await pdfPages(page);
  expect(pages.length).toBeGreaterThan(1);
  for (const [index, { text, right }] of pages.entries()) {
    for (const part of [sampleLine, `Page ${index + 1} of ${pages.length}`]) expect(text).toContain(squeezed(part));
    expect(right).toBeLessThanOrEqual(576.5);
  }
  expect(pages[0].text).not.toContain("Continued");
  expect(pages[1].text.startsWith("Mains(Continued)")).toBe(true);
  // Each dish stands on one page, with its whole note.
  for (const { name, note } of dishes) {
    const on = pages.filter(({ text }) => text.includes(squeezed(name)));
    expect(on, name).toHaveLength(1);
    expect(on[0].text).toContain(squeezed(note));
  }

  // Print on the Kitchen BEO gives the same pages.
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await page.evaluate(() => { window.print = () => undefined; });
  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect((await pdfPages(page)).map(({ text }) => text)).toEqual(pages.map(({ text }) => text));
});

test("Print Preview and Print show only the printout, which says what the page says", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seed();
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  const said = () => page.locator("[data-kitchen-line], .kitchen-drink").evaluateAll((lines) => lines.map((each) => each.textContent));
  await expect(line(page, "Synthetic short rib")).toBeVisible();
  const onPage = await said();
  // Print Preview is under More.
  await choose(page.locator('[data-page-header="kitchen.event-menu"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print Preview" });
  await expect(page).toHaveURL(new RegExp(`#/print/kitchen/events/${fallGala().id}$`));
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  const paper = page.locator('.kitchen-paper[aria-busy="false"]');
  await expect(restrictionsBlock(paper)).toHaveAttribute("data-restrictions", "not_reviewed");
  await expect(paper.locator(".kitchen-paper__ends .rich-text")).toHaveText(restriction);
  await expect(paper.getByRole("link").filter({ hasNotText: "Back to the Kitchen BEO" })).toHaveCount(0);
  expect(await said()).toEqual(onPage);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-toolbar")).toBeHidden();
  await expect(restrictionsBlock(paper)).toBeVisible();

  // Print on the page: only the printout shows in print media.
  await page.emulateMedia({ media: "screen" });
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await page.evaluate(() => { window.print = () => undefined; });
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.locator('.kitchen-event-print .kitchen-paper[aria-busy="false"]')).toBeAttached();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("body > .kitchen-event-print")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeHidden();
});

// The kitchen's own changes: typed on the page, marked on it and on the printout,
// and never on the event.
const quantityBox = (page: Page) => page.getByRole("textbox", { name: "Quantity of Synthetic short rib" });
const header = (page: Page) => page.locator('[data-page-header="kitchen.event-menu"]');
const button = (at: Page | Locator, name: string) => at.getByRole("button", { name, exact: true });

test("a quantity changed by hand is marked as edited on the page and the printout until it is reset, and the event keeps its own", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  const open = async () => {
    await page.goto(`/#/kitchen/events/${fallGala().id}`);
    await expect(line(page, "Synthetic short rib")).toBeVisible();
  };
  await open();
  await button(header(page), "Edit").click();
  await expect(quantityBox(page)).toHaveValue("75");
  await quantityBox(page).fill("80");
  await button(header(page), "Save").click();
  await expect(button(header(page), "Edit")).toBeVisible();
  const rib = line(page, "Synthetic short rib");
  await expect(rib.locator(".kitchen-line__quantity")).toHaveText("80servings");
  await expect(rib.getByText("Edited", { exact: true })).toBeVisible();
  expect((await browserDb((db) => db.select({ servings: s.kitchenMenuLines.plannedQuantity }).from(s.kitchenMenuLines))).map((row) => Number(row.servings))).toEqual([75]);

  // The event comes to another number: the kitchen's stays, the event's is beside it.
  await browserDb((db) => db.update(s.kitchenMenuLines).set({ plannedQuantity: 90 }));
  await openPrintout(page);
  await page.reload();
  await expect(page.locator('.kitchen-paper[aria-busy="false"]')).toBeAttached();
  const printed = line(page.locator(".kitchen-sheet"), "Synthetic short rib");
  await expect(printed.locator(".kitchen-line__quantity")).toHaveText("80servings");
  await expect(printed.getByText("Edited", { exact: true })).toBeVisible();
  await expect(printed).toContainText("Event: 90 servings");

  await open();
  await button(header(page), "Edit").click();
  await button(page, "Reset Synthetic short rib").click();
  await expect(quantityBox(page)).toHaveValue("90");
  await button(header(page), "Save").click();
  await expect(button(header(page), "Edit")).toBeVisible();
  await expect(rib.locator(".kitchen-line__quantity")).toHaveText("90servings");
  await expect(page.getByText("Edited", { exact: true })).toHaveCount(0);
});

test("Cancel leaves the Kitchen BEO as it was, and asks first when something was changed", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await button(header(page), "Edit").click();
  await expect(quantityBox(page)).toHaveValue("75");
  await button(header(page), "Cancel").click();
  await expect(button(header(page), "Edit")).toBeVisible();

  await button(header(page), "Edit").click();
  await quantityBox(page).fill("80");
  await button(header(page), "Cancel").click();
  await button(page, "Keep Editing").click();
  await expect(quantityBox(page)).toHaveValue("80");
  await button(header(page), "Cancel").click();
  await button(page, "Discard").click();
  await expect(button(header(page), "Edit")).toBeVisible();
  await expect(line(page, "Synthetic short rib").locator(".kitchen-line__quantity")).toHaveText("75servings");
});

test("the form is in the page's own layout, uncrowded at 1280×800, and fits a phone", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sets its own sizes.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await saveRestrictions(fallGala().id);
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await button(header(page), "Edit").click();
  const courses = page.getByRole("list", { name: "Courses and Dishes" });
  await expect(courses).toBeVisible();
  const [form, facts, drinks, notes] = await Promise.all([courses, course(page, "Event Facts"), drinksList(page), page.getByRole("textbox", { name: "Notes", exact: true })].map(boxOf));
  expect(facts.x).toBeGreaterThan(form.x + form.width - 1);
  expect(drinks.y).toBeGreaterThan(facts.y + facts.height - 1);
  expect(notes.y).toBeGreaterThan(drinks.y + drinks.height - 1);
  for (const part of [page.locator(".page-header-right").first(), courses, course(page, "Event Facts"), drinksList(page)]) await expectNoCrowding(part);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(quantityBox(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await expectNoCrowding(courses);
  // The dish's name has its own row, inside the card.
  const [list, name] = await Promise.all([courses, page.getByRole("textbox", { name: "Name of Synthetic short rib" })].map(boxOf));
  expect(name.x + name.width).toBeLessThanOrEqual(list.x + list.width);
});

// The page's breadcrumb says where it lives, not "Page not found".
test("the Kitchen BEO's breadcrumb is Workspace / Kitchen / the event, and Kitchen opens the Overview", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones show a back arrow and the page name instead of the breadcrumb.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto("/#/kitchen/overview");
  await page.getByRole("row", { name: /Fall gala/ }).getByRole("cell").first().click();
  await expect(page).toHaveURL(new RegExp(`#/kitchen/events/${fallGala().id}$`));
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  // Three crumbs, the last the event's own name.
  await expect(crumbs.locator(".crumb")).toHaveCount(3);
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText("Fall gala");
  await expect(crumbs.getByRole("link")).toHaveText(["Workspace", "Kitchen"]);
  await expect(crumbs).not.toContainText("Page Not Found");
  // A direct visit reads the same.
  await page.reload();
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText("Fall gala");
  await expect(crumbs).not.toContainText("Page Not Found");
  // The page sits under Kitchen › Overview: Kitchen's tabs show, Overview current.
  const tabs = page.getByRole("navigation", { name: "Kitchen Pages" });
  await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  // Kitchen opens Kitchen › Overview.
  await crumbs.getByRole("link", { name: "Kitchen" }).click();
  await expect(page).toHaveURL(/#\/kitchen\/overview$/);
  await expect(page.getByPlaceholder("Search events")).toBeVisible();
  // A wrong address under Kitchen still says Page not found.
  await page.goto("/#/kitchen/nothing-here");
  await expect(crumbs).toContainText("Page Not Found");

  // The 1280×800 editor-open check on the page's tabs.
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await startEditing(page);
  await expect(tabs).toBeVisible();
  await expectNoCrowding(tabs);
});

test("the Kitchen BEO with the editor open at 1280×800 is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await saveRestrictions(fallGala().id);
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  // Print as the main action, then Edit and More, which lists Print Preview.
  expect(await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action"))))
    .toEqual(["kitchen-event-menu.print", "kitchen.event-menu.edit", "record-header.more"]);
  expect(await optionTexts(page.locator('[data-page-header="kitchen.event-menu"]').getByRole("combobox", { name: "More", exact: true }))).toEqual(["Print Preview"]);
  await startEditing(page);
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeVisible();
  await expect(restrictionsBlock(page)).toBeVisible();
  await expectNoCrowding(page.locator(".page-header-right").first());
  await expectNoCrowding(restrictionsBlock(page));
  for (const name of ["Mains", "Event Facts", "Notes"]) await expectNoCrowding(course(page, name));
  // The editor stays open on the next page.
  await page.goto("/#/kitchen/overview");
  await expect(editorBar(page)).toBeVisible();
  await expect(page.getByPlaceholder("Search events")).toBeVisible();
  await expectNoCrowding(page.locator(".kitchen-overview-search"));
});

// The BEO's notes on the Kitchen BEO: each dish's and drink's in
// italics under it and the group's kitchen note under its course, on the page
// and its printout; with no BEO made in the BEO editor, the recipe's BEO note.
test("the Kitchen BEO shows the recipe's BEO note, then the BEO's notes, on the page and the printout", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const { rib, soft, cola } = await seed();
  await browserDb((db) => db.update(s.recipes).set({ beoNote: "Synthetic: sear hard" }).where(eq(s.recipes.id, rib.id)));
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  const note = line(page, "Synthetic short rib").locator("em");
  const groupNote = course(page, "Mains").locator(".kitchen-group-note");
  // No BEO yet: the recipe's note.
  await expect(note).toHaveText("Synthetic: sear hard");
  await expect(note).toHaveCSS("font-style", "italic");
  await expect(groupNote).toHaveCount(0);

  // A BEO made in the BEO editor: its notes.
  await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id, snapshot: {}, document: structuredDocumentSchema.parse({
    documentType: "beo",
    templateId: "f0000000-0000-4000-8000-0000000008c1", templateVersionId: "f0000000-0000-4000-8000-0000000008c2", templateVersion: 1,
    catering: { menuItems: [{ id: "m1", recipeId: rib.id, name: "Synthetic short rib", group: "Mains" }] },
    drinks: [{ id: `drinks-${soft.id}`, name: "Synthetic sodas", lines: ["Synthetic cola"], lineRefs: [`bar:${cola.id}`], priceCents: 0, packageId: soft.id }],
    beo: { lineNotes: { "menu:m1": "Synthetic: plate the jus last", [`drink:drinks-${soft.id}:bar:${cola.id}`]: "Synthetic: over ice" }, kitchenNotes: { Mains: "Synthetic: fire at 7" } },
  }) }));
  await page.reload();
  await expect(note).toHaveText("Synthetic: plate the jus last");
  await expect(groupNote).toHaveText("Kitchen note for Mains: Synthetic: fire at 7");
  await expect(drinksList(page).getByRole("listitem").filter({ hasText: "Synthetic cola" }).locator("em")).toHaveText("Synthetic: over ice");
  await page.goto(`/#/print/kitchen/events/${fallGala().id}`);
  await expect(note).toHaveText("Synthetic: plate the jus last");
  await expect(groupNote).toHaveText("Kitchen note for Mains: Synthetic: fire at 7");
});

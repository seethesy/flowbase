import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { insertItems } from "../../fixtures/inventory-tables";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import * as s from "../../../worker/db/schema";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { paragraphsDoc, richTextPlain } from "../../../shared/rich-text-plain";
import { editorBar, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose, optionTexts } from "../dropdown";
import { editEvent, saveEvent } from "../event-page";

// FLOW-621: Kitchen › Overview lists the upcoming events; a row opens the
// event's kitchen menu page, which prints without the app around it. Invented
// names and data only.
const today = utcToBusinessTime(new Date()).date;
const sales = seedUsers.find((user) => user.role === "salesperson")!;
const later = { ...fallGala(), id: "e0000000-0000-4000-8000-000000006211", title: "Synthetic harvest lunch", date: addLocalDays(today, 3), startTime: "12:00" };
const farOff = { ...fallGala(), id: "e0000000-0000-4000-8000-000000006212", title: "Synthetic far-off dinner", date: addLocalDays(today, 30) };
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

test("the overview lists upcoming events and opens one's kitchen menu page (FLOW-621 AC1-AC3, AC6)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The same pages on phones; one viewport is enough.");
  const { rib } = await seed();
  await page.goto("/#/kitchen/overview");
  // AC1: four columns, upcoming events only, today's first and marked.
  await expect(page.getByRole("columnheader")).toHaveText(["Event", "Date", "Food ready by", "Sales manager"]);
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
  // AC2: the tiles, the event notes (FLOW-678), the Menu and the non-alcoholic drinks only.
  const glance = page.locator(".at-a-glance");
  await expect(glance.locator('[data-glance="ready"]')).toContainText("4:30 PM");
  await expect(glance.locator('[data-glance="servings"]')).toContainText("75");
  await expect(glance.locator('[data-glance="sales"]')).toContainText(sales.name);
  await expect(page.locator(".kitchen-allergies-text").first()).toHaveText(restriction);
  const menu = page.getByRole("table", { name: "Menu" });
  await expect(menu.getByRole("columnheader")).toHaveText(["Dish", "Display", "Allergens", "Dietary", "Notes", "Recipe"]);
  const dish = menu.getByRole("row", { name: /Synthetic short rib/ });
  await expect(dish).toContainText("Mains");
  await expect(dish).toContainText("Plated");
  await expect(dish).toContainText("Milk");
  await expect(dish).toContainText("Gluten-free");
  await expect(dish).toContainText("Sauce on the side");
  const drinks = page.getByRole("table", { name: "Drinks (non-alcoholic)" });
  await expect(drinks).toContainText("Synthetic cola");
  await expect(drinks).toContainText("24");
  await expect(page.getByText("Synthetic vodka")).toHaveCount(0);
  // AC6: the Recipe link opens the recipe.
  await dish.getByRole("link", { name: "Recipe for Synthetic short rib" }).click();
  await expect(page).toHaveURL(new RegExp(`#/recipes/${rib.id}$`));

  // AC3: an event without notes shows a grey "No notes", no red box (FLOW-723 AC1).
  await page.goto(`/#/kitchen/events/${later.id}`);
  await expect(page.locator(".kitchen-allergies-text").first()).toHaveText("No notes");
  await expect(page.locator(".kitchen-allergies").first()).toHaveClass(/kitchen-allergies--empty/);
});

// FLOW-723 AC2: a column no dish fills is left out, on the page and the printout.
test("the Menu leaves out columns no dish fills (FLOW-723)", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), date: today }] });
  await browserDb(async (db) => {
    const [salad] = await db.insert(s.recipes).values({ name: "Synthetic green salad", category: "Salads" }).returning();
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id, leavesKitchenAt: businessTimeToUtc(today, "16:30") }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: salad.id, course: "Salads", plannedQuantity: 40 });
  });
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await expect(page.getByRole("table", { name: "Menu" }).getByRole("columnheader")).toHaveText(["Dish", "Recipe"]);
  await startEditing(page);
  await expectNoCrowding(page.locator(".page-header-right").first());
  await page.goto(`/#/print/kitchen/events/${fallGala().id}`);
  await expect(page.getByRole("table", { name: "Menu" }).getByRole("columnheader")).toHaveText(["Dish"]);
});

test("notes edited on the event show read-only on the kitchen page (FLOW-678 AC4)", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  const notes = page.locator("section.panel", { has: page.getByRole("heading", { name: "Notes", exact: true }) });
  // FLOW-694: the page's one Edit.
  await editEvent(page);
  const editor = notes.getByRole("textbox", { name: "Event notes" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Two vegan guests");
  await saveEvent(page);
  await expect(notes).toContainText("Two vegan guests");
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await page.reload();
  const box = page.getByRole("region", { name: "Event notes" });
  await expect(box.locator(".kitchen-allergies-text")).toHaveText("Two vegan guests");
  await expect(box.getByRole("textbox")).toHaveCount(0);
  const [stored] = await browserDb((db) => db.select({ notes: s.events.eventNotes }).from(s.events).where(eq(s.events.id, fallGala().id)));
  expect(richTextPlain(stored.notes)).toBe("Two vegan guests");
});

test("Print preview and print show only the page content, the event notes first (FLOW-621 AC5)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seed();
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  // FLOW-827: Print preview is under More.
  await choose(page.locator('[data-page-header="kitchen.event-menu"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print preview" });
  await expect(page).toHaveURL(new RegExp(`#/print/kitchen/events/${fallGala().id}$`));
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  const document = page.locator(".kitchen-event-document");
  await expect(document.locator(".kitchen-allergies-text")).toHaveText(restriction);
  // The event notes box comes first on the page.
  await expect(document.locator(":scope > *").first()).toHaveClass(/kitchen-allergies/);
  await expect(document.getByRole("link")).toHaveCount(0);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-toolbar")).toBeHidden();
  await expect(document.locator(".kitchen-allergies-text")).toBeVisible();

  // Print on the page: only the printout shows in print media.
  await page.emulateMedia({ media: "screen" });
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await page.evaluate(() => { window.print = () => undefined; });
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("body > .kitchen-event-print")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeHidden();
});

// FLOW-854: the page's breadcrumb says where it lives, not "Page not found".
test("the kitchen menu page's breadcrumb is Workspace / Kitchen / the event, and Kitchen opens the Overview (FLOW-854 AC1, AC2)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones show a back arrow and the page name instead of the breadcrumb.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto("/#/kitchen/overview");
  await page.getByRole("row", { name: /Fall gala/ }).getByRole("cell").first().click();
  await expect(page).toHaveURL(new RegExp(`#/kitchen/events/${fallGala().id}$`));
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  // AC1: three crumbs, the last the event's own name.
  await expect(crumbs.locator(".crumb")).toHaveCount(3);
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText("Fall gala");
  await expect(crumbs.getByRole("link")).toHaveText(["Workspace", "Kitchen"]);
  await expect(crumbs).not.toContainText("Page not found");
  // A direct visit reads the same.
  await page.reload();
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText("Fall gala");
  await expect(crumbs).not.toContainText("Page not found");
  // The page sits under Kitchen › Overview: Kitchen's tabs show, Overview current.
  const tabs = page.getByRole("navigation", { name: "Kitchen pages" });
  await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  // AC2: Kitchen opens Kitchen › Overview.
  await crumbs.getByRole("link", { name: "Kitchen" }).click();
  await expect(page).toHaveURL(/#\/kitchen\/overview$/);
  await expect(page.getByPlaceholder("Search events")).toBeVisible();
  // A wrong address under Kitchen still says Page not found.
  await page.goto("/#/kitchen/nothing-here");
  await expect(crumbs).toContainText("Page not found");

  // The 1280×800 editor-open check on the menu page's tabs.
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await startEditing(page);
  await expect(tabs).toBeVisible();
  await expectNoCrowding(tabs);
});

test("the kitchen menu page with the editor open at 1280×800 is uncrowded (FLOW-621)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  // FLOW-827 AC7: Print as the main action and More, which lists Print preview.
  const header = page.locator('[data-page-header="kitchen.event-menu"]');
  expect(await header.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action"))))
    .toEqual(["kitchen-event-menu.print", "record-header.more"]);
  expect(await optionTexts(page.locator('[data-page-header="kitchen.event-menu"]').getByRole("combobox", { name: "More", exact: true }))).toEqual(["Print preview"]);
  await startEditing(page);
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeVisible();
  await expect(page.locator(".kitchen-allergies").first()).toBeVisible();
  await expectNoCrowding(page.locator(".page-header-right").first());
  await expectNoCrowding(page.locator(".at-a-glance .glance-tiles"));
  // The editor stays open on the next page.
  await page.goto("/#/kitchen/overview");
  await expect(editorBar(page)).toBeVisible();
  await expect(page.getByPlaceholder("Search events")).toBeVisible();
  await expectNoCrowding(page.locator(".kitchen-overview-search"));
});

// FLOW-841: the BEO's notes on the kitchen sheet: each dish's and drink's in
// italics under it and the group's kitchen note under the group, on the page
// and its printout; with no BEO made in the BEO editor, the recipe's BEO note.
test("the kitchen menu shows the recipe's BEO note, then the BEO's notes, on the page and the printout (FLOW-841 AC6, AC7)", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const { rib, soft, cola } = await seed();
  await browserDb((db) => db.update(s.recipes).set({ beoNote: "Synthetic: sear hard" }).where(eq(s.recipes.id, rib.id)));
  await page.goto(`/#/kitchen/events/${fallGala().id}`);
  const menu = page.getByRole("table", { name: "Menu" });
  const dish = menu.getByRole("row", { name: /Synthetic short rib/ });
  // AC7: no BEO yet: the recipe's note.
  await expect(dish.locator(".kitchen-event-beo-note")).toHaveText("Synthetic: sear hard");
  await expect(dish.locator(".kitchen-event-beo-note")).toHaveCSS("font-style", "italic");
  await expect(menu.locator(".kitchen-event-group-note")).toHaveCount(0);

  // AC6: a BEO made in the BEO editor: its notes.
  await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id, snapshot: {}, document: structuredDocumentSchema.parse({
    documentType: "beo",
    templateId: "f0000000-0000-4000-8000-0000000008c1", templateVersionId: "f0000000-0000-4000-8000-0000000008c2", templateVersion: 1,
    catering: { menuItems: [{ id: "m1", recipeId: rib.id, name: "Synthetic short rib", group: "Mains" }] },
    drinks: [{ id: `drinks-${soft.id}`, name: "Synthetic sodas", lines: ["Synthetic cola"], lineRefs: [`bar:${cola.id}`], priceCents: 0, packageId: soft.id }],
    beo: { lineNotes: { "menu:m1": "Synthetic: plate the jus last", [`drink:drinks-${soft.id}:bar:${cola.id}`]: "Synthetic: over ice" }, kitchenNotes: { Mains: "Synthetic: fire at 7" } },
  }) }));
  await page.reload();
  await expect(dish.locator(".kitchen-event-beo-note")).toHaveText("Synthetic: plate the jus last");
  await expect(menu.locator(".kitchen-event-group-note")).toHaveText("Kitchen note for Mains: Synthetic: fire at 7");
  await expect(page.getByRole("table", { name: "Drinks (non-alcoholic)" }).getByRole("row", { name: /Synthetic cola/ }).locator(".kitchen-event-beo-note"))
    .toHaveText("Synthetic: over ice");
  await page.goto(`/#/print/kitchen/events/${fallGala().id}`);
  const printed = page.locator(".kitchen-event-document").getByRole("table", { name: "Menu" });
  await expect(printed.getByRole("row", { name: /Synthetic short rib/ }).locator(".kitchen-event-beo-note")).toHaveText("Synthetic: plate the jus last");
  await expect(printed.locator(".kitchen-event-group-note")).toHaveText("Kitchen note for Mains: Synthetic: fire at 7");
});

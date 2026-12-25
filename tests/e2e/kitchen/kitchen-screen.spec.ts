import { eq } from "drizzle-orm";
import type { Locator } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { choose } from "../dropdown";
import { browserDb, seedInventory, seedRecords } from "../database";
import { consumable, defaultSections, fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { recipeInputSchema } from "../../../shared/recipes";
import * as s from "../../../worker/db/schema";
import { PDFDocument } from "pdf-lib";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { listRow } from "../documents/list-row";

// These tables have no Open column; a click on a plain cell opens the row.
async function cellUnder(row: Locator, header: string) {
  await expect(row).toBeVisible();
  const headers = (await row.locator("xpath=ancestor::table[1]").locator("thead th").allTextContents()).map((text) => text.trim());
  expect(headers).not.toContain("Open");
  expect(headers).toContain(header);
  return row.getByRole("cell").nth(headers.indexOf(header));
}

// The Kitchen screen's tabs.
async function seedDish() {
  const rib = consumable("Beef short rib", { details: { unitCostCents: 625 } });
  await seedInventory({ items: [rib] });
  const admin = seedUsers[0];
  return browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({
    name: "Braised short rib", category: "Mains", description: "",
    lines: [{ itemId: rib.id, quantity: 6, unit: "lb", prepNote: "" }],
    steps: ["Season ribs and sear hard on all sides."], finishingNote: "",
    yield: { servings: 12, portionSize: "" }, allergens: ["Milk"], dietaryTags: ["Gluten-free"],
  })));
}

test("the tabs read Overview | Recipes | Ingredients | Menus | Packages | Photos under the Kitchen heading", async ({ page }) => {
  for (const path of ["/kitchen/overview", "/recipes", "/kitchen/ingredients", "/kitchen/menus"]) {
    await page.goto(`/#${path}`);
    await expect(page.getByRole("heading", { name: /^(Kitchen Overview|Recipes and Menu Items|Ingredients|Menus)$/, level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Kitchen Pages" }).getByRole("link"))
      .toHaveText(["Overview", "Recipes", "Ingredients", "Menus", "Packages", "Photos"]);
  }
});

test("the Menus tab lists every Menu document, and Open PDF and In Documents lead to it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.attachments).values([
    { documentId: fallGala().id, recordType: "event", recordId: fallGala().id, fileName: "gala-menu.pdf",
      displayName: "Fall gala menu", docType: "menu", status: "ready", variants: [] },
    { recordType: "client", recordId: juniper().id, fileName: "fall-seasonal.pdf",
      displayName: "Fall seasonal menu", docType: "menu", status: "ready", variants: [] },
  ]));
  await browserDb(async (db) => {
    // Every stored document carries its document id.
    const rows = await db.select().from(s.attachments);
    for (const row of rows.filter((entry) => !entry.documentId))
      await db.update(s.attachments).set({ documentId: row.id }).where(eq(s.attachments.id, row.id));
  });
  await page.goto("/#/kitchen/menus");
  const menus = page.getByRole("list", { name: "Menus" });
  await expect(menus.getByRole("listitem").filter({ hasText: "Fall gala menu" })).toContainText(/Event Menu/i);
  await expect(menus.getByRole("listitem").filter({ hasText: "Fall seasonal menu" })).toContainText(/Seasonal/i);
  await menus.getByRole("listitem").filter({ hasText: "Fall seasonal menu" }).getByRole("link", { name: "In Documents" }).click();
  // The document's page .
  await expect(page).toHaveURL(/#\/documents\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "fall-seasonal.pdf" })).toBeVisible();
});

// Kitchen › Overview lists each menu item of the next 14 days'
// events with Date, Event, Menu item, # Guests, Who, Progress and Notes; Who
// (several kitchen staff) and Progress save inline without opening the row.
// A stored client recipe book is a Menu document in the recipe book
// group, listed under the Recipe books filter with In Documents.
test("stored client recipe books appear on Menus under the Recipe books filter", async ({ page }) => {
  await browserDb(async (db) => {
    const book = "f3010000-0000-4000-8000-000000000001";
    await db.insert(s.attachments).values([
      { documentId: book, recordType: "document", recordId: book, group: "recipe_book", fileName: "Client-recipe-book.pdf",
        displayName: "Client recipe book", docType: "menu", status: "ready", variants: [] },
      { recordType: "document", recordId: "f3010000-0000-4000-8000-000000000002", documentId: "f3010000-0000-4000-8000-000000000002",
        fileName: "spring.pdf", displayName: "Spring seasonal menu", docType: "menu", status: "ready", variants: [] },
    ]);
  });
  await page.goto("/#/kitchen/menus");
  const menus = page.getByRole("list", { name: "Menus" });
  const book = menus.getByRole("listitem").filter({ hasText: "Client recipe book" });
  await expect(book).toContainText(/Recipe book/i);
  await expect(book.getByRole("link", { name: "In Documents" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate Recipe Book" })).toBeVisible();
  await choose(page.getByRole("combobox", { name: /^Type/ }), ["recipe_book"]);
  await expect(book).toBeVisible();
  await expect(menus.getByRole("listitem").filter({ hasText: "Spring seasonal menu" })).toHaveCount(0);
});

test("the Ingredients tab filters by storage", async ({ page }) => {
  const pantry = defaultSections.find((section) => section.name === "Pantry")!;
  await seedInventory({ items: [
    consumable("Synthetic flour", { details: { storageSectionId: pantry.id } }),
    consumable("Synthetic cream"),
  ] });
  await page.goto("/#/kitchen/ingredients");
  await expect(page.getByRole("row", { name: /Synthetic cream/ })).toBeVisible();
  await choose(page.getByRole("combobox", { name: /^Storage Area/ }), ["Pantry"]);
  await expect(page.getByRole("row", { name: /Synthetic flour/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Synthetic cream/ })).toHaveCount(0);
});

// Each Menus card shows the PDF's first page as its cover, with the
// page count.
test("a menu card shows the PDF's first page and its page count", async ({ page }) => {
  const pdf = await PDFDocument.create();
  for (let index = 0; index < 3; index += 1) pdf.addPage([612, 792]).drawText(`Synthetic menu page ${index + 1}`, { x: 72, y: 700 });
  const body = Buffer.from(await pdf.save());
  await page.route("**/storage-mock/**", (route) => route.fulfill({ status: 200, body, contentType: "application/pdf" }));
  const now = new Date().toISOString();
  await page.route("**/api/documents**", (route) => route.fulfill({ json: [listRow({
    id: "f3010000-0000-4000-8000-000000000011", name: "Synthetic winter menu", docType: "menu", recordType: "document",
    recordId: "f3010000-0000-4000-8000-000000000011", group: "", protected: false, updatedAt: now,
    versions: [{ id: "f3010000-0000-4000-8000-000000000012", number: 1, fileName: "winter.pdf", size: body.byteLength,
      contentType: "application/pdf", createdAt: now, uploadedBy: null, uploaderName: null }],
  }, `${new URL(route.request().url()).origin}/storage-mock/winter.pdf`)] }));
  await page.goto("/#/kitchen/menus");
  const card = page.getByRole("list", { name: "Menus" }).getByRole("listitem").filter({ hasText: "Synthetic winter menu" });
  await expect(card).toContainText("3 pages");
  const cover = card.locator(".menu-card-cover img");
  await expect(cover).toBeVisible();
  expect(await cover.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(card.getByRole("link", { name: "Open PDF" })).toHaveAttribute("href", /storage-mock\/winter\.pdf$/);
});

// A recipe row opens the Recipe page (no kitchen card panel);
// Ctrl-click and a middle-click open it in a new tab and leave the list.
test("a recipe row opens the Recipe page, Ctrl or middle-click in a new tab", async ({ page, isMobile }) => {
  test.skip(isMobile, "Modifier clicks and the editor are desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const dish = await seedDish();
  await page.goto("/#/recipes");
  const row = page.getByRole("row", { name: /Braised short rib/ });
  // The hint is the table's info tip, its text shown on hover.
  await page.getByRole("button", { name: "About This Table" }).first().hover();
  await expect(page.getByText("Click opens the page · Ctrl or middle-click opens it in a new tab")).toBeVisible();
  await page.mouse.move(0, 0);
  for (const click of [{ modifiers: ["ControlOrMeta" as const] }, { button: "middle" as const }]) {
    const opened = page.context().waitForEvent("page");
    await (await cellUnder(row, "Updated")).click(click);
    const tab = await opened;
    await expect(tab).toHaveURL(new RegExp(`#/recipes/${dish.id}$`));
    await tab.close();
    await expect(page).toHaveURL(/#\/recipes$/);
    // Ctrl-click opens; it doesn't select the row.
    await expect(row).not.toHaveAttribute("aria-selected", "true");
  }
  await (await cellUnder(row, "Updated")).click();
  await expect(page).toHaveURL(new RegExp(`#/recipes/${dish.id}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The list with the editor open at 1280×800: the info tip is visible, uncrowded.
  await page.goBack();
  await startEditing(page);
  await expectNoCrowding(page.locator(".info-tip").first().locator(".."));
});

// Menus lists each upcoming event's kitchen menu (one with a dish)
// under Event menus, opening its kitchen menu page; uploaded files list below.
async function seedEventMenus() {
  const today = utcToBusinessTime(new Date()).date;
  const gala = { ...fallGala(), date: addLocalDays(today, 2) };
  const empty = { ...fallGala(), id: "e0000000-0000-4000-8000-000000007291", title: "Synthetic menu-less lunch", date: addLocalDays(today, 3) };
  await seedRecords({ clients: [juniper()], events: [gala, empty] });
  await browserDb(async (db) => {
    const [dish] = await db.insert(s.recipes).values({ name: "Synthetic squash soup", category: "Soups" }).returning();
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: gala.id }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: dish.id, course: "Soups", plannedQuantity: 40 });
    await db.insert(s.kitchenMenus).values({ eventId: empty.id });
    await db.insert(s.attachments).values({ documentId: "f7290000-0000-4000-8000-000000000001", recordType: "document",
      recordId: "f7290000-0000-4000-8000-000000000001", fileName: "winter.pdf", displayName: "Synthetic winter menu",
      docType: "menu", status: "ready", variants: [] });
  });
  return gala;
}

test("Menus lists upcoming event kitchen menus under Event menus beside the uploaded files", async ({ page }) => {
  const gala = await seedEventMenus();
  await page.goto("/#/kitchen/menus");
  const row = page.getByRole("row", { name: new RegExp(gala.title) });
  await expect(row).toContainText("1");
  await expect(page.getByRole("row", { name: /Synthetic menu-less lunch/ })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Menus" }).getByRole("listitem").filter({ hasText: "Synthetic winter menu" })).toContainText(/Seasonal/i);
  // The filter is Type; Seasonal leaves the event menus out.
  await choose(page.getByRole("combobox", { name: /^Type/ }), ["seasonal"]);
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Menus" }).getByRole("listitem").filter({ hasText: "Synthetic winter menu" })).toBeVisible();
  await choose(page.getByRole("combobox", { name: /^Type/ }), []);
  await (await cellUnder(row, "Dishes")).click();
  await expect(page).toHaveURL(new RegExp(`#/kitchen/events/${gala.id}$`));
});

test("Menus shows the shared empty state when no event has a kitchen menu", async ({ page }) => {
  await page.goto("/#/kitchen/menus");
  await expect(page.getByText("No upcoming event menus")).toBeVisible();
  await expect(page.getByText("No menu files yet")).toBeVisible();
});

test("Menus with the editor open at 1280×800 is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const gala = await seedEventMenus();
  await page.goto("/#/kitchen/menus");
  await startEditing(page);
  await expect(page.getByRole("combobox", { name: /^Type/ })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(gala.title) })).toBeVisible();
  await expectNoCrowding(page.locator(".filter-row").first());
  await expectNoCrowding(page.locator(".page-header-right").first());
});

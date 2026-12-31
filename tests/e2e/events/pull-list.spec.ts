import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { openCard } from "../cards";
import { chairs, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { eventCard, openEventTab } from "../event-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

const chafingDish = () => ({ ...chairs(), id: "e0000000-0000-4000-8000-000000000478", code: "CD-478", name: "Chafing dish", subtype: "equipment" });
const row = (page: Page, name: string) =>
  page.locator(".pull-lines > li", { has: page.locator(".pull-item", { hasText: name }) });
const items = (page: Page) => page.locator(".pull-lines .pull-item");

async function openPullList(page: Page) {
  await page.goto(`/#/events/${fallGala().id}`);
  await page.getByRole("heading", { name: "Pull List", exact: true }).scrollIntoViewIfNeeded();
}
// The Pull List card, with a tab for each list. It opens on its first tab, Rentals.
const card = (page: Page) => eventCard(page, "pull-list");
const tabs = (page: Page) => card(page).getByRole("tab");

// Lines sit on the Rentals list unless they say otherwise; `pullers` puts users
// on a list's pullers.
async function seedList(lines: Partial<typeof s.pullListLines.$inferInsert>[],
  pullers: { list: "rental" | "bar" | "misc"; userId: string }[] = []) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await seedInventory({ items: [chairs(), chafingDish()] });
  await browserDb(async (db) => {
    const [list] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    if (lines.length)
      await db.insert(s.pullListLines).values(lines.map((line) => ({ pullListId: list.id, list: "rental", name: "", ...line })));
    if (pullers.length)
      await db.insert(s.pullListPullers).values(pullers.map((puller) => ({ pullListId: list.id, ...puller })));
  });
}

// The search bar filters the card's lines by item name or notes.
test("searches the pull list by item name or notes and shows everything again when cleared", async ({ page }) => {
  await seedList([
    { itemId: chafingDish().id, name: "Chafing dish", quantity: 4 },
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
    { name: "Synthetic vases", quantity: 2, notes: "near the chafers" },
  ]);
  await openPullList(page);
  const search = page.getByRole("searchbox", { name: "Search the Rental Pull List" });
  await search.fill("chaf");
  await expect(items(page)).toHaveText(["Chafing dish", "Synthetic vases"]);
  await search.fill("no such thing");
  await expect(page.getByText("No lines match.")).toBeVisible();
  await search.fill("");
  await expect(items(page)).toHaveCount(3);
});

// The check crosses a line off in place, sets Pulled, and unchecks to To pull.
test("checks a line off in place and keeps it after a reload", async ({ page }) => {
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40 }]);
  await openPullList(page);
  const check = page.getByRole("button", { name: "Cross Off Chiavari Chair" });
  await check.click();
  await expect(check).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "Chiavari Chair")).toHaveAttribute("data-checked", "true");
  await expect(row(page, "Chiavari Chair").locator(".pull-item")).toHaveCSS("text-decoration-line", "line-through");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.pullListLines))[0].status)).toBe("pulled");
  await page.reload();
  await expect(check).toHaveAttribute("aria-pressed", "true");
  await expect(check).toHaveAttribute("title", /Pulled by Test Admin/);
  await check.click();
  await expect(check).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.pullListLines))[0].status)).toBe("to_pull");
});

// The add row: Item Name, Quantity, Notes, and a typed name that isn't linked.
test("adds lines from the add row with the keyboard, back to Item Name after each, and flags a typed name", async ({ page }) => {
  await seedList([]);
  await openPullList(page);
  // The column heads; no Category, as the line goes on the open tab's list.
  await expect(card(page).locator(".pull-columns > span")).toHaveText(["Item Name", "Quantity", "Notes"]);
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);
  const add = card(page).getByRole("form", { name: "Add a Line to the Rental Pull List" });
  const item = add.getByRole("combobox", { name: "Item Name", exact: true });
  await item.click();
  await page.keyboard.type("chaf");
  await expect(page.getByRole("listbox", { name: "Inventory Items" }).getByRole("option").first()).toHaveText(/^Chafing dish/);
  await page.keyboard.press("Enter");
  await expect(item).toHaveValue("Chafing dish");
  await page.keyboard.press("Tab");
  await expect(add.getByRole("textbox", { name: "Quantity", exact: true })).toBeFocused();
  await page.keyboard.type("4");
  await page.keyboard.press("Tab");
  await expect(add.getByRole("textbox", { name: "Notes", exact: true })).toBeFocused();
  await page.keyboard.type("spare fuel");
  await page.keyboard.press("Enter");
  await expect(card(page).locator(".pull-item")).toHaveText(["Chafing dish"]);
  await expect(page.getByLabel("Notes for Chafing dish")).toHaveValue("spare fuel");
  await expect(page.getByLabel("Quantity of Chafing dish")).toHaveValue("4");
  await expect(item).toBeFocused();
  await expect(item).toHaveValue("");

  // A typed name that isn't picked is added with a yellow warning.
  await item.fill("Balloon arch kit");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  // A typed line with no quantity has two warnings: no quantity and not linked.
  const warning = row(page, "Balloon arch kit").locator('[data-warning="unlinked"] .pull-warn-icon');
  await expect(warning).toHaveCount(1);
  await warning.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Not linked to an Inventory item, so its stock isn't checked or held.");
  await expect(row(page, "Chafing dish").locator(".pull-warn-icon")).toHaveCount(0);
});

// A line with no quantity shows the yellow icon, not a
// highlighted row; the ⋯ menu holds the line's other details.
test("flags a line with no quantity with the yellow icon and edits details from the ⋯ menu", async ({ page }) => {
  await seedList([
    { name: "Synthetic napkins", quantity: null },
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
  ]);
  await openPullList(page);
  const napkins = row(page, "Synthetic napkins");
  // No quantity and not linked.
  await expect(napkins.locator("[data-warning]")).toHaveCount(2);
  await expect(napkins).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await napkins.locator('[data-warning="tbd"] .pull-warn-icon').focus();
  await expect(page.getByRole("tooltip")).toHaveText("No quantity yet (TBD).");
  await expect(page.getByText("1 line needs a quantity.")).toBeVisible();

  await expect(page.getByRole("combobox", { name: "Storage Location of Chiavari Chair" })).toHaveCount(0);
  await page.getByRole("button", { name: "More for Chiavari Chair" }).click();
  const details = page.getByRole("group", { name: "Details of Chiavari Chair" });
  await choose(details.getByRole("combobox", { name: "Storage Location of Chiavari Chair" }), { label: "Warehouse" });
  await expect(details.getByRole("combobox", { name: "Storage Location of Chiavari Chair" })).toHaveText(/Warehouse/);
  await details.getByLabel("Unload Chiavari Chair At").fill("Buffet");
  await details.getByLabel("Unload Chiavari Chair At").blur();
  // Not check(), which reads the box before the app has drawn the tick.
  await details.getByLabel("Setup Day for Chiavari Chair").click();
  await expect(details.getByLabel("Setup Day for Chiavari Chair")).toBeChecked();
  await choose(details.getByRole("combobox", { name: "Status of Chiavari Chair" }), "loaded");
  await expect(page.getByRole("button", { name: "Cross Off Chiavari Chair" })).toHaveAttribute("aria-pressed", "true");
  await choose(details.getByRole("combobox", { name: "Move Chiavari Chair to List" }), { label: "Misc Pull List" });
  await expect(row(page, "Chiavari Chair")).toHaveCount(0);
  await openEventTab(page, "pull-list", "Misc");
  await expect(card(page).locator(".pull-item")).toHaveText(["Chiavari Chair"]);
  await expect.poll(() => browserDb(async (db) => {
    const line = (await db.select().from(s.pullListLines)).find((l) => l.name === "Chiavari Chair")!;
    return { unload: line.unload, setupDay: line.setupDay, status: line.status, list: line.list, section: line.sectionId !== null };
  })).toEqual({ unload: "Buffet", setupDay: true, status: "loaded", list: "misc", section: true });
  // The row's × removes it.
  await row(page, "Chiavari Chair").getByRole("button", { name: "Remove Chiavari Chair" }).click();
  await expect(row(page, "Chiavari Chair")).toHaveCount(0);
});

// One card with a tab per list: pullers and Print per list, one schedule for all.
test("the Pull List card has Rentals, Bar and Misc tabs, each with its lines, pullers, schedule and Print", async ({ page }) => {
  await seedList([
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
    { list: "bar", name: "Synthetic ice bins", quantity: 3 },
    { list: "misc", name: "Synthetic vases", quantity: 2 },
  ]);
  await openPullList(page);
  await expect(page.getByRole("heading", { name: "Pull List", exact: true })).toHaveCount(1);
  for (const gone of ["Rental Pull List", "Bar Pull List", "Misc Pull List"])
    await expect(page.getByRole("heading", { name: gone, exact: true })).toHaveCount(0);
  await expect(tabs(page)).toHaveText(["Rentals", "Bar", "Misc"]);
  await expect(items(page)).toHaveText(["Chiavari Chair"]);
  // One Generate for all three, in the card's heading beside the collapse control.
  const generate = card(page).getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toHaveCount(1);
  const [generateBox, foldBox] = [(await generate.boundingBox())!, (await card(page).getByRole("button", { name: "Fold Pull List", exact: true }).boundingBox())!];
  expect(Math.abs(generateBox.y + generateBox.height / 2 - (foldBox.y + foldBox.height / 2))).toBeLessThanOrEqual(12);

  // The schedule set on Rentals shows on Bar; the pullers are each list's own.
  await card(page).locator('input[type="date"]').fill("2026-12-10");
  await choose(page.getByRole("combobox", { name: "Pullers for the Rental Pull List" }), { label: "Test Admin" });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Pullers for the Rental Pull List" })).toContainText("Test Admin");
  await openEventTab(page, "pull-list", "Bar");
  await expect(items(page)).toHaveText(["Synthetic ice bins"]);
  await expect(card(page).locator('input[type="date"]')).toHaveValue("2026-12-10");
  await expect(page.getByRole("combobox", { name: "Pullers for the Bar Pull List" })).toContainText("Nobody");
  await expect(card(page).getByRole("button", { name: "Print", exact: true })).toBeVisible();
  await openEventTab(page, "pull-list", "Misc");
  await expect(items(page)).toHaveText(["Synthetic vases"]);
  await expect(page.getByRole("combobox", { name: "Pullers for the Misc Pull List" })).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Print", exact: true })).toBeVisible();
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.pullListPullers)).map((row) => row.list))).toEqual(["rental"]);
});

test("removing Bar leaves Drinks alone, and Bar can be added to an event with no Drinks tab", async ({ page }) => {
  await seedList([{ list: "bar", name: "Synthetic ice bins", quantity: 3 }]);
  await browserDb((db) => db.update(s.events).set({ cardTabs: { drinks: true } }).where(eq(s.events.id, fallGala().id)));
  await openPullList(page);
  const menuTabs = eventCard(page, "kitchen-menu").getByRole("tab");
  await expect(menuTabs).toHaveText(["Food", "Drinks"]);
  const remove = async (id: "pull-list" | "kitchen-menu", tab: "Bar" | "Drinks") => {
    await openEventTab(page, id, tab);
    await choose(eventCard(page, id).getByRole("combobox", { name: `${tab} Tab Options`, exact: true }), { label: "Remove" });
  };
  // Bar has a line, so it asks first.
  await remove("pull-list", "Bar");
  await page.getByRole("alertdialog", { name: "Remove Bar from this event?" }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(tabs(page)).toHaveText(["Rentals", "Misc"]);
  await expect(menuTabs).toHaveText(["Food", "Drinks"]);
  // Drinks has nothing on it, so it goes at once.
  await remove("kitchen-menu", "Drinks");
  await expect(menuTabs).toHaveText(["Food"]);
  await choose(card(page).getByRole("combobox", { name: "Add a Tab to Pull List" }), { label: "Bar" });
  await expect(tabs(page)).toHaveText(["Rentals", "Bar", "Misc"]);
  await expect(menuTabs).toHaveText(["Food"]);
  await openEventTab(page, "pull-list", "Bar");
  await expect(items(page)).toHaveText(["Synthetic ice bins"]);
  await page.reload();
  await expect(tabs(page)).toHaveText(["Rentals", "Bar", "Misc"]);
  await expect(menuTabs).toHaveText(["Food"]);
});

test("on a phone the tabs, columns and add row stay inside the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40, notes: "Gold, stacked in tens by the loading door" }]);
  await page.goto(`/#/events/${fallGala().id}`);
  await openCard(page, "pull-list");
  await expect(items(page)).toHaveText(["Chiavari Chair"]);
  await expect.poll(() => card(page).evaluate((element) => {
    const edge = element.getBoundingClientRect();
    return [...element.querySelectorAll("[role='tab'], .pull-lines > li > *, .pull-add-row > *")]
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.width > 0 && (box.left < edge.left - 1 || box.right > edge.right + 1)).length;
  })).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

// One printout with a section per list the event has.
test("prints one sheet with a section per list and leaves a removed list off", async ({ page }) => {
  await seedList([
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
    { list: "bar", name: "Synthetic ice bins", quantity: 3 },
    { list: "misc", name: "Synthetic vases", quantity: 2 },
  ]);
  await browserDb((db) => db.update(s.events).set({ cardTabs: { misc: false } }).where(eq(s.events.id, fallGala().id)));
  await openPullList(page);
  await page.evaluate(() => { window.print = () => {}; });
  await card(page).getByRole("button", { name: "Print" }).click();
  const sheet = page.locator("body > .print-portal .pull-print-sheet");
  await expect(sheet.locator("section h2")).toHaveText([/Rental Pull List/, /Bar Pull List/]);
  await expect(sheet).toContainText("Synthetic ice bins");
  await expect(sheet).not.toContainText("Synthetic vases");
});

// The printout is drawn beside the app, so it starts at the top left
// of page 1 in 14pt type, and the hidden page adds no blank sheet.
const printPullList = async (page: Page) => {
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await card(page).getByRole("button", { name: "Print" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await page.emulateMedia({ media: "print" });
  const sheet = page.locator("body > .print-portal .pull-print-sheet");
  await expect(sheet).toBeVisible();
  return sheet;
};
const pdfPages = async (page: Page) =>
  ((await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

test("prints one page from the top left in big type, with the event's facts", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40, notes: "Gold" }]);
  await openPullList(page);
  const sheet = await printPullList(page);
  await expect(page.locator("#root")).toBeHidden();
  const box = (await sheet.boundingBox())!;
  expect(box.x).toBeLessThan(20);
  expect(box.y).toBeLessThan(20);
  const sizes = await sheet.evaluate((el) => {
    const size = (selector: string) => getComputedStyle(el.querySelector(selector)!).fontSize;
    return { body: size("td"), title: size("h1"), list: size("section h2"), box: (el.querySelector(".pull-print-check") as HTMLElement).getBoundingClientRect().width };
  });
  // 14pt, 20pt and 16pt in CSS pixels; the box is a 14pt square (layout rounds it to 1/64 px).
  expect({ ...sizes, box: undefined }).toEqual({ body: "18.6667px", title: "26.6667px", list: "21.3333px", box: undefined });
  expect(sizes.box).toBeCloseTo(18.67, 1);
  await expect(sheet.locator("h1")).toHaveText(/Fall gala — pull list/);
  await expect(sheet.locator(".pull-print-facts").first()).toContainText(/Printed \w{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M/);
  const rental = sheet.locator('section[data-list="rental"]');
  await expect(rental.locator("thead .pull-print-columns th")).toHaveText(["\u2610", "Qty", "Item", "Notes"]);
  await expect(rental.locator("tbody tr")).toHaveText([/40\s*Chiavari Chair\s*Gold/]);
  await expect(sheet.locator('section[data-list="bar"] .pull-print-empty')).toHaveText("Nothing to pull.");
  await expect(sheet.locator('section[data-list="misc"] .pull-print-empty')).toHaveCSS("font-size", "18.6667px");
  expect(await pdfPages(page)).toBe(1);
});

test("a 60-line list runs across pages with its heading repeated and no row cut", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seedList(Array.from({ length: 60 }, (_, index) => ({ name: `Synthetic item ${index + 1}`, quantity: index + 1, notes: "Synthetic note" })));
  await openPullList(page);
  const sheet = await printPullList(page);
  const rental = sheet.locator('section[data-list="rental"]');
  await expect(rental.locator("tbody tr")).toHaveCount(60);
  // The list's heading and column heads sit in the table head, which repeats on every page.
  await expect(rental.locator("thead h2")).toHaveText(/Rental Pull List/);
  expect(await rental.evaluate((el) => ({
    head: getComputedStyle(el.querySelector("thead")!).display,
    row: getComputedStyle(el.querySelector("tbody tr")!).breakInside,
  }))).toEqual({ head: "table-header-group", row: "avoid" });
  // Long enough for more than one page, and no blank page after it.
  const height = (await sheet.boundingBox())!.height;
  const pages = await pdfPages(page);
  expect(pages).toBeGreaterThan(1);
  // 10in of Letter between 0.5in margins is 960 CSS px; repeated heads add a little.
  expect(pages).toBeLessThanOrEqual(Math.ceil(height / 960) + 1);
});

test("a checked line prints ticked and a TBD line says TBD", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seedList([
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40, status: "pulled" },
    { name: "Synthetic vases", quantity: null },
  ]);
  await openPullList(page);
  const sheet = await printPullList(page);
  const line = (name: string) => sheet.locator("tbody tr", { hasText: name });
  await expect(line("Chiavari Chair").getByRole("img", { name: "Checked" })).toHaveText("\u2713");
  await expect(line("Synthetic vases").getByRole("img", { name: "Not checked" })).toHaveText("");
  await expect(line("Synthetic vases").locator(".pull-print-qty")).toHaveText("TBD");
});

test("the pull list's Print with the editor open at 1280×800 is uncrowded, and closing the dialog puts the page back", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40 }]);
  await openPullList(page);
  await startEditing(page);
  await expect(card(page).getByRole("button", { name: "Print" })).toBeVisible();
  await expectNoCrowding(card(page).locator(".page-actions").first());
  await cancelEditing(page);
  const opened: string[] = [];
  page.context().on("page", (other) => opened.push(other.url()));
  await printPullList(page);
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("body > .print-portal")).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "Print" })).toBeVisible();
  expect(opened).toEqual([]);
});

// The Admin keeps every control.
test("gives the Admin the pullers, schedule, Generate and ⋯ details", async ({ page }) => {
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40, createdBy: seedUsers[1].id }]);
  await openPullList(page);
  await expect(card(page).getByRole("button", { name: "Generate", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Pullers for the Rental Pull List" })).toBeVisible();
  await expect(card(page).getByText("Start Pulling (Date)")).toBeVisible();
  await expect(page.getByLabel("Quantity of Chiavari Chair")).toBeEditable();
  await expect(page.getByLabel("Notes for Chiavari Chair")).toBeEditable();
  await page.getByRole("button", { name: "More for Chiavari Chair" }).click();
  await expect(page.getByRole("group", { name: "Details of Chiavari Chair" })).toBeVisible();
  // Remove is the row's ×, not in the details.
  await expect(row(page, "Chiavari Chair").getByRole("button", { name: "Remove Chiavari Chair" })).toHaveCount(1);
});

// A puller who isn't an Admin, Sales Manager or
// Salesperson gets the simple view: search and check lines off, nothing else.
// Only on a list they pull.
databaseTest("gives other pullers the simple view: search and check lines off, no add or remove", async ({ page }) => {
  const puller = seedUsers.find((u) => u.role === "technical")!;
  await seedList([
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40, sourceKey: "line:chairs" },
    { name: "Synthetic vases", quantity: 2, createdBy: puller.id },
  ], [{ list: "rental", userId: puller.id }]);
  await mockBrowserAuth(page, { userId: puller.id });
  await openPullList(page);

  await expect(page.getByRole("button", { name: "Cross Off Chiavari Chair" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "Generate", exact: true })).toHaveCount(0);
  await expect(card(page).getByRole("combobox", { name: /Tab Options$|^Add a Tab/ })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^Pullers for/ })).toHaveCount(0);
  await expect(card(page).getByText("Start Pulling (Date)")).toHaveCount(0);
  await expect(page.getByLabel("Quantity of Chiavari Chair")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Item Name" })).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search the Rental Pull List" }).fill("vases");
  await expect(items(page)).toHaveText(["Synthetic vases"]);
  await page.getByRole("searchbox", { name: "Search the Rental Pull List" }).fill("");

  await page.getByRole("button", { name: "Cross Off Chiavari Chair" }).click();
  await expect(page.getByRole("button", { name: "Cross Off Chiavari Chair" })).toHaveAttribute("aria-pressed", "true");
});

// A puller who doesn't edit pull lists sees
// only the lists they pull; the Admin sees every list.
const barPuller = () => seedUsers.find((u) => u.role === "technical")!;
const seedThreeLists = () => seedList([
  { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
  { list: "bar", name: "Synthetic ice bins", quantity: 2 },
  { list: "misc", name: "Synthetic vases", quantity: 3 },
], [{ list: "bar", userId: barPuller().id }]);

test("shows the Admin all three pull lists whether or not they pull them", async ({ page }) => {
  await seedThreeLists();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(tabs(page)).toHaveText(["Rentals", "Bar", "Misc"]);
});

databaseTest("shows a puller only the list they pull, where they check lines off", async ({ page }) => {
  await seedThreeLists();
  await mockBrowserAuth(page, { userId: barPuller().id });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(tabs(page)).toHaveText(["Bar"]);
  await page.getByRole("button", { name: "Cross Off Synthetic ice bins" }).click();
  await expect(page.getByRole("button", { name: "Cross Off Synthetic ice bins" })).toHaveAttribute("aria-pressed", "true");
});

databaseTest("shows no pull list to a non-editor who pulls none", async ({ page }) => {
  await seedThreeLists();
  // Another Technical user, who pulls no list.
  await mockBrowserAuth(page, { userId: seedUsers.filter((u) => u.role === "technical")[1].id });
  const loaded = page.waitForResponse((response) => response.url().endsWith(`/api/events/${fallGala().id}/pull-list`));
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await (await loaded).json()).lists).toEqual([]);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

// A list with no lines has nothing to check or print.
test("a Pending event with no menu shows each empty pull list as Nothing to pull yet, with no Needs a check or Print", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pending", bookedAt: null }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const each = card(page);
  await each.scrollIntoViewIfNeeded();
  for (const list of ["Rentals", "Bar", "Misc"] as const) {
    await openEventTab(page, "pull-list", list);
    await expect(each.getByText("Nothing to pull yet. Lines appear when the event has a menu, drinks or rentals.", { exact: true })).toBeVisible();
    await expect(each.getByText("Needs a Check")).toHaveCount(0);
    await expect(each.getByText(/Readiness check/)).toHaveCount(0);
    await expect(each.getByRole("button", { name: "Print" })).toHaveCount(0);
  }
});

test("a Rental list with lines and no schedule still shows Needs a check", async ({ page }) => {
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40 }]);
  await openPullList(page);
  const rental = card(page);
  await expect(rental.locator(".pull-item")).toHaveText(["Chiavari Chair"]);
  await expect(rental.locator(".card-chip--warn")).toHaveText("Needs a Check");
  await expect(rental.getByText("Readiness check: Missing schedule — set the pull date, time and pullers.")).toBeVisible();
  await expect(rental.getByRole("button", { name: "Print" })).toBeVisible();
  // The empty Bar tab has nothing to check.
  await openEventTab(page, "pull-list", "Bar");
  await expect(card(page).getByText("Needs a Check")).toHaveCount(0);
});

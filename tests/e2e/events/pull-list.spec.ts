import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { chairs, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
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
  await page.getByRole("heading", { name: "Rental Pull List" }).first().scrollIntoViewIfNeeded();
}
const card = (page: Page, list: "Rental" | "Bar" | "Misc") =>
  page.locator(`[data-pull-list="${list.toLowerCase()}"]`);

// FLOW-489: lines sit on the Rental list unless they say otherwise; `show`
// shows the (by default hidden) Bar or Misc card on the event.
// FLOW-492: `pullers` puts users on a list's pullers.
async function seedList(lines: Partial<typeof s.pullListLines.$inferInsert>[], show: ("bar-pull-list" | "misc-pull-list")[] = [],
  pullers: { list: "rental" | "bar" | "misc"; userId: string }[] = []) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await seedInventory({ items: [chairs(), chafingDish()] });
  await browserDb(async (db) => {
    const [list] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    if (lines.length)
      await db.insert(s.pullListLines).values(lines.map((line) => ({ pullListId: list.id, list: "rental", name: "", ...line })));
    if (show.length)
      await db.insert(s.eventCardChoices).values(show.map((cardId) => ({ eventId: fallGala().id, cardId, shown: true })));
    if (pullers.length)
      await db.insert(s.pullListPullers).values(pullers.map((puller) => ({ pullListId: list.id, ...puller })));
  });
}

// FLOW-478 AC1: the search bar filters the card's lines by item name or notes.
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

// FLOW-478 AC2: the check crosses a line off in place, sets Pulled, and unchecks to To pull.
test("checks a line off in place and keeps it after a reload", async ({ page }) => {
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40 }]);
  await openPullList(page);
  const check = page.getByRole("button", { name: "Cross off Chiavari Chair" });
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

// FLOW-478 AC3 and AC4: the type-ahead add row, and a typed name that isn't linked.
test("adds lines from the type-ahead add row with the keyboard and flags a typed name", async ({ page }) => {
  await seedList([]);
  await openPullList(page);
  // FLOW-489: no Category; the line goes on the card's list.
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);
  await card(page, "Rental").getByLabel("New line quantity").fill("4");
  await page.keyboard.press("Tab");
  await page.keyboard.type("chaf");
  await expect(page.getByRole("listbox", { name: "Inventory items" }).getByRole("option")).toHaveText([/^Chafing dish/]);
  await page.keyboard.press("Enter");
  await expect(card(page, "Rental").getByRole("combobox", { name: "New line item" })).toHaveValue("Chafing dish");
  await page.keyboard.press("Tab");
  await expect(card(page, "Rental").getByLabel("New line notes")).toBeFocused();
  await page.keyboard.type("spare fuel");
  await page.keyboard.press("Enter");
  await expect(card(page, "Rental").locator(".pull-item")).toHaveText(["Chafing dish"]);
  await expect(page.getByLabel("Notes for Chafing dish")).toHaveValue("spare fuel");
  await expect(page.getByLabel("Quantity of Chafing dish")).toHaveValue("4");
  await expect(card(page, "Rental").getByLabel("New line quantity")).toBeFocused();

  // AC4: a typed name that isn't picked is added with a yellow warning.
  await card(page, "Rental").getByRole("combobox", { name: "New line item" }).fill("Balloon arch kit");
  await card(page, "Rental").getByRole("button", { name: "Add", exact: true }).click();
  // A typed line with no quantity has two warnings: no quantity and not linked.
  const warning = row(page, "Balloon arch kit").locator('[data-warning="unlinked"] .pull-warn-icon');
  await expect(warning).toHaveCount(1);
  await warning.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Not linked to an Inventory item, so its stock isn't checked or held.");
  await expect(row(page, "Chafing dish").locator(".pull-warn-icon")).toHaveCount(0);
});

// FLOW-478 AC5 and AC6: a line with no quantity shows the yellow icon, not a
// highlighted row; the ⋯ menu holds the line's other details.
test("flags a line with no quantity with the yellow icon and edits details from the ⋯ menu", async ({ page }) => {
  await seedList([
    { name: "Synthetic napkins", quantity: null },
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
  ], ["misc-pull-list"]);
  await openPullList(page);
  const napkins = row(page, "Synthetic napkins");
  // No quantity and not linked.
  await expect(napkins.locator("[data-warning]")).toHaveCount(2);
  await expect(napkins).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await napkins.locator('[data-warning="tbd"] .pull-warn-icon').focus();
  await expect(page.getByRole("tooltip")).toHaveText("No quantity yet (TBD).");
  await expect(page.getByText("1 line needs a quantity.")).toBeVisible();

  await expect(page.getByRole("combobox", { name: "Section of Chiavari Chair" })).toHaveCount(0);
  await page.getByRole("button", { name: "More for Chiavari Chair" }).click();
  const details = page.getByRole("group", { name: "Details of Chiavari Chair" });
  await choose(details.getByRole("combobox", { name: "Section of Chiavari Chair" }), { label: "Warehouse" });
  await expect(details.getByRole("combobox", { name: "Section of Chiavari Chair" })).toHaveText(/Warehouse/);
  await details.getByLabel("Unload Chiavari Chair at").fill("Buffet");
  await details.getByLabel("Unload Chiavari Chair at").blur();
  await details.getByLabel("Setup day for Chiavari Chair").check();
  await choose(details.getByRole("combobox", { name: "Status of Chiavari Chair" }), "loaded");
  await expect(page.getByRole("button", { name: "Cross off Chiavari Chair" })).toHaveAttribute("aria-pressed", "true");
  // FLOW-489: "Move to list" in place of "Move to group".
  await choose(details.getByRole("combobox", { name: "Move Chiavari Chair to list" }), { label: "Misc Pull List" });
  await expect(card(page, "Misc").locator(".pull-item")).toHaveText(["Chiavari Chair"]);
  await expect.poll(() => browserDb(async (db) => {
    const line = (await db.select().from(s.pullListLines)).find((l) => l.name === "Chiavari Chair")!;
    return { unload: line.unload, setupDay: line.setupDay, status: line.status, list: line.list, section: line.sectionId !== null };
  })).toEqual({ unload: "Buffet", setupDay: true, status: "loaded", list: "misc", section: true });
  // FLOW-605: the row's × removes it.
  await row(page, "Chiavari Chair").getByRole("button", { name: "Remove Chiavari Chair" }).click();
  await expect(row(page, "Chiavari Chair")).toHaveCount(0);
});

// FLOW-489 AC1–AC3: three cards, defaults Rental shown and Bar and Misc
// hidden; pullers per list; one schedule shown on every card.
test("shows the Rental, Bar and Misc Pull Lists as their own cards with pullers and one schedule", async ({ page }) => {
  await seedList([
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
    { list: "bar", name: "Synthetic ice bins", quantity: 3 },
    { list: "misc", name: "Synthetic vases", quantity: 2 },
  ], ["bar-pull-list"]);
  await openPullList(page);
  await expect(page.getByRole("heading", { name: "Rental Pull List" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bar Pull List" })).toBeVisible();
  // Every pull list is shown by default.
  await expect(page.getByRole("heading", { name: "Misc Pull List" })).toBeVisible();
  await expect(card(page, "Bar").locator(".pull-item")).toHaveText(["Synthetic ice bins"]);
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);
  await expect(page.getByLabel("New group name")).toHaveCount(0);

  // One schedule: set on the Rental card, shown on the Bar card.
  await card(page, "Rental").locator('input[type="date"]').fill("2026-12-10");
  await expect(card(page, "Bar").locator('input[type="date"]')).toHaveValue("2026-12-10");
  // Pullers per list (Admin).
  await choose(page.getByRole("combobox", { name: "Pullers for the Rental Pull List" }), { label: "Test Admin" });
  await expect(page.getByRole("combobox", { name: "Pullers for the Rental Pull List" })).toContainText("Test Admin");
  await expect(page.getByRole("combobox", { name: "Pullers for the Bar Pull List" })).toContainText("Nobody");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.pullListPullers)).map((row) => row.list))).toEqual(["rental"]);
});

// FLOW-489 AC5: one printout with a section per shown list.
test("prints one sheet with a section per shown list and leaves a hidden list off", async ({ page }) => {
  await seedList([
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
    { list: "bar", name: "Synthetic ice bins", quantity: 3 },
    { list: "misc", name: "Synthetic vases", quantity: 2 },
  ], ["bar-pull-list"]);
  await browserDb((db) => db.insert(s.eventCardChoices).values({ eventId: fallGala().id, cardId: "misc-pull-list", shown: false }));
  await openPullList(page);
  await page.evaluate(() => { window.print = () => {}; });
  await card(page, "Rental").getByRole("button", { name: "Print" }).click();
  const sheet = page.locator("body > .print-portal .pull-print-sheet");
  await expect(sheet.locator("section h2")).toHaveText([/Rental Pull List/, /Bar Pull List/]);
  await expect(sheet).toContainText("Synthetic ice bins");
  await expect(sheet).not.toContainText("Synthetic vases");
});

// FLOW-684: the printout is drawn beside the app, so it starts at the top left
// of page 1 in 14pt type, and the hidden page adds no blank sheet.
const printPullList = async (page: Page) => {
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await card(page, "Rental").getByRole("button", { name: "Print" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await page.emulateMedia({ media: "print" });
  const sheet = page.locator("body > .print-portal .pull-print-sheet");
  await expect(sheet).toBeVisible();
  return sheet;
};
const pdfPages = async (page: Page) =>
  ((await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

test("prints one page from the top left in big type, with the event's facts (FLOW-684 AC1)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40, notes: "Gold" }], ["bar-pull-list", "misc-pull-list"]);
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

test("a 60-line list runs across pages with its heading repeated and no row cut (FLOW-684 AC2)", async ({ page, isMobile }) => {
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

test("a checked line prints ticked and a TBD line says TBD (FLOW-684 AC3)", async ({ page, isMobile }) => {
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

test("the pull list's Print with the editor open at 1280×800 is uncrowded, and closing the dialog puts the page back (FLOW-684)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40 }]);
  await openPullList(page);
  await startEditing(page);
  await expect(card(page, "Rental").getByRole("button", { name: "Print" })).toBeVisible();
  await expectNoCrowding(card(page, "Rental").locator(".page-actions").first());
  await cancelEditing(page);
  const opened: string[] = [];
  page.context().on("page", (other) => opened.push(other.url()));
  await printPullList(page);
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("body > .print-portal")).toHaveCount(0);
  await expect(card(page, "Rental").getByRole("button", { name: "Print" })).toBeVisible();
  expect(opened).toEqual([]);
});

// FLOW-479 AC5: the Admin keeps every FLOW-478 control.
test("gives the Admin the pullers, schedule, Regenerate and ⋯ details", async ({ page }) => {
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40, createdBy: seedUsers[1].id }]);
  await openPullList(page);
  await expect(card(page, "Rental").getByRole("button", { name: "Regenerate", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Pullers for the Rental Pull List" })).toBeVisible();
  await expect(card(page, "Rental").getByText("Start pulling (date)")).toBeVisible();
  await expect(page.getByLabel("Quantity of Chiavari Chair")).toBeEditable();
  await expect(page.getByLabel("Notes for Chiavari Chair")).toBeEditable();
  await page.getByRole("button", { name: "More for Chiavari Chair" }).click();
  await expect(page.getByRole("group", { name: "Details of Chiavari Chair" })).toBeVisible();
  // FLOW-605: remove is the row's ×, not in the details.
  await expect(row(page, "Chiavari Chair").getByRole("button", { name: "Remove Chiavari Chair" })).toHaveCount(1);
});

// FLOW-479 AC1 and FLOW-605 AC5: a puller who isn't an Admin, Sales Manager or
// Salesperson gets the simple view: search and check lines off, nothing else.
// FLOW-492: only on a list they pull.
databaseTest("gives other pullers the simple view: search and check lines off, no add or remove", async ({ page }) => {
  const puller = seedUsers.find((u) => u.role === "technical")!;
  await seedList([
    { itemId: chairs().id, name: "Chiavari Chair", quantity: 40, sourceKey: "line:chairs" },
    { name: "Synthetic vases", quantity: 2, createdBy: puller.id },
  ], [], [{ list: "rental", userId: puller.id }]);
  await mockBrowserAuth(page, { userId: puller.id });
  await openPullList(page);

  await expect(page.getByRole("button", { name: "Cross off Chiavari Chair" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
  // The Menu card's Regenerate is the kitchen menu's (Events write), not the pull list's.
  await expect(card(page, "Rental").getByRole("button", { name: "Regenerate", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^Pullers for/ })).toHaveCount(0);
  await expect(card(page, "Rental").getByText("Start pulling (date)")).toHaveCount(0);
  await expect(page.getByLabel("Quantity of Chiavari Chair")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "New line item" })).toHaveCount(0);
  await expect(card(page, "Rental").getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search the Rental Pull List" }).fill("vases");
  await expect(items(page)).toHaveText(["Synthetic vases"]);
  await page.getByRole("searchbox", { name: "Search the Rental Pull List" }).fill("");

  await page.getByRole("button", { name: "Cross off Chiavari Chair" }).click();
  await expect(page.getByRole("button", { name: "Cross off Chiavari Chair" })).toHaveAttribute("aria-pressed", "true");
});

// FLOW-492 AC1, AC2 and AC4: a puller who doesn't edit pull lists (FLOW-605) sees
// only the lists they pull; the Admin sees every list.
const barPuller = () => seedUsers.find((u) => u.role === "technical")!;
const seedThreeLists = () => seedList([
  { itemId: chairs().id, name: "Chiavari Chair", quantity: 40 },
  { list: "bar", name: "Synthetic ice bins", quantity: 2 },
  { list: "misc", name: "Synthetic vases", quantity: 3 },
], ["bar-pull-list", "misc-pull-list"], [{ list: "bar", userId: barPuller().id }]);

test("shows the Admin all three pull lists whether or not they pull them (FLOW-492 AC4)", async ({ page }) => {
  await seedThreeLists();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Rental")).toBeVisible();
  await expect(card(page, "Bar")).toBeVisible();
  await expect(card(page, "Misc")).toBeVisible();
});

databaseTest("shows a puller only the list they pull, where they check lines off (FLOW-492 AC1)", async ({ page }) => {
  await seedThreeLists();
  await mockBrowserAuth(page, { userId: barPuller().id });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Bar")).toBeVisible();
  await expect(card(page, "Rental")).toHaveCount(0);
  await expect(card(page, "Misc")).toHaveCount(0);
  await page.getByRole("button", { name: "Cross off Synthetic ice bins" }).click();
  await expect(page.getByRole("button", { name: "Cross off Synthetic ice bins" })).toHaveAttribute("aria-pressed", "true");
});

databaseTest("shows no pull list to a non-editor who pulls none (FLOW-492 AC2)", async ({ page }) => {
  await seedThreeLists();
  // Another Technical user, who pulls no list.
  await mockBrowserAuth(page, { userId: seedUsers.filter((u) => u.role === "technical")[1].id });
  const loaded = page.waitForResponse((response) => response.url().endsWith(`/api/events/${fallGala().id}/pull-list`));
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await (await loaded).json()).lists).toEqual([]);
  await expect(page.locator("[data-pull-list]")).toHaveCount(0);
});

// FLOW-850 R8: a pull list card with no lines has nothing to check or print.
test("an inquiry with no menu shows each empty pull list as Nothing to pull yet, with no Needs a check or Print (FLOW-850 AC5)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "inquiry", bookedAt: null }] });
  await page.goto(`/#/events/${fallGala().id}`);
  for (const list of ["Rental", "Bar", "Misc"] as const) {
    const each = card(page, list);
    await each.scrollIntoViewIfNeeded();
    await expect(each.getByText("Nothing to pull yet", { exact: true })).toBeVisible();
    await expect(each.getByText("Lines appear when the event has a menu, drinks or rentals.")).toBeVisible();
    await expect(each.getByText("Needs a check")).toHaveCount(0);
    await expect(each.getByText(/Readiness check/)).toHaveCount(0);
    await expect(each.getByRole("button", { name: "Print" })).toHaveCount(0);
  }
});

test("a Rental list with lines and no schedule still shows Needs a check (FLOW-850 AC6)", async ({ page }) => {
  await seedList([{ itemId: chairs().id, name: "Chiavari Chair", quantity: 40 }]);
  await openPullList(page);
  const rental = card(page, "Rental");
  await expect(rental.locator(".pull-item")).toHaveText(["Chiavari Chair"]);
  await expect(rental.locator(".card-chip--warn")).toHaveText("Needs a check");
  await expect(rental.getByText("Readiness check: Missing schedule — set the pull date, time and pullers.")).toBeVisible();
  await expect(rental.getByRole("button", { name: "Print" })).toBeVisible();
  // The empty Bar list beside it has nothing to check.
  await expect(card(page, "Bar").getByText("Needs a check")).toHaveCount(0);
});

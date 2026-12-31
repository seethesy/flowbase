import type { Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { openCard } from "../cards";
import { addCard, cancelEditing, saveAndExit, setCardHeading, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { browserDb, insertNote, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose, optionTexts } from "../dropdown";
import { expectNextTo, expectOnTop } from "../on-top";
import { builtin, putLayout, row, rowsDoc, viewBlock, viewGrid } from "../settings/page-grid-helpers";
import { newNote, noteText, openAs, space, typeNote } from "../notes-card";

// Batch marketing-tabs on the real Worker and database: Socials buttons
// and Canva designs; tab notes have one home on
// Marketing › Notes and designs one on Overview. Synthetic links only.
const staffUser = () => seedUsers.find((user) => user.role === "staff")!;
const channels = (page: Page) => page.getByRole("list", { name: "Social Channels" });
const designs = (page: Page) => page.getByRole("list", { name: "Canva Designs" });
const designChips = (page: Page) => page.getByRole("group", { name: "Designs By Tab" });
// A 1×1 PNG for the preview picture.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function editLinks(page: Page) {
  await page.getByRole("button", { name: "Edit Links" }).click();
  return page.getByRole("dialog", { name: "Edit Social Links" });
}

test("saved channels open in a new tab, an added one comes last, http is refused", async ({ page }) => {
  await page.goto("/#/marketing/socials");
  // No link yet: writers see each channel greyed with Add link.
  await expect(channels(page).getByRole("button", { name: "Instagram: Add Link" })).toBeVisible();
  let dialog = await editLinks(page);
  await dialog.getByRole("textbox", { name: "Instagram Link" }).fill("http://instagram.com/example");
  await dialog.getByRole("button", { name: "Save Links" }).click();
  await expect(dialog.getByRole("alert")).toContainText("https://");
  await dialog.getByRole("textbox", { name: "Instagram Link" }).fill("https://instagram.com/example.catering");
  await dialog.getByRole("textbox", { name: "Fever Link" }).fill("https://feverup.com/example");
  await dialog.getByRole("button", { name: "Add Channel" }).click();
  await dialog.getByRole("textbox", { name: "Added Channel 1 Name" }).fill("Threads");
  await dialog.getByRole("textbox", { name: "Added Channel 1 Link" }).fill("https://threads.net/@example");
  await dialog.getByRole("button", { name: "Save Links" }).click();
  await expect(dialog).toHaveCount(0);

  const links = channels(page).getByRole("link");
  await expect(links).toHaveText(["Instagram", "Fever", "Threads"]);
  await expect(links.first()).toHaveAttribute("href", "https://instagram.com/example.catering");
  for (const link of await links.all()) await expect(link).toHaveAttribute("target", "_blank");
  // The same buttons as a small row on Overview, links only.
  await page.goto("/#/marketing/overview");
  await expect(channels(page).getByRole("link")).toHaveText(["Instagram", "Fever", "Threads"]);
  await expect(channels(page).getByRole("button")).toHaveCount(0);
  // Still there after a reload, and Remove takes an added channel off.
  await page.goto("/#/marketing/socials");
  dialog = await editLinks(page);
  await expect(dialog.getByRole("textbox", { name: "Fever Link" })).toHaveValue("https://feverup.com/example");
  await dialog.getByRole("button", { name: "Remove" }).click();
  await dialog.getByRole("button", { name: "Save Links" }).click();
  await expect(channels(page).getByRole("link")).toHaveText(["Instagram", "Fever"]);
});

test("a marketing.read-only user sees the buttons but no Edit links", async ({ page, browser }) => {
  await page.goto("/#/marketing/socials");
  const dialog = await editLinks(page);
  await dialog.getByRole("textbox", { name: "TikTok Link" }).fill("https://tiktok.com/@example");
  await dialog.getByRole("button", { name: "Save Links" }).click();
  await expect(channels(page).getByRole("link", { name: "TikTok" })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: staffUser().id });
  await other.goto("/#/marketing/socials");
  await expect(channels(other).getByRole("link")).toHaveText(["TikTok"]);
  await expect(other.getByRole("button", { name: "Edit Links" })).toHaveCount(0);
  await expect(other.getByRole("button", { name: /Add Link/ })).toHaveCount(0);
  await context.close();
});

test("Socials at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/socials");
  await expect(channels(page)).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(channels(page));
  await expect(page.getByRole("button", { name: "Edit Links" })).toBeVisible();
  await cancelEditing(page);
});

test("a design added on Overview shows as a tile that opens Canva", async ({ page }) => {
  await page.goto("/#/marketing/overview");
  await page.getByRole("button", { name: "Add Design" }).click();
  let dialog = page.getByRole("dialog", { name: "Add Design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Spring menu");
  await dialog.getByRole("textbox", { name: "Canva Link" }).fill("https://example.com/design");
  await dialog.getByRole("button", { name: "Save Design" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Canva link");
  await dialog.getByRole("textbox", { name: "Canva Link" }).fill("https://canva.link/spring-menu");
  await dialog.getByRole("button", { name: "Save Design" }).click();
  await expect(dialog).toHaveCount(0);
  // No preview: the Canva icon and the title.
  const tile = designs(page).getByRole("link", { name: "Spring menu" });
  await expect(tile).toHaveAttribute("href", "https://canva.link/spring-menu");
  await expect(tile).toHaveAttribute("target", "_blank");
  await expect(tile.locator(".canva-design__placeholder")).toBeVisible();

  // A second design with a preview picture.
  await page.getByRole("button", { name: "Add Design" }).click();
  dialog = page.getByRole("dialog", { name: "Add Design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Movie night poster");
  await dialog.getByRole("textbox", { name: "Canva Link" }).fill("https://www.canva.com/design/DAExample/view");
  await dialog.getByLabel("Preview Picture").setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: png });
  await expect(dialog.locator(".canva-design-form__preview img")).toBeVisible();
  await dialog.getByRole("button", { name: "Save Design" }).click();
  await expect(designs(page).getByRole("link", { name: "Movie night poster" }).locator("img")).toBeVisible();
  await expect(designs(page).getByRole("link")).toHaveText(["Movie night poster", "Spring menu"]);
  // Both are Overview's: All, then the Overview chip; no card on another tab.
  await expect(designChips(page).getByRole("button")).toHaveText(["All", "Overview"]);
  await page.goto("/#/marketing/seo");
  await expect(page.getByRole("heading", { name: "Canva Designs" })).toHaveCount(0);
});

test("Canva designs on Overview at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/overview");
  await page.getByRole("button", { name: "Add Design" }).click();
  const dialog = page.getByRole("dialog", { name: "Add Design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Holiday flyer");
  await dialog.getByRole("textbox", { name: "Canva Link" }).fill("https://canva.link/holiday");
  await dialog.getByRole("button", { name: "Save Design" }).click();
  await expect(designs(page)).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(designs(page));
  await expect(page.getByRole("button", { name: "Add Design" })).toBeVisible();
  await cancelEditing(page);
});

test("a design tagged to an event shows on that event's page", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/marketing/overview?designs=events");
  await page.getByRole("button", { name: "Add Design" }).click();
  const dialog = page.getByRole("dialog", { name: "Add Design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Gala poster");
  await dialog.getByRole("textbox", { name: "Canva Link" }).fill("https://www.canva.com/design/DAGala/view");
  await choose(dialog.getByRole("combobox", { name: "Event" }), fallGala().id);
  await dialog.getByRole("button", { name: "Save Design" }).click();
  await expect(designs(page).getByRole("link", { name: "Gala poster" })).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(designs(page).getByRole("link", { name: "Gala poster" })).toHaveAttribute("href", "https://www.canva.com/design/DAGala/view");
});

// Analytics holds nothing on the seed data, so Marketing's tab
// row and Sales › Analytics leave it out; its address still opens for an
// Admin, who adds a card there, and then both list it and show the card.
const marketingTabs = (page: Page) => page.getByRole("navigation", { name: "Marketing Pages" }).getByRole("link");
test("Marketing › Analytics is listed once an Admin adds a card to it", async ({ page }) => {
  await page.goto("/#/marketing/overview");
  await expect(marketingTabs(page)).toHaveText(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]);
  await page.goto("/#/sales/analytics");
  await expect(page.getByRole("tab", { name: "Sales Reports" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Marketing Analytics" })).toHaveCount(0);

  await page.goto("/#/marketing/analytics");
  await expect(page.getByRole("heading", { name: "Marketing Analytics", level: 1 })).toBeVisible();
  await startEditing(page);
  const builder = await addCard(page);
  await setCardHeading(builder, "Campaign results");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client", exact: true }).check();
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Campaign results" })).toBeVisible();
  await expect(marketingTabs(page).filter({ hasText: "Analytics" })).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(marketingTabs(page)).toHaveText(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Analytics", "Notes"]);
  // The same page on Sales › Analytics.
  await page.goto("/#/sales/analytics");
  await page.getByRole("tab", { name: "Marketing Analytics" }).click();
  await expect(page).toHaveURL(/#\/sales\/analytics\?view=marketing$/);
  await expect(page.getByRole("heading", { name: "Campaign results" })).toBeVisible();
});

// ---- One home for tab notes (Marketing › Notes) and designs (Overview)

const headerLinks = (page: Page) => page.locator(".page-heading .marketing-tab-links");
const tabPaths = ["/marketing/overview", "/marketing/socials", "/marketing/influencers", "/marketing", "/marketing/partners",
  "/marketing/events", "/marketing/orders", "/marketing/seo", "/marketing/website", "/marketing/analytics"];
// The Tab notes card of Marketing › Notes, and its tab picker.
const tabNotes = (page: Page) => page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Tab Notes" }) });
const tabPicker = (page: Page) => tabNotes(page).getByRole("combobox", { name: "Tab", exact: true });
// What the tabs hold: a Company note on four of them and a design on Events
// (synthetic).
async function seedEventsNoteAndDesign() {
  await browserDb(async (db) => {
    for (const [tab, text] of [
      ["marketing.overview", "Synthetic overview plans.\nLine two.\nLine three."],
      ["marketing.influencers", "Synthetic influencer reminders.\nLine two.\nLine three."],
      ["marketing.partners", "Synthetic partner list.\nLine two.\nLine three."],
      ["marketing.events", "Synthetic: popcorn bar at every movie night."],
    ] as const) await insertNote(db, { title: "Tab notes", text, tab, source: `tab:${tab}` });
    // Newest first on Overview: the flyer, then the poster.
    await db.insert(s.canvaDesigns).values([
      { title: "Synthetic events poster", url: "https://canva.link/synthetic-events", tab: "events", createdAt: new Date("2026-12-01T15:00:00Z") },
      { title: "Synthetic overview flyer", url: "https://canva.link/synthetic-overview", tab: "overview", createdAt: new Date("2026-12-02T15:00:00Z") },
    ]);
  });
}

test("no Marketing tab but Notes shows a Notes card, and none but Overview a Canva designs card", async ({ page }) => {
  await seedEventsNoteAndDesign();
  for (const path of tabPaths) {
    await page.goto(`/#${path}`);
    await expect(page.locator(".page-heading").getByRole("link", { name: /^Notes/ }), path).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Notes" }), path).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Notes", exact: true }), path).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Canva Designs" }), path).toHaveCount(path === "/marketing/overview" ? 1 : 0);
  }
  await page.goto("/#/marketing/notes");
  await expect(page.getByRole("heading", { name: "Tab Notes" })).toBeVisible();
});

test("the Events notes show in Tab notes as company and personal notes and are written there; the Events header has no Notes link", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seedEventsNoteAndDesign();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/events");
  await expect(page.locator(".page-heading").getByRole("link", { name: /^Notes/ })).toHaveCount(0);
  await page.goto("/#/marketing/notes?note=events");
  const card = tabNotes(page);
  await expect(card).toBeInViewport();
  // The picker opens on the tab the address asks for, and counts each tab's notes.
  await expect(tabPicker(page)).toContainText("Events · 1");
  await expect.poll(() => optionTexts(tabPicker(page))).toEqual(
    ["Overview · 1", "Socials", "Influencers · 1", "Content", "Partners · 1", "Events · 1", "Orders", "SEO", "Website", "Analytics"]);

  // The text the tab held is its Company note, written in the card.
  await expect(space(card, "Company", 1)).toBeChecked();
  await expect(noteText(card, "Tab notes")).toHaveText("Synthetic: popcorn bar at every movie night.");
  await typeNote(page, card, "Tab notes", " Lemonade too.");
  // A note of one's own on the tab.
  await space(card, "My Notes", 0).click();
  await newNote(page, card, "Budget");
  await typeNote(page, card, "Budget", "Keep the popcorn under the limit");
  await page.reload();
  await expect(tabPicker(page)).toContainText("Events · 2");
  await expect(noteText(tabNotes(page), "Tab notes")).toHaveText("Synthetic: popcorn bar at every movie night. Lemonade too.");
  // Another tab's notes are a pick away; a tab with none says so.
  await choose(tabPicker(page), "marketing.partners");
  await expect(noteText(tabNotes(page), "Tab notes")).toContainText("Synthetic partner list.");
  await choose(tabPicker(page), "marketing.seo");
  await expect(tabNotes(page).getByText("No company notes yet")).toBeVisible();
  // The list of note documents stays under the card.
  const heading = (await page.getByRole("heading", { name: "Tab Notes" }).boundingBox())!;
  const documents = (await page.locator("section.notes-list").boundingBox())!;
  expect(documents.y).toBeGreaterThan(heading.y);

  // Someone else who sees Marketing reads the Company note and not the personal one.
  const other = await openAs(browser, "salesperson");
  await other.goto("/#/marketing/notes?note=events");
  const theirs = tabNotes(other);
  await expect(tabPicker(other)).toContainText("Events · 1");
  await expect(noteText(theirs, "Tab notes")).toHaveText("Synthetic: popcorn bar at every movie night. Lemonade too.");
  await space(theirs, "My Notes", 0).click();
  await expect(theirs.getByText("No personal notes yet")).toBeVisible();
  await expect(other.getByText("Budget")).toHaveCount(0);
  await other.context().close();
});

test("a design tagged with Events shows on Overview under All and Events, and Designs (1) opens it", async ({ page }) => {
  await seedEventsNoteAndDesign();
  await page.goto("/#/marketing/overview");
  await expect(designChips(page).getByRole("button")).toHaveText(["All", "Overview", "Events"]);
  await expect(designChips(page).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  await expect(designs(page).getByRole("link")).toHaveText(["Synthetic overview flyer", "Synthetic events poster"]);
  // Each tile names its tab.
  await expect(designs(page).getByRole("listitem").filter({ hasText: "Synthetic events poster" }).locator(".canva-design__tab")).toHaveText("Events");

  await page.goto("/#/marketing/events");
  await headerLinks(page).getByRole("link", { name: "Designs (1)" }).click();
  await expect(page).toHaveURL(/#\/marketing\/overview\?designs=events$/);
  await expect(designChips(page).getByRole("button", { name: "Events" })).toHaveAttribute("aria-pressed", "true");
  await expect(designs(page).getByRole("link")).toHaveText(["Synthetic events poster"]);
  // Orders has none: no Designs link.
  await page.goto("/#/marketing/orders");
  await expect(headerLinks(page).getByRole("link", { name: /^Designs/ })).toHaveCount(0);
});

test("Edit Design keeps the picture on a rename, takes it away and replaces it; the tiles, chips and numbers follow each change", async ({ page }) => {
  const stored = `data:image/png;base64,${png.toString("base64")}`;
  await browserDb((db) => db.insert(s.canvaDesigns).values([
    { title: "Synthetic flyer", url: "https://canva.link/synthetic-flyer", tab: "overview" },
    { title: "Synthetic banner", url: "https://canva.link/synthetic-banner", tab: "orders", preview: stored },
  ]));
  await page.goto("/#/marketing/overview");
  const tile = (title: string) => designs(page).getByRole("listitem").filter({ hasText: title });
  const dialog = page.getByRole("dialog", { name: "Edit Design" });
  const picture = dialog.locator(".canva-design-form__preview img");
  const save = async () => {
    await dialog.getByRole("button", { name: "Save Design" }).click();
    await expect(dialog).toHaveCount(0);
  };
  await expect(designChips(page).getByRole("button")).toHaveText(["All", "Overview", "Orders"]);
  await page.getByRole("button", { name: "Edit Synthetic banner" }).click();
  await expect(picture).toHaveAttribute("src", stored);
  await dialog.getByRole("textbox", { name: "Title" }).fill("Synthetic sign");
  await choose(dialog.getByRole("combobox", { name: "Tab" }), "events");
  await save();
  await expect(tile("Synthetic sign").locator("img")).toHaveAttribute("src", stored);
  await expect(designChips(page).getByRole("button")).toHaveText(["All", "Overview", "Events"]);

  await page.getByRole("button", { name: "Edit Synthetic sign" }).click();
  await dialog.getByRole("button", { name: "Remove Preview" }).click();
  await expect(picture).toHaveCount(0);
  await save();
  await expect(tile("Synthetic sign").locator(".canva-design__placeholder")).toBeVisible();

  await page.getByRole("button", { name: "Edit Synthetic sign" }).click();
  await expect(dialog.getByRole("button", { name: "Remove Preview" })).toHaveCount(0);
  await dialog.getByLabel("Preview Picture").setInputFiles({ name: "sign.png", mimeType: "image/png", buffer: png });
  // The browser stores its own smaller JPEG of what was picked.
  await expect(picture).toHaveAttribute("src", /^data:image\/jpeg/);
  await save();
  await expect(tile("Synthetic sign").locator("img")).toHaveAttribute("src", /^data:image\/jpeg/);
  await page.goto("/#/marketing/events");
  await expect(headerLinks(page).getByRole("link", { name: "Designs (1)" })).toBeVisible();

  await page.goto("/#/marketing/overview");
  await page.getByRole("button", { name: "Edit Synthetic sign" }).click();
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(designs(page).getByRole("link")).toHaveText(["Synthetic flyer"]);
  await expect(designChips(page).getByRole("button")).toHaveText(["All", "Overview"]);
  await page.goto("/#/marketing/events");
  await expect(page.getByRole("heading", { name: "Events", level: 1 })).toBeVisible();
  await expect(headerLinks(page).getByRole("link", { name: /^Designs/ })).toHaveCount(0);
});

test("Add design with the Orders chip selected tags the design with Orders", async ({ page }) => {
  await page.goto("/#/marketing/overview?designs=orders");
  await expect(designChips(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Add Design" }).click();
  const dialog = page.getByRole("dialog", { name: "Add Design" });
  await expect(dialog.getByRole("combobox", { name: "Tab" })).toContainText("Orders");
  await dialog.getByRole("textbox", { name: "Title" }).fill("Synthetic order form");
  await dialog.getByRole("textbox", { name: "Canva Link" }).fill("https://canva.link/synthetic-orders");
  await dialog.getByRole("button", { name: "Save Design" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(designChips(page).getByRole("button", { name: "Orders" })).toHaveAttribute("aria-pressed", "true");
  await expect(designs(page).getByRole("listitem").filter({ hasText: "Synthetic order form" }).locator(".canva-design__tab")).toHaveText("Orders");
  const stored = await browserDb((db) => db.select({ title: s.canvaDesigns.title, tab: s.canvaDesigns.tab }).from(s.canvaDesigns));
  expect(stored).toEqual([{ title: "Synthetic order form", tab: "orders" }]);
  await page.goto("/#/marketing/orders");
  await expect(headerLinks(page).getByRole("link", { name: "Designs (1)" })).toBeVisible();
});

test("Saved layouts: the removed Notes and Canva designs cards leave no gap, and the table keeps its place", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/orders");
  await expect(page.getByRole("heading", { name: "Orders", level: 1 })).toBeVisible();
  // Saved before the update: the table, then Notes beside Canva designs.
  const orders = await putLayout(page, "marketing.orders", rowsDoc([row([10000], 6000), row([6667, 3333], 3000)], [
    builtin("orders", 0, 0), builtin("notes", 0, 1), builtin("canva-designs", 1, 1),
  ]));
  expect(orders.status, JSON.stringify(orders.body)).toBe(200);
  const seo = await putLayout(page, "marketing.seo", rowsDoc([row([10000], 3000), row([10000], 3000)], [builtin("notes", 0, 0), builtin("canva-designs", 0, 1)]));
  expect(seo.status, JSON.stringify(seo.body)).toBe(200);
  await page.reload();
  await expect(viewBlock(page, "marketing.orders", "orders")).toBeVisible();
  await expect(viewGrid(page, "marketing.orders").locator(":scope > .grid-row")).toHaveCount(1);
  const table = (await viewBlock(page, "marketing.orders", "orders").boundingBox())!;
  const grid = (await viewGrid(page, "marketing.orders").boundingBox())!;
  expect(Math.abs(grid.y + grid.height - (table.y + table.height))).toBeLessThanOrEqual(1);
  // In live edit too: the one row, and no "Not shown on this view." cell.
  await startEditing(page);
  await expect(page.getByText("Not shown on this view.")).toHaveCount(0);
  await cancelEditing(page);
  // SEO held only the two cards: "Nothing here yet", not an empty grid.
  await page.goto("/#/marketing/seo");
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await expect(viewGrid(page, "marketing.seo")).toHaveCount(0);
});

test("Marketing › Notes and Overview at 1280×800 with the editor open", async ({ page }) => {
  await seedEventsNoteAndDesign();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/notes");
  await expect(noteText(tabNotes(page), "Tab notes")).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(tabNotes(page));
  await cancelEditing(page);

  await page.goto("/#/marketing/overview");
  await expect(designChips(page)).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator("section.panel").filter({ has: designChips(page) }));
  await expectNoCrowding(page.locator(".page-heading").first());
  await cancelEditing(page);
});

// The Add design dialog's Tab list opens right under the Tab box, inside the
// window, on a desktop and on a phone.
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }])
  test(`Add design's Tab list opens under the Tab box at ${viewport.width} wide`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/#/marketing/overview");
    if (viewport.width === 390) await openCard(page, "canva-designs");
    await page.getByRole("button", { name: "Add Design" }).click();
    const dialog = page.getByRole("dialog", { name: "Add Design" });
    const tab = dialog.getByRole("combobox", { name: "Tab" });
    await tab.click();
    const list = page.locator(".fb-select-list");
    await expectOnTop(list);
    await expectNextTo(list, tab);
  });

import { eq } from "drizzle-orm";
import { boxOf } from "../box";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { drinkPackages, eventDrinks, leads, proposals, proposalVersions, recipes } from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { DOCX_TYPE } from "../../../shared/proposals";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { syntheticProposalTemplate, TEMPLATE_MENU_LINE } from "../../fixtures/proposals/synthetic-proposal-template";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openSection, sectionNames } from "../section-folds";

// As the seeded Admin: a Word version opens read-only in
// the document view, with no Save and a note offering New from template
// to whoever may upload a version. E2E has no file storage: the signed storage
// link is answered here with a synthetic .docx.

const gala = { proposal: "f0000000-0000-4000-8000-000000000401", v1: "a0000000-0000-4000-8000-000000004011" };
const template = Buffer.from(syntheticProposalTemplate());

async function seedProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: gala.v1, proposalId: gala.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: template.length } });
    await db.update(proposals).set({ currentVersionId: gala.v1 }).where(eq(proposals.id, gala.proposal));
  });
}

// Storage: the current version's file; nothing may be uploaded.
async function storage(page: Page) {
  const uploads: Buffer[] = [];
  await page.route(/\.storage\.supabase\.co\//, async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      uploads.push(request.postDataBuffer() ?? Buffer.alloc(0));
      return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    return route.fulfill({ body: template, contentType: DOCX_TYPE, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  return uploads;
}
const documentBox = (page: Page) => page.getByRole("textbox", { name: "Proposal Document" });

test("Edit on a Word version shows it read-only, with no Save as new version", async ({ page }) => {
  await seedProposal();
  const uploads = await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}`);
  const main = page.locator("#main-content");
  await main.locator('[data-block-id="document"]').getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}/edit$`));

  const doc = documentBox(page);
  await expect(doc).toContainText(TEMPLATE_MENU_LINE);
  // The header's logo picture and the tables still come through.
  await expect(page.getByRole("textbox", { name: "Header" }).locator("img:not(.ProseMirror-separator)")).toHaveCount(1);
  await expect(doc.locator("table")).toHaveCount(2);
  await expect(doc).toHaveAttribute("contenteditable", "false");
  await expect(page.getByRole("textbox", { name: "Header" })).toHaveAttribute("contenteditable", "false");
  await expect(page.getByRole("button", { name: "Save As New Version" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Bold" })).toHaveCount(0);
  await expect(page.getByText("This version is a Word file, so it's read-only here.", { exact: false })).toBeVisible();

  // Typing changes nothing, and nothing is uploaded or kept on the device.
  await doc.getByText(TEMPLATE_MENU_LINE).click();
  await page.keyboard.type("Sample lemon salmon");
  await expect(doc).not.toContainText("Sample lemon salmon");
  expect(uploads).toHaveLength(0);
  expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("flowbase.proposal-edit.")))).toBe(false);
});

test("the read-only note offers New from template to whoever may upload a version", async ({ page }) => {
  await seedProposal();
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect(documentBox(page)).toContainText(TEMPLATE_MENU_LINE);
  const note = page.getByRole("note").filter({ hasText: "Word file" });
  await note.getByRole("link", { name: "New from template" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}/edit\\?new=template$`));
  await expect(page.getByRole("navigation", { name: "Proposal and Version" })).toContainText("New from template");
});

test("once the lead is Lost, the note doesn't offer New from template", async ({ page }) => {
  await seedProposal();
  await browserDb((db) => db.update(leads).set({ status: "lost" }).where(eq(leads.id, leadIdOf(fallGala().id))));
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect(documentBox(page)).toContainText(TEMPLATE_MENU_LINE);
  await expect(page.getByRole("note").filter({ hasText: "Word file" })).toContainText("read-only");
  await expect(page.getByRole("note").filter({ hasText: "Word file" }).getByRole("link", { name: "New from template" })).toHaveCount(0);
});

// The structured editor in its planned look, on a small seeded
// proposal (a structured version with four dishes, a custom item, a staffing
// line, a rental and a schedule row; the event has one drink package).
// Invented names only; Fall gala has 120 guests.
const small = { proposal: "f0000000-0000-4000-8000-000000000843", v1: "f0000000-0000-4000-8000-0000000008b1" };
const pdf = { key: "proposal/synthetic/small.pdf", fileName: "Fall gala - Proposal.pdf", contentType: "application/pdf", size: 1000 };
const dishes = ["Synthetic sliders", "Synthetic meatball bites", "Synthetic coconut shrimp", "Synthetic caprese skewers"];

async function seedSmallProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    const template = await defaultPublishedTemplate(db, "proposal");
    const document = structuredDocumentSchema.parse({
      templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number,
      catering: {
        perGuestCents: 4_500,
        menuItems: dishes.map((name, index) => ({ id: `menu-${index}`, recipeId: null, name, group: "Appetizers" })),
        customItems: [{ id: "cocoa", name: "Synthetic cocoa bar", priceCents: 25_000, details: "Synthetic marshmallows" }],
      },
      staffing: [{ id: "staff-1", position: "Synthetic server", hourlyRateCents: 3_000, hours: 5, count: 3 }],
      rentals: [{ id: "rental-1", itemId: null, item: "Synthetic linen", details: "Ivory", category: "", unitPriceCents: 1_500, quantity: 12, source: "manual", generatedQuantity: null, associatedFrom: [] }],
      schedule: [{ id: "row-1", time: "6pm", description: "Doors open" }],
    });
    // Drinks are the event's drinks: one package from Settings.
    const [lemonade] = await db.insert(recipes).values({ name: "Synthetic lemonade", category: "Drinks" }).returning();
    const [duo] = await db.insert(drinkPackages).values({
      name: "Synthetic mocktail duo", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 1_000 }, lines: [], menuItems: [lemonade.id],
    }).returning();
    await db.insert(eventDrinks).values({ eventId: fallGala().id, value: { packages: [{ packageId: duo.id, quantities: {}, removed: [] }], extras: [], custom: [] } });
    await db.insert(proposals).values({ id: small.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: small.v1, proposalId: small.proposal, number: 1, status: "ready", pdf, completedAt: new Date(), document, templateVersionId: template.id });
    await db.update(proposals).set({ currentVersionId: small.v1 }).where(eq(proposals.id, small.proposal));
  });
}

async function openSmallProposal(page: Page, width: number, height: number) {
  await seedSmallProposal();
  await page.setViewportSize({ width, height });
  await page.goto(`/#/proposals/${small.proposal}/edit`);
  // On a phone the sections are folded to their names but the open one.
  if (width <= 640) await openSection(page, "CATERING QUOTE");
  const catering = page.getByRole("region", { name: "CATERING QUOTE" });
  await expect(catering.getByRole("list", { name: "Menu Items" }).getByRole("listitem")).toHaveCount(dishes.length);
  return { catering, drinks: page.getByRole("region", { name: "DRINKS" }) };
}

test("sections are soft cards with a kind bar; menu rows are one line; Catering quote opens with the per-guest strip", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const { catering } = await openSmallProposal(page, 1280, 800);

  // One hairline colour on all four sides, never a coloured outline; the
  // kind is a 4 px bar on the left edge, a different colour per kind.
  const looks = await page.locator(".structured-editor-blocks > section").evaluateAll((sections) => sections.map((section) => {
    const style = getComputedStyle(section);
    const sides = [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor];
    return { name: section.getAttribute("aria-label") ?? "", sides: new Set(sides).size, border: sides[0], width: style.borderLeftWidth, bar: style.boxShadow };
  }));
  expect(looks.length).toBeGreaterThan(8);
  for (const look of looks) {
    expect(look.sides, look.name).toBe(1);
    expect(look.width, look.name).toBe("1px");
    expect(look.bar, look.name).toMatch(/4px 0px 0px 0px inset/);
  }
  expect(new Set(looks.map((look) => look.border)).size).toBe(1);
  const bar = (name: string) => looks.find((look) => look.name === name)?.bar;
  expect(bar("CATERING QUOTE")).not.toBe(bar("Header"));
  expect(bar("Event details")).not.toBe(bar("CATERING QUOTE"));
  // The state chips sit at the card's top right.
  await expect(catering.getByRole("button", { name: "Unlock Prices in Catering quote" })).toContainText("Prices Locked");
  await expect(page.getByRole("region", { name: "Header", exact: true })).toContainText("Locked Client Text");

  // Each dish is one line: handle, name, course, Remove at the right end.
  await expect(catering).toContainText("Menu items · included in the per-guest price · drag to reorder");
  for (const row of await catering.getByRole("list", { name: "Menu Items" }).getByRole("listitem").all()) {
    const box = (await row.boundingBox())!;
    const handle = (await row.getByRole("button", { name: /^Move / }).boundingBox())!;
    const remove = (await row.getByRole("button", { name: /^Remove / }).boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(40);
    expect(Math.abs((handle.y + handle.height / 2) - (remove.y + remove.height / 2))).toBeLessThanOrEqual(2);
    expect(box.x + box.width - (remove.x + remove.width)).toBeLessThanOrEqual(8);
  }
  await expect(catering.getByRole("list", { name: "Menu Items" }).getByRole("listitem").first()).toContainText("Appetizers");
  // Custom items are tinted rows with the Custom chip.
  const custom = catering.getByRole("list", { name: "Custom Items" }).getByRole("listitem");
  await expect(custom).toHaveCount(1);
  await expect(custom).toContainText("Custom");
  await expect(custom.getByLabel("Price of Synthetic cocoa bar")).toHaveText("$250.00");

  // The per-guest formula on the left, the Food total on the right.
  const strip = catering.locator(".doc-strip");
  await expect(strip).toContainText("$45.00 per guest × 120 guests = $5,400.00 + custom items $250.00");
  await expect(strip.getByLabel("Food Total")).toHaveText("$5,650.00");
  const stripBox = (await strip.boundingBox())!;
  const total = (await strip.getByLabel("Food Total").boundingBox())!;
  expect(stripBox.x + stripBox.width - (total.x + total.width)).toBeLessThanOrEqual(16);

  // The whole editor is at most 3,300 px tall at 1280 wide.
  const height = await page.locator(".structured-editor").evaluate((element) => element.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(3_300);
});

test("the price summary cards sit at the top of their sections at 1280 and in a right-hand rail at 1440", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const { catering, drinks } = await openSmallProposal(page, 1280, 800);
  const food = catering.getByRole("complementary", { name: "How Food Is Totalled" });
  const drinksSummary = drinks.getByRole("complementary", { name: "How Drinks Print" });
  await expect(food).toContainText("Synthetic cocoa bar (custom)");
  await expect(food).toContainText("$5,650.00");
  await expect(drinksSummary).toContainText("Synthetic mocktail duo · $1,200.00");
  // At the top: over the dishes and the packages.
  const top = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!.y;
  expect(await top(food)).toBeLessThan(await top(catering.getByRole("list", { name: "Menu Items" })));
  expect(await top(drinksSummary)).toBeLessThan(await top(drinks.getByRole("listitem", { name: "Synthetic mocktail duo" })));
  await expect(page.locator(".structured-summary-rail")).toHaveCount(0);
  await expectNoCrowding(catering);
  await expectNoCrowding(drinks);

  // 1440 wide: the two cards are in a rail on the right of the sections.
  await page.setViewportSize({ width: 1440, height: 900 });
  const rail = page.locator(".structured-summary-rail");
  await expect(rail.getByRole("complementary", { name: "How Food Is Totalled" })).toBeVisible();
  await expect(rail.getByRole("complementary", { name: "How Drinks Print" })).toBeVisible();
  await expect(catering.getByRole("complementary")).toHaveCount(0);
  await expect(drinks.getByRole("complementary")).toHaveCount(0);
  const railBox = (await rail.boundingBox())!;
  const cateringBox = (await catering.boundingBox())!;
  expect(railBox.x).toBeGreaterThanOrEqual(cateringBox.x + cateringBox.width);
});

test("Catering quote and Drinks stay uncrowded at 1280×800 with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const { catering, drinks } = await openSmallProposal(page, 1280, 800);
  // Unlocked, the prices are inputs in the same rows.
  await catering.getByRole("button", { name: "Unlock Prices in Catering quote" }).click();
  await expect(catering.getByLabel("Price per guest")).toHaveValue("45.00");
  await expectNoCrowding(catering);
  // The page editor opens the proposal editor afresh, its prices locked, and
  // takes the page's clicks, so they stay locked while it is open.
  await startEditing(page);
  await expect(catering.getByRole("button", { name: "Unlock Prices in Catering quote" })).toBeVisible();
  await expectNoCrowding(catering);
  await expectNoCrowding(drinks);
});

// "+ New client" beside the client picker is one line (the
// icon and the words share it) and as tall as the picker.
async function expectOneLineNewClient(scope: ReturnType<Page["locator"]>) {
  const button = scope.getByRole("button", { name: "New Client", exact: true });
  const picker = scope.getByRole("combobox", { name: "Client" });
  const [buttonBox, pickerBox] = [(await button.boundingBox())!, (await picker.boundingBox())!];
  expect(Math.abs(buttonBox.height - pickerBox.height)).toBeLessThanOrEqual(1);
  const middles = await button.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0).map((rect) => rect.top + rect.height / 2);
  });
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(6);
}

test("New client beside the proposal's client picker is one line, as tall as the picker, also with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await openSmallProposal(page, 1280, 800);
  const details = page.getByRole("region", { name: "Event details", exact: true });
  await expectOneLineNewClient(details);
  // Opened, the form takes the row under the pickers; Cancel closes it.
  await details.getByRole("button", { name: "New Client", exact: true }).click();
  const form = details.getByRole("group", { name: "Create Client" });
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
  // The page editor takes the page's clicks, so New client stays a button.
  await startEditing(page);
  await expectOneLineNewClient(details);
  await expectNoCrowding(details);
});

// The structured editor on a phone (390×844): one column, a sticky
// row of section chips, the sections folded to their names but the open one,
// rows that open a sheet, and a bottom bar with the estimated total, Preview and
// Save version. Same seeded proposal as above, with Catering Quote opened.
const squash = (text: string | null) => (text ?? "").replace(/\s+/g, "").toLowerCase();
const bottomBar = (page: Page) => page.getByRole("region", { name: "Bottom Bar" });
const sheet = (page: Page, name: string) => page.getByRole("dialog", { name });

test("on a phone, whichever section is open, nothing scrolls sideways, every control is a finger tall and the bar never covers the last section", async ({ page }) => {
  const { catering } = await openSmallProposal(page, 390, 844);
  await expect(page.getByText("Proposal · Editing")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Gala proposal" })).toBeVisible();
  await expect(page.getByText("From version 1")).toBeVisible();
  // No colour key, Sections rail or price summary cards; a total row ends each priced section.
  await expect(page.locator(".page-heading, .structured-editor-head, .structured-key, .structured-editor-rail, .structured-summary-rail")).toHaveCount(0);
  await expect(catering.getByRole("complementary")).toHaveCount(0);
  await expect(catering.locator(".doc-phone-total")).toContainText("Food Total");
  await expect(catering.getByLabel("Food Total")).toHaveText("$5,650.00");
  // Rows: the name, then the course or the price; a custom item's details under it.
  const custom = catering.getByRole("list", { name: "Custom Items" }).getByRole("listitem");
  await expect(custom.getByLabel("Price of Synthetic cocoa bar")).toHaveText("$250.00");
  await expect(custom.getByText("Synthetic marshmallows")).toHaveCSS("font-style", "italic");
  await expectNoCrowding(catering);
  await openSection(page, "DRINKS");
  await expect(page.getByRole("region", { name: "DRINKS" }).getByLabel("Drinks total")).toHaveText("$1,200.00");
  await openSection(page, "STAFFING");
  await expect(page.getByRole("region", { name: "STAFFING" }).getByLabel("Staffing total")).toHaveText("$450.00");
  await expect(page.getByRole("region", { name: "STAFFING" }).getByRole("listitem")).toContainText("3 staff × 5 hours × $30.00");
  await expect(page.locator(".doc-handle")).toHaveCount(0);

  // With each section open, the page is never wider than the screen, and every
  // visible control in the editor and its bar is at least 44 px tall.
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const shortControls = () => page.locator(".structured-editor").evaluate((root) =>
    [...root.querySelectorAll("button, a[href], input, select, textarea, summary, [role='button'], [role='combobox']")]
      .filter((control) => !(control instanceof HTMLInputElement && ["checkbox", "radio", "file", "hidden"].includes(control.type)))
      .filter((control) => {
        const box = control.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && getComputedStyle(control).visibility !== "hidden" && box.height < 43.5;
      })
      .map((control) => `${control.tagName.toLowerCase()} ${control.getAttribute("aria-label") ?? control.textContent?.trim().slice(0, 40)}`));
  for (const name of await sectionNames(page)) {
    await openSection(page, name);
    expect(await sideways(), name).toBe(0);
    expect(await shortControls(), name).toEqual([]);
  }

  // The bar stays on screen and, scrolled to the end, sits under the last section.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const bar = (await bottomBar(page).boundingBox())!;
  expect(bar.y + bar.height).toBeLessThanOrEqual(844 + 1);
  await expect.poll(async () => {
    const last = await boxOf(page.locator(".structured-editor-blocks > :last-child"));
    return last.y + last.height - bar.y;
  }).toBeLessThanOrEqual(0);
  expect(await sideways()).toBe(0);

  await openSection(page, "Event details");
  await expectNoCrowding(page.getByRole("region", { name: "Event details", exact: true }));
  await expectNoCrowding(bottomBar(page));
});

test("on a phone the action bar's buttons are a finger tall, it sits just above the Save bar, and the last section scrolls clear of both", async ({ page }) => {
  await openSmallProposal(page, 390, 844);
  const actionBar = page.getByRole("toolbar", { name: "Quick Actions" });
  await expect(actionBar).toBeVisible();
  for (const button of await actionBar.locator("[data-bar-button]").all())
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const save = (await bottomBar(page).boundingBox())!;
  await expect.poll(async () => {
    const box = await boxOf(actionBar);
    return box.y + box.height - save.y;
  }).toBeLessThanOrEqual(0);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => {
    const last = await boxOf(page.locator(".structured-editor-blocks > :last-child"));
    const box = await boxOf(actionBar);
    return last.y + last.height - box.y;
  }).toBeLessThanOrEqual(0);
});

test("on a phone Starts and Ends are a row each, with hour, minute and AM/PM", async ({ page }) => {
  await openSmallProposal(page, 390, 844);
  await openSection(page, "Event details");
  const details = page.getByRole("region", { name: "Event details", exact: true });
  for (const [label, group] of [["Starts", "Start Time"], ["Ends", "End Time"]]) {
    const row = details.locator(".structured-field").filter({ has: page.getByText(label, { exact: true }) });
    await expect(row.getByRole("group", { name: group, exact: true })).toBeVisible();
    await expect(row.getByRole("group", { name: `${group} AM or PM` })).toBeVisible();
  }
});

test("on a phone the Drinks chip opens Drinks under the chip row, folds the rest and fills the chip", async ({ page }) => {
  const { catering } = await openSmallProposal(page, 390, 844);
  const chips = page.getByRole("navigation", { name: "Sections" });
  await expect(chips.getByRole("button")).toHaveText(["Details", "Team", "Catering", "Drinks", "Staffing", "Rentals"]);
  await expect(chips.getByRole("button", { name: "Catering" })).toHaveAttribute("aria-current", "true");
  await chips.getByRole("button", { name: "Drinks" }).click();
  const drinks = page.getByRole("region", { name: "DRINKS" });
  await expect(drinks.getByLabel("Drinks total")).toBeVisible();
  await expect(catering.getByRole("list", { name: "Menu Items" })).toBeHidden();
  await expect.poll(async () => {
    const [row, card] = [await boxOf(chips), await boxOf(drinks)];
    return card.y - (row.y + row.height);
  }).toBeGreaterThanOrEqual(0);
  await expect.poll(async () => {
    const [row, card] = [await boxOf(chips), await boxOf(drinks)];
    return card.y - (row.y + row.height);
  }).toBeLessThanOrEqual(16);
  // The row sticks right under the top bar, which names the proposal.
  const bar = page.locator(".top-header");
  await expect(bar.locator('[aria-current="page"]')).toHaveText("Gala proposal");
  await expect.poll(async () => {
    const [top, row] = [await boxOf(bar), await boxOf(chips)];
    return [Math.round(top.y), Math.round(row.y - top.height)];
  }).toEqual([0, 0]);
  await expect(chips.getByRole("button", { name: "Drinks" })).toHaveAttribute("aria-current", "true");
  await expect(chips.getByRole("button", { name: "Catering" })).not.toHaveAttribute("aria-current", "true");
});

test("on a phone a custom item is added with no price, edited and removed in its sheet, and Save version stores it", async ({ page }) => {
  const { catering } = await openSmallProposal(page, 390, 844);
  await storage(page);
  await catering.getByRole("button", { name: "Add a Custom Item" }).click();
  const adding = sheet(page, "New Custom Item");
  await adding.getByLabel("Custom Item Name").fill("Synthetic tasting");
  await adding.getByRole("button", { name: "Add Custom Item" }).click();
  await expect(adding).toBeHidden();
  const rows = catering.getByRole("list", { name: "Custom Items" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByLabel("Price of Synthetic tasting")).toHaveText("No price");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // Edited in its sheet: the changes are in the draft as they are typed.
  await rows.nth(1).getByRole("button", { name: "More for Synthetic tasting" }).click();
  const editing = sheet(page, "Synthetic tasting");
  await expectNoCrowding(editing);
  await editing.getByLabel("Notes").fill("Synthetic tasting spoons");
  await editing.getByRole("button", { name: "Done" }).click();
  await expect(editing).toBeHidden();
  await expect(rows.nth(1).getByText("Synthetic tasting spoons")).toHaveCSS("font-style", "italic");

  // The seeded cocoa bar removed from its sheet.
  await rows.first().getByRole("button", { name: "More for Synthetic cocoa bar" }).click();
  await sheet(page, "Synthetic cocoa bar").getByRole("button", { name: "Remove" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Synthetic tasting");

  await bottomBar(page).getByRole("button", { name: "Save Version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${small.proposal}$`), { timeout: 30_000 });
  const [saved] = await browserDb((db) => db.select({ document: proposalVersions.document }).from(proposalVersions)
    .where(eq(proposalVersions.proposalId, small.proposal)).orderBy(proposalVersions.number).offset(1));
  const document = saved.document as { catering: { customItems: { name: string; priceCents: number | null; details: string }[] } };
  expect(document.catering.customItems.map((item) => [item.name, item.priceCents, item.details])).toEqual([["Synthetic tasting", null, "Synthetic tasting spoons"]]);
});

test("on a phone Move down in a dish's sheet changes the order the preview prints", async ({ page }) => {
  const { catering } = await openSmallProposal(page, 390, 844);
  const menu = catering.getByRole("list", { name: "Menu Items" }).getByRole("listitem");
  await menu.first().getByRole("button", { name: "More for Synthetic sliders" }).click();
  const dish = sheet(page, "Synthetic sliders");
  await expect(dish.getByRole("button", { name: "Move Up" })).toBeDisabled();
  await dish.getByRole("button", { name: "Move Down" }).click();
  await dish.getByRole("button", { name: "Done" }).click();
  await expect(dish).toBeHidden();
  await expect(menu.first()).toContainText("Synthetic meatball bites");
  await expect(menu.nth(1)).toContainText("Synthetic sliders");

  // The preview takes the whole screen, with a back arrow and Download.
  await bottomBar(page).getByRole("button", { name: "Preview", exact: true }).click();
  const pages = page.locator(".document-preview-pages");
  await expect(pages.locator("svg.document-preview-page").first()).toBeVisible();
  await expect(page.locator(".structured-preview--phone summary").filter({ hasText: "Download" })).toBeVisible();
  await expect.poll(async () => {
    const shown = squash(await pages.textContent());
    return shown.indexOf(squash("Synthetic meatball bites")) >= 0 && shown.indexOf(squash("Synthetic meatball bites")) < shown.indexOf(squash("Synthetic sliders"));
  }).toBe(true);
  await page.getByRole("button", { name: "Back to Editor" }).click();
  await expect(bottomBar(page)).toBeVisible();
});

test("on a phone, with Catering locked, a custom item's sheet shows its price read-only and says how to change it", async ({ page }) => {
  const { catering } = await openSmallProposal(page, 390, 844);
  await expect(catering.getByRole("button", { name: "Unlock Prices in Catering quote" })).toBeVisible();
  await catering.getByRole("button", { name: "More for Synthetic cocoa bar" }).click();
  const item = sheet(page, "Synthetic cocoa bar");
  const price = item.getByLabel("Price of Synthetic cocoa bar");
  await expect(price).toHaveValue("$250.00");
  await expect(price).toHaveAttribute("readonly", "");
  await expect(item.getByRole("note")).toHaveText("Prices locked. Unlock prices on the section to change them.");
  // Unlocked, the same sheet edits the price.
  await item.getByRole("button", { name: "Done" }).click();
  await catering.getByRole("button", { name: "Unlock Prices in Catering quote" }).click();
  await catering.getByRole("button", { name: "More for Synthetic cocoa bar" }).click();
  await expect(item.getByLabel("Price of Synthetic cocoa bar")).toHaveValue("250.00");
  await expect(item.getByLabel("Price of Synthetic cocoa bar")).not.toHaveAttribute("readonly", "");
  await expect(item.getByRole("note")).toHaveCount(0);
});

test("on a phone the bar's Estimated total is the preview's Total Cost", async ({ page }) => {
  await openSmallProposal(page, 390, 844);
  const total = (await bottomBar(page).getByLabel("Estimated Total").textContent())!;
  expect(total).toMatch(/^\$[\d,]+\.\d\d$/);
  await openSection(page, "ESTIMATED BREAKDOWN");
  await expect(page.getByRole("region", { name: "ESTIMATED BREAKDOWN" }).getByLabel("Total Cost")).toHaveText(total);
  await bottomBar(page).getByRole("button", { name: "Preview", exact: true }).click();
  const pages = page.locator(".document-preview-pages");
  await expect(pages.locator("svg.document-preview-page").first()).toBeVisible();
  // The preview prints whole dollars without ".00".
  await expect.poll(async () => squash(await pages.textContent())).toContain(squash(`Total Cost ${total.replace(/\.00$/, "")}`));
});

test("at 1280×800 the editor keeps its desktop layout, with no phone chips or bar, also with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const { catering, drinks } = await openSmallProposal(page, 1280, 800);
  await expect(page.locator(".doc-phone-chips, .doc-phone-bar, .doc-phone-head")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save As New Version" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Proposal and Version" })).toBeVisible();
  await expect(catering.getByRole("list", { name: "Menu Items" }).getByRole("button", { name: /^Move / })).toHaveCount(dishes.length);
  await startEditing(page);
  await expectNoCrowding(page.getByRole("region", { name: "Event details", exact: true }));
  await expectNoCrowding(catering);
  await expectNoCrowding(drinks);
});

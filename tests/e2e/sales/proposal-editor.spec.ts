import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { approvalRequests, drinkPackages, eventDrinks, proposals, proposalVersions, recipes } from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { DOCX_TYPE } from "../../../shared/proposals";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { syntheticProposalTemplate, TEMPLATE_MENU_LINE } from "../../fixtures/proposals/synthetic-proposal-template";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// FLOW-523 (FLOW-515 A1) as the seeded Admin: a Word version opens read-only in
// the FLOW-401 document view, with no Save and a note offering New from template
// to whoever may upload a version. E2E has no file storage: the signed storage
// link is answered here with a synthetic .docx.

const gala = { proposal: "f0000000-0000-4000-8000-000000000401", v1: "a0000000-0000-4000-8000-000000004011" };
const template = Buffer.from(syntheticProposalTemplate());

async function seedProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
    await db.insert(proposalVersions).values({ id: gala.v1, proposalId: gala.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: template.length } });
    await db.update(proposals).set({ currentVersionId: gala.v1 }).where(eq(proposals.id, gala.proposal));
    await db.insert(approvalRequests).values({ subjectType: "proposal_version", subjectId: gala.v1, summary: "Gala", approverRole: "admin", status: "approved" });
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
const documentBox = (page: Page) => page.getByRole("textbox", { name: "Proposal document" });

test("Edit (FLOW-826, was Edit document) on a Word version shows it read-only, with no Save as new version (AC1)", async ({ page }) => {
  await seedProposal();
  const uploads = await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}`);
  const main = page.locator("#main-content");
  await expect(page.getByTestId("proposal-approval")).toHaveText("Approved");
  await main.locator('[data-page-header="proposals.detail"]').getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}/edit$`));

  const doc = documentBox(page);
  await expect(doc).toContainText(TEMPLATE_MENU_LINE);
  // The header's logo picture and the tables still come through.
  await expect(page.getByRole("textbox", { name: "Header" }).locator("img:not(.ProseMirror-separator)")).toHaveCount(1);
  await expect(doc.locator("table")).toHaveCount(2);
  await expect(doc).toHaveAttribute("contenteditable", "false");
  await expect(page.getByRole("textbox", { name: "Header" })).toHaveAttribute("contenteditable", "false");
  await expect(page.getByRole("button", { name: "Save as new version" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Bold" })).toHaveCount(0);
  await expect(page.getByText("This version is a Word file, so it's read-only here.", { exact: false })).toBeVisible();

  // Typing changes nothing, and nothing is uploaded or kept on the device.
  await doc.getByText(TEMPLATE_MENU_LINE).click();
  await page.keyboard.type("Sample lemon salmon");
  await expect(doc).not.toContainText("Sample lemon salmon");
  expect(uploads).toHaveLength(0);
  expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("flowbase.proposal-edit.")))).toBe(false);
});

test("the read-only note offers New from template to whoever may upload a version (AC2)", async ({ page }) => {
  await seedProposal();
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect(documentBox(page)).toContainText(TEMPLATE_MENU_LINE);
  const note = page.getByRole("note").filter({ hasText: "Word file" });
  await note.getByRole("link", { name: "New from template" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}/edit\\?new=template$`));
  await expect(page.getByRole("navigation", { name: "Proposal and version" })).toContainText("New from template");
});

test("at a stage that takes no versions, the note doesn't offer New from template (AC2)", async ({ page }) => {
  await seedProposal();
  await browserDb((db) => db.update(proposals).set({ stage: "lost" }).where(eq(proposals.id, gala.proposal)));
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect(documentBox(page)).toContainText(TEMPLATE_MENU_LINE);
  await expect(page.getByRole("note").filter({ hasText: "Word file" })).toContainText("read-only");
  await expect(page.getByRole("note").filter({ hasText: "Word file" }).getByRole("link", { name: "New from template" })).toHaveCount(0);
});

// FLOW-843: the structured editor in its planned look, on a small seeded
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
    await db.insert(proposals).values({ id: small.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
    await db.insert(proposalVersions).values({ id: small.v1, proposalId: small.proposal, number: 1, status: "ready", pdf, completedAt: new Date(), document, templateVersionId: template.id });
    await db.update(proposals).set({ currentVersionId: small.v1 }).where(eq(proposals.id, small.proposal));
  });
}

async function openSmallProposal(page: Page, width: number, height: number) {
  await seedSmallProposal();
  await page.setViewportSize({ width, height });
  await page.goto(`/#/proposals/${small.proposal}/edit`);
  const catering = page.getByRole("region", { name: "CATERING QUOTE" });
  await expect(catering.getByRole("list", { name: "Menu items" }).getByRole("listitem")).toHaveCount(dishes.length);
  return { catering, drinks: page.getByRole("region", { name: "DRINKS" }) };
}

test("sections are soft cards with a kind bar; menu rows are one line; Catering quote opens with the per-guest strip (FLOW-843 AC1, AC2, AC3, AC5)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const { catering } = await openSmallProposal(page, 1280, 800);

  // AC1: one hairline colour on all four sides, never a coloured outline; the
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
  await expect(catering.getByRole("button", { name: "Unlock prices in Catering quote" })).toContainText("Prices locked");
  await expect(page.getByRole("region", { name: "Header", exact: true })).toContainText("Locked client text");

  // AC2: each dish is one line: handle, name, course, Remove at the right end.
  await expect(catering).toContainText("Menu items · included in the per-guest price · drag to reorder");
  for (const row of await catering.getByRole("list", { name: "Menu items" }).getByRole("listitem").all()) {
    const box = (await row.boundingBox())!;
    const handle = (await row.getByRole("button", { name: /^Move / }).boundingBox())!;
    const remove = (await row.getByRole("button", { name: /^Remove / }).boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(40);
    expect(Math.abs((handle.y + handle.height / 2) - (remove.y + remove.height / 2))).toBeLessThanOrEqual(2);
    expect(box.x + box.width - (remove.x + remove.width)).toBeLessThanOrEqual(8);
  }
  await expect(catering.getByRole("list", { name: "Menu items" }).getByRole("listitem").first()).toContainText("Appetizers");
  // Custom items are tinted rows with the Custom chip.
  const custom = catering.getByRole("list", { name: "Custom items" }).getByRole("listitem");
  await expect(custom).toHaveCount(1);
  await expect(custom).toContainText("Custom");
  await expect(custom.getByLabel("Price of Synthetic cocoa bar")).toHaveText("$250.00");

  // AC3: the per-guest formula on the left, the Food total on the right.
  const strip = catering.locator(".doc-strip");
  await expect(strip).toContainText("$45.00 per guest × 120 guests = $5,400.00 + custom items $250.00");
  await expect(strip.getByLabel("Food total")).toHaveText("$5,650.00");
  const stripBox = (await strip.boundingBox())!;
  const total = (await strip.getByLabel("Food total").boundingBox())!;
  expect(stripBox.x + stripBox.width - (total.x + total.width)).toBeLessThanOrEqual(16);

  // AC5: the whole editor is at most 3,300 px tall at 1280 wide.
  const height = await page.locator(".structured-editor").evaluate((element) => element.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(3_300);
});

test("the price summary cards sit at the top of their sections at 1280 and in a right-hand rail at 1440 (FLOW-843 AC4)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const { catering, drinks } = await openSmallProposal(page, 1280, 800);
  const food = catering.getByRole("complementary", { name: "How Food is totalled" });
  const drinksSummary = drinks.getByRole("complementary", { name: "How Drinks print" });
  await expect(food).toContainText("Synthetic cocoa bar (custom)");
  await expect(food).toContainText("$5,650.00");
  await expect(drinksSummary).toContainText("Synthetic mocktail duo · $1,200.00");
  // At the top: over the dishes and the packages.
  const top = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!.y;
  expect(await top(food)).toBeLessThan(await top(catering.getByRole("list", { name: "Menu items" })));
  expect(await top(drinksSummary)).toBeLessThan(await top(drinks.getByRole("listitem", { name: "Synthetic mocktail duo" })));
  await expect(page.locator(".structured-summary-rail")).toHaveCount(0);
  await expectNoCrowding(catering);
  await expectNoCrowding(drinks);

  // 1440 wide: the two cards are in a rail on the right of the sections.
  await page.setViewportSize({ width: 1440, height: 900 });
  const rail = page.locator(".structured-summary-rail");
  await expect(rail.getByRole("complementary", { name: "How Food is totalled" })).toBeVisible();
  await expect(rail.getByRole("complementary", { name: "How Drinks print" })).toBeVisible();
  await expect(catering.getByRole("complementary")).toHaveCount(0);
  await expect(drinks.getByRole("complementary")).toHaveCount(0);
  const railBox = (await rail.boundingBox())!;
  const cateringBox = (await catering.boundingBox())!;
  expect(railBox.x).toBeGreaterThanOrEqual(cateringBox.x + cateringBox.width);
});

test("Catering quote and Drinks stay uncrowded at 1280×800 with the page editor open (FLOW-843)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const { catering, drinks } = await openSmallProposal(page, 1280, 800);
  await startEditing(page);
  await expectNoCrowding(catering);
  await expectNoCrowding(drinks);
  // Unlocked, the prices are inputs in the same rows.
  await catering.getByRole("button", { name: "Unlock prices in Catering quote" }).click();
  await expect(catering.getByLabel("Price per guest")).toHaveValue("45.00");
  await expectNoCrowding(catering);
});

// FLOW-844 AC4: "+ New client" beside the client picker is one line (the
// icon and the words share it) and as tall as the picker.
async function expectOneLineNewClient(scope: ReturnType<Page["locator"]>) {
  const button = scope.getByRole("button", { name: "New client", exact: true });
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

test("New client beside the proposal's client picker is one line, as tall as the picker, also with the page editor open (FLOW-844 AC4)", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await openSmallProposal(page, 1280, 800);
  const details = page.getByRole("region", { name: "Event details", exact: true });
  await expectOneLineNewClient(details);
  await startEditing(page);
  await expectOneLineNewClient(details);
  await expectNoCrowding(details);
  // Opened, the form takes the row under the pickers.
  await details.getByRole("button", { name: "New client", exact: true }).click();
  await expect(details.getByRole("group", { name: "Create client" })).toBeVisible();
});

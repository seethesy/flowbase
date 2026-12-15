import { setTime } from "../time-input";
import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";
import { expectPdfPrinted, stubPdfFramePrint, watchNewPages } from "../print";
import { PDFDocument } from "pdf-lib";
import * as s from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { buildBeoDocument } from "../../../shared/structured-beo";
import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";

// FLOW-521 and FLOW-615 as the seeded Admin on a BEO built from a structured
// proposal: the editor in the proposal editor's style (toolbar, colour key,
// Sections rail, canvas); a newer proposal version shows "Proposal changed"
// and Review changes lists and applies it while keeping the timeline and
// custom sections; Override and "Use the proposal's"; the Timeline section
// edits the event's timeline; a second person reads it read-only until Take
// over. The proposal versions and BEO are seeded; invented names only.

const ids = {
  proposal: "f0000000-0000-4000-8000-000000000521",
  v1: "f0000000-0000-4000-8000-0000000005a1",
  v2: "f0000000-0000-4000-8000-0000000005a2",
  beo: "f0000000-0000-4000-8000-0000000005b1",
};
const file = { key: "proposal/synthetic/proposal.pdf", fileName: "Fall gala - Proposal.pdf", contentType: "application/pdf", size: 1000 };
const dishes = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `m${index}`, recipeId: null as string | null, name: `Synthetic dish ${index + 1}`, group: index < 4 ? "Appetizers" : "Entrées" }));

// FLOW-840: a custom item, a drink package, a staff line and a setup line
// on the BEO besides the dishes.
const otherLines: Pick<StructuredDocument, "drinks" | "staffing" | "rentals"> & { customItems: StructuredDocument["catering"]["customItems"] } = {
  customItems: [{ id: "cocoa", name: "Synthetic cocoa bar", priceCents: 0, details: "" }],
  drinks: [{ id: "drinks-synthetic", name: "Synthetic soft drinks", alcoholic: false, lines: ["Synthetic lemonade", "Synthetic iced tea"], lineRefs: ["custom:0", "custom:1"], priceCents: 0, packageId: null, custom: false, pricing: null, barHours: 0 }],
  staffing: [{ id: "s1", position: "Synthetic server", hourlyRateCents: 0, hours: 5, count: 3 }],
  rentals: [{ id: "rental-synthetic", itemId: null, item: "Synthetic linen", details: "Ivory", category: "", unitPriceCents: 0, quantity: 10, source: "manual", generatedQuantity: null, associatedFrom: [] }],
};

// FLOW-841: a drink from the recipe book and a dish, each recipe with a BEO note.
const recipes = {
  mule: { id: "f0000000-0000-4000-8000-0000000008a1", name: "Synthetic mule", category: "Drinks", beoNote: "Shake hard, double strain" },
  rib: { id: "f0000000-0000-4000-8000-0000000008a2", name: "Synthetic dish 1", category: "Mains", beoNote: "Synthetic: sear hard" },
};
const muleDrinks: StructuredDocument["drinks"] = [{
  id: "drinks-mule", name: "Synthetic cocktails", alcoholic: false, lines: ["Synthetic mule"], lineRefs: [`menu:${recipes.mule.id}`],
  priceCents: 0, packageId: null, custom: true, pricing: null, barHours: 0,
}];

async function seed({ approved = false, lines = false, withRecipes = false } = {}) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 55, endTime: "22:00" }] });
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    if (withRecipes) await db.insert(s.recipes).values(Object.values(recipes));
    // The first dish is the rib recipe.
    const menu = (count: number) => dishes(count).map((item) => (withRecipes && item.id === "m0" ? { ...item, recipeId: recipes.rib.id } : item));
    const proposalTemplate = await defaultPublishedTemplate(db, "proposal");
    const beoTemplate = await defaultPublishedTemplate(db, "beo");
    const version = (guests: string, dishes: number): StructuredDocument => structuredDocumentSchema.parse({
      templateId: proposalTemplate.templateId, templateVersionId: proposalTemplate.id, templateVersion: proposalTemplate.number,
      values: { guestCount: guests }, catering: { perGuestCents: 4_500, menuItems: menu(dishes), customItems: [] },
      schedule: [{ id: "row1", time: "6pm", description: "Doors open" }],
    });
    await db.insert(s.proposals).values({ id: ids.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "closing" });
    const completedAt = new Date("2026-11-01T12:00:00Z");
    await db.insert(s.proposalVersions).values([
      { id: ids.v1, proposalId: ids.proposal, number: 1, status: "ready", pdf: file, completedAt, document: version("45", 8), templateVersionId: proposalTemplate.id },
      { id: ids.v2, proposalId: ids.proposal, number: 2, status: "ready", pdf: file, completedAt, document: version("55", 9), templateVersionId: proposalTemplate.id },
    ]);
    await db.update(s.proposals).set({ currentVersionId: approved ? ids.v1 : ids.v2 }).where(eq(s.proposals.id, ids.proposal));
    const built = buildBeoDocument({
      template: beoTemplate,
      version: { proposalId: ids.proposal, versionId: ids.v1, versionNumber: 1, document: version("45", 8) },
      values: { guestCount: "45" }, drinks: withRecipes ? muleDrinks : [], rentals: [], transportation: "", components: "",
      // FLOW-841 AC2: the drink starts with its recipe's note (the BEO was
      // built before the rib's recipe had one).
      ...(withRecipes && { recipeNotes: { [recipes.mule.id]: recipes.mule.beoNote } }),
    });
    const document: StructuredDocument = {
      ...built,
      ...(lines && {
        catering: { ...built.catering, customItems: otherLines.customItems },
        drinks: otherLines.drinks, staffing: otherLines.staffing, rentals: otherLines.rentals,
      }),
      customSections: [{ id: "c1", title: "Synthetic parking note", content: { type: "doc", content: [] }, lines: [] }],
      beo: { ...built.beo!, timeline: [...built.beo!.timeline, { id: "row2", time: "7pm", what: "Dinner service", who: "Synthetic captain" }] },
    };
    await db.insert(s.beos).values({
      id: ids.beo, eventId: fallGala().id, snapshot: {}, document, sourceProposalId: ids.proposal, sourceVersionId: ids.v1,
      ...(approved && { status: "approved" as const, approvedAt: new Date("2026-11-02T12:00:00Z") }),
    });
  });
}

async function storage(page: Page) {
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
}

// The BEO page's Edit (the BEO editor) lands on /edit.
const beoPage = () => `/#/events/${fallGala().id}/beo/${ids.beo}/edit`;
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("a newer proposal version shows Proposal changed; Review changes lists it and keeps the timeline and custom sections (FLOW-521 AC3, FLOW-615 AC2)", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  await expect(page.getByText("Built from Proposal v1").first()).toBeVisible();
  const changed = page.getByRole("status").filter({ hasText: "Proposal changed" });
  await expect(changed).toContainText("Guests 45 → 55");
  await expect(changed).toContainText("Menu");
  await expect(changed).toContainText("saved Proposal v2 on");
  await changed.getByRole("button", { name: "Review changes" }).click();
  const review = page.getByRole("dialog", { name: "Changes in Proposal v2" });
  await expect(review.getByRole("list", { name: "Proposal changes" })).toContainText("Guests 45 → 55");
  await review.getByRole("button", { name: "Apply changes" }).click();
  await expect(changed).toBeHidden();

  await expect(section(page, "Menu")).toContainText("For 55 guests");
  await expect(section(page, "Menu")).toContainText("Synthetic dish 9");
  await expect(page.getByLabel("Title of custom section 1")).toHaveValue("Synthetic parking note");

  await expect(page.getByText("Draft · unsaved changes", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save as new version" }).click();
  // Saved: the PDF is in Documents and the BEO is built from v2.
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Built from Proposal v2").first()).toBeVisible();
  await expect(page.getByRole("navigation", { name: "BEO and version" })).toContainText("Version 1");
  const [row] = await browserDb((db) => db.select({ sourceVersionId: s.beos.sourceVersionId }).from(s.beos).where(eq(s.beos.id, ids.beo)));
  expect(row.sourceVersionId).toBe(ids.v2);
});

test("the editor has the toolbar, colour key, Sections rail and canvas; Download offers Word and PDF (FLOW-615 AC1)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const toolbar = page.locator(".structured-editor-head");
  await expect(toolbar.getByRole("button", { name: "Preview" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Request approval" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Save as new version" })).toBeVisible();
  // FLOW-844: the proposal editor's order and words; FLOW-845: the event's
  // sections in the BEO template builder's words.
  await expect(page.getByRole("list", { name: "Colour key" }).getByRole("listitem"))
    .toHaveText(["Locked text", "Field", "Section from the event", "Overridden", "Custom section", "Photos"]);
  const rail = page.getByRole("navigation", { name: "Sections" });
  await expect(rail.getByRole("link")).toHaveText(["Event summary", "Menu", "Drinks", "Staff", "Setup & decor", "Timeline", "Photos", "Custom sections", "Synthetic parking note"]);
  await expect(page.getByRole("region", { name: "BEO document" }).getByRole("region", { name: "Event summary" })).toContainText("Field");
  const download = toolbar.getByLabel("Download Fall gala BEO");
  await download.click();
  const formats = toolbar.getByRole("group", { name: "Formats for Fall gala BEO" });
  await expect(formats.getByRole("button", { name: "Word (.docx)" })).toBeVisible();
  await expect(formats.getByRole("button", { name: "PDF" })).toBeVisible();
  await download.click();

  // The Workspace Builder's editor open, the inspector docked (FLOW-546).
  await startEditing(page);
  await expectNoCrowding(toolbar);
  await expectNoCrowding(rail);
});

test("overriding Staff tags it Overridden; Use the proposal's takes the proposal's numbers at the next re-sync (FLOW-615 AC3)", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const staff = section(page, "Staff");
  await expect(staff).toContainText("From the proposal");
  await staff.getByRole("button", { name: "Override Staff" }).click();
  await expect(staff).toContainText("Overridden");
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("listitem").filter({ hasText: "Staff" })).toContainText("Overridden");
  await staff.getByRole("button", { name: "Add staff line" }).click();
  await expect(staff.getByLabel("Position 1")).toHaveValue("Staff");
  await staff.getByRole("button", { name: "Use the proposal's Staff" }).click();
  await expect(staff).toContainText("From the proposal");
  // The next re-sync brings in the proposal's Staff (none) again.
  await page.getByRole("status").filter({ hasText: "Proposal changed" }).getByRole("button", { name: "Review changes" }).click();
  await page.getByRole("dialog", { name: "Changes in Proposal v2" }).getByRole("button", { name: "Apply changes" }).click();
  await expect(staff.getByRole("cell", { name: "Staff", exact: true })).toHaveCount(0);
});

test("a timeline row added in the BEO is on the event's timeline, the BEO's Schedule and the printed BEO (FLOW-615 AC4)", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const timeline = section(page, "Timeline");
  // The event has no timeline yet: the rows the BEO was built with are offered.
  await expect(timeline).toContainText("Dinner service");
  await timeline.getByRole("button", { name: "Add these to the timeline" }).click();
  await expect(timeline.getByLabel("What happens in timeline row 2")).toHaveValue("Dinner service");
  await expect(timeline.getByLabel("Who or notes for timeline row 2")).toHaveValue("Synthetic captain");

  await timeline.getByRole("button", { name: "Add timeline row" }).click();
  await setTime(timeline, "Time for timeline row 3", "21:15");
  await timeline.getByLabel("What happens in timeline row 3").fill("Synthetic sparkler send-off");
  await timeline.getByLabel("Who or notes for timeline row 3").fill("Synthetic floor lead");
  await timeline.getByLabel("Who or notes for timeline row 3").blur();
  await expect.poll(async () => (await browserDb((db) => db.select({ activity: s.eventTimelineEntries.activity, notes: s.eventTimelineEntries.notes })
    .from(s.eventTimelineEntries).where(eq(s.eventTimelineEntries.eventId, fallGala().id)))).map((one) => `${one.activity}/${one.notes}`).sort())
    .toEqual(["Dinner service/Synthetic captain", "Doors open/", "Synthetic sparkler send-off/Synthetic floor lead"]);

  // Saved: the printed BEO (the saved document's Schedule) has the row.
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  const [row] = await browserDb((db) => db.select({ document: s.beos.document }).from(s.beos).where(eq(s.beos.id, ids.beo)));
  expect(row.document?.beo?.timeline.map((one) => `${one.time} ${one.what} ${one.who}`)).toEqual([
    "6:00 PM Doors open ", "7:00 PM Dinner service Synthetic captain", "9:15 PM Synthetic sparkler send-off Synthetic floor lead",
  ]);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("Synthetic sparkler send-off").first()).toBeVisible();
});

test("a second person opening the editor sees it read-only with Take over (FLOW-615 AC5)", async ({ page }) => {
  await seed();
  await storage(page);
  // Someone else has had it open for a minute.
  await browserDb(async (db) => {
    await db.insert(s.beoEditLocks).values({ beoId: ids.beo, userId: "c0000000-0000-4000-8000-000000000401",
      startedAt: new Date(Date.now() - 60_000), heartbeatAt: new Date() });
  });
  await page.goto(beoPage());
  await expect(page.getByText(/is editing this BEO \(since .*\)\. You're viewing it read-only\./)).toBeVisible();
  await expect(page.getByText("Read-only", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Components")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeDisabled();

  await page.getByRole("button", { name: "Take over" }).click();
  await page.getByRole("dialog", { name: "Take over editing?" }).getByRole("button", { name: "Take over" }).click();
  await expect(page.getByText(/is editing this BEO/)).toHaveCount(0);
  await expect(page.getByLabel("Components")).toBeEnabled();
});

test("a Components edit after approval is listed under Changed since approval (FLOW-521 AC4)", async ({ page }) => {
  await seed({ approved: true });
  await storage(page);
  await page.goto(beoPage());
  await page.getByLabel("Components").fill("Synthetic food and drinks");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("region", { name: "Changed since approval" });
  await expect(panel).toBeVisible({ timeout: 30_000 });
});

// FLOW-682 AC2: a structured BEO's Print fetches its saved PDF (a signed
// storage link, another origin) and prints it from a blob: URL in a hidden
// frame over the BEO page; no new tab or window.
test("Print on a structured BEO's page prints its saved PDF in place (FLOW-682 AC2)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seed();
  await browserDb((db) => db.insert(s.attachments).values({
    documentId: fallGala().id, recordType: "event", recordId: fallGala().id, group: "generated", fileName: "BEO-synthetic.pdf",
    displayName: "BEO - Fall gala", docType: "beo", versionNumber: 1, protected: true, status: "ready" as const,
    variants: [{ name: "original" as const, key: `beo/${fallGala().id}/v1/beo.pdf`, contentType: "application/pdf", size: 10 }],
  }));
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const pdf = Buffer.from(await doc.save());
  await page.route(/\.storage\.supabase\.co\/.*beo\.pdf/, (route) =>
    route.fulfill({ body: pdf, contentType: "application/pdf", headers: { "Access-Control-Allow-Origin": "*" } }));
  await stubPdfFramePrint(page);
  const opened = watchNewPages(page);
  await page.goto(`/#/events/${fallGala().id}/beo/${ids.beo}`);
  // The header's More › Print.
  await choose(page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print" });
  await expectPdfPrinted(page);
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${ids.beo}$`));
  expect(opened).toEqual([]);
});

// FLOW-840: an optional note under every line, the BEO's own; each menu
// group's kitchen note under its dishes.
const storedBeo = async () => (await browserDb((db) => db.select({ document: s.beos.document }).from(s.beos).where(eq(s.beos.id, ids.beo))))[0].document!;
async function addNote(page: Page, line: string, note: string) {
  await page.getByRole("button", { name: `Add note to ${line}`, exact: true }).click();
  const box = page.getByRole("textbox", { name: `Note for ${line}`, exact: true });
  await expect(box).toBeFocused();
  await box.fill(note);
  await box.blur();
  await expect(box).toBeHidden();
}

test("a note on a dish of a Menu that follows the proposal shows in italics under it after saving and reopening, and leaves Menu from the proposal (FLOW-840 AC1, AC3)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Menu");
  await expect(menu).toContainText("From the proposal");
  await menu.getByRole("button", { name: "Add note to Synthetic dish 2", exact: true }).click();
  // The box opens directly under the dish.
  const box = menu.getByRole("textbox", { name: "Note for Synthetic dish 2" });
  const dish = menu.locator(".structured-beo-line").filter({ hasText: "Synthetic dish 2" });
  await expect(dish.getByRole("textbox", { name: "Note for Synthetic dish 2" })).toBeVisible();
  await box.fill("Synthetic plating: on slate\nmicrogreens last");
  await box.blur();
  const note = dish.getByText("Synthetic plating: on slate");
  await expect(note).toHaveCSS("font-style", "italic");
  // AC3: a note doesn't override Menu.
  await expect(menu).toContainText("From the proposal");
  await expect(menu.getByRole("button", { name: "Override Menu" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("listitem").filter({ hasText: "Menu" })).not.toContainText("Overridden");

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo).toMatchObject({ overridden: [], lineNotes: { "menu:m1": "Synthetic plating: on slate\nmicrogreens last" } });
  await page.reload();
  const reopened = section(page, "Menu").locator(".structured-beo-line").filter({ hasText: "Synthetic dish 2" }).getByText("Synthetic plating: on slate");
  await expect(reopened).toBeVisible();
  await expect(reopened).toHaveCSS("font-style", "italic");
  // Pressing the note edits it; clearing it brings Add note back.
  await reopened.click();
  await section(page, "Menu").getByRole("textbox", { name: "Note for Synthetic dish 2" }).fill("");
  await section(page, "Menu").getByRole("textbox", { name: "Note for Synthetic dish 2" }).blur();
  await expect(section(page, "Menu").getByRole("button", { name: "Add note to Synthetic dish 2", exact: true })).toBeVisible();
});

test("a custom item, a drink in a package, a staff line and a setup line each take a note (FLOW-840 AC2)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  await addNote(page, "Synthetic cocoa bar", "Synthetic: refill at 9pm");
  await addNote(page, "Synthetic lemonade", "Synthetic: no ice");
  await addNote(page, "Synthetic server", "Synthetic: black aprons");
  await addNote(page, "Synthetic linen", "Synthetic: press the night before");
  await expect(section(page, "Drinks").getByRole("list", { name: "Synthetic soft drinks drinks" })).toContainText("Synthetic: no ice");
  await expect(section(page, "Staff")).toContainText("Synthetic: black aprons");
  await expect(section(page, "Setup & decor")).toContainText("Synthetic: press the night before");
  // A setup line keeps its Details beside the note.
  await expect(section(page, "Setup & decor")).toContainText("Ivory");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo?.lineNotes).toEqual({
    "custom:cocoa": "Synthetic: refill at 9pm",
    "drink:drinks-synthetic:custom:0": "Synthetic: no ice",
    "staff:s1": "Synthetic: black aprons",
    "setup:rental-synthetic": "Synthetic: press the night before",
  });
});

test("each menu group's kitchen note is under its dishes, and there is no Kitchen notes section (FLOW-840 AC7)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  await expect(page.getByRole("region", { name: "Kitchen notes", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Kitchen notes" })).toHaveCount(0);
  const menu = section(page, "Menu");
  const appetizers = menu.locator(".structured-beo-group").filter({ has: page.getByRole("heading", { name: "Appetizers" }) });
  const kitchenNote = appetizers.getByRole("textbox", { name: "Kitchen note for Appetizers" });
  await expect(appetizers.getByText("Kitchen note for Appetizers")).toBeVisible();
  // Under the group's last dish, above the next group.
  const below = async (upper: { boundingBox: () => Promise<{ y: number } | null> }, lower: { boundingBox: () => Promise<{ y: number } | null> }) =>
    expect((await upper.boundingBox())!.y).toBeLessThan((await lower.boundingBox())!.y);
  await below(appetizers.getByText("Synthetic dish 4"), kitchenNote);
  await below(kitchenNote, menu.getByRole("heading", { name: "Entrées" }));
  await kitchenNote.fill("Synthetic: pass on trays");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo?.kitchenNotes).toMatchObject({ Appetizers: "Synthetic: pass on trays" });
});

test("a line with a note and a line without are not crowded at 1280×800 with the editor open (FLOW-840)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  await addNote(page, "Synthetic dish 1", "Synthetic: plate on slate");
  await addNote(page, "Synthetic server", "Synthetic: black aprons");
  await startEditing(page);
  const menu = section(page, "Menu");
  const withNote = menu.locator(".structured-beo-line").filter({ hasText: "Synthetic dish 1" });
  const without = menu.locator(".structured-beo-line").filter({ hasText: "Synthetic dish 2" });
  await expect(withNote.getByText("Synthetic: plate on slate")).toBeVisible();
  await expect(without.getByRole("button", { name: "Add note to Synthetic dish 2" })).toBeVisible();
  await expectNoCrowding(withNote);
  await expectNoCrowding(without);
  await expectNoCrowding(section(page, "Staff"));
  await expectNoCrowding(section(page, "Drinks"));
});

// FLOW-841: a line starts with its recipe's BEO note and prints it in
// italics right under it.
const previewText = (page: Page, text: string) => page.locator("svg.document-preview-page text").filter({ hasText: new RegExp(`^${text}$`) });
const yOf = async (locator: ReturnType<typeof previewText>) => Number(await locator.first().getAttribute("y"));

test("a new BEO's recipe drink has the recipe's note; the preview prints it in italics under the drink and nothing under a dish with none (FLOW-841 AC2, AC5)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ withRecipes: true });
  await storage(page);
  await page.goto(beoPage());
  const drinks = section(page, "Drinks");
  const mule = drinks.locator(".structured-beo-line").filter({ hasText: "Synthetic mule" });
  await expect(mule.getByText("Shake hard, double strain")).toHaveCSS("font-style", "italic");
  expect((await storedBeo()).beo?.lineNotes).toEqual({ [`drink:drinks-mule:menu:${recipes.mule.id}`]: "Shake hard, double strain" });

  await page.getByRole("button", { name: "Preview" }).click();
  const note = previewText(page, "Shake hard, double strain");
  await expect(note.first()).toBeVisible();
  await expect(note.first()).toHaveAttribute("font-style", "italic");
  // Directly under the drink, lined up with its text.
  const drink = previewText(page, "Synthetic mule");
  expect(await yOf(note)).toBeGreaterThan(await yOf(drink));
  expect(await note.first().getAttribute("x")).toBe(await drink.first().getAttribute("x"));
  // Dishes with no note: no empty line between them.
  const [first, second, third] = await Promise.all(["Synthetic dish 2", "Synthetic dish 3", "Synthetic dish 4"].map((name) => yOf(previewText(page, name))));
  expect(Math.abs((second - first) - (third - second))).toBeLessThan(0.5);
});

test("a dish with no note whose recipe has one offers Use recipe note, which copies it in (FLOW-841)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ withRecipes: true });
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Menu");
  await menu.getByRole("button", { name: "Add note to Synthetic dish 1", exact: true }).click();
  await menu.getByRole("button", { name: "Use recipe note" }).click();
  const box = menu.getByRole("textbox", { name: "Note for Synthetic dish 1" });
  await expect(box).toHaveValue("Synthetic: sear hard");
  await box.blur();
  // A dish whose recipe has no note offers nothing to copy.
  await menu.getByRole("button", { name: "Add note to Synthetic dish 2", exact: true }).click();
  await expect(menu.getByRole("button", { name: "Use recipe note" })).toHaveCount(0);
  await menu.getByRole("textbox", { name: "Note for Synthetic dish 2" }).press("Escape");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo?.lineNotes).toMatchObject({ "menu:m0": "Synthetic: sear hard" });
  // The recipe's own note is unchanged (AC3).
  const [row] = await browserDb((db) => db.select({ beoNote: s.recipes.beoNote }).from(s.recipes).where(eq(s.recipes.id, recipes.rib.id)));
  expect(row.beoNote).toBe("Synthetic: sear hard");
});

// FLOW-842: an overridden section's rows are compact: the name, the note
// control and the row's controls on one row, the note under it.
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (locator: { boundingBox: () => Promise<Box | null> }) => (await locator.boundingBox())!;
const middle = (box: Box) => box.y + box.height / 2;
const sameRow = async (a: { boundingBox: () => Promise<Box | null> }, b: { boundingBox: () => Promise<Box | null> }) => {
  const [first, second] = [await boxOf(a), await boxOf(b)];
  expect(Math.abs(middle(first) - middle(second))).toBeLessThan(6);
  return [first, second];
};

test("an overridden Menu has one compact row per dish with its controls at the end, in reading order (FLOW-842 AC1, AC3)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Menu");
  await menu.getByRole("button", { name: "Override Menu" }).click();
  const rows = menu.locator(".structured-beo-line");
  await expect(rows).toHaveCount(8);
  // AC1: the name box, Add note and the controls share the row.
  const dish = rows.filter({ has: page.getByLabel("Menu item Synthetic dish 2") });
  const [name, remove] = await sameRow(dish.getByLabel("Menu item Synthetic dish 2"), dish.getByRole("button", { name: "Remove Synthetic dish 2" }));
  expect(remove.x).toBeGreaterThan(name.x + name.width);
  await sameRow(dish.getByLabel("Menu item Synthetic dish 2"), dish.getByRole("button", { name: "Add note to Synthetic dish 2" }));
  // Five dishes take under half the 500 px they took with the controls on a line of their own.
  const heights = await Promise.all([0, 1, 2, 3, 4].map(async (at) => (await boxOf(rows.nth(at))).height));
  expect(heights.reduce((sum, height) => sum + height, 0)).toBeLessThan(250);
  // AC3: Tab goes name, note, Move up, Move down, Remove.
  await dish.getByLabel("Menu item Synthetic dish 2").focus();
  for (const name of ["Add note to Synthetic dish 2", "Move Synthetic dish 2 up", "Move Synthetic dish 2 down", "Remove Synthetic dish 2"]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAccessibleName(name);
  }
  // A note sits under its row.
  await addNote(page, "Synthetic dish 2", "Synthetic: plate on slate");
  const note = dish.getByText("Synthetic: plate on slate");
  expect((await boxOf(note)).y).toBeGreaterThan(middle(await boxOf(dish.getByLabel("Menu item Synthetic dish 2"))));
  await startEditing(page);
  await expectNoCrowding(dish);
  await expectNoCrowding(rows.filter({ has: page.getByLabel("Menu item Synthetic dish 3") }));
});

test("moving and removing an overridden dish works as before and takes its note along (FLOW-842 AC6)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Menu");
  await menu.getByRole("button", { name: "Override Menu" }).click();
  await addNote(page, "Synthetic dish 2", "Synthetic: plate on slate");
  await menu.getByRole("button", { name: "Move Synthetic dish 2 down" }).click();
  const names = () => menu.locator(".structured-beo-line input").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  await expect.poll(names).toEqual(["Synthetic dish 1", "Synthetic dish 3", "Synthetic dish 2", "Synthetic dish 4", "Synthetic dish 5", "Synthetic dish 6", "Synthetic dish 7", "Synthetic dish 8"]);
  await expect(menu.locator(".structured-beo-line").nth(2)).toContainText("Synthetic: plate on slate");
  await menu.getByRole("button", { name: "Remove Synthetic dish 3" }).click();
  await expect.poll(names).toEqual(["Synthetic dish 1", "Synthetic dish 2", "Synthetic dish 4", "Synthetic dish 5", "Synthetic dish 6", "Synthetic dish 7", "Synthetic dish 8"]);
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  const stored = await storedBeo();
  expect(stored.catering.menuItems.map((item) => item.id)).toEqual(["m0", "m1", "m3", "m4", "m5", "m6", "m7"]);
  expect(stored.beo).toMatchObject({ overridden: ["menu"], lineNotes: { "menu:m1": "Synthetic: plate on slate" } });
});

test("overridden Drinks keep a package's controls on its name row and each drink on one row; Staff rows keep their columns (FLOW-842 AC2)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  const drinks = section(page, "Drinks");
  await drinks.getByRole("button", { name: "Override Drinks" }).click();
  const card = drinks.locator(".drink-card").filter({ has: page.getByLabel("Drink package 1 name") });
  for (const control of ["Move Synthetic soft drinks up", "Move Synthetic soft drinks down", "Remove Synthetic soft drinks"])
    await sameRow(card.getByLabel("Drink package 1 name"), card.getByRole("button", { name: control }));
  const list = card.getByRole("list", { name: "Synthetic soft drinks drinks" });
  const lemonade = list.locator(".structured-beo-line").filter({ has: page.getByLabel("Synthetic soft drinks drink 1") });
  await sameRow(lemonade.getByLabel("Synthetic soft drinks drink 1"), lemonade.getByRole("button", { name: "Add note to Synthetic lemonade" }));
  await sameRow(lemonade.getByLabel("Synthetic soft drinks drink 1"), lemonade.getByRole("button", { name: "Remove Synthetic lemonade from Synthetic soft drinks" }));
  // One column: the second drink is under the first.
  const iced = list.locator(".structured-beo-line").nth(1);
  expect((await boxOf(iced)).y).toBeGreaterThanOrEqual((await boxOf(lemonade)).y + (await boxOf(lemonade)).height - 1);
  await expect(drinks.getByRole("button", { name: "Add drink" })).toBeVisible();

  const staff = section(page, "Staff");
  await staff.getByRole("button", { name: "Override Staff" }).click();
  const table = staff.getByRole("table", { name: "Staff" });
  await expect(table.getByRole("columnheader")).toHaveText(["Position", "# of staff", "Hours", ""]);
  const row = table.getByRole("row").filter({ has: page.getByLabel("Position 1") });
  // The note control comes before the row's controls.
  const [noteControl, removeControl] = await sameRow(row.getByRole("button", { name: "Add note to Synthetic server" }), row.getByRole("button", { name: "Remove Synthetic server" }));
  expect(noteControl.x).toBeLessThan(removeControl.x);
  const setup = section(page, "Setup & decor");
  await expect(setup.getByRole("columnheader")).toHaveText(["Item", "Qty", "Details", ""]);

  await startEditing(page);
  await expectNoCrowding(card.locator(".drink-card-head"));
  await expectNoCrowding(lemonade);
  await expectNoCrowding(row);
});

// FLOW-844: the BEO editor in the proposal editor's look: soft cards with a
// kind bar and a state chip, one header block, plain-text lines for the parts
// that follow the proposal.
test("each BEO card has a kind bar and a state chip at its top right, and no coloured outline (FLOW-844 AC1)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  const chips: Record<string, string> = {
    "Event summary": "Field", Menu: "From the proposal", Drinks: "From the proposal", Staff: "From the proposal",
    "Setup & decor": "From the proposal", Timeline: "Field", Photos: "Photos", "Custom sections": "Custom section",
  };
  const looks: Record<string, { sides: string[]; width: string; bar: string }> = {};
  for (const [name, chip] of Object.entries(chips)) {
    const card = section(page, name);
    await expect(card.locator(".doc-card-aside .doc-chip").first()).toHaveText(chip);
    // The chip is at the card's top right, on the title's line.
    const [title, tag] = await sameRow(card.getByRole("heading", { name, exact: true }), card.locator(".doc-card-aside .doc-chip").first());
    expect(tag.x).toBeGreaterThan(title.x + title.width);
    looks[name] = await card.evaluate((element) => {
      const style = getComputedStyle(element);
      return { sides: [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor], width: style.borderLeftWidth, bar: style.boxShadow };
    });
  }
  // One hairline colour on every side of every card; the kind is a 4 px bar.
  expect(new Set(Object.values(looks).flatMap((look) => look.sides)).size).toBe(1);
  for (const [name, look] of Object.entries(looks)) {
    expect(look.width, name).toBe("1px");
    expect(look.bar, name).toMatch(/4px 0px 0px 0px inset/);
  }
  expect(new Set([looks["Event summary"].bar, looks.Menu.bar, looks.Photos.bar, looks["Custom sections"].bar]).size).toBe(4);
  // Overriding a part changes its chip.
  await section(page, "Staff").getByRole("button", { name: "Override Staff" }).click();
  await expect(section(page, "Staff").locator(".doc-card-aside .doc-chip").first()).toHaveText("Overridden");
});

test("the header is one block: title, Built from and status, then the actions and the save state; Approve is the one filled button (FLOW-844 AC2)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const head = page.locator(".structured-editor-head");
  const title = head.getByRole("navigation", { name: "BEO and version" });
  await expect(title).toContainText("BEO");
  await sameRow(title, head.getByText("Built from Proposal v1", { exact: true }));
  await sameRow(title, head.locator(".badge"));
  const preview = head.getByRole("button", { name: "Preview" });
  expect((await boxOf(preview)).y).toBeGreaterThan(middle(await boxOf(title)));
  for (const control of [head.getByLabel("Download Fall gala BEO"), head.getByRole("button", { name: "Request approval" }),
    head.getByRole("button", { name: "Save as new version" }), head.getByRole("button", { name: "Approve" }), head.getByText("No unsaved changes", { exact: true })])
    await sameRow(preview, control);
  // Approve is the one filled button.
  await expect(head.locator(".btn-primary")).toHaveCount(1);
  await expect(head.locator(".btn-primary")).toHaveAccessibleName("Approve");
  // No card around the editor or inside its header.
  await expect(page.getByText("Banquet event order", { exact: true })).toHaveCount(0);
  const boxed = await head.evaluate((element) => {
    const framed = (node: Element) => {
      const style = getComputedStyle(node);
      return ["top", "right", "bottom", "left"].every((side) => style.getPropertyValue(`border-${side}-style`) !== "none" && style.getPropertyValue(`border-${side}-width`) !== "0px");
    };
    const around: string[] = [];
    for (let node = element.parentElement; node && node.id !== "main-content"; node = node.parentElement) if (framed(node)) around.push(node.className);
    const inside = [...element.querySelectorAll("*")]
      .filter((node) => framed(node) && !node.matches("button, a, input, select, summary, .btn, .badge, .pill, .fb-select"))
      .map((node) => node.className);
    return { around, inside };
  });
  expect(boxed).toEqual({ around: [], inside: [] });
});

test("the seed BEO editor is compact at 1280: Menu and Drinks from the proposal are plain-text lines with Override at the top right (FLOW-844 AC5)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  for (const name of ["Menu", "Drinks"]) {
    const part = section(page, name);
    const [heading, override] = await sameRow(part.getByRole("heading", { name, exact: true }), part.getByRole("button", { name: `Override ${name}` }));
    const card = await boxOf(part);
    expect(override.x).toBeGreaterThan(heading.x + heading.width);
    expect(card.x + card.width - (override.x + override.width)).toBeLessThanOrEqual(24);
    // Each line is one line of plain text: no box, no input.
    const lines = part.locator(".structured-beo-line");
    expect(await lines.count()).toBeGreaterThan(1);
    await expect(part.locator(".structured-beo-line.doc-row")).toHaveCount(0);
    await expect(lines.locator("input")).toHaveCount(0);
    for (const line of await lines.all()) {
      expect((await boxOf(line)).height, name).toBeLessThanOrEqual(26);
      expect(await line.evaluate((element) => getComputedStyle(element).borderTopStyle), name).toBe("none");
    }
  }
  // The whole BEO document fits a budget well under the old card-in-card look.
  const height = await page.getByRole("region", { name: "BEO document" }).evaluate((element) => element.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(2_400);
});

test("the header, Event summary and Menu are not crowded at 1280×800 with the editor open (FLOW-844)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  await expect(page.getByRole("status").filter({ hasText: "Proposal changed" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".structured-editor-head"));
  await expectNoCrowding(page.getByRole("status").filter({ hasText: "Proposal changed" }));
  await expectNoCrowding(section(page, "Event summary"));
  await expectNoCrowding(section(page, "Menu"));
});

test("New client beside the BEO's client picker is one line, as tall as the picker (FLOW-844 AC4)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const summary = section(page, "Event summary");
  const button = summary.getByRole("button", { name: "New client", exact: true });
  const picker = summary.getByRole("combobox", { name: "Client" });
  expect(Math.abs((await boxOf(button)).height - (await boxOf(picker)).height)).toBeLessThanOrEqual(1);
  const middles = await button.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0).map((rect) => rect.top + rect.height / 2);
  });
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(6);
});

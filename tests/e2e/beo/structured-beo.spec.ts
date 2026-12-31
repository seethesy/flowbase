import { setTime } from "../time-input";
import { boxOf, type Box } from "../box";
import { eq } from "drizzle-orm";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openSection } from "../section-folds";
import { drawnHeadings, drawnLines } from "./printed-sections";
import * as s from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { buildBeoDocument } from "../../../shared/structured-beo";
import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";

// As the seeded Admin on a BEO built from a structured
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

// A custom item, a drink package, a staff line and a setup line
// on the BEO besides the dishes.
const otherLines: Pick<StructuredDocument, "drinks" | "staffing" | "rentals"> & { customItems: StructuredDocument["catering"]["customItems"] } = {
  customItems: [{ id: "cocoa", name: "Synthetic cocoa bar", priceCents: 0, details: "" }],
  drinks: [{ id: "drinks-synthetic", name: "Synthetic soft drinks", alcoholic: false, lines: ["Synthetic lemonade", "Synthetic iced tea"], lineRefs: ["custom:0", "custom:1"], priceCents: 0, packageId: null, custom: false, pricing: null, barHours: 0 }],
  staffing: [{ id: "s1", position: "Synthetic server", hourlyRateCents: 0, hours: 5, count: 3 }],
  rentals: [{ id: "rental-synthetic", itemId: null, item: "Synthetic linen", details: "Ivory", category: "", unitPriceCents: 0, quantity: 10, source: "manual", generatedQuantity: null, associatedFrom: [] }],
};

// A drink from the recipe book and a dish, each recipe with a BEO note.
const recipes = {
  mule: { id: "f0000000-0000-4000-8000-0000000008a1", name: "Synthetic mule", category: "Drinks", beoNote: "Shake hard, double strain" },
  rib: { id: "f0000000-0000-4000-8000-0000000008a2", name: "Synthetic dish 1", category: "Mains", beoNote: "Synthetic: sear hard" },
};
const muleDrinks: StructuredDocument["drinks"] = [{
  id: "drinks-mule", name: "Synthetic cocktails", alcoholic: false, lines: ["Synthetic mule"], lineRefs: [`menu:${recipes.mule.id}`],
  priceCents: 0, packageId: null, custom: true, pricing: null, barHours: 0,
}];

async function seed({ lines = false, withRecipes = false } = {}) {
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
    await db.insert(s.proposals).values({ id: ids.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    const completedAt = new Date("2026-11-01T12:00:00Z");
    await db.insert(s.proposalVersions).values([
      { id: ids.v1, proposalId: ids.proposal, number: 1, status: "ready", pdf: file, completedAt, document: version("45", 8), templateVersionId: proposalTemplate.id },
      { id: ids.v2, proposalId: ids.proposal, number: 2, status: "ready", pdf: file, completedAt, document: version("55", 9), templateVersionId: proposalTemplate.id },
    ]);
    await db.update(s.proposals).set({ currentVersionId: ids.v2 }).where(eq(s.proposals.id, ids.proposal));
    const built = buildBeoDocument({
      template: beoTemplate,
      version: { proposalId: ids.proposal, versionId: ids.v1, versionNumber: 1, document: version("45", 8) },
      values: { guestCount: "45" }, drinks: withRecipes ? muleDrinks : [], rentals: [], transportation: "", components: "",
      // The drink starts with its recipe's note (the BEO was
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
const saveButton = (page: Page) => page.locator(".structured-editor").getByRole("button", { name: "Save", exact: true });

test("a newer proposal version shows Proposal changed; Review changes lists it and keeps the timeline and custom sections", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  await expect(page.getByText("Built From Proposal v1").first()).toBeVisible();
  const changed = page.getByRole("status").filter({ hasText: "Proposal changed" });
  await expect(changed).toContainText("Guests 45 → 55");
  await expect(changed).toContainText("Menu");
  await expect(changed).toContainText("saved Proposal v2 on");
  await changed.getByRole("button", { name: "Review Changes" }).click();
  const review = page.getByRole("dialog", { name: "Changes in Proposal v2" });
  await expect(review.getByRole("list", { name: "Proposal Changes" })).toContainText("Guests 45 → 55");
  await review.getByRole("button", { name: "Apply Changes" }).click();
  await expect(changed).toBeHidden();

  await expect(section(page, "Food")).toContainText("For 55 guests");
  await expect(section(page, "Food")).toContainText("Synthetic dish 9");
  await expect(page.getByLabel("Title of Custom Section 1")).toHaveValue("Synthetic parking note");

  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await saveButton(page).click();
  // Saved: the BEO is built from v2.
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Built From Proposal v2").first()).toBeVisible();
  const [row] = await browserDb((db) => db.select({ sourceVersionId: s.beos.sourceVersionId }).from(s.beos).where(eq(s.beos.id, ids.beo)));
  expect(row.sourceVersionId).toBe(ids.v2);
});

test("the editor has the toolbar, colour key, Sections rail and canvas; Download offers Word and PDF", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const toolbar = page.locator(".structured-editor-head");
  await expect(toolbar.getByRole("button", { name: "Preview" })).toBeVisible();
  await expect(saveButton(page)).toBeVisible();
  // A BEO has no version, status or approval to set.
  await expect(page.getByRole("navigation", { name: "BEO", exact: true })).toHaveText("BEO › Fall gala");
  await expect(toolbar.locator(".badge")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /approv|new version/i })).toHaveCount(0);
  // The proposal editor's order and words; The event's
  // sections in the BEO template builder's words.
  await expect(page.getByRole("list", { name: "Colour Key" }).getByRole("listitem"))
    .toHaveText(["Locked Text", "Field", "Section From the Event", "Overridden", "Custom Section", "Photos"]);
  const rail = page.getByRole("navigation", { name: "Sections" });
  await expect(rail.getByRole("link")).toHaveText(["Guest Restrictions", "Event Summary", "Food", "Drinks", "Staff", "Setup and Decor List", "Cleanup Checklist", "Schedule", "Run of Show", "Layout", "Pull List", "Photos of the Space", "Custom Sections", "Synthetic parking note", "Additional Notes"]);
  await expect(page.getByRole("region", { name: "BEO Document" }).getByRole("region", { name: "Event Summary" })).toContainText("Field");
  const download = toolbar.getByLabel("Download Fall gala BEO");
  await download.click();
  const formats = toolbar.getByRole("group", { name: "Formats for Fall gala BEO" });
  await expect(formats.getByRole("button", { name: "Word (.docx)" })).toBeVisible();
  await expect(formats.getByRole("button", { name: "PDF" })).toBeVisible();
  await download.click();

  // The Workspace Builder's editor open, the inspector docked.
  await startEditing(page);
  await expectNoCrowding(toolbar);
  await expectNoCrowding(rail);
});

test("overriding Staff tags it Overridden; Use the proposal's takes the proposal's numbers at the next re-sync", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const staff = section(page, "Staff");
  await expect(staff).toContainText("From the Proposal");
  await staff.getByRole("button", { name: "Override Staff" }).click();
  await expect(staff).toContainText("Overridden");
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("listitem").filter({ hasText: "Staff" })).toContainText("Overridden");
  await staff.getByRole("button", { name: "Add Staff Line" }).click();
  await expect(staff.getByLabel("Position 1")).toHaveValue("Staff");
  await staff.getByRole("button", { name: "Use the Proposal's Staff" }).click();
  await expect(staff).toContainText("From the Proposal");
  // The next re-sync brings in the proposal's Staff (none) again.
  await page.getByRole("status").filter({ hasText: "Proposal changed" }).getByRole("button", { name: "Review Changes" }).click();
  await page.getByRole("dialog", { name: "Changes in Proposal v2" }).getByRole("button", { name: "Apply Changes" }).click();
  await expect(staff.getByRole("cell", { name: "Staff", exact: true })).toHaveCount(0);
});

test("a timeline row added in the BEO is on the event's timeline, the BEO's Schedule and the printed BEO", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const timeline = section(page, "Schedule");
  // The event has no timeline yet: the rows the BEO was built with are offered.
  await expect(timeline).toContainText("Dinner service");
  await timeline.getByRole("button", { name: "Add These to the Timeline" }).click();
  await expect(timeline.getByLabel("What Happens in Timeline Row 2")).toHaveValue("Dinner service");
  await expect(timeline.getByLabel("Who or Notes for Timeline Row 2")).toHaveValue("Synthetic captain");

  await timeline.getByRole("button", { name: "Add Timeline Row" }).click();
  await setTime(timeline, "Time for Timeline Row 3", "21:15");
  await timeline.getByLabel("What Happens in Timeline Row 3").fill("Synthetic sparkler send-off");
  await timeline.getByLabel("Who or Notes for Timeline Row 3").fill("Synthetic floor lead");
  await timeline.getByLabel("Who or Notes for Timeline Row 3").blur();
  await expect.poll(async () => (await browserDb((db) => db.select({ activity: s.eventTimelineEntries.activity, notes: s.eventTimelineEntries.notes })
    .from(s.eventTimelineEntries).where(eq(s.eventTimelineEntries.eventId, fallGala().id)))).map((one) => `${one.activity}/${one.notes}`).sort())
    .toEqual(["Dinner service/Synthetic captain", "Doors open/", "Synthetic sparkler send-off/Synthetic floor lead"]);

  // The timeline is the event's: it is saved with nothing left to save here,
  // and the printed BEO has the row.
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible();
  await expect(saveButton(page)).toBeDisabled();
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("Synthetic sparkler send-off").first()).toBeVisible();
});
// Staff has nothing in it, so the BEO is without it until it has a line.
test("a staff line added to an empty Staff prints it in its place", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  const beo = `/#/events/${fallGala().id}/beo/${ids.beo}`;
  const documentCard = page.locator('[data-block-id="document"]');
  await page.goto(beo);
  expect(await drawnHeadings(documentCard)).toEqual(["EVENT SUMMARY", "FOOD", "SCHEDULE", "DRINKS"]);

  await page.goto(beoPage());
  const staff = section(page, "Staff");
  const mark = staff.getByText("Not Printing", { exact: true });
  await expect(mark).toBeVisible();
  await staff.getByRole("button", { name: "Override Staff" }).click();
  await expect(mark).toBeVisible();
  await staff.getByRole("button", { name: "Add Staff Line" }).click();
  await staff.getByLabel("Position 1").fill("Synthetic server");
  await expect(mark).toHaveCount(0);
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });

  await page.goto(beo);
  await expect.poll(() => drawnHeadings(documentCard)).toEqual(["EVENT SUMMARY", "FOOD", "SCHEDULE", "DRINKS", "STAFF"]);
  expect((await drawnLines(documentCard)).join(" ")).toContain("Synthetic server");
});

test("a second person opening the editor sees it read-only with Take over", async ({ page }) => {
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
  await expect(saveButton(page)).toBeDisabled();

  await page.getByRole("button", { name: "Take Over" }).click();
  await page.getByRole("dialog", { name: "Take over editing?" }).getByRole("button", { name: "Take Over" }).click();
  await expect(page.getByText(/is editing this BEO/)).toHaveCount(0);
  await expect(page.getByLabel("Components")).toBeEnabled();
});

// An optional note under every line, the BEO's own; each menu
// group's kitchen note under its dishes.
const storedBeo = async () => (await browserDb((db) => db.select({ document: s.beos.document }).from(s.beos).where(eq(s.beos.id, ids.beo))))[0].document!;
async function addNote(page: Page, line: string, note: string) {
  await page.getByRole("button", { name: `Add Note to ${line}`, exact: true }).click();
  const box = page.getByRole("textbox", { name: `Note for ${line}`, exact: true });
  await expect(box).toBeFocused();
  await box.fill(note);
  await box.blur();
  await expect(box).toBeHidden();
}

test("a note on a dish of a Menu that follows the proposal shows in italics under it after saving and reopening, and leaves Menu from the proposal", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Food");
  await expect(menu).toContainText("From the Proposal");
  await menu.getByRole("button", { name: "Add Note to Synthetic dish 2", exact: true }).click();
  // The box opens directly under the dish.
  const box = menu.getByRole("textbox", { name: "Note for Synthetic dish 2" });
  const dish = menu.locator(".structured-beo-line").filter({ hasText: "Synthetic dish 2" });
  await expect(dish.getByRole("textbox", { name: "Note for Synthetic dish 2" })).toBeVisible();
  await box.fill("Synthetic plating: on slate\nmicrogreens last");
  await box.blur();
  const note = dish.getByText("Synthetic plating: on slate");
  await expect(note).toHaveCSS("font-style", "italic");
  // A note doesn't override Menu.
  await expect(menu).toContainText("From the Proposal");
  await expect(menu.getByRole("button", { name: "Override Food" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("listitem").filter({ hasText: "Food" })).not.toContainText("Overridden");

  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo).toMatchObject({ overridden: [], lineNotes: { "menu:m1": "Synthetic plating: on slate\nmicrogreens last" } });
  await page.reload();
  const reopened = section(page, "Food").locator(".structured-beo-line").filter({ hasText: "Synthetic dish 2" }).getByText("Synthetic plating: on slate");
  await expect(reopened).toBeVisible();
  await expect(reopened).toHaveCSS("font-style", "italic");
  // Pressing the note edits it; clearing it brings Add note back. The note is
  // a button once the editor holds the BEO (plain text until then).
  await section(page, "Food").getByRole("button", { name: /^Edit Note for Synthetic dish 2/ }).click();
  await section(page, "Food").getByRole("textbox", { name: "Note for Synthetic dish 2" }).fill("");
  await section(page, "Food").getByRole("textbox", { name: "Note for Synthetic dish 2" }).blur();
  await expect(section(page, "Food").getByRole("button", { name: "Add Note to Synthetic dish 2", exact: true })).toBeVisible();
});

test("a custom item, a drink in a package, a staff line and a setup line each take a note", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  await addNote(page, "Synthetic cocoa bar", "Synthetic: refill at 9pm");
  await addNote(page, "Synthetic lemonade", "Synthetic: no ice");
  await addNote(page, "Synthetic server", "Synthetic: black aprons");
  await addNote(page, "Synthetic linen", "Synthetic: press the night before");
  await expect(section(page, "Drinks").getByRole("list", { name: "Synthetic soft drinks Drinks" })).toContainText("Synthetic: no ice");
  await expect(section(page, "Staff")).toContainText("Synthetic: black aprons");
  await expect(section(page, "Setup and Decor List")).toContainText("Synthetic: press the night before");
  // A setup line keeps its Details beside the note.
  await expect(section(page, "Setup and Decor List")).toContainText("Ivory");
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo?.lineNotes).toEqual({
    "custom:cocoa": "Synthetic: refill at 9pm",
    "drink:drinks-synthetic:custom:0": "Synthetic: no ice",
    "staff:s1": "Synthetic: black aprons",
    "setup:rental-synthetic": "Synthetic: press the night before",
  });
});

test("each menu group's kitchen note is under its dishes, and there is no Kitchen notes section", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  await expect(page.getByRole("region", { name: "Kitchen Notes", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Kitchen notes" })).toHaveCount(0);
  const menu = section(page, "Food");
  const appetizers = menu.locator(".structured-beo-group").filter({ has: page.getByRole("heading", { name: "Appetizers" }) });
  const kitchenNote = appetizers.getByRole("textbox", { name: "Kitchen Note for Appetizers" });
  await expect(appetizers.getByText("Kitchen Note for Appetizers")).toBeVisible();
  // Under the group's last dish, above the next group.
  const below = async (upper: { boundingBox: () => Promise<{ y: number } | null> }, lower: { boundingBox: () => Promise<{ y: number } | null> }) =>
    expect((await upper.boundingBox())!.y).toBeLessThan((await lower.boundingBox())!.y);
  await below(appetizers.getByText("Synthetic dish 4"), kitchenNote);
  await below(kitchenNote, menu.getByRole("heading", { name: "Entrées" }));
  await kitchenNote.fill("Synthetic: pass on trays");
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo?.kitchenNotes).toMatchObject({ Appetizers: "Synthetic: pass on trays" });
});

test("a line with a note and a line without are not crowded at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  await addNote(page, "Synthetic dish 1", "Synthetic: plate on slate");
  await addNote(page, "Synthetic server", "Synthetic: black aprons");
  await startEditing(page);
  const menu = section(page, "Food");
  const withNote = menu.locator(".structured-beo-line").filter({ hasText: "Synthetic dish 1" });
  const without = menu.locator(".structured-beo-line").filter({ hasText: "Synthetic dish 2" });
  await expect(withNote.getByText("Synthetic: plate on slate")).toBeVisible();
  await expect(without.getByRole("button", { name: "Add Note to Synthetic dish 2" })).toBeVisible();
  await expectNoCrowding(withNote);
  await expectNoCrowding(without);
  await expectNoCrowding(section(page, "Staff"));
  await expectNoCrowding(section(page, "Drinks"));
});

// A line starts with its recipe's BEO note and prints it beside it, or under it
// when they don't fit on one line.
const previewText = (page: Page, text: string) => page.locator("svg.document-preview-page text").filter({ hasText: new RegExp(`^${text}$`) });
const at = async (locator: ReturnType<typeof previewText>, axis: "x" | "y") => Number(await locator.first().getAttribute(axis));
const yOf = (locator: ReturnType<typeof previewText>) => at(locator, "y");

test("a new BEO's recipe drink has the recipe's note; the preview prints it beside the drink and nothing under a dish with none", async ({ page }) => {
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
  // On the drink's own line, after it.
  const drink = previewText(page, "Synthetic mule");
  expect(await yOf(note)).toBe(await yOf(drink));
  expect(await at(note, "x")).toBeGreaterThan(await at(drink, "x"));
  // Dishes with no note: no empty line between them.
  const [first, second, third] = await Promise.all(["Synthetic dish 2", "Synthetic dish 3", "Synthetic dish 4"].map((name) => yOf(previewText(page, name))));
  expect(Math.abs((second - first) - (third - second))).toBeLessThan(0.5);
});

test("a dish with no note whose recipe has one offers Use recipe note, which copies it in", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ withRecipes: true });
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Food");
  await menu.getByRole("button", { name: "Add Note to Synthetic dish 1", exact: true }).click();
  await menu.getByRole("button", { name: "Use Recipe Note" }).click();
  const box = menu.getByRole("textbox", { name: "Note for Synthetic dish 1" });
  await expect(box).toHaveValue("Synthetic: sear hard");
  await box.blur();
  // A dish whose recipe has no note offers nothing to copy.
  await menu.getByRole("button", { name: "Add Note to Synthetic dish 2", exact: true }).click();
  await expect(menu.getByRole("button", { name: "Use Recipe Note" })).toHaveCount(0);
  await menu.getByRole("textbox", { name: "Note for Synthetic dish 2" }).press("Escape");
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await storedBeo()).beo?.lineNotes).toMatchObject({ "menu:m0": "Synthetic: sear hard" });
  // The recipe's own note is unchanged.
  const [row] = await browserDb((db) => db.select({ beoNote: s.recipes.beoNote }).from(s.recipes).where(eq(s.recipes.id, recipes.rib.id)));
  expect(row.beoNote).toBe("Synthetic: sear hard");
});

// An overridden section's rows are compact: the name, the note
// control and the row's controls on one row, the note under it.
const middle = (box: Box) => box.y + box.height / 2;
// The page grid lifts cards a frame at a time as their contents load, so
// both boxes are measured again until the page has settled.
const sameRow = async (a: Locator, b: Locator) => {
  let boxes: Box[] = [];
  await expect.poll(async () => {
    boxes = [await boxOf(a), await boxOf(b)];
    return Math.abs(middle(boxes[0]) - middle(boxes[1]));
  }).toBeLessThan(6);
  return boxes;
};

test("an overridden Menu has one compact row per dish with its controls at the end, in reading order", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Food");
  await menu.getByRole("button", { name: "Override Food" }).click();
  const rows = menu.locator(".structured-beo-line");
  await expect(rows).toHaveCount(8);
  // The name box, Add note and the controls share the row.
  const dish = rows.filter({ has: page.getByLabel("Menu Item Synthetic dish 2") });
  const [name, remove] = await sameRow(dish.getByLabel("Menu Item Synthetic dish 2"), dish.getByRole("button", { name: "Remove Synthetic dish 2" }));
  expect(remove.x).toBeGreaterThan(name.x + name.width);
  await sameRow(dish.getByLabel("Menu Item Synthetic dish 2"), dish.getByRole("button", { name: "Add Note to Synthetic dish 2" }));
  // A dish with its servings, and where they are from, takes two lines of text and no more.
  const heights = await Promise.all([0, 1, 2, 3, 4].map(async (at) => (await boxOf(rows.nth(at))).height));
  expect(heights.reduce((sum, height) => sum + height, 0)).toBeLessThan(340);
  // Tab goes name, note, servings, Move up, Move down, Remove.
  await dish.getByLabel("Menu Item Synthetic dish 2").focus();
  for (const name of ["Add Note to Synthetic dish 2", "Servings of Synthetic dish 2", "Move Synthetic dish 2 Up", "Move Synthetic dish 2 Down", "Remove Synthetic dish 2"]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAccessibleName(name);
  }
  // A note sits under its row.
  await addNote(page, "Synthetic dish 2", "Synthetic: plate on slate");
  const note = dish.getByText("Synthetic: plate on slate");
  expect((await boxOf(note)).y).toBeGreaterThan(middle(await boxOf(dish.getByLabel("Menu Item Synthetic dish 2"))));
  await startEditing(page);
  await expectNoCrowding(dish);
  await expectNoCrowding(rows.filter({ has: page.getByLabel("Menu Item Synthetic dish 3") }));
});

test("moving and removing an overridden dish works as before and takes its note along", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const menu = section(page, "Food");
  await menu.getByRole("button", { name: "Override Food" }).click();
  await addNote(page, "Synthetic dish 2", "Synthetic: plate on slate");
  await menu.getByRole("button", { name: "Move Synthetic dish 2 Down" }).click();
  const names = () => menu.locator(".structured-beo-line-main input").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  await expect.poll(names).toEqual(["Synthetic dish 1", "Synthetic dish 3", "Synthetic dish 2", "Synthetic dish 4", "Synthetic dish 5", "Synthetic dish 6", "Synthetic dish 7", "Synthetic dish 8"]);
  await expect(menu.locator(".structured-beo-line").nth(2)).toContainText("Synthetic: plate on slate");
  await menu.getByRole("button", { name: "Remove Synthetic dish 3" }).click();
  await expect.poll(names).toEqual(["Synthetic dish 1", "Synthetic dish 2", "Synthetic dish 4", "Synthetic dish 5", "Synthetic dish 6", "Synthetic dish 7", "Synthetic dish 8"]);
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  const stored = await storedBeo();
  expect(stored.catering.menuItems.map((item) => item.id)).toEqual(["m0", "m1", "m3", "m4", "m5", "m6", "m7"]);
  expect(stored.beo).toMatchObject({ overridden: ["menu"], lineNotes: { "menu:m1": "Synthetic: plate on slate" } });
});

test("overridden Drinks keep a package's controls on its name row and each drink on one row; Staff rows keep their columns", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  const drinks = section(page, "Drinks");
  await drinks.getByRole("button", { name: "Override Drinks" }).click();
  const card = drinks.locator(".drink-card").filter({ has: page.getByLabel("Drink Package 1 Name") });
  for (const control of ["Move Synthetic soft drinks Up", "Move Synthetic soft drinks Down", "Remove Synthetic soft drinks"])
    await sameRow(card.getByLabel("Drink Package 1 Name"), card.getByRole("button", { name: control }));
  const list = card.getByRole("list", { name: "Synthetic soft drinks Drinks" });
  const lemonade = list.locator(".structured-beo-line").filter({ has: page.getByLabel("Synthetic soft drinks Drink 1") });
  await sameRow(lemonade.getByLabel("Synthetic soft drinks Drink 1"), lemonade.getByRole("button", { name: "Add Note to Synthetic lemonade" }));
  await sameRow(lemonade.getByLabel("Synthetic soft drinks Drink 1"), lemonade.getByRole("button", { name: "Remove Synthetic lemonade From Synthetic soft drinks" }));
  // One column: the second drink is under the first.
  const iced = list.locator(".structured-beo-line").nth(1);
  expect((await boxOf(iced)).y).toBeGreaterThanOrEqual((await boxOf(lemonade)).y + (await boxOf(lemonade)).height - 1);
  await expect(drinks.getByRole("button", { name: "Add Drink" })).toBeVisible();

  const staff = section(page, "Staff");
  await staff.getByRole("button", { name: "Override Staff" }).click();
  const table = staff.getByRole("table", { name: "Staff" });
  await expect(table.getByRole("columnheader")).toHaveText(["Position", "# of staff", "Hours", ""]);
  const row = table.getByRole("row").filter({ has: page.getByLabel("Position 1") });
  // The note control comes before the row's controls.
  const [noteControl, removeControl] = await sameRow(row.getByRole("button", { name: "Add Note to Synthetic server" }), row.getByRole("button", { name: "Remove Synthetic server" }));
  expect(noteControl.x).toBeLessThan(removeControl.x);
  const setup = section(page, "Setup and Decor List");
  await expect(setup.getByRole("columnheader")).toHaveText(["Item", "Qty", "Details", ""]);

  await startEditing(page);
  await expectNoCrowding(card.locator(".drink-card-head"));
  await expectNoCrowding(lemonade);
  await expectNoCrowding(row);
});

// The BEO editor in the proposal editor's look: soft cards with a
// kind bar and a state chip, one header block, plain-text lines for the parts
// that follow the proposal.
test("each BEO card has a kind bar and a state chip at its top right, and no coloured outline", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  const chips: Record<string, string> = {
    "Event Summary": "Field", Food: "From the Proposal", Drinks: "From the Proposal", Staff: "From the Proposal",
    "Setup and Decor List": "From the Proposal", Schedule: "Field", "Photos of the Space": "Photos", "Custom Sections": "Custom Section",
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
  expect(new Set([looks["Event Summary"].bar, looks.Food.bar, looks["Photos of the Space"].bar, looks["Custom Sections"].bar]).size).toBe(4);
  // Overriding a part changes its chip.
  await section(page, "Staff").getByRole("button", { name: "Override Staff" }).click();
  await expect(section(page, "Staff").locator(".doc-card-aside .doc-chip").first()).toHaveText("Overridden");
});

test("the header is one block: title and Built from, then the actions and the save state; Save is the one filled button", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const head = page.locator(".structured-editor-head");
  const title = head.getByRole("navigation", { name: "BEO", exact: true });
  await expect(title).toContainText("BEO");
  await sameRow(title, head.getByText("Built From Proposal v1", { exact: true }));
  const preview = head.getByRole("button", { name: "Preview" });
  expect((await boxOf(preview)).y).toBeGreaterThan(middle(await boxOf(title)));
  for (const control of [head.getByLabel("Download Fall gala BEO"), saveButton(page), head.getByText("No unsaved changes", { exact: true })])
    await sameRow(preview, control);
  await expect(head.locator(".btn-primary")).toHaveCount(1);
  await expect(head.locator(".btn-primary")).toHaveAccessibleName("Save");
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
      .filter((node) => framed(node) && !node.matches("button, a, input, select, summary, .btn, .badge, .pill, .fb-select, .segmented-control"))
      .map((node) => node.className);
    return { around, inside };
  });
  expect(boxed).toEqual({ around: [], inside: [] });
});

test("the seed BEO editor is compact at 1280: Menu and Drinks from the proposal are plain-text lines with Override at the top right", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  for (const name of ["Food", "Drinks"]) {
    const part = section(page, name);
    const [heading, override] = await sameRow(part.getByRole("heading", { name, exact: true }), part.getByRole("button", { name: `Override ${name}` }));
    const card = await boxOf(part);
    expect(override.x).toBeGreaterThan(heading.x + heading.width);
    expect(card.x + card.width - (override.x + override.width)).toBeLessThanOrEqual(24);
    // Each line is one line of plain text, with a box for its servings alone.
    const lines = part.locator(".structured-beo-line");
    expect(await lines.count()).toBeGreaterThan(1);
    await expect(part.locator(".structured-beo-line.doc-row")).toHaveCount(0);
    await expect(lines.locator(".structured-beo-line-main input")).toHaveCount(0);
    for (const line of await lines.all()) {
      expect((await boxOf(line.locator(".structured-beo-line-main"))).height, name).toBeLessThanOrEqual(30);
      // No border drawn (the reset gives every element a zero-width solid one).
      expect(await line.evaluate((element) => getComputedStyle(element).borderTopWidth), name).toBe("0px");
    }
  }
  // The whole BEO document fits a budget well under the old card-in-card look.
  const height = await page.getByRole("region", { name: "BEO Document" }).evaluate((element) => element.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(3_000);
});

test("the header, Event summary and Menu are not crowded at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  await expect(page.getByRole("status").filter({ hasText: "Proposal changed" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".structured-editor-head"));
  await expectNoCrowding(page.getByRole("status").filter({ hasText: "Proposal changed" }));
  await expectNoCrowding(section(page, "Event Summary"));
  await expectNoCrowding(section(page, "Food"));
});

test("New client beside the BEO's client picker is one line, as tall as the picker", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const summary = section(page, "Event Summary");
  const button = summary.getByRole("button", { name: "New Client", exact: true });
  const picker = summary.getByRole("combobox", { name: "Client" });
  expect(Math.abs((await boxOf(button)).height - (await boxOf(picker)).height)).toBeLessThanOrEqual(1);
  const middles = await button.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0).map((rect) => rect.top + rect.height / 2);
  });
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(6);
});

// The BEO editor on a phone (390×844), in the proposal editor's
// phone layout: a header, a sticky row of section chips, the sections folded to
// their names but the open one (openPhone opens Food), each line a row whose
// "⋯", note or "+ Add note" opens its sheet, and a bottom bar.
const phoneBar = (page: Page) => page.getByRole("region", { name: "Bottom Bar" });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// The visible controls in the editor (and its bar) under 44 px tall.
const shortControls = (page: Page) => page.locator(".structured-editor").evaluate((root) =>
  [...root.querySelectorAll("button, a[href], input, select, textarea, summary, [role='button'], [role='combobox']")]
    .filter((control) => !(control instanceof HTMLInputElement && ["checkbox", "radio", "file", "hidden"].includes(control.type)))
    .filter((control) => {
      const box = control.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(control).visibility !== "hidden" && box.height < 43.5;
    })
    .map((control) => `${control.tagName.toLowerCase()} ${control.getAttribute("aria-label") ?? control.textContent?.trim().slice(0, 40)}`));
async function openPhone(page: Page, options: Parameters<typeof seed>[0] = {}) {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(options);
  await storage(page);
  await page.goto(beoPage());
  await openSection(page, "Food");
  await expect(section(page, "Food").getByRole("list", { name: "Appetizers Dishes" }).getByRole("listitem")).toHaveCount(4);
}
const noteBox = "Note for the Kitchen and Bar (Optional)";

test("on a phone the BEO editor is one column under section chips; whichever section is open, nothing scrolls sideways and every control is a finger tall", async ({ page }) => {
  await openPhone(page, { lines: true });
  await expect(page.getByText("BEO · Editing")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Fall gala" })).toBeVisible();
  await expect(page.getByText("Built From Proposal v1").first()).toBeVisible();
  // The editor's own header in place of the page's header and toolbar; no colour key or Sections rail.
  await expect(page.locator(".page-heading, .structured-editor-head, .structured-key, .structured-editor-rail")).toHaveCount(0);
  const chips = page.getByRole("navigation", { name: "Sections" });
  await expect(chips.getByRole("button")).toHaveText(["Restrictions", "Summary", "Food", "Drinks", "Staff", "Setup", "Cleanup", "Schedule", "Run of Show", "Layout", "Pull List", "Photos", "Synthetic parking note", "Notes"]);
  // Proposal changed: one card, Review changes a full-width button in it.
  const changed = page.getByRole("status").filter({ hasText: "Proposal changed" });
  const [card, review] = [(await changed.boundingBox())!, (await changed.getByRole("button", { name: "Review Changes" }).boundingBox())!];
  expect(review.width).toBeGreaterThan(card.width - 40);
  // Menu: dishes under their course, each with "+ Add note" and "⋯"; the
  // course's kitchen note after its dishes; Override at the top right.
  const menu = section(page, "Food");
  await expect(menu.getByRole("button", { name: "Add Note to Synthetic dish 1", exact: true })).toBeVisible();
  await expect(menu.getByRole("button", { name: "More for Synthetic dish 1" })).toBeVisible();
  await expect(menu.getByText("Kitchen Note for Appetizers")).toBeVisible();
  await expect(menu.getByRole("button", { name: "Override Food" })).toBeVisible();
  await expect(menu.getByRole("list", { name: "Custom Items" })).toContainText("Synthetic cocoa bar");
  await expectNoCrowding(menu);
  // Drinks under their package; Staff with "count · hours" on the right.
  await openSection(page, "Drinks");
  await expect(section(page, "Drinks").getByRole("list", { name: "Synthetic soft drinks Drinks" }).getByRole("listitem")).toHaveText(["Synthetic lemonade", "Synthetic iced tea"].map((name) => new RegExp(name)));
  await expectNoCrowding(section(page, "Drinks"));
  await openSection(page, "Staff");
  await expect(section(page, "Staff").getByRole("listitem")).toContainText("3 · 5 h");
  await expect(phoneBar(page)).toContainText("No unsaved changes");
  await expect(phoneBar(page).getByRole("button")).toHaveText(["Preview", "Save"]);

  // No sideways scroll, and every control at least 44 px, with each section
  // open. This BEO has none of the event's own records to show, so no cleanup,
  // run of show, layout or pull list.
  for (const name of ["Event Summary", "Food", "Drinks", "Staff", "Setup and Decor List", "Schedule", "Photos of the Space", "Custom Sections"]) {
    await openSection(page, name);
    expect(await sideways(page), name).toBe(0);
    expect(await shortControls(page), name).toEqual([]);
  }
  // Scrolled to the end, the bar sits under the last section.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const bar = (await phoneBar(page).boundingBox())!;
  await expect.poll(async () => {
    const last = await boxOf(page.locator(".structured-beo-page > :last-child"));
    return last.y + last.height - bar.y;
  }).toBeLessThanOrEqual(0);
  expect(await sideways(page)).toBe(0);
  await expectNoCrowding(phoneBar(page));
});

test("on a phone a drink's note typed in its sheet shows in italics after Done and prints in the preview after Save", async ({ page }) => {
  await openPhone(page, { lines: true });
  const drinks = section(page, "Drinks");
  await openSection(page, "Drinks");
  await drinks.getByRole("button", { name: "More for Synthetic lemonade" }).click();
  const sheet = page.getByRole("dialog", { name: "Synthetic lemonade" });
  await expect(sheet).toContainText("Synthetic soft drinks · from the proposal");
  await expect(sheet).toContainText("Prints under this line on the BEO and the kitchen sheet.");
  await sheet.getByLabel(noteBox).fill("Synthetic: no ice");
  await expectNoCrowding(sheet);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
  await expect(drinks.getByText("Synthetic: no ice")).toHaveCSS("font-style", "italic");
  await expect(phoneBar(page)).toContainText("Unsaved changes");

  await phoneBar(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(phoneBar(page)).toContainText("No unsaved changes", { timeout: 30_000 });
  expect((await storedBeo()).beo?.lineNotes).toEqual({ "drink:drinks-synthetic:custom:0": "Synthetic: no ice" });
  // The preview takes the whole screen; the note prints beside its drink.
  await phoneBar(page).getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("button", { name: "Back to Editor" })).toBeVisible();
  const note = previewText(page, "Synthetic: no ice");
  await expect(note.first()).toBeVisible();
  expect(await yOf(note)).toBe(await yOf(previewText(page, "Synthetic lemonade")));
  expect(await sideways(page)).toBe(0);
});

test("on a phone + Add note opens the line's sheet with its note box focused, labelled for who reads it", async ({ page }) => {
  await openPhone(page, { lines: true });
  await openSection(page, "Staff");
  await section(page, "Staff").getByRole("button", { name: "Add Note to Synthetic server", exact: true }).click();
  const staff = page.getByRole("dialog", { name: "Synthetic server" });
  await expect(staff.getByLabel("Note for the Team (Optional)")).toBeFocused();
  await expect(staff).toContainText("Staff · from the proposal");
  await staff.getByLabel("Note for the Team (Optional)").fill("Synthetic: black aprons");
  await staff.getByRole("button", { name: "Done" }).click();
  await expect(section(page, "Staff").getByText("Synthetic: black aprons")).toHaveCSS("font-style", "italic");
  // Pressing the note opens the sheet again, the box focused.
  await section(page, "Staff").getByRole("button", { name: /^Edit Note for Synthetic server/ }).click();
  await expect(staff.getByLabel("Note for the Team (Optional)")).toBeFocused();
  await staff.getByRole("button", { name: "Done" }).click();
  await openSection(page, "Setup and Decor List");
  await section(page, "Setup and Decor List").getByRole("button", { name: "Add Note to Synthetic linen", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Synthetic linen" }).getByLabel("Note (Optional)")).toBeFocused();
  await page.getByRole("dialog", { name: "Synthetic linen" }).getByRole("button", { name: "Done" }).click();
  await openSection(page, "Food");
  await section(page, "Food").getByRole("button", { name: "Add Note to Synthetic cocoa bar", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Synthetic cocoa bar" }).getByLabel(noteBox)).toBeFocused();
});

test("on a phone a note that started from the recipe's says so in its sheet", async ({ page }) => {
  await openPhone(page, { withRecipes: true });
  await openSection(page, "Drinks");
  await section(page, "Drinks").getByRole("button", { name: /^Edit Note for Synthetic mule/ }).click();
  const sheet = page.getByRole("dialog", { name: "Synthetic mule" });
  await expect(sheet.getByLabel(noteBox)).toHaveValue("Shake hard, double strain");
  await expect(sheet).toContainText("Started from the recipe's note. Prints under this line on the BEO and the kitchen sheet.");
  await sheet.getByRole("button", { name: "Done" }).click();
  // A dish with no note whose recipe has one offers Use recipe note.
  await openSection(page, "Food");
  await section(page, "Food").getByRole("button", { name: "Add Note to Synthetic dish 1", exact: true }).click();
  const dish = page.getByRole("dialog", { name: "Synthetic dish 1" });
  await dish.getByRole("button", { name: "Use Recipe Note" }).click();
  await expect(dish.getByLabel(noteBox)).toHaveValue("Synthetic: sear hard");
});

test("on a phone a dish's sheet has its note, its servings and Done; overridden it also has its name, Move up, Move down and Remove from this BEO", async ({ page }) => {
  await openPhone(page);
  const menu = section(page, "Food");
  await menu.getByRole("button", { name: "More for Synthetic dish 2" }).click();
  const sheet = page.getByRole("dialog", { name: "Synthetic dish 2" });
  await expect(sheet.getByLabel(noteBox)).toBeVisible();
  await expect(sheet.getByLabel("Servings of Synthetic dish 2")).toBeVisible();
  await expect(sheet.getByRole("textbox")).toHaveCount(2);
  await expect(sheet.getByRole("button")).toHaveText(["Done"]);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();

  // After Override the chip reads Overridden and the button Use the proposal's.
  await menu.getByRole("button", { name: "Override Food" }).click();
  await expect(menu.locator(".doc-card-aside")).toContainText("Overridden");
  await expect(menu.getByRole("button", { name: "Use the Proposal's Food" })).toBeVisible();
  await menu.getByRole("button", { name: "More for Synthetic dish 2" }).click();
  await expect(sheet).toContainText("Appetizers · overridden");
  await expect(sheet.getByLabel("Name")).toHaveValue("Synthetic dish 2");
  await expect(sheet.getByRole("button")).toHaveText(["Move Up", "Move Down", "Remove From This BEO", "Done"]);
  await expectNoCrowding(sheet);
  await sheet.getByRole("button", { name: "Move Up" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  const appetizers = menu.getByRole("list", { name: "Appetizers Dishes" }).getByRole("listitem");
  await expect(appetizers.first()).toContainText("Synthetic dish 2");
  await menu.getByRole("button", { name: "More for Synthetic dish 2" }).click();
  await sheet.getByRole("button", { name: "Remove From This BEO" }).click();
  await expect(sheet).toBeHidden();
  await expect(appetizers).toHaveCount(3);
  await expect(menu.getByRole("button", { name: "More for Synthetic dish 2" })).toHaveCount(0);
  await expectNoCrowding(menu);
});

test("at 1280×800 the BEO editor keeps its desktop layout, with no phone chips or bar, also with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed({ lines: true });
  await storage(page);
  await page.goto(beoPage());
  const toolbar = page.locator(".structured-editor-head");
  await expect(saveButton(page)).toBeVisible();
  await expect(page.getByRole("list", { name: "Colour Key" })).toBeVisible();
  await expect(page.locator(".page-heading").getByRole("heading", { name: "Fall gala" })).toBeVisible();
  await expect(page.locator(".doc-phone-chips, .doc-phone-bar, .doc-phone-head, .doc-phone-row")).toHaveCount(0);
  await expect(section(page, "Food").locator(".structured-beo-line").filter({ hasText: "Synthetic dish 1" }).getByRole("button", { name: "Add Note to Synthetic dish 1" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(toolbar);
  await expectNoCrowding(section(page, "Food"));
  await expectNoCrowding(section(page, "Drinks"));
});

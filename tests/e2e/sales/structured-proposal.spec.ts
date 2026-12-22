import { foodPackages } from "../../../worker/db/schema";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { mockAttachmentsApi } from "../mock-api";
import { documentTemplateVersions, drinkPackages, eventDrinks, events, proposalEditLocks, proposals, proposalVersions, recipes } from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { structuredDocumentSchema } from "../../../shared/structured-document";

// As the seeded Admin: New from template opens the structured editor
// with the event's details, a custom section is added, the client preview
// renders, and Save as new version uploads the Word and PDF files with the
// document. E2E has no file storage: the signed links are answered here.

const gala = { proposal: "f0000000-0000-4000-8000-000000000517" };

async function seedProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
  });
}

async function storage(page: Page) {
  const uploads: Buffer[] = [];
  await page.route(/\.storage\.supabase\.co\//, async (route) => {
    if (route.request().method() === "PUT") {
      uploads.push(route.request().postDataBuffer() ?? Buffer.alloc(0));
      return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    return route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  return uploads;
}

test("New from template fills the event's details and saves a structured version", async ({ page }) => {
  await seedProposal();
  const uploads = await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  await expect(page.getByRole("navigation", { name: "Proposal and version" })).toContainText("New from template");
  await expect(page.getByRole("spinbutton", { name: "# of Guests" })).toHaveValue("120");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("2026-11-14");

  // The guest count saves to the event and the locked Contract shows it.
  const guests = page.getByRole("spinbutton", { name: "# of Guests" });
  await guests.fill("50");
  await guests.blur();
  await expect(page.getByRole("region", { name: "Contract" })).toContainText("for 50 guests");
  await expect.poll(async () => (await browserDb((db) => db.select({ n: events.guestCount }).from(events).where(eq(events.id, fallGala().id))))[0].n).toBe(50);

  await page.getByRole("button", { name: "Add custom section" }).click();
  await page.getByRole("textbox", { name: "Title of custom section 1" }).fill("String trio");
  await expect(page.getByRole("status").filter({ hasText: "Draft · unsaved changes" })).toBeVisible();

  await page.getByRole("button", { name: "Client preview" }).click();
  await expect(page.locator("svg.document-preview-page").first()).toBeVisible();
  await page.getByRole("button", { name: "Back to editor" }).click();

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  expect(uploads).toHaveLength(2);
  const kinds = uploads.map((file) => file.subarray(0, 4).toString("latin1")).sort();
  expect(kinds).toEqual(["%PDF", "PK\u0003\u0004"]);
  const rows = await browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, gala.proposal)));
  expect(rows).toHaveLength(1);
  expect(rows[0].templateVersionId).not.toBeNull();
  expect((rows[0].document as { customSections: { title: string }[] }).customSections.map((one) => one.title)).toEqual(["String trio"]);
});

const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" }).locator(".structured-rail-custom > li");
const railOrder = async (page: Page) => (await rail(page).allTextContents()).map((text) => text.trim());

test("custom sections are dragged and moved with Alt+Up in the Sections rail, and keep that order", async ({ page }) => {
  await seedProposal();
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  for (const [index, title] of ["Welcome", "String trio", "Late snack"].entries()) {
    await page.getByRole("button", { name: "Add custom section" }).click();
    await page.getByRole("textbox", { name: `Title of custom section ${index + 1}` }).fill(title);
  }
  await expect.poll(() => railOrder(page)).toEqual(["Welcome", "String trio", "Late snack"]);

  // Drag the last section onto the first.
  await rail(page).filter({ hasText: "Late snack" }).dragTo(rail(page).filter({ hasText: "Welcome" }));
  await expect.poll(() => railOrder(page)).toEqual(["Late snack", "Welcome", "String trio"]);

  // Alt+Up moves the focused section and keeps focus on it.
  const trio = rail(page).filter({ hasText: "String trio" });
  await trio.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => railOrder(page)).toEqual(["Late snack", "String trio", "Welcome"]);
  await expect(rail(page).filter({ hasText: "String trio" })).toBeFocused();
  // Template blocks keep their order: the rail's top level is unchanged.
  await expect(page.getByRole("region", { name: "Contract" })).toBeVisible();

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  const [row] = await browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, gala.proposal)));
  expect((row.document as { customSections: { title: string }[] }).customSections.map((one) => one.title)).toEqual(["Late snack", "String trio", "Welcome"]);

  // Reopened, the saved order holds.
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect.poll(() => railOrder(page)).toEqual(["Late snack", "String trio", "Welcome"]);
});

// A small valid PNG, drawn in the page.
const png = async (page: Page) => Buffer.from(await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = 150;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#2f5d50";
  context.fillRect(0, 0, 240, 150);
  return canvas.toDataURL("image/png").split(",")[1];
}), "base64");

test("three photos are added with captions, reordered, saved and reopened in that order", async ({ page }) => {
  await seedProposal();
  const bucket = await mockAttachmentsApi(page);
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  await expect(page.getByText("0 of 12 photos")).toBeVisible();
  const picture = await png(page);
  await page.locator('input[type="file"][aria-label="Upload photos"]').setInputFiles(
    ["arch", "table", "dessert"].map((name) => ({ name: `${name}.png`, mimeType: "image/png", buffer: picture })));
  await expect(page.getByText("3 of 12 photos")).toBeVisible();
  expect(bucket.starts()).toBe(3);

  const captions = ["Ceremony arch", "Head table", "Dessert bar"];
  for (const [index, caption] of captions.entries()) await page.getByRole("textbox", { name: `Caption for photo ${index + 1}` }).fill(caption);
  await page.getByRole("button", { name: "Move photo 3 up" }).click();
  const shown = () => Promise.all([1, 2, 3].map((n) => page.getByRole("textbox", { name: `Caption for photo ${n}` }).inputValue()));
  await expect.poll(shown).toEqual(["Ceremony arch", "Dessert bar", "Head table"]);

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  const [row] = await browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, gala.proposal)));
  expect((row.document as { photos: { caption: string }[] }).photos.map((one) => one.caption)).toEqual(["Ceremony arch", "Dessert bar", "Head table"]);

  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect(page.getByText("3 of 12 photos")).toBeVisible();
  await expect.poll(shown).toEqual(["Ceremony arch", "Dessert bar", "Head table"]);
});

test("a second person opening the editor sees who is editing and can't save", async ({ page }) => {
  await seedProposal();
  await storage(page);
  // Someone else has had it open for a minute.
  await browserDb(async (db) => {
    await db.insert(proposalEditLocks).values({ proposalId: gala.proposal, userId: "c0000000-0000-4000-8000-000000000401",
      startedAt: new Date(Date.now() - 60_000), heartbeatAt: new Date() });
  });
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  await expect(page.getByText(/is editing this proposal \(since .*\)\. You're viewing it read-only\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add custom section" })).toBeDisabled();
  // Read-only values read as plain text, not disabled boxes.
  await expect(page.getByLabel("# of Guests")).toBeDisabled();
  await expect(page.getByLabel("# of Guests")).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByLabel("# of Guests")).toHaveCSS("opacity", "1");
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeDisabled();

  await page.getByRole("button", { name: "Take over" }).click();
  await page.getByRole("dialog", { name: "Take over editing?" }).getByRole("button", { name: "Take over" }).click();
  await expect(page.getByText(/is editing this proposal/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add custom section" })).toBeEnabled();
});

// The client preview prints the menu and drinks in the house layout.
// A saved version on a 45-guest event with a 4 hour bar (18:00–22:00): two
// dishes, a $250 custom item, and the event's chosen packages (one
// non-alcoholic, two alcoholic). The default template prints the menu as a
// Centred list. Invented names only.
const house = { proposal: "f0000000-0000-4000-8000-000000000835", version: "f0000000-0000-4000-8000-0000000008a1" };
const squash = (value: string | null) => (value ?? "").replace(/\s+/g, "");

async function seedHouseProposal() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 45, endTime: "22:00" }] });
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    const template = await defaultPublishedTemplate(db, "proposal");
    await db.update(documentTemplateVersions)
      .set({ content: { ...template.content, style: { ...template.content.style, menuLayout: "centred" } } })
      .where(eq(documentTemplateVersions.id, template.id));
    const [lemonade] = await db.insert(recipes).values({ name: "Synthetic lemonade", category: "Drinks" }).returning();
    const [mocktail, rail] = await db.insert(drinkPackages).values([
      { name: "Synthetic Mocktail Duo", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 1_000 }, lines: [], menuItems: [lemonade.id] },
      { name: "Synthetic Rail Bar", type: "alcoholic", pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 }, lines: [], menuItems: [] },
      // On offer, not chosen for this event.
      { name: "Synthetic Premium Bar", type: "alcoholic", pricing: { mode: "per_guest", priceCents: 4_000 }, lines: [], menuItems: [] },
    ]).returning();
    await db.insert(eventDrinks).values({ eventId: fallGala().id, value: {
      packages: [{ packageId: mocktail.id, quantities: {}, removed: [] }, { packageId: rail.id, quantities: {}, removed: [] }],
      extras: [],
      custom: [{ id: "f0000000-0000-4000-8000-0000000008c1", name: "Synthetic Winter Cocktails", type: "alcoholic", pricing: { mode: "single", priceCents: 30_000 },
        lines: [{ kind: "custom", name: "Synthetic spiced mule" }] }],
    } });
    const document = structuredDocumentSchema.parse({
      templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number, values: { guestCount: "45" },
      catering: {
        perGuestCents: 4_500,
        menuItems: [{ id: "m1", name: "Synthetic sliders", group: "Appetizers" }, { id: "m2", name: "Synthetic meatballs", group: "Appetizers" }],
        customItems: [{ id: "c1", name: "Synthetic Cocoa Bar", priceCents: 25_000, details: "Synthetic marshmallows and peppermint" }],
      },
    });
    await db.insert(proposals).values({ id: house.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
    await db.insert(proposalVersions).values({
      id: house.version, proposalId: house.proposal, number: 1, status: "ready", completedAt: new Date("2026-11-01T12:00:00Z"),
      pdf: { key: "proposal/synthetic/proposal.pdf", fileName: "Fall gala - Proposal.pdf", contentType: "application/pdf", size: 1000 },
      document, templateVersionId: template.id,
    });
    await db.update(proposals).set({ currentVersionId: house.version }).where(eq(proposals.id, house.proposal));
  });
}

test("the client preview prints a centred menu under one price line, the custom item, and the chosen packages as numbered lines", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await seedHouseProposal();
  await storage(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/proposals/${house.proposal}/edit`);
  await page.getByRole("button", { name: "Client preview" }).click();
  const pages = page.locator(".document-preview-pages");
  await expect(pages.locator("svg.document-preview-page").first()).toBeVisible();
  // Lines can wrap anywhere, so the text is compared without spaces.
  const shown = () => pages.textContent().then(squash);
  // Food 45 × $45 + $250; one Menu line; the dishes without course headings or bullets.
  await expect.poll(shown).toContain(squash("CATERING QUOTE $2,275"));
  await expect.poll(shown).toContain(squash("Menu $45 x 45 guests = $2,025"));
  await expect.poll(shown).toContain(squash("Synthetic sliders Synthetic meatballs"));
  await expect(pages).not.toContainText("Appetizers");
  await expect(pages.locator("circle")).toHaveCount(0);
  // The custom item, its details in italics.
  await expect.poll(shown).toContain(squash("Synthetic Cocoa Bar $250"));
  await expect(pages.locator('text[font-style="italic"]').filter({ hasText: "Synthetic marshmallows" }).first()).toBeVisible();
  // One non-alcoholic line and two numbered alcohol lines, each with its formula.
  await expect.poll(shown).toContain(squash("NON-ALCOHOLIC DRINKS $450"));
  await expect.poll(shown).toContain(squash("Synthetic Mocktail Duo $10 per guest x 45 guests = $450"));
  await expect.poll(shown).toContain(squash("ALCOHOL PACKAGE $2,460"));
  await expect.poll(shown).toContain(squash("Synthetic Rail Bar $8 per person x 45 guests x 1.5 servings per hr x 4 hrs = $2,160"));
  await expect.poll(shown).toContain(squash("Synthetic Winter Cocktails package = $300"));
  await expect.poll(shown).toMatch(/1\.SyntheticRailBar|1\.SyntheticWinterCocktails/);
  await expect.poll(shown).toMatch(/2\.SyntheticRailBar|2\.SyntheticWinterCocktails/);
  // A package on offer but not chosen isn't printed.
  await expect(pages).not.toContainText("Synthetic Premium Bar");
});

// The "#" of "# of Guests" prints in the label's weight and
// colour, from the one fallback face (Times New Roman), not Playfair
// Display's faint hairline "#".
test("the client preview prints the \"#\" of \"# of Guests\" in the label's weight and colour", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await seedHouseProposal();
  await storage(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/proposals/${house.proposal}/edit`);
  await page.getByRole("button", { name: "Client preview" }).click();
  const cover = page.locator(".document-preview-pages svg.document-preview-page").first();
  await expect(cover).toBeVisible();
  const items = () => cover.locator("text").evaluateAll((nodes) => nodes.map((node) => ({
    text: node.textContent, fill: node.getAttribute("fill"), weight: node.getAttribute("font-weight"), family: node.getAttribute("font-family") ?? "",
  })));
  await expect.poll(async () => (await items()).some((one) => one.text === "#")).toBe(true);
  const all = await items();
  const at = all.findIndex((one) => one.text === "#");
  const [hash, label] = [all[at], all[at + 1]];
  expect(label.text?.trim()).toBe("of Guests:");
  expect(hash.fill).toBe(label.fill);
  expect(hash.weight).toBe(label.weight);
  expect(hash.family).toContain("Times New Roman");
  expect(label.family).toContain("Playfair Display");
});

test("the Food section prices editable copies without changing the kitchen package", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposal();
  await storage(page);
  const source = await browserDb(async (db) => {
    const dishes = await db.insert(recipes).values(["Synthetic rice", "Synthetic soup"].map((name) => ({ name, category: "Lunch" }))).returning();
    const menuItems = dishes.map((dish) => dish.id);
    const [pack] = await db.insert(foodPackages).values([
      { name: "Garden lunch", mode: "per_guest", menuItems, priceCents: 1200 },
      { name: "Past lunch", mode: "flat", menuItems, priceCents: 1000, archivedAt: new Date() },
    ]).returning();
    return pack;
  });
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  const guests = page.getByRole("spinbutton", { name: "# of Guests" });
  await guests.fill("80");
  await guests.blur();
  const food = page.getByRole("region", { name: "CATERING QUOTE" });
  const picker = food.getByRole("combobox", { name: "Add a package" });
  await picker.fill("lunch");
  await expect(food.getByRole("option", { name: "Garden lunch" })).toBeVisible();
  await expect(food.getByRole("option", { name: "Past lunch" })).toHaveCount(0);
  await food.getByRole("option", { name: "Garden lunch" }).click();
  await expect(food.getByLabel("Food total")).toHaveText("$960.00");
  const group = food.getByRole("group", { name: /lunch/ });
  await expect(group.locator("li")).toHaveText(["Synthetic rice", "Synthetic soup"]);
  await expect(group.getByRole("textbox", { name: /Package price/ })).toHaveCount(0);
  await food.getByRole("button", { name: "Unlock prices in Catering quote" }).click();
  await group.getByLabel("Package price of Garden lunch").fill("10");
  await group.getByLabel("Package name").fill("Private lunch");
  await group.getByLabel("Remove Synthetic rice").click();
  await expect(food.getByLabel("Food total")).toHaveText("$800.00");
  await group.getByLabel("Remove package Private lunch").click();
  await food.getByRole("button", { name: "Undo removal of Private lunch" }).click();
  await expect(group.locator("li")).toHaveText(["Synthetic soup"]);
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  await browserDb(async (db) => {
    const [version] = await db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, gala.proposal));
    expect(version.document?.catering.packages).toMatchObject([{ name: "Private lunch", priceCents: 1000, menuItems: [{ name: "Synthetic soup" }] }]);
    expect((await db.select().from(foodPackages).where(eq(foodPackages.id, source.id)))[0]).toEqual(source);
    await db.update(foodPackages).set({ name: "Updated", priceCents: 500, archivedAt: new Date() }).where(eq(foodPackages.id, source.id));
  });
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect(group.getByLabel("Package name")).toHaveValue("Private lunch");
  await expect(group.locator("li")).toHaveText(["Synthetic soup"]);
  await expect(food.getByLabel("Food total")).toHaveText("$800.00");

  // Opening the layout editor remounts the proposal from its saved version.
  await startEditing(page);
  await expect(picker).toBeVisible();
  await expect(group.getByLabel("Package name")).toHaveValue("Private lunch");
  await expectNoCrowding(food);
});

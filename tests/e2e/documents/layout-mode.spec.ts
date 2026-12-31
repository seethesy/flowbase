import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { boxOf } from "../box";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { beos, proposals, proposalVersions } from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { buildBeoDocument } from "../../../shared/structured-beo";
import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";

// As the seeded Admin: Layout in the BEO editor and the proposal editor, on a
// proposal with eight dishes and a custom section, and the BEO built from it. The
// lines of a page are options in a list over the drawn page. Invented names only.

const ids = {
  proposal: "f0000000-0000-4000-8000-000000000931",
  version: "f0000000-0000-4000-8000-000000000932",
  beo: "f0000000-0000-4000-8000-000000000933",
};
const file = { key: "proposal/synthetic/layout.pdf", fileName: "Fall gala - Proposal.pdf", contentType: "application/pdf", size: 1000 };
const parking: StructuredDocument["customSections"] = [{
  id: "parking", title: "Parking", lines: [],
  content: { type: "doc", content: ["Synthetic vans park behind the hall.", "Synthetic side door is open.", "Synthetic load in ends at five."].map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })) },
}];

async function seed() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 45, endTime: "22:00" }] });
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    const [proposal, beo] = [await defaultPublishedTemplate(db, "proposal"), await defaultPublishedTemplate(db, "beo")];
    const document = structuredDocumentSchema.parse({
      templateId: proposal.templateId, templateVersionId: proposal.id, templateVersion: proposal.number, values: { guestCount: "45" },
      catering: { perGuestCents: 4_500, menuItems: Array.from({ length: 8 }, (_, index) => ({ id: `m${index}`, recipeId: null, name: `Synthetic dish ${index + 1}`, group: "Appetizers" })), customItems: [] },
      schedule: [{ id: "row1", time: "6pm", description: "Synthetic doors open" }], customSections: parking,
    });
    await db.insert(proposals).values({ id: ids.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: ids.version, proposalId: ids.proposal, number: 1, status: "ready", pdf: file, completedAt: new Date("2026-11-01T12:00:00Z"), document, templateVersionId: proposal.id });
    await db.update(proposals).set({ currentVersionId: ids.version }).where(eq(proposals.id, ids.proposal));
    const built = buildBeoDocument({
      template: beo, version: { proposalId: ids.proposal, versionId: ids.version, versionNumber: 1, document },
      values: { guestCount: "45" }, rentals: [], transportation: "", components: "",
      drinks: [{ id: "drinks-synthetic", name: "Synthetic soft drinks", alcoholic: false, lines: ["Synthetic lemonade"], lineRefs: ["custom:0"], priceCents: 0, packageId: null, custom: false, pricing: null, barHours: 0 }],
    });
    await db.insert(beos).values({ id: ids.beo, eventId: fallGala().id, snapshot: {}, document: { ...built, customSections: parking }, sourceProposalId: ids.proposal, sourceVersionId: ids.version });
  });
}

const editors = { BEO: `/#/events/${fallGala().id}/beo/${ids.beo}/edit`, proposal: `/#/proposals/${ids.proposal}/edit` };
type Editor = keyof typeof editors;

const line = (page: Page, words: string) => page.getByRole("option", { name: words, exact: true });
const tool = (page: Page, name: string) => page.locator(".doc-layout-bars").getByRole("button", { name, exact: true });
const choice = (page: Page, group: string, name: string) => page.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true });
const sections = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const pages = (page: Page) => page.locator(".doc-layout-pages svg.document-preview-page");
const drawn = (page: Page, words: string) => pages(page).locator("text").filter({ hasText: new RegExp(`^${words}$`) }).first();
// Which page has the words, from 1; 0 is none.
const pageOf = (page: Page, words: string) => pages(page).evaluateAll((all, text) => all.findIndex((one) => [...one.querySelectorAll("text")].some((part) => part.textContent === text)) + 1, words);

async function openLayout(page: Page) {
  await choice(page, "Editor View", "Layout").click();
  await expect(line(page, "Synthetic dish 1")).toBeVisible();
}
async function open(page: Page, editor: Editor, { width = 1280, height = 800 } = {}) {
  await page.setViewportSize({ width, height });
  await seed();
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto(editors[editor]);
  await openLayout(page);
}
async function saveBeo(page: Page) {
  await page.locator(".structured-editor").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
}
// Presses the words of a typed text on the page, which puts the cursor at their end.
async function pressWords(page: Page, words: string) {
  await drawn(page, words).evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = await boxOf(drawn(page, words));
  await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);
  await expect(page.getByRole("textbox", { name: "Text of Parking" })).toBeFocused();
}

test("a dish set to bold with the keyboard stays bold when it is renamed, and after saving and reopening", async ({ page, isMobile }) => {
  test.skip(isMobile, "Layout is checked on desktop; a test below opens it on a phone.");
  await open(page, "BEO");
  await line(page, "Synthetic dish 1").click();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".doc-layout-line[aria-selected='true']")).toHaveCount(1);
  while (await line(page, "Synthetic dish 2").getAttribute("aria-selected") !== "true") await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Control+b");
  await expect(tool(page, "Bold")).toHaveAttribute("aria-pressed", "true");
  await expect(drawn(page, "Synthetic dish 2")).toHaveAttribute("font-weight", "700");
  await expect(drawn(page, "Synthetic dish 3")).toHaveAttribute("font-weight", "400");

  // Renamed on the event's menu, in Content.
  await choice(page, "Editor View", "Content").click();
  const food = page.getByRole("region", { name: "Food", exact: true });
  await food.getByRole("button", { name: "Override Food" }).click();
  await food.getByLabel("Menu Item Synthetic dish 2").fill("Synthetic new dish");
  await openLayout(page);
  await expect(drawn(page, "Synthetic new dish")).toHaveAttribute("font-weight", "700");

  await saveBeo(page);
  await page.reload();
  await openLayout(page);
  await expect(drawn(page, "Synthetic new dish")).toHaveAttribute("font-weight", "700");
  await line(page, "Synthetic new dish").click();
  await expect(tool(page, "Bold")).toHaveAttribute("aria-pressed", "true");
});

test("Undo ten times and Redo ten times give the same pages", async ({ page, isMobile }) => {
  test.skip(isMobile, "Layout is checked on desktop.");
  await open(page, "BEO");
  // Everything drawn on the pages, whatever order its attributes are in.
  const drawing = () => pages(page).evaluateAll((all) => all.map((one) => [...one.querySelectorAll("*")]
    .map((part) => [part.tagName, ...[...part.attributes].map(({ name, value }) => `${name}=${value}`).sort(), part.children.length ? "" : part.textContent].join(" "))));
  const before = await drawing();
  await expect(tool(page, "Undo")).toBeDisabled();
  await line(page, "Synthetic dish 3").click();
  for (const name of ["Bold", "Italic", "Underline", "Strikethrough", "Align Center", "More Indent", "More Indent", "Can Split", "New Page"]) await tool(page, name).click();
  await choice(page, "Section Width", "Full").click();
  const after = await drawing();
  expect(after).not.toEqual(before);
  for (let count = 0; count < 10; count += 1) await tool(page, "Undo").click();
  await expect(tool(page, "Undo")).toBeDisabled();
  expect(await drawing()).toEqual(before);
  for (let count = 0; count < 10; count += 1) await tool(page, "Redo").click();
  await expect(tool(page, "Redo")).toBeDisabled();
  expect(await drawing()).toEqual(after);
});

test("a section dragged in the Sections list and set to half is beside the next one after saving and reopening; Reset Layout puts it back", async ({ page, isMobile }) => {
  test.skip(isMobile, "Layout is checked on desktop.");
  await open(page, "BEO");
  const names = async () => (await sections(page).getByRole("listitem").locator(".doc-layout-section-name").allTextContents()).map((name) => name.trim());
  const before = await names();
  const row = (name: string) => sections(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: `Move ${name}`, exact: true }) });
  await sections(page).getByRole("button", { name: "Move Drinks", exact: true }).dragTo(row("Event Summary"));
  await expect.poll(async () => { const now = await names(); return now.indexOf("Event Summary") - now.indexOf("Drinks"); }).toBe(1);

  for (const name of ["Drinks", "Event Summary"]) {
    await row(name).locator(".doc-layout-section-name").click();
    await choice(page, "Section Width", "Half").click();
  }
  await choice(page, "Wider Side", "Left").click();
  const beside = async () => {
    const [drinks, summary] = [await boxOf(drawn(page, "DRINKS")), await boxOf(drawn(page, "EVENT SUMMARY"))];
    return { level: Math.abs(drinks.y - summary.y) < 2, share: (summary.x - drinks.x) / (await boxOf(pages(page).first())).width > 0.5 };
  };
  await expect.poll(beside).toEqual({ level: true, share: true });

  await saveBeo(page);
  await page.reload();
  await openLayout(page);
  await expect.poll(beside).toEqual({ level: true, share: true });
  await tool(page, "Reset Layout").click();
  await expect.poll(names).toEqual(before);
  await expect(tool(page, "Reset Layout")).toBeDisabled();
});

for (const editor of Object.keys(editors) as Editor[])
  test(`in the ${editor} editor New Page starts a section on the next page, and Break Here the line after the third dish`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Layout is checked on desktop.");
    await open(page, editor);
    // The proposal template starts a page with its custom sections; the BEO's doesn't.
    const starts = { BEO: false, proposal: true }[editor];
    const at = await pageOf(page, "PARKING");
    await sections(page).getByRole("listitem").filter({ hasText: "Parking" }).locator(".doc-layout-section-name").click();
    await expect(tool(page, "New Page")).toHaveAttribute("aria-pressed", String(starts));
    await tool(page, "New Page").click();
    await expect.poll(() => pageOf(page, "PARKING")).toBe(starts ? at - 1 : at + 1);
    await tool(page, "New Page").click();
    await expect.poll(() => pageOf(page, "PARKING")).toBe(at);

    const menu = await pageOf(page, "Synthetic dish 3");
    await line(page, "Synthetic dish 4").click();
    await tool(page, "Break Here").click();
    await expect.poll(() => pageOf(page, "Synthetic dish 4")).toBe(menu + 1);
    expect(await pageOf(page, "Synthetic dish 3")).toBe(menu);
    // The mark where that page ends takes the break away.
    await page.locator(".doc-layout-sheet").nth(menu - 1).getByRole("button", { name: "Remove Page Break" }).click();
    await expect.poll(() => pageOf(page, "Synthetic dish 4")).toBe(menu);
  });

test("a table put in a proposal's text has the size asked for, grows with Tab, goes with its last column and is kept by Save As New Version", async ({ page, isMobile }) => {
  test.skip(isMobile, "Layout is checked on desktop.");
  await open(page, "proposal");
  await pressWords(page, "Synthetic side door is open.");
  await tool(page, "Insert Table").click();
  const size = page.getByRole("dialog", { name: "Insert a Table" });
  await size.getByLabel("Columns").fill("4");
  await size.getByLabel("Rows").fill("3");
  await expectNoCrowding(size);
  await size.getByRole("button", { name: "Insert Table" }).click();
  await expect(size).toBeHidden();
  const table = page.getByRole("textbox", { name: "Text of Parking" }).locator("table");
  await expect(table.locator("tr")).toHaveCount(3);
  await expect(table.locator("tr").first().locator("th, td")).toHaveCount(4);
  // The cursor is in the first cell.
  await page.keyboard.type("Synthetic room");
  await expect(table.locator("th, td").first()).toHaveText("Synthetic room");
  await expect(drawn(page, "Synthetic room")).toBeVisible();
  for (let count = 0; count < 12; count += 1) await page.keyboard.press("Tab");
  await expect(table.locator("tr")).toHaveCount(4);

  for (let count = 0; count < 4; count += 1) await tool(page, "Remove Column").click();
  await expect(table).toHaveCount(0);
  await tool(page, "Undo").click();
  await expect(table.locator("tr").first().locator("th, td")).toHaveCount(1);
  await tool(page, "Undo").click();
  await expect(table.locator("tr").first().locator("th, td")).toHaveCount(2);

  await page.getByRole("button", { name: "Save As New Version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${ids.proposal}$`), { timeout: 30_000 });
  await page.goto(editors.proposal);
  await openLayout(page);
  await pressWords(page, "Synthetic side door is open.");
  await expect(table.locator("tr")).toHaveCount(4);
});

// The whole of Layout at 1280×800, with the page editor closed and open.
async function expectRoom(page: Page) {
  await expectNoCrowding(page.locator(".structured-editor-head"));
  await expectNoCrowding(page.locator(".doc-layout-bars"));
  await expectNoCrowding(sections(page));
}
for (const editor of Object.keys(editors) as Editor[])
  test(`Layout of the ${editor} editor is not crowded at 1280×800, also with the page editor open`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Layout is checked on desktop.");
    await open(page, editor);
    await line(page, "Synthetic dish 1").click();
    await expectRoom(page);
    // The page editor lays the page out again; the editor is still in Layout.
    await startEditing(page);
    await expect(line(page, "Synthetic dish 1")).toBeVisible();
    await expectRoom(page);
  });

test("on a phone Layout has the pages under rows that scroll sideways, each control a finger tall", async ({ page }) => {
  await open(page, "BEO", { width: 390, height: 844 });
  await line(page, "Synthetic dish 1").click();
  await tool(page, "Bold").click();
  await expect(drawn(page, "Synthetic dish 1")).toHaveAttribute("font-weight", "700");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  for (const bar of await page.locator(".doc-layout-bar").all()) await expectNoCrowdingInRow(bar);
  const short = await page.locator(".doc-layout-bars").evaluate((bars) => [...bars.querySelectorAll("button")]
    .filter((control) => { const { width, height } = control.getBoundingClientRect(); return width > 0 && height > 0 && height < 43.5; })
    .map((control) => control.getAttribute("aria-label") ?? control.textContent));
  expect(short).toEqual([]);
});

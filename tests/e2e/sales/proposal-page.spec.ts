import { and, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { fallGala, juniper, lead as leadFixture } from "../fixtures";
import { eventCard, glanceTile } from "../event-page";
import { browserDb, seedLeads, seedRecords, leadIdOf } from "../database";
import { beos, events, leads, proposals, proposalVersions, rolePermissions, uiLayout, venues } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { DOCX_TYPE, PDF_TYPE } from "../../../shared/proposals";
import { syntheticProposalTemplate } from "../../fixtures/proposals/synthetic-proposal-template";
import { expectPdfPrinted, stubPdfFramePrint, watchNewPages } from "../print";
import { builtin, row, rowsDoc, stacked, stackRow } from "../settings/page-grid-helpers";

// A proposal's own page: At a glance, Notes and the Document, one under another;
// its lead moving to Closing asks only for a payment method. As the seeded Admin.
// E2E has no file storage: the signed storage links are answered here.

const gala = { proposal: "f0000000-0000-4000-8000-000000000419", v1: "a0000000-0000-4000-8000-000000004191" };
const template = Buffer.from(syntheticProposalTemplate());
const cors = { "Access-Control-Allow-Origin": "*" };

const header = (page: Page) => page.locator('[data-page-header="proposals.detail"]');
const card = (page: Page, id: string) => page.locator(`#main-content [data-block-id="${id}"]`);
const tile = (page: Page, key: string) => page.locator(`[data-glance="${key}"]`);
const proposalPage = `/#/proposals/${gala.proposal}`;

async function seedProposal({ active = false } = {}) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 120 }] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active });
    await db.insert(proposalVersions).values({ id: gala.v1, proposalId: gala.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: template.length } });
    await db.update(proposals).set({ currentVersionId: gala.v1 }).where(eq(proposals.id, gala.proposal));
  });
}

// A PDF that says `text` on each of its pages.
async function pdfSaying(text: string, pages = 1) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pages; index += 1) doc.addPage([612, 792]).drawText(text, { x: 72, y: 700, size: 24, font });
  return Buffer.from(await doc.save());
}
// The proposal with a stored PDF, which draws quicker than a Word file. An
// uploaded file is served back as it came, by the version in its address.
async function seedPdfProposal(page: Page, { pages = 2, active = false } = {}) {
  await seedProposal();
  const first = await pdfSaying("First version", pages);
  await browserDb(async (db) => {
    await db.update(proposalVersions).set({ docx: null, pdf: { key: `proposal/${gala.proposal}/${gala.v1}/proposal.pdf`, fileName: "Gala.pdf", contentType: PDF_TYPE, size: first.length } })
      .where(eq(proposalVersions.id, gala.v1));
    await db.update(proposals).set({ active }).where(eq(proposals.id, gala.proposal));
  });
  const files = new Map<string, Buffer>();
  await page.route(/\.storage\.supabase\.co\//, (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === "PUT") {
      files.set(pathname, route.request().postDataBuffer() ?? Buffer.alloc(0));
      return route.fulfill({ status: 200, headers: cors });
    }
    return route.fulfill({ body: files.get(pathname) ?? first, contentType: PDF_TYPE, headers: cors });
  });
}
// The document loads once its card is in view.
const showDocument = (page: Page) => card(page, "document").getByLabel("Proposal PDF").scrollIntoViewIfNeeded();
const drawn = async (page: Page) => {
  await showDocument(page);
  await expect(card(page, "document").locator("canvas.proposal-pdf-page").first()).toBeVisible({ timeout: 60_000 });
};

const loseLead = () =>
  browserDb((db) => db.update(leads).set({ status: "lost", lostReason: "Went elsewhere" }).where(eq(leads.id, leadIdOf(fallGala().id))));

test("a proposal opens on its own page with its pages drawn as a PDF; old links land there", async ({ page }) => {
  // Laying the .docx out and drawing its pages takes longer than a usual step.
  test.setTimeout(120_000);
  await seedProposal({ active: true });
  await page.route(/\.storage\.supabase\.co\/.*proposal\/gala\/v1\/proposal\.docx/, (route) =>
    route.fulfill({ body: template, contentType: DOCX_TYPE, headers: cors }));
  // An old drawer link lands on the page.
  await page.goto(`/#/events/${fallGala().id}?proposal=${gala.proposal}`);
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  const main = page.locator("#main-content");
  await expect(main.getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
  // Every page of the version (a .docx-only one) as a PDF, in the Document card.
  await drawn(page);
  const pdfWidth = await main.locator("canvas.proposal-pdf-page").first().evaluate((canvas) => canvas.getBoundingClientRect().width);
  const areaWidth = await main.locator(".proposal-pdf-pages").evaluate((area) => area.clientWidth);
  expect(pdfWidth).toBeGreaterThan(areaWidth * 0.9);
  const documentCard = card(page, "document");
  await expect(documentCard.getByRole("link", { name: "Open PDF" })).toHaveAttribute("target", "_blank");
  await expect(documentCard.getByRole("link", { name: "Open PDF" })).toHaveAttribute("href", /^blob:/);
  await expect(documentCard.getByTestId("document-pages")).toHaveText(/^Page 1 of \d+$/);

  // The event's At a glance opens the page.
  await page.goto(`/#/events/${fallGala().id}`);
  await glanceTile(page, "proposal").getByRole("link", { name: "Gala proposal" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));

  // More › Delete removes it and leaves the page.
  await choose(header(page).getByRole("combobox", { name: "More" }), { label: "Delete" });
  await page.getByRole("button", { name: "Delete proposal" }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await expect(glanceTile(page, "proposal")).toBeVisible();
  await expect(glanceTile(page, "proposal")).not.toContainText("Gala proposal");
});

test("the proposal page has At a glance, Notes and the Document, one under another, and no status", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPdfProposal(page, { active: true });
  await page.goto(proposalPage);
  await drawn(page);
  const cards = await page.locator("#main-content .page-grid .grid-line > [data-block-id]").evaluateAll((nodes) =>
    nodes.map((node) => ({ id: node.getAttribute("data-block-id"), left: Math.round(node.getBoundingClientRect().left) })));
  expect(cards.map(({ id }) => id)).toEqual(["at-a-glance", "notes", "document"]);
  expect(new Set(cards.map(({ left }) => left)).size).toBe(1);
  // At a glance is its tiles alone: its heading is for screen readers, and nothing folds.
  await expect(card(page, "at-a-glance").getByRole("heading")).toHaveClass("sr-only");
  await expect(card(page, "at-a-glance").getByRole("button", { name: /collapse|expand/i })).toHaveCount(0);
  // A proposal has no status of its own.
  await expect(page.getByRole("combobox", { name: /status/i })).toHaveCount(0);
  await expect(page.locator("#main-content .status-pill:not(.proposal-active)")).toHaveCount(0);
  // Its Active mark is beside the title.
  await expect(header(page).getByTestId("active-proposal-badge")).toHaveText("Active proposal");
});

test("the header has Send proposal, Documents and More, and More has Upload new version, Send for signature, History and Delete", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPdfProposal(page, { active: true });
  await browserDb((db) => db.insert(beos).values({ eventId: fallGala().id }));
  await page.goto(proposalPage);
  await expect(header(page).getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["proposal-page.send", "events.docs.menu", "record-header.more"]);
  await expect.poll(() => optionTexts(header(page).getByRole("combobox", { name: "More", exact: true }))).toEqual(["Upload new version", "Send for signature", "History", "Delete"]);
  // This page's entry is marked and stays put.
  const documents = header(page).getByRole("combobox", { name: "Documents", exact: true });
  await documents.click();
  const current = page.getByRole("listbox", { name: "Documents" }).locator('[role="option"][data-value="proposal"]');
  await expect(current).toHaveAttribute("aria-selected", "true");
  await current.click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  // Documents › BEO opens the event's BEO; its Documents leads back to the active proposal.
  await choose(documents, "beo");
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/[0-9a-f-]{36}$`));
  await choose(page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "Documents", exact: true }), "proposal");
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
});

test("Make Active moves the Active mark to another proposal of the lead", async ({ page }) => {
  const second = "f0000000-0000-4000-8000-000000000611";
  await seedPdfProposal(page, { active: true });
  await browserDb((db) => db.insert(proposals).values({ id: second, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Buffet proposal" }));
  await page.goto(`/#/proposals/${second}`);
  await expect(page.getByTestId("active-proposal-badge")).toHaveCount(0);
  await page.getByRole("button", { name: "Make Buffet proposal the active proposal" }).click();
  await expect(page.getByTestId("active-proposal-badge")).toHaveText("Active proposal");
  await page.goto(proposalPage);
  await expect(page.getByRole("button", { name: "Make Gala proposal the active proposal" })).toBeVisible();
});

test("the glance shows the event, client, date, venue and guests, and the BEO built from it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPdfProposal(page, { active: true });
  const venue = await browserDb(async (db) => {
    const [made] = await db.insert(venues).values({ name: "Maple Hall", address: "1 Old Road, Springfield" }).returning();
    await db.update(events).set({ venueId: made.id }).where(eq(events.id, fallGala().id));
    await db.insert(beos).values({ eventId: fallGala().id, sourceProposalId: gala.proposal, sourceVersionId: gala.v1 });
    return made;
  });
  await page.goto(proposalPage);
  await expect(page.locator(".glance-tile small")).toHaveText(["Event", "Client", "Date", "Venue", "Guests", "BEO"]);
  await expect(tile(page, "event").getByRole("link", { name: "Fall gala" })).toHaveAttribute("href", `#/events/${fallGala().id}`);
  await expect(tile(page, "client").getByRole("link", { name: juniper().name })).toHaveAttribute("href", `#/clients/${juniper().id}`);
  await expect(tile(page, "client").locator('a[href^="tel:"]')).toHaveText(/202.{0,2}555.{0,2}0101/);
  await expect(tile(page, "client").locator('a[href^="mailto:"]')).toHaveText("olivia@juniper.example");
  await expect(tile(page, "client")).not.toContainText(/Organization|Person/);
  await expect(tile(page, "date")).toContainText(/Nov\w* 14/);
  await expect(tile(page, "date")).toContainText("6:00 PM");
  await expect(tile(page, "venue").getByRole("link", { name: "Maple Hall" })).toHaveAttribute("href", `#/venues/${venue.id}`);
  await expect(tile(page, "venue")).toContainText("100 Garden Way, Arlington, VA");
  await expect(tile(page, "guests")).toContainText("120");
  await expect(tile(page, "beo").getByRole("link", { name: "Fall gala" })).toBeVisible();
  await expect(tile(page, "beo")).toContainText("built from v1");

  // With no venue, only the address; with neither, Not set.
  await browserDb((db) => db.update(events).set({ venueId: null }).where(eq(events.id, fallGala().id)));
  await page.reload();
  await expect(tile(page, "venue")).toHaveText(/^\s*Venue\s*100 Garden Way, Arlington, VA\s*$/);
  await browserDb((db) => db.update(events).set({ address: "" }).where(eq(events.id, fallGala().id)));
  await page.reload();
  await expect(tile(page, "venue")).toHaveText(/^\s*Venue\s*Not set\s*$/);
});

test("with no event yet the glance reads the lead", async ({ page }) => {
  const sol = leadFixture({ name: "Sol Sample", status: "pitching", eventDate: "2026-12-05", guestCount: 80, location: "12 Example Lane" });
  await seedLeads([sol]);
  await browserDb((db) => db.insert(proposals).values({ id: gala.proposal, leadId: sol.id, title: "Winter dinner" }));
  await page.goto(proposalPage);
  await expect(tile(page, "event")).toHaveText(/^\s*Event\s*None yet\s*$/);
  await expect(tile(page, "client")).toContainText("Sol Sample");
  await expect(tile(page, "date")).toContainText(/Dec\w* 5/);
  await expect(tile(page, "venue")).toContainText("12 Example Lane");
  await expect(tile(page, "guests")).toContainText("80");
  await expect(tile(page, "beo")).toContainText("Available from Closing");
});

test("the Document card edits, opens and prints the proposal", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seedPdfProposal(page);
  await stubPdfFramePrint(page);
  await page.goto(proposalPage);
  await drawn(page);
  const documentCard = card(page, "document");
  await expect(documentCard.getByTestId("document-pages")).toHaveText("Page 1 of 2");
  await expect(documentCard.locator("canvas.proposal-pdf-page")).toHaveCount(2);
  const link = documentCard.getByRole("link", { name: "Open PDF", exact: true });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("href", /^blob:/);
  // Print prints in place, with no new tab.
  const opened = watchNewPages(page);
  await documentCard.getByRole("button", { name: "Print", exact: true }).click();
  await expectPdfPrinted(page);
  expect(opened).toEqual([]);
  // Edit opens the proposal editor.
  await documentCard.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}/edit$`));
});

// Pressed before the PDF is there, Open PDF and Print say that they are waiting
// and carry on by themselves.
test("Open PDF and Print pressed early wait for the PDF", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seedPdfProposal(page);
  const pdf = await pdfSaying("Held back");
  let release: () => void = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/\.storage\.supabase\.co\//, async (route) => {
    await held;
    await route.fulfill({ body: pdf, contentType: PDF_TYPE, headers: cors });
  });
  await stubPdfFramePrint(page);
  await page.goto(proposalPage);
  const documentCard = card(page, "document");
  await documentCard.getByRole("button", { name: "Print", exact: true }).click();
  await expect(documentCard.getByText("The document prints as soon as it's ready.")).toBeVisible();
  const [tab] = await Promise.all([page.waitForEvent("popup"), documentCard.getByRole("button", { name: "Open PDF", exact: true }).click()]);
  await expect(tab.getByRole("status")).toHaveText("The PDF opens here as soon as it's ready.");
  await expect(documentCard.getByText("The PDF opens in its new tab as soon as it's ready.")).toBeVisible();
  release();
  await expectPdfPrinted(page);
  await expect(documentCard.getByRole("link", { name: "Open PDF", exact: true })).toHaveAttribute("href", /^blob:/);
  await expect(documentCard.getByText("as soon as it's ready.")).toHaveCount(0);
});

test("uploading a new version shows it in the Document card and keeps the older one", async ({ page }) => {
  await seedPdfProposal(page);
  await page.goto(proposalPage);
  await showDocument(page);
  await expect(card(page, "document").getByTestId("document-pages")).toHaveText("Page 1 of 2");
  await page.getByLabel("Upload version (.docx or PDF)").setInputFiles({ name: "Gala new.pdf", mimeType: PDF_TYPE, buffer: await pdfSaying("Second version", 3) });
  await expect(card(page, "document").getByTestId("document-pages")).toHaveText("Page 1 of 3", { timeout: 30_000 });
  await expect(card(page, "document").locator("canvas.proposal-pdf-page")).toHaveCount(3);
  const versions = await browserDb((db) => db.select({ number: proposalVersions.number, status: proposalVersions.status }).from(proposalVersions)
    .where(eq(proposalVersions.proposalId, gala.proposal)).orderBy(proposalVersions.number));
  expect(versions).toEqual([{ number: 1, status: "ready" }, { number: 2, status: "ready" }]);
});

test("with no version yet the Document card offers Edit, Upload new version and New from template", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 120 }] });
  await browserDb((db) => db.insert(proposals).values({ id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" }));
  await page.goto(proposalPage);
  const documentCard = card(page, "document");
  await expect(documentCard.getByText("No version yet.")).toBeVisible();
  await expect(documentCard.getByRole("button", { name: "Upload new version", exact: true })).toBeVisible();
  await expect(documentCard.getByRole("link", { name: "New from template", exact: true })).toHaveAttribute("href", `#/proposals/${gala.proposal}/edit?new=template`);
  // There is no document yet to open or print.
  await expect(documentCard.getByText("Open PDF")).toHaveCount(0);
  await expect(documentCard.getByRole("button", { name: "Print", exact: true })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(documentCard);
  await cancelEditing(page);
  // Edit opens the structured editor, filled from the event and the default template.
  await documentCard.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}/edit$`));
  const main = page.locator("#main-content");
  await expect(main.getByText("Nothing to edit yet")).toHaveCount(0);
  await expect(main.locator(".structured-editor")).toContainText("Fall gala", { timeout: 15_000 });
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="proposals.editor"] .page-header-right'));
  await cancelEditing(page);
});

databaseTest("someone who can't change proposals sees no Edit, Upload new version or Delete", async ({ page }) => {
  await seedPdfProposal(page);
  await browserDb(async (db) => {
    await db.delete(rolePermissions).where(and(eq(rolePermissions.role, "sales_manager"), eq(rolePermissions.area, "proposals")));
    await db.insert(rolePermissions).values({ role: "sales_manager", area: "proposals", level: "read" });
  });
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await page.goto(proposalPage);
  await expect(page.getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
  await expect(card(page, "document").getByRole("button", { name: "Print", exact: true })).toBeVisible();
  await expect(page.locator("#main-content").getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
  // More has only what they may read.
  expect(await optionTexts(header(page).getByRole("combobox", { name: "More", exact: true }))).toEqual(["History"]);
});

test("a Lost lead's proposal has no Edit, and Upload new version says why it is off", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPdfProposal(page);
  await loseLead();
  await page.goto(proposalPage);
  await drawn(page);
  await expect(card(page, "document").getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
  await header(page).getByRole("combobox", { name: "More" }).click();
  const list = page.getByRole("listbox").last();
  const upload = list.getByRole("option", { name: "Upload new version" });
  await expect(upload).toHaveAttribute("aria-disabled", "true");
  await expect(upload).toHaveAttribute("title", "This proposal's lead is Lost, so it takes no new versions.");
  // Items that can be chosen carry no tooltip.
  await expect(list.getByRole("option", { name: "Delete" })).not.toHaveAttribute("title", /./);
  await page.keyboard.press("Escape");
});

test("a layout saved with the old cards opens with the three cards and no empty row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPdfProposal(page);
  await browserDb((db) => db.insert(uiLayout).values({
    pageKey: "proposals.detail",
    layout: rowsDoc([
      row([10000], 1000),
      row([6667, 3333], 9000, { stacks: [
        { x: 0, w: 1, rows: [stackRow([10000], 2000), stackRow([10000], 5000), stackRow([10000], 2000)] },
        { x: 1, w: 1, rows: [stackRow([10000], 2000), stackRow([10000], 2000), stackRow([10000], 2500), stackRow([10000], 2500)] },
      ] }),
    ], [
      builtin("at-a-glance", 0, 0),
      stacked("notes", 1, 0, 0), stacked("document", 1, 0, 1), stacked("proposal-facts", 1, 0, 2),
      stacked("event", 1, 1, 0), stacked("client", 1, 1, 1), stacked("versions", 1, 1, 2), stacked("change-log", 1, 1, 3),
    ]),
  }));
  await page.goto(proposalPage);
  await drawn(page);
  const cards = await page.locator("#main-content .page-grid [data-block-id]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-block-id")));
  expect(cards).toEqual(["at-a-glance", "notes", "document"]);
  // Every row left holds a card.
  const empty = await page.locator("#main-content .page-grid .grid-line").evaluateAll((lines) => lines.filter((line) => !line.querySelector("[data-block-id]")).length);
  expect(empty).toBe(0);
});

test("the proposal page stacks on a phone, with its buttons in reach", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedPdfProposal(page);
  await page.goto(proposalPage);
  await drawn(page);
  const documentCard = card(page, "document");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const control of [
    header(page).getByRole("combobox", { name: "Documents", exact: true }),
    header(page).getByRole("combobox", { name: "More", exact: true }),
    documentCard.getByRole("link", { name: "Edit", exact: true }),
    documentCard.getByRole("link", { name: "Open PDF", exact: true }),
    documentCard.getByRole("button", { name: "Print", exact: true }),
  ]) {
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await expectNoCrowding(page.locator(".glance-tiles"));
  await expectNoCrowding(documentCard.locator(".section-heading").first());
});

test("the proposal page isn't crowded at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedPdfProposal(page);
  await page.goto(proposalPage);
  await drawn(page);
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="proposals.detail"] .page-header-right'));
  await expectNoCrowding(page.locator(".glance-tiles"));
  await expectNoCrowding(card(page, "document").locator(".section-heading").first());
  await cancelEditing(page);
});

test("moving a lead to Closing asks only for a payment method, shown on its event and pre-selected for a payment", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "negotiation" }] });
  await page.goto(`/#/leads/${fallGala().id}`);
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Lead status" });
  const chooseClosing = async () => {
    await status.click();
    await page.getByRole("listbox").last().getByRole("option", { name: "Closing", exact: true }).click();
  };
  // Cancel leaves the status.
  await chooseClosing();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Move to Closing?");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(status).toHaveAttribute("data-value", "negotiation");
  // Confirm with a method.
  await chooseClosing();
  await choose(confirm.getByLabel("Payment method"), { label: "Zelle" });
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(status).toHaveAttribute("data-value", "closing");
  // The payment method is on the Financials card of the event the move made.
  await page.locator(".app-toast").getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/#\/events\/[0-9a-f-]{36}$/);
  await expect(eventCard(page, "financials").getByRole("combobox", { name: "Payment Method" })).toContainText("Zelle");
  // Recording a payment pre-selects it.
  await page.getByRole("button", { name: "Record Payment" }).click();
  await expect(page.getByRole("dialog").getByLabel("Method")).toHaveAttribute("data-value", "zelle");
});

// While the proposal's PDF is slow, the page shows the top bar
// and "Loading proposal…" in the PDF view until its pages are drawn.
test("shows the loading indicator until the proposal's PDF is drawn", async ({ page }) => {
  test.setTimeout(120_000);
  await seedProposal();
  let release: () => void = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/\.storage\.supabase\.co\/.*proposal\/gala\/v1\/proposal\.docx/, async (route) => {
    await held;
    await route.fulfill({ body: template, contentType: DOCX_TYPE, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.goto(`/#/proposals/${gala.proposal}`);
  await showDocument(page);
  const view = page.getByLabel("Proposal PDF");
  const status = view.getByRole("status", { name: "Loading records" });
  await expect(status).toHaveText("Loading proposal…");
  await expect(status.locator(".loading-spinner")).toBeVisible();
  await expect(view).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("[data-loading-bar]")).toBeVisible();
  release();
  await expect(view.locator("canvas.proposal-pdf-page").first()).toBeVisible({ timeout: 60_000 });
  await expect(status).toHaveCount(0);
  await expect(view).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("[data-loading-bar]")).toHaveCount(0);
});

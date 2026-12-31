import { eq } from "drizzle-orm";
import { expect, test, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { juniper, lead } from "../fixtures";
import { browserDb, seedLeads, seedRecords } from "../database";
import { openCreateProposal, proposalsCard, startCard, submitProposal } from "../create-proposal";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { PDF_TYPE } from "../../../shared/proposals";
import { structuredDocumentSchema, structuredPricing } from "../../../shared/structured-document";

// The Create Proposal dialog of the lead page: its two buttons, and the four ways
// a proposal starts. E2E has no file storage: the signed links are answered here.
const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding", status: "pitching", guestCount: 80, eventDate: "2026-11-21" });
const olivia = lead({ id: "10000000-0000-4000-8000-0000000000c2", name: "Olivia Bennett", eventName: "Harbor supper", status: "pitching", guestCount: 100, eventDate: "2026-12-05" });
const ids = { own: "f0000000-0000-4000-8000-000000000901", other: "f0000000-0000-4000-8000-000000000902" };
const dialog = (page: Page) => page.getByRole("dialog", { name: "Create Proposal" });
const madeUrl = /#\/proposals\/[0-9a-f-]{36}$/;

async function storage(page: Page) {
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
}

// This lead's $8,000 proposal, and another lead's (Juniper & Co.) $4,500 one.
async function seedProposals() {
  await seedRecords({ clients: [juniper()] });
  await seedLeads([maya, olivia]);
  await browserDb(async (db) => {
    await db.update(s.leads).set({ clientId: juniper().id }).where(eq(s.leads.id, olivia.id));
    await ensureBaseTemplates(db);
    const template = await defaultPublishedTemplate(db, "proposal");
    for (const [key, leadId, title, perGuestCents, guests] of [["own", maya.id, "Stations menu", 10_000, 80], ["other", olivia.id, "Garden menu", 4_500, 100]] as const) {
      const versionId = ids[key].replace(/^f/, "a");
      const document = structuredDocumentSchema.parse({
        templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number, adjustments: [], catering: { perGuestCents },
      });
      await db.insert(s.proposals).values({ id: ids[key], leadId, title, active: true });
      await db.insert(s.proposalVersions).values({ id: versionId, proposalId: ids[key], number: 1, status: "ready", completedAt: new Date(), document, templateVersionId: template.id,
        pdf: { key: `proposal/${key}/v1/proposal.pdf`, fileName: `${title}.pdf`, contentType: PDF_TYPE, size: 10 }, pricing: structuredPricing(document, [], guests) });
      await db.update(s.proposals).set({ currentVersionId: versionId }).where(eq(s.proposals.id, ids[key]));
    }
  });
}

test("the Proposals card and At a glance open the same dialog, From Scratch picked; Cancel makes nothing", async ({ page }) => {
  await seedLeads([maya]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(proposalsCard(page)).toContainText("No proposal yet.");
  for (const button of [proposalsCard(page), page.locator('[data-glance="activeProposal"]')].map((place) => place.getByRole("button", { name: "Create Proposal" }))) {
    await button.click();
    await expect(dialog(page).getByRole("radio")).toHaveCount(4);
    await expect(startCard(page, "From Scratch")).toBeChecked();
    await expect(dialog(page).getByLabel("Title", { exact: true })).toHaveValue("Ortiz wedding");
    await expect(dialog(page).getByText("Notes")).toHaveCount(0);
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(dialog(page)).toHaveCount(0);
  }
  expect(await browserDb((db) => db.select().from(s.proposals))).toEqual([]);
});

test("From a Template opens the new proposal with that template's sections", async ({ page }) => {
  await seedLeads([maya]);
  await storage(page);
  // A second company template, with the house one's blocks but Photos.
  const templateId = await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    const base = await defaultPublishedTemplate(db, "proposal");
    const content = { ...base.content, blocks: base.content.blocks.filter((block) => block.kind !== "photos") };
    const [made] = await db.insert(s.documentTemplates).values({ name: "Small parties", documentType: "proposal", isDefault: false, draft: content }).returning();
    const [version] = await db.insert(s.documentTemplateVersions).values({ templateId: made.id, number: 1, content }).returning();
    await db.update(s.documentTemplates).set({ liveVersionId: version.id }).where(eq(s.documentTemplates.id, made.id));
    return made.id;
  });
  await page.goto(`/#/leads/${maya.id}`);
  await openCreateProposal(page);
  await startCard(page, "From a Template").click();
  const template = dialog(page).getByRole("combobox", { name: "Template" });
  await expect(template).toContainText("Base default proposal");
  await choose(template, templateId);
  await submitProposal(page);
  await expect(page).toHaveURL(madeUrl);
  await expect(page.getByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeVisible();
  await page.locator('[data-block-id="document"]').getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("region", { name: "CATERING QUOTE" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Contract" })).toBeVisible();
  await expect(page.getByRole("region", { name: "PHOTOS", exact: true })).toHaveCount(0);
});

test("Copy of a Proposal lists this lead's own with their totals, and finds another lead's by its client", async ({ page }) => {
  await seedProposals();
  await storage(page);
  await page.goto(`/#/leads/${maya.id}`);
  await openCreateProposal(page);
  await startCard(page, "Copy of a Proposal").click();
  const own = dialog(page).getByRole("list", { name: "Proposals to Copy" }).getByRole("listitem");
  await expect(own).toHaveText(["Stations menuThis lead · $8,000.00"]);
  await expect(own.getByRole("radio")).toBeChecked();
  const search = dialog(page).getByRole("searchbox", { name: "Search every proposal by title, client or event" });
  await search.fill("nobody by this name");
  await expect(dialog(page).getByText("No proposal matches.")).toBeVisible();
  await search.fill("juniper");
  const found = dialog(page).getByRole("list", { name: "Proposals Found" }).getByRole("listitem");
  await expect(found).toHaveText(["Garden menuJuniper & Co. · Harbor supper · $4,500.00"]);
  await found.getByRole("radio", { name: "Garden menu" }).check();
  await dialog(page).getByLabel("Title", { exact: true }).fill("Garden menu for the Ortizes");
  await submitProposal(page);
  await expect(page).toHaveURL(madeUrl);
  // Its price per guest for this lead's 80; the lead's first proposal stays Active.
  await page.goto(`/#/leads/${maya.id}`);
  const row = proposalsCard(page).getByRole("listitem", { name: "Garden menu for the Ortizes" });
  await expect(row).toContainText("Budget: $3,600.00");
  await expect(row).toContainText("Make Active");
});

test("a copy leaves out a retired menu item and names it on the new proposal's page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposals();
  await storage(page);
  await browserDb(async (db) => {
    const [tart] = await db.insert(s.recipes).values({ name: "Synthetic retired tart", category: "Dessert", archivedAt: new Date() }).returning();
    const [version] = await db.select().from(s.proposalVersions).where(eq(s.proposalVersions.proposalId, ids.own));
    const document = { ...version.document!, catering: { ...version.document!.catering, menuItems: [{ id: "m1", recipeId: tart.id, name: tart.name, group: "Dessert" }] } };
    await db.update(s.proposalVersions).set({ document }).where(eq(s.proposalVersions.id, version.id));
  });
  await page.goto(`/#/leads/${maya.id}`);
  await openCreateProposal(page);
  await startCard(page, "Copy of a Proposal").click();
  await submitProposal(page);
  await expect(page).toHaveURL(madeUrl);
  const notice = page.getByRole("status").filter({ hasText: "Left out of this copy" });
  await expect(notice).toContainText("Left out of this copy because they are retired: Synthetic retired tart.");
  await expectNoCrowding(notice);
  await page.setViewportSize({ width: 390, height: 700 });
  await expectNoCrowding(notice);
  await page.setViewportSize({ width: 1280, height: 800 });
  await startEditing(page);
  await expectNoCrowding(notice);
  await cancelEditing(page);
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
});

test("Import a File makes the file the first version, and a failed upload makes nothing until it is tried again", async ({ page }) => {
  await seedLeads([maya]);
  let reachable = false;
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.request().method() === "PUT" && !reachable ? route.abort("failed") : route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, body: "" }));
  await page.goto(`/#/leads/${maya.id}`);
  await openCreateProposal(page);
  await startCard(page, "Import a File").click();
  await dialog(page).getByLabel("Proposal File").setInputFiles({ name: "Outside menu.pdf", mimeType: PDF_TYPE, buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  await expect(dialog(page)).toContainText("Outside menu.pdf");
  await submitProposal(page);
  await expect(dialog(page).getByRole("alert")).toHaveText("The file couldn't reach storage. Try again, or ask an Admin to check file storage settings.");
  const made = () => browserDb((db) => db.select().from(s.proposals));
  expect(await made()).toEqual([]);
  reachable = true;
  await submitProposal(page);
  await expect(page).toHaveURL(madeUrl);
  expect(await made()).toHaveLength(1);
  const versions = await browserDb((db) => db.select().from(s.proposalVersions));
  expect(versions).toMatchObject([{ number: 1, status: "ready", docx: null, pdf: { fileName: "Outside menu.pdf" } }]);
});

test("the starts that can't be used are dimmed and say why", async ({ page }) => {
  await seedLeads([maya]);
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    await db.update(s.documentTemplates).set({ liveVersionId: null }).where(eq(s.documentTemplates.documentType, "proposal"));
  });
  await page.goto(`/#/leads/${maya.id}`);
  await openCreateProposal(page);
  await expect(startCard(page, "From a Template")).toBeDisabled();
  await expect(startCard(page, "From a Template")).toContainText("No proposal template is set up yet.");
  await expect(startCard(page, "Copy of a Proposal")).toBeDisabled();
  await expect(startCard(page, "Copy of a Proposal")).toContainText("There is no proposal to copy yet.");
  await expect(startCard(page, "Import a File")).toBeEnabled();
});

test("at 390px the four choices stack and the dialog scrolls inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  await openCard(page, "proposal");
  await openCreateProposal(page);
  await startCard(page, "Copy of a Proposal").click();
  await expect(dialog(page).getByRole("list", { name: "Proposals to Copy" })).toBeVisible();
  const cards = await Promise.all((await dialog(page).locator(".start-choice").all()).map(async (card) => (await card.boundingBox())!));
  expect(new Set(cards.map((card) => Math.round(card.x))).size).toBe(1);
  for (const [index, card] of cards.slice(1).entries()) expect(card.y).toBeGreaterThanOrEqual(cards[index].y + cards[index].height);
  const box = (await dialog(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(700);
  // The last field scrolls into reach over the fixed footer.
  const search = dialog(page).getByRole("searchbox");
  await search.scrollIntoViewIfNeeded();
  await expect(search).toBeInViewport();
  await expect(dialog(page).getByRole("button", { name: "Create Proposal" })).toBeInViewport();
  // The dialog's body is what scrolls: it holds every choice, on screen or not.
  await expectNoCrowding(dialog(page).locator(".drawer-body"));
  await expectNoCrowdingInRow(dialog(page));
});

test("the dialog and the lead page's cards don't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  await openCreateProposal(page);
  await startCard(page, "Copy of a Proposal").click();
  await expect(dialog(page).getByRole("list", { name: "Proposals to Copy" })).toBeVisible();
  await expectNoCrowding(dialog(page));
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await startEditing(page);
  for (const block of ["at-a-glance", "proposal"]) await expectNoCrowding(page.locator(`[data-block-id="${block}"]`).first());
  await cancelEditing(page);
});

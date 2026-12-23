import { Buffer } from "node:buffer";
import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { auditLog, proposalEditLocks, proposals, proposalVersions } from "../../../worker/db/schema";
import { ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { PDF_TYPE } from "../../../shared/proposals";
import type { StructuredDocument } from "../../../shared/structured-document";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";
import { syntheticScanPdf } from "../../fixtures/documents/synthetic-documents";
import { pdfProposal } from "../../fixtures/proposals/synthetic-pdf-proposal";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// As the seeded Admin: Edit on a proposal that came in as a PDF opens the
// proposal editor on what the PDF says; saving makes a new version and keeps
// the PDF. E2E has no file storage: the signed links are answered here.
const proposalId = "f0000000-0000-4000-8000-000000001026";
const versionId = "a0000000-0000-4000-8000-000000001026";

async function seedImported(page: Page, bytes: Uint8Array) {
  const file = Buffer.from(bytes);
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 45 }] });
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    await db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: versionId, proposalId, number: 1, status: "ready", completedAt: new Date(),
      pdf: { key: `proposal/${proposalId}/${versionId}/proposal.pdf`, fileName: "Gala signed.pdf", contentType: PDF_TYPE, size: file.length } });
    await db.update(proposals).set({ currentVersionId: versionId }).where(eq(proposals.id, proposalId));
  });
  const uploads: string[] = [];
  await page.route(/\.storage\.supabase\.co\//, async (route) => {
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (route.request().method() !== "PUT") return route.fulfill({ body: file, contentType: PDF_TYPE, headers });
    uploads.push(route.request().url());
    return route.fulfill({ status: 200, headers });
  });
  return uploads;
}
const versions = () => browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, proposalId)).orderBy(proposalVersions.number));
const notice = (page: Page) => page.getByRole("status").filter({ hasText: "Imported from Gala signed.pdf." });
const pressEdit = (page: Page) =>
  page.locator('[data-block-id="document"]').getByRole("link", { name: "Edit", exact: true }).click();

test("Edit on an imported PDF opens the proposal editor, and saving keeps the PDF as its version", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  const uploads = await seedImported(page, await pdfProposal("$6,000.00"));
  await page.goto(`/#/proposals/${proposalId}`);
  await pressEdit(page);
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}/edit$`));

  await expect(notice(page)).toContainText("could not be placed and are in Imported Content.");
  await expect(page.getByText("Upload a Word (.docx) version", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Menu items" }).getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "DRINKS" })).toContainText("Sparkling cider");
  await expect(page.getByRole("region", { name: "STAFFING" }).getByLabel("Position 2")).toHaveValue("Bartender");
  await expect(page.getByRole("textbox", { name: "Text of Imported Content" })).toContainText("Parking is behind the example hall.");
  // The PDF prints another total than its own lines come to.
  const totals = page.getByRole("status").filter({ hasText: "The PDF's total is $6,000.00, and this proposal comes to $5,244.22." });
  await expect(totals).toBeVisible();
  await totals.getByRole("button", { name: "Dismiss" }).click();
  await expect(totals).toHaveCount(0);
  await notice(page).getByRole("button", { name: "View original" }).click();
  await expect(page.getByRole("complementary", { name: "Original PDF" }).getByRole("img", { name: "Page 1 of 2" })).toBeVisible();

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`), { timeout: 30_000 });
  expect(uploads).toHaveLength(2);
  const [first, second, ...more] = await versions();
  expect(more).toEqual([]);
  expect([first.document, first.docx, first.pdf?.fileName]).toEqual([null, null, "Gala signed.pdf"]);
  const saved = second.document as StructuredDocument;
  expect(saved.catering.menuItems.map((item) => item.name)).toEqual(["Mini crab cakes", "Mock spring rolls (vegan)", "Pretend herb chicken"]);
  expect(saved.customSections.map((section) => section.title)).toEqual(["Imported Content"]);

  // The imported PDF is still listed, and opens: More › History.
  await choose(page.locator('[data-page-header="proposals.detail"]').getByRole("combobox", { name: "More" }), { label: "History" });
  const list = page.getByRole("dialog", { name: "History of Gala proposal" }).getByRole("list", { name: "Versions" });
  await expect(list).toContainText("Version 2 (current)");
  const imported = list.getByRole("link", { name: "Gala signed.pdf" });
  const href = await imported.getAttribute("href");
  expect(await page.evaluate(async (url) => (await (await fetch(url!)).text()).slice(0, 4), href)).toBe("%PDF");
});

test("opening an imported proposal to read it, and leaving, saves and logs nothing", async ({ page }) => {
  const uploads = await seedImported(page, await pdfProposal());
  const logged = () => browserDb((db) => db.select({ id: auditLog.id }).from(auditLog));
  const before = await logged();
  await page.goto(`/#/proposals/${proposalId}`);
  await page.getByLabel("Proposal PDF").scrollIntoViewIfNeeded();
  await expect(page.getByRole("img", { name: "Page 1 of 2" })).toBeVisible();
  await page.goto("/#/proposals");
  await expect(page.locator('[data-page-header="proposals.library"]')).toBeVisible();
  expect(uploads).toEqual([]);
  expect(await versions()).toHaveLength(1);
  expect(await logged()).toEqual(before);
  expect(await browserDb((db) => db.select().from(proposalEditLocks))).toEqual([]);
});

test("a PDF with no text opens an empty proposal with a note, the PDF beside it", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedImported(page, await syntheticScanPdf());
  await page.goto(`/#/proposals/${proposalId}/edit`);
  await expect(page.getByRole("status").filter({ hasText: "Nothing could be read from Gala signed.pdf" })).toBeVisible();
  await expect(page.getByText("No menu items yet.")).toBeVisible();
  const original = page.getByRole("complementary", { name: "Original PDF" });
  await expect(original.getByRole("img", { name: "Page 1 of 1" })).toBeVisible();
  // Beside the document, not under it.
  const [sections, beside] = [(await page.locator(".structured-editor-blocks").boundingBox())!, (await original.boundingBox())!];
  expect(beside.x).toBeGreaterThanOrEqual(sections.x + sections.width);
  await startEditing(page);
  await expect(original).toBeVisible();
  await expectNoCrowding(page.getByRole("status").filter({ hasText: "Nothing could be read" }));
  await expectNoCrowding(page.getByRole("region", { name: "CATERING QUOTE" }));
  await expectNoCrowding(original);
});

test("an imported PDF in the editor stays uncrowded at 1280×800 with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedImported(page, await pdfProposal("$6,000.00"));
  await page.goto(`/#/proposals/${proposalId}/edit`);
  const totals = page.getByRole("status").filter({ hasText: "The PDF's total is" });
  const uncrowded = async () => {
    await expect(notice(page)).toBeVisible();
    await expectNoCrowding(notice(page));
    await expectNoCrowding(totals);
    // The sections' heads hold the chip that says what was read from the PDF.
    for (const name of ["CATERING QUOTE", "DRINKS"]) {
      const section = page.getByRole("region", { name, exact: true });
      await expect(section.getByText("Read from the PDF")).toBeVisible();
      await expectNoCrowding(section);
    }
  };
  await uncrowded();
  await startEditing(page);
  await uncrowded();
});

import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { approvalRequests, proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { syntheticProposalTemplate, TEMPLATE_MENU_LINE } from "../../fixtures/proposals/synthetic-proposal-template";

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

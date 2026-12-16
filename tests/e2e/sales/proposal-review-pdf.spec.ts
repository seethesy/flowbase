import { choose } from "../dropdown";
import { Buffer } from "node:buffer";
import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { PDF_TYPE } from "../../../shared/proposals";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper } from "../fixtures";
import { syntheticPdf } from "../../fixtures/documents/synthetic-documents";
import { syntheticBulletedProposal } from "../../fixtures/documents/synthetic-proposals";

// A version uploaded as a PDF only (no Word file) opens the
// review with its fields read from the PDF. Synthetic file only (ADR-27).
const proposalId = "c3000000-0000-4000-8000-000000005091";
const versionId = "c3000000-0000-4000-8000-000000005092";

test("a PDF-only proposal version opens the review with its fields filled", async ({ page }) => {
  const pdf = Buffer.from(await syntheticPdf(syntheticBulletedProposal("•")));
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Holiday proposal", stage: "p_creation" });
    await db.insert(s.proposalVersions).values({ id: versionId, proposalId, number: 1, status: "ready",
      pdf: { key: `proposal/${proposalId}/${versionId}/proposal.pdf`, fileName: "proposal.pdf", contentType: PDF_TYPE, size: pdf.length }, completedAt: new Date() });
    await db.update(s.proposals).set({ currentVersionId: versionId }).where(eq(s.proposals.id, proposalId));
  });
  await page.route(/proposal\.pdf\?/, (route) => route.fulfill({ status: 200, body: pdf, contentType: PDF_TYPE, headers: { "access-control-allow-origin": "*" } }));
  await page.goto(`/#/proposals/${proposalId}`);
  // The review opens from More › Request approval.
  await choose(page.getByRole("combobox", { name: "More" }), { label: "Request approval" });
  const main = page.getByRole("dialog", { name: "Review the proposal for approval" });
  await expect(main.getByRole("heading", { name: "Review and map" })).toBeVisible();
  await expect(main.getByLabel("Client", { exact: true })).toHaveValue("Morgan Testwell");
  await expect(main.getByLabel("Email", { exact: true })).toHaveValue("morgan@example.test");
  await expect(main.getByLabel("Guest count", { exact: true })).toHaveValue("45");
  await expect(main.getByLabel("Proposal total (USD) *")).toHaveValue("8770.30");
  await expect(main.getByRole("region", { name: "Proposal document" })).toContainText("CATERING QUOTE");
});

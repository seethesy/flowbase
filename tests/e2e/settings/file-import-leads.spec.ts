import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { PDF_TYPE } from "../../../shared/proposals";
import { syntheticPdf, syntheticScanPdf } from "../../fixtures/documents/synthetic-documents";
import { syntheticBulletedProposal } from "../../fixtures/documents/synthetic-proposals";

// Past proposals imported as PDF only, each file's read status,
// an unmatched file creating its lead with fields read from the file,
// the full proposal review from the row and the summary with
// "Created lead", downloadable as CSV. Synthetic files only (ADR-27).
// E2E has no file storage: completing an upload makes the version row the
// worker would, so the reviewed mapping saves on it. Signed in as a
// Software Engineer, who runs imports.
test.use({ signInAs: "software_engineer" });

async function mockProposalStorage(page: Page) {
  let next = 0;
  await page.route("**/storage-mock/**", (route) => route.fulfill({ status: 200 }));
  await page.route(/\/api\/proposals\/[^/]+\/versions/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , proposalId, , versionId, action] = url.pathname.split("/");
    if (!versionId) {
      next += 1;
      const id = `00000000-0000-4000-8000-0000000051${String(next).padStart(2, "0")}`;
      return route.fulfill({ status: 201, json: { versionId: id, expiresAt: new Date(Date.now() + 300_000).toISOString(),
        uploads: [{ name: "pdf", url: `${url.origin}/storage-mock/${proposalId}.pdf`, headers: { "Content-Type": PDF_TYPE } }] } });
    }
    if (action === "complete") {
      await browserDb(async (db) => {
        const existing = await db.select({ id: s.proposalVersions.id }).from(s.proposalVersions).where(eq(s.proposalVersions.proposalId, proposalId));
        await db.insert(s.proposalVersions).values({ id: versionId, proposalId, number: existing.length + 1, status: "ready", completedAt: new Date(),
          pdf: { key: `proposal/${proposalId}/${versionId}/proposal.pdf`, fileName: "proposal.pdf", contentType: PDF_TYPE, size: 1 } });
        await db.update(s.proposals).set({ currentVersionId: versionId }).where(eq(s.proposals.id, proposalId));
      });
      const response = await page.request.get(`${url.origin}/api/proposals/${proposalId}`, { headers: { authorization: request.headers().authorization ?? "" } });
      return route.fulfill({ response });
    }
    return route.fulfill({ json: { id: versionId, cancelled: true } });
  });
}

test("PDF-only past proposals: read status, a new lead from the file, its review, and the summary", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await mockProposalStorage(page);
  await page.goto("/#/settings/imports/files/proposals");
  await page.getByLabel("Proposal Files").setInputFiles([
    { name: "Holiday Party.pdf", mimeType: PDF_TYPE, buffer: Buffer.from(await syntheticPdf(syntheticBulletedProposal("•"))) },
    { name: "Old scan.pdf", mimeType: PDF_TYPE, buffer: Buffer.from(await syntheticScanPdf()) },
  ]);
  const review = page.getByRole("table", { name: "Proposal Files" });
  const holiday = review.getByRole("row", { name: "Holiday Party.pdf", exact: true });
  const scan = review.getByRole("row", { name: "Old scan.pdf", exact: true });

  // PDF-only files are accepted and each says what was read.
  await expect(holiday).toContainText(/Read \(\d+ of \d+ fields found\)/);
  await expect(scan).toContainText("Couldn't read (no text layer)");

  // No event matches, so the file creates its lead, prefilled from the PDF.
  await expect(holiday.getByRole("combobox", { name: "Event for Holiday Party.pdf" })).toContainText("Create New Lead");
  await expect(holiday.getByRole("combobox", { name: "Lead Status for Holiday Party.pdf" })).toContainText("P Creation");
  const lead = review.getByRole("group", { name: "New Lead for Holiday Party.pdf" });
  await expect(lead.getByLabel("Client for Holiday Party.pdf")).toHaveValue("Morgan Testwell");
  await expect(lead.getByLabel("Email for Holiday Party.pdf")).toHaveValue("morgan@example.test");
  await expect(lead.getByLabel("Date for Holiday Party.pdf")).toHaveValue("2026-12-05");
  await expect(lead.getByLabel("Guests for Holiday Party.pdf")).toHaveValue("45");
  // Title and date are required.
  await lead.getByLabel("Title for Holiday Party.pdf").fill("");
  await expect(lead.getByRole("alert")).toHaveText("The new lead needs a title.");
  await lead.getByLabel("Title for Holiday Party.pdf").fill("Testwell Holiday Party");
  await expect(lead.getByRole("alert")).toHaveCount(0);
  // The scan gave no date; it is skipped.
  await expect(review.getByRole("group", { name: "New Lead for Old scan.pdf" }).getByRole("alert")).toHaveText("The new lead needs a date.");
  await page.getByRole("button", { name: "Import Proposals" }).click();
  await expect(page.getByText("Give every new lead a title and a date before importing.")).toBeVisible();
  await choose(scan.getByRole("combobox", { name: "Event for Old scan.pdf" }), "skip");

  // The row opens the full proposal review.
  await holiday.getByRole("button", { name: "Review Holiday Party.pdf" }).click();
  const drawer = page.getByRole("dialog", { name: "Review Holiday Party.pdf" });
  // Its text shows what the drawer holds when the review isn't there.
  await expect(drawer).toContainText("Review and Map", { timeout: 15_000 });
  await expect(drawer.getByLabel("Proposal Total (USD) *")).toHaveValue("8770.30");
  await expect(drawer.getByLabel("Client", { exact: true })).toHaveValue("Morgan Testwell");
  await expect(drawer.getByRole("region", { name: "Proposal Document" })).toContainText("CATERING QUOTE");
  await drawer.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Import Proposals" }).click();
  // The summary counts and lists the created lead, and downloads as CSV.
  await expect(page.getByRole("status").filter({ hasText: "created" })).toHaveText("1 lead created, 0 created, 0 versions added, 0 replaced, 1 skipped, 0 failed.");
  const summary = page.getByRole("table", { name: "Import Summary" });
  await expect(summary.getByRole("row", { name: /Holiday Party\.pdf/ })).toContainText("Created Lead");
  await expect(summary.getByRole("row", { name: /Holiday Party\.pdf/ })).toContainText("Testwell Holiday Party");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download Summary (CSV)" }).click()]);
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("Holiday Party.pdf");
  expect(csv).toContain("Created Lead");

  // The lead at P Creation, its new client, its proposal and the reviewed mapping.
  const [created] = await browserDb((db) => db.select({ id: s.leads.id, status: s.leads.status, guestCount: s.leads.guestCount, clientId: s.leads.clientId })
    .from(s.leads).where(eq(s.leads.eventName, "Testwell Holiday Party")));
  expect(created).toMatchObject({ status: "p_creation", guestCount: 45 });
  const [client] = await browserDb((db) => db.select({ name: s.clients.name }).from(s.clients).where(eq(s.clients.id, created.clientId!)));
  expect(client.name).toBe("Morgan Testwell");
  const proposals = await browserDb((db) => db.select({ id: s.proposals.id }).from(s.proposals).where(eq(s.proposals.leadId, created.id)));
  expect(proposals).toHaveLength(1);
  const mappings = await browserDb((db) => db.select({ data: s.proposalMappings.data }).from(s.proposalMappings).where(eq(s.proposalMappings.proposalId, proposals[0].id)));
  expect(mappings.map((row) => row.data.totalCents)).toEqual([877030]);
});

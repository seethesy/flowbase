import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { syntheticProposalTemplate } from "../../fixtures/proposals/synthetic-proposal-template";

// As the seeded Admin: a proposal version with only a .docx downloads
// as Word (the stored file) and as a PDF made in the browser, under the event's
// name, and nothing but the stored file is requested. E2E has no
// file storage, so the signed storage link is answered here.

const gala = { proposal: "f0000000-0000-4000-8000-000000000402", v1: "a0000000-0000-4000-8000-000000004021" };
const template = Buffer.from(syntheticProposalTemplate());

async function seedProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: gala.v1, proposalId: gala.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: template.length } });
    await db.update(proposals).set({ currentVersionId: gala.v1 }).where(eq(proposals.id, gala.proposal));
  });
}

// Every request the page makes to another host, other than the stored file.
function outsideRequests(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (["data:", "blob:"].includes(url.protocol)) return;
    if (url.origin === new URL(page.url()).origin) return;
    if (url.hostname.endsWith(".storage.supabase.co") && url.pathname.includes("/proposal/gala/v1/")) return;
    seen.push(request.url());
  });
  return seen;
}

test("downloads a .docx-only proposal version as Word and as a browser-made PDF", async ({ page }) => {
  // Laying the .docx out and drawing its pages takes longer than a usual step.
  test.setTimeout(120_000);
  await seedProposal();
  await page.route(/\.storage\.supabase\.co\/.*proposal\/gala\/v1\/proposal\.docx/, (route) =>
    route.fulfill({ body: template, contentType: DOCX_TYPE, headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto(`/#/proposals/${gala.proposal}`);
  const drawer = page.locator("#main-content");
  const menu = drawer.locator(".download-menu").first();
  const outside = outsideRequests(page);

  await menu.getByLabel("Download Gala proposal v1", { exact: true }).click();
  await expect(menu.getByText("The PDF is made in your browser")).toBeVisible();
  const [word] = await Promise.all([page.waitForEvent("download"), menu.getByRole("button", { name: "Word (.docx)" }).click()]);
  expect(word.suggestedFilename()).toBe("Fall gala - Proposal v1.docx");
  expect(Buffer.compare(await readFile((await word.path())!), template)).toBe(0);

  await menu.getByLabel("Download Gala proposal v1", { exact: true }).click();
  const [pdf] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), menu.getByRole("button", { name: "PDF" }).click()]);
  expect(pdf.suggestedFilename()).toBe("Fall gala - Proposal v1.pdf");
  const bytes = await readFile((await pdf.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  // A real PDF of Letter pages.
  const made = await PDFDocument.load(bytes);
  expect(made.getPageCount()).toBeGreaterThanOrEqual(1);
  expect(made.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  // No conversion service; only the stored file was fetched.
  expect(outside).toEqual([]);

  // Each version has the menu too.
  await expect(drawer.getByRole("list", { name: "Versions" }).getByLabel("Download Gala proposal v1", { exact: true })).toBeVisible();
});

import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, leadIdOf, seedRecords } from "../database";
import type { Bindings } from "../../../worker/bindings";
import { attachments, clientContacts, contracts, leads, proposals, proposalSignatures, proposalVersions } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { registerIngestProcessing } from "../../../worker/ingest/receipts";
import { JobRegistry, runDueJobs } from "../../../worker/jobs/queue";
import { PDF_TYPE } from "../../../shared/proposals";

// Sending a proposal for signature. The test Worker stands in for DocuSign, and
// the signed storage links are answered here.

const proposalId = "f0000000-0000-4000-8000-000000000630";
const versionIds = ["a0000000-0000-4000-8000-000000006301", "a0000000-0000-4000-8000-000000006302"];
const header = (page: Page) => page.locator('[data-page-header="proposals.detail"]');
const more = (page: Page) => header(page).getByRole("combobox", { name: "More", exact: true });
const strip = (page: Page) => page.getByRole("region", { name: "Signature" });

const version = (index: number, size: number) => ({
  id: versionIds[index], proposalId, number: index + 1, status: "ready" as const, completedAt: new Date(),
  pdf: { key: `proposal/${proposalId}/${versionIds[index]}/proposal.pdf`, fileName: "Gala.pdf", contentType: PDF_TYPE, size },
});

// The gala's lead at P Creation, with one version of its proposal. Answers what
// was uploaded.
async function seed(page: Page) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]).drawText(`Client signature ${"_".repeat(32)}   Date ${"_".repeat(14)}`, { x: 72, y: 300, size: 10, font });
  const pdf = Buffer.from(await doc.save());
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.update(leads).set({ status: "negotiation" }).where(eq(leads.id, leadIdOf(fallGala().id)));
    await db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true });
    await db.insert(proposalVersions).values(version(0, pdf.length));
    await db.update(proposals).set({ currentVersionId: versionIds[0] }).where(eq(proposals.id, proposalId));
  });
  const uploads: string[] = [];
  await page.route(/\.storage\.supabase\.co\//, (route) => {
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (route.request().method() !== "PUT") return route.fulfill({ body: pdf, contentType: PDF_TYPE, headers });
    uploads.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 200, headers });
  });
  return { uploads };
}
const open = async (page: Page) => {
  await page.goto(`/#/proposals/${proposalId}`);
  await expect(header(page).getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
};
const send = async (page: Page) => {
  await choose(more(page), { label: "Send for signature" });
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("olivia@juniper.example");
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(strip(page).getByTestId("signature-status").first()).toHaveText("Sent", { timeout: 30_000 });
};
// DocuSign's signed message about the newest envelope, sent to the test Worker,
// and the job it queues. The key is the one in tests/e2e/wrangler.jsonc.
const docusignSays = async (page: Page, event: string) => {
  const [row] = await browserDb((db) => db.select().from(proposalSignatures).where(eq(proposalSignatures.proposalId, proposalId)));
  const body = JSON.stringify({ event, generatedDateTime: new Date().toISOString(), data: { envelopeId: row.envelopeId } });
  const response = await page.request.post("/api/ingest/docusign", {
    data: Buffer.from(body),
    headers: { "Content-Type": "application/json", "X-DocuSign-Signature-1": createHmac("sha256", "connect-key").update(body).digest("base64") },
  });
  expect(response.status()).toBe(202);
  const env: Bindings = {
    ASSETS: { fetch }, DOCUSIGN_ENGINE: "test",
    FILES: { head: async () => null, delete: async () => undefined, put: async () => undefined },
  };
  await browserDb((db) => runDueJobs(db, registerIngestProcessing(new JobRegistry()), { maxAttempts: 1, batchSize: 200, env }));
};

test("sending a proposal for signature shows Sent, and signing it closes the lead with the signed PDF", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { uploads } = await seed(page);
  await open(page);
  await send(page);
  expect(uploads).toHaveLength(1);
  await expect(strip(page)).toContainText("Version 1 for signature by");
  const [request] = await browserDb((db) => db.select().from(proposalSignatures));
  expect(request).toMatchObject({ versionId: versionIds[0], signerEmail: "olivia@juniper.example", status: "sent" });
  // The fields are on the document's own signature line.
  expect(request.fields.signature).toMatchObject({ page: 1, y: 792 - 300 - 32 });

  await startEditing(page);
  await expectNoCrowding(page.locator('#main-content [data-block-id="document"]'));
  await cancelEditing(page);

  await docusignSays(page, "envelope-completed");
  await page.reload();
  await expect(strip(page).getByTestId("signature-status")).toHaveText("Signed");
  await expect(strip(page).getByRole("link", { name: "Open signed PDF" })).toHaveAttribute("href", /signed\.pdf/);
  await browserDb(async (db) => {
    const [lead] = await db.select().from(leads).where(eq(leads.id, leadIdOf(fallGala().id)));
    expect(lead.status).toBe("closed");
    const [contract] = await db.select().from(contracts).where(eq(contracts.proposalId, proposalId));
    const [file] = await db.select().from(attachments).where(eq(attachments.id, contract.attachmentId!));
    expect(file).toMatchObject({ docType: "contract", recordId: lead.id });
  });
});

test("a declined one shows Declined, and a newer version says the sent one isn't active", async ({ page }) => {
  await seed(page);
  await open(page);
  await send(page);
  await browserDb(async (db) => {
    await db.insert(proposalVersions).values(version(1, 100));
    await db.update(proposals).set({ currentVersionId: versionIds[1] }).where(eq(proposals.id, proposalId));
  });
  await page.reload();
  await expect(strip(page)).toContainText("Version 1, the one sent for signature, isn't the active version.");
  await docusignSays(page, "envelope-declined");
  await page.reload();
  await expect(strip(page).getByTestId("signature-status")).toHaveText("Declined");
  await expect(strip(page)).not.toContainText("isn't the active version");
  const [lead] = await browserDb((db) => db.select().from(leads).where(eq(leads.id, leadIdOf(fallGala().id))));
  expect(lead.status).toBe("negotiation");
});

test("with no client email there is no Send for signature", async ({ page }) => {
  await seed(page);
  await browserDb((db) => db.update(clientContacts).set({ email: "" }).where(eq(clientContacts.clientId, juniper().id)));
  await open(page);
  await expect.poll(() => optionTexts(more(page))).toEqual(["Upload new version", "History", "Delete"]);
});

databaseTest("a salesperson has no Send for signature", async ({ page }) => {
  await seed(page);
  const salesperson = seedUsers.find((user) => user.role === "salesperson")!.id;
  await browserDb((db) => db.update(leads).set({ assignedSalespersonId: salesperson }).where(eq(leads.id, leadIdOf(fallGala().id))));
  await mockBrowserAuth(page, { userId: salesperson });
  await open(page);
  await expect.poll(() => optionTexts(more(page))).toContain("Upload new version");
  expect(await optionTexts(more(page))).not.toContain("Send for signature");
});

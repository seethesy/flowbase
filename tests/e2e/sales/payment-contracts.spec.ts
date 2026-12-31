import { test, expect } from "../auth-fixture";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { attachments, contracts, payments, paymentScheduleItems, proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";

// Sales › Payment and Sales › Contracts with rows, on the real Worker and
// database, also at 1280 with the page editor open.

const ids = { proposal: "f0000000-0000-4000-8000-000000000611", version: "a0000000-0000-4000-8000-000000000611", file: "a0000000-0000-4000-8000-000000000612" };

test("Payment shows what is due and what came in, with what each scheduled payment still owes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(paymentScheduleItems).values([
      { eventId: fallGala().id, kind: "deposit", amountCents: 100_000, dueDate: "2026-10-01" },
      { eventId: fallGala().id, kind: "balance", amountCents: 250_000, dueDate: "2026-11-10" },
    ]);
    await db.insert(payments).values({ eventId: fallGala().id, method: "check", amountCents: 150_000, receivedOn: "2026-10-05" });
  });
  await page.goto("/#/leads/payment");
  const rows = page.getByRole("table").locator("tbody tr");
  // The latest day first: what is due or was received, paid and left to pay.
  await expect(rows).toHaveText([
    /Fall gala.*Nov 10, 2026\$2,500\.00\$500\.00\$2,000\.00$/,
    /Fall gala.*Oct 5, 2026\$1,500\.00\$1,500\.00\$0\.00$/,
    /Fall gala.*Oct 1, 2026\$1,000\.00\$1,000\.00\$0\.00$/,
  ]);
  await expect(page.getByRole("button", { name: /Load More|Loading/ })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.getByRole("table"));
  await cancelEditing(page);
});

test("Contracts shows each signed proposal with its file", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const leadId = leadIdOf(fallGala().id);
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: ids.proposal, leadId, clientId: juniper().id, title: "Gala proposal", active: true });
    await db.insert(proposalVersions).values({ id: ids.version, proposalId: ids.proposal, number: 1, status: "ready", completedAt: new Date("2026-10-20T15:00:00Z"),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala v1.docx", contentType: DOCX_TYPE, size: 10 } });
    await db.insert(attachments).values({ id: ids.file, documentId: ids.file, recordType: "lead", recordId: leadId, fileName: "Signed contract.pdf", docType: "contract", status: "ready", variants: [] });
    await db.insert(contracts).values({ eventId: fallGala().id, proposalId: ids.proposal, versionId: ids.version, signedAt: new Date("2026-11-05T17:00:00Z"), clientSigner: "Client", salespersonSigner: "Salesperson", attachmentId: ids.file });
  });
  await page.goto("/#/leads/contracts");
  const row = page.getByRole("table").locator("tbody tr");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Gala proposal");
  await expect(row).toContainText("Nov 5, 2026");
  await expect(row.getByRole("button", { name: "Open File" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Load More|Loading/ })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.getByRole("table"));
  await cancelEditing(page);
});

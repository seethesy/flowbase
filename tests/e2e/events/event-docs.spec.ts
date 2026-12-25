import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openEventHistory } from "../event-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { DOCX_TYPE, PDF_TYPE } from "../../../shared/proposals";

// The Documents menu of the event's proposal, BEO and invoice pages (here the
// BEO's, and the invoice's where the BEO is missing). Its Proposal, Contract,
// Payment and BEO rows open the document when there is one and are greyed out
// when there isn't. The menu also has the Invoice, and a missing Proposal, BEO
// or Invoice is made on click.
const labels: Record<string, string> = { proposal: "Active Proposal", contract: "Contract", payment: "Payment", beo: "BEO", invoice: "Invoice" };
const button = (page: import("@playwright/test").Page, type: string) => page.getByRole("option", { name: new RegExp(`^${labels[type]}`) });
const openDocs = (page: import("@playwright/test").Page) => page.getByRole("combobox", { name: "Documents", exact: true }).click();
const ids = {
  proposal: "f0000000-0000-4000-8000-000000000379",
  version: "a0000000-0000-4000-8000-000000003791",
  older: "f0000000-0000-4000-8000-000000000447",
  contractFile: "c0000000-0000-4000-8000-000000000447",
};

// The event's BEO page, with the menu open.
const seedBeo = () => browserDb(async (db) => (await db.insert(s.beos).values({ eventId: fallGala().id }).returning())[0]);
async function openDocsOnBeo(page: import("@playwright/test").Page, beo: { id: string }) {
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  await openDocs(page);
}
// The invoice page of an event with no BEO, with the menu open.
async function openDocsOnInvoice(page: import("@playwright/test").Page) {
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  const made = await ensure(page, fallGala().id, "invoice");
  expect(made.status).toBe(200);
  await page.goto(`/#${made.url}`);
  await openDocs(page);
}

async function seedDocuments({ contract = false } = {}) {
  return browserDb(async (db) => {
    // Two proposals: the older one is not Active.
    await db.insert(s.proposals).values({ id: ids.older, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Older proposal",
      active: false, createdAt: new Date("2026-08-01T12:00:00Z") });
    await db.insert(s.proposals).values({ id: ids.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true });
    await db.insert(s.proposalVersions).values({ id: ids.version, proposalId: ids.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: 10 },
      pdf: { key: "proposal/gala/v1/proposal.pdf", fileName: "Gala.pdf", contentType: PDF_TYPE, size: 10 } });
    await db.update(s.proposals).set({ currentVersionId: ids.version }).where(eq(s.proposals.id, ids.proposal));
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id }).returning();
    if (contract) {
      await db.insert(s.paymentScheduleItems).values({ eventId: fallGala().id, kind: "deposit", label: "Deposit", amountCents: 50_000, dueDate: "2026-10-01" });
      await db.insert(s.attachments).values({ id: ids.contractFile, documentId: ids.contractFile, recordType: "event", recordId: fallGala().id,
        fileName: "Signed contract.pdf", displayName: "Signed contract", docType: "contract", status: "ready",
        variants: [{ name: "original", key: "contracts/gala/signed.pdf", contentType: PDF_TYPE, size: 10 }] });
      await db.insert(s.contracts).values({ eventId: fallGala().id, proposalId: ids.proposal, versionId: ids.version,
        signedAt: new Date("2026-09-01T16:00:00Z"), clientSigner: "Sample Client", salespersonSigner: "Sample Seller",
        attachmentId: ids.contractFile });
    }
    return beo;
  });
}

test("an event with only its BEO: Contract and Payment are None yet, Proposal and Invoice can be made", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnBeo(page, await seedBeo());
  for (const type of ["contract", "payment"]) {
    await expect(button(page, type)).toHaveAttribute("aria-disabled", "true");
    await expect(button(page, type)).toContainText("None yet");
  }
  for (const type of ["proposal", "invoice"]) {
    await expect(button(page, type)).not.toHaveAttribute("aria-disabled", "true");
    await expect(button(page, type)).toContainText("Not created yet");
    await expect(button(page, type).locator(".event-doc-create-button")).toHaveText("Create");
  }
});

test("Proposal and BEO are white, Contract and Payment grey; a grey button does nothing", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const beo = await seedDocuments();
  await openDocsOnBeo(page, beo);
  await expect(button(page, "beo")).not.toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "contract")).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "contract")).toContainText("None yet");
  await expect(button(page, "payment")).toHaveAttribute("aria-disabled", "true");

  // A grey button stays put.
  // eslint-disable-next-line playwright/no-force-option -- Pressing a grey button must do nothing, and Playwright presses an aria-disabled element only when forced.
  await button(page, "contract").click({ force: true });
  await expect(page).toHaveURL(new RegExp(`/beo/${beo.id}$`));

  // Proposal opens the Active proposal's page, not the older one.
  await button(page, "proposal").click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${ids.proposal}$`));
});

test("Contract opens the signed contract in the document view, with no download", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnBeo(page, await seedDocuments({ contract: true }));
  let downloaded = false;
  page.on("download", () => { downloaded = true; });
  await button(page, "contract").click();
  await expect(page).toHaveURL(new RegExp(`#/documents/${ids.contractFile}$`));
  await expect(page.getByText("Signed contract").first()).toBeVisible();
  expect(downloaded).toBe(false);
});

databaseTest("a viewer who can't see payments doesn't get a Payment button", async ({ page }) => {
  // The event's production lead opens the event but not its financials.
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await mockBrowserAuth(page, { userId: lead.id });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), productionLeadId: lead.id }] });
  await openDocsOnBeo(page, await seedDocuments({ contract: true }));
  await expect(button(page, "beo")).toBeVisible();
  await expect(button(page, "payment")).toHaveCount(0);
});


test("Payment opens the event page's Financials card even when Cards hid it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const beo = await seedDocuments({ contract: true });
  await browserDb((db) => db.insert(s.eventCardChoices).values({ eventId: fallGala().id, cardId: "financials", shown: false }));
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(page.locator('[data-block-id="financials"]')).toHaveCount(0);
  await openDocsOnBeo(page, beo);
  await button(page, "payment").click();
  await expect(page.locator('[data-block-id="financials"]')).toContainText("Payment History");
  await expect(page.getByRole("button", { name: "Fold Financials", exact: true })).toBeVisible();
});

// A missing Proposal, BEO or Invoice is made from the menu.
// The ensure route as the signed-in page calls it.
const ensure = (page: import("@playwright/test").Page, id: string, type: string) => page.evaluate(async ({ id, type }) => {
  const token = JSON.parse(localStorage.getItem("sb-test-auth-token")!).access_token;
  const response = await fetch(`/api/events/${id}/docs/${type}/ensure`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}" });
  return { status: response.status, url: response.ok ? ((await response.json()) as { url: string }).url : null };
}, { id, type });
const count = (table: typeof s.proposals | typeof s.beos | typeof s.invoices, eventId: string) =>
  browserDb(async (db) => (await db.select({ id: table.id }).from(table)
    .where(table === s.proposals ? eq(s.proposals.leadId, leadIdOf(eventId)) : eq((table as typeof s.beos).eventId, eventId))).length);

test("Invoice is made from the BEO page's menu, and BEO from the invoice's", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnInvoice(page);
  await button(page, "beo").click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/[0-9a-f-]+$`));
  expect(await count(s.beos, fallGala().id)).toBe(1);
  await openDocs(page);
  await expect(button(page, "beo")).not.toContainText("Not created yet");

  // With the invoice gone, the BEO page makes it.
  await browserDb((db) => db.delete(s.invoices).where(eq(s.invoices.eventId, fallGala().id)));
  await page.reload();
  await openDocs(page);
  await button(page, "invoice").click();
  await expect(page).toHaveURL(/#\/sales\/invoices\/[0-9a-f-]+$/);
  expect(await count(s.invoices, fallGala().id)).toBe(1);
});

test("two clicks at once still leave one proposal, one BEO and one invoice", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnInvoice(page);
  // A double click on the row: both clicks land before the menu closes.
  await button(page, "beo").evaluate((row: HTMLElement) => { row.click(); row.click(); });
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/[0-9a-f-]+$`));
  expect(await count(s.beos, fallGala().id)).toBe(1);

  // Two browsers at the same moment: the same request twice, in parallel.
  for (const type of ["proposal", "beo", "invoice"]) {
    const [first, second] = await Promise.all([ensure(page, fallGala().id, type), ensure(page, fallGala().id, type)]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.url).toBe(first.url);
  }
  expect(await count(s.proposals, fallGala().id)).toBe(1);
  expect(await count(s.beos, fallGala().id)).toBe(1);
  expect(await count(s.invoices, fallGala().id)).toBe(1);
});

databaseTest("a viewer who can't make a document sees no row for it and makes nothing", async ({ page }) => {
  // The production lead opens the BEO but may not make a document (no
  // events.write), and sees no Proposal or Invoice rows at all.
  const kitchenLead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await mockBrowserAuth(page, { userId: kitchenLead.id });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), productionLeadId: kitchenLead.id }] });
  await openDocsOnBeo(page, await seedBeo());
  await expect(button(page, "beo")).toBeVisible();
  await expect(button(page, "proposal")).toHaveCount(0);
  await expect(button(page, "invoice")).toHaveCount(0);
  await browserDb((db) => db.delete(s.beos).where(eq(s.beos.eventId, fallGala().id)));
  expect((await ensure(page, fallGala().id, "beo")).status).toBe(403);
  expect(await count(s.beos, fallGala().id)).toBe(0);
});

test("the event's History says who made a document", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnBeo(page, await seedBeo());
  await button(page, "invoice").click();
  await expect(page).toHaveURL(/#\/sales\/invoices\/[0-9a-f-]+$/);
  await page.goto(`/#/events/${fallGala().id}`);
  const entry = (await openEventHistory(page)).locator("li.event-history-entry").filter({ hasText: "created the invoice" });
  await expect(entry.locator(".event-history-who")).toHaveText("Test Admin");
});

test("the Documents menu's one-line rows at 1280×800 are uncrowded, and so is the Documents control with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnBeo(page, await seedBeo());
  for (const type of ["proposal", "beo", "invoice", "contract", "payment"]) await expectNoCrowding(button(page, type).locator(".event-doc-row"));
  await page.keyboard.press("Escape");
  // In the page editor a click on the header selects it, so the
  // menu stays shut; the control itself must still fit beside the editor panel.
  await startEditing(page);
  await expectNoCrowding(page.getByRole("combobox", { name: "Documents", exact: true }));
});

// Each row is one line - name, state and, for a document the
// viewer can make, a small "+ Create" button. Rows that can open or be made
// come first; Contract and Payment ("None yet") sit below a divider.
const lineHeight = async (row: import("@playwright/test").Locator) => {
  const box = await row.locator(".event-doc-row").boundingBox();
  const size = await row.locator(".event-doc-name").evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.4);
  return { height: box!.height, line: size };
};

test("Proposal and Invoice rows are one line with + Create, hovered or not", async ({ page, isMobile }) => {
  test.skip(isMobile, "Hover is a desktop check.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnBeo(page, await seedBeo());
  for (const type of ["proposal", "invoice"]) {
    const row = button(page, type);
    await expect(row.locator(".event-doc-create-button")).toBeVisible();
    await expect(row.locator(".event-doc-create-button")).toHaveText("Create");
    const before = await lineHeight(row);
    expect(before.height).toBeLessThan(before.line * 2);
    await row.hover();
    const after = await lineHeight(row);
    expect(after.height).toBe(before.height);
    await expect(row.locator(".event-doc-create-button")).toBeVisible();
  }
});

test("Contract and Payment show None yet with no button, below the divider", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnBeo(page, await seedBeo());
  for (const type of ["contract", "payment"]) {
    await expect(button(page, type)).toContainText("None yet");
    await expect(button(page, type).locator(".event-doc-create-button")).toHaveCount(0);
  }
  await expect(page.getByRole("option").locator(".event-doc-name")).toHaveText(["BEO", "Active Proposal", "Invoice", "Contract", "Payment"]);
  await expect(button(page, "contract").locator(".event-doc-row--divider")).toHaveCount(1);
  await expect(page.locator(".event-doc-row--divider")).toHaveCount(1);
});

test("+ Create on BEO makes it, and the row then shows the date it last changed", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openDocsOnInvoice(page);
  await button(page, "beo").locator(".event-doc-create-button").click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/[0-9a-f-]+$`));
  await openDocs(page);
  const row = button(page, "beo");
  await expect(row).not.toContainText("Not created yet");
  await expect(row.locator(".event-doc-create-button")).toHaveCount(0);
  // A BEO has no versions: its state is the date, like "Dec 7, 2026".
  await expect(row.locator(".event-doc-state")).toHaveText(/[A-Z][a-z]{2} \d{1,2}, \d{4}/);
});

test("an existing proposal's row shows its version and date", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const beo = await seedDocuments();
  await openDocsOnBeo(page, beo);
  await expect(button(page, "proposal").locator(".event-doc-state")).toHaveText(/^v1 · [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
});

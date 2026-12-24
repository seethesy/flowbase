import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { expect, test, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { clientEmails, leads, proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE, PDF_TYPE } from "../../../shared/proposals";
import { syntheticProposalTemplate } from "../../fixtures/proposals/synthetic-proposal-template";

// Send proposal: the proposal page's main button emails the current version to
// the client. As the seeded Admin. The test Worker sends in test mode, so
// nothing leaves it, and it has no file storage: the signed storage links are
// answered here.

const proposalId = "f0000000-0000-4000-8000-000000000958";
const versionId = "a0000000-0000-4000-8000-000000009581";
const leadId = fallGala().id;
const cors = { "Access-Control-Allow-Origin": "*" };
const header = (page: Page) => page.locator('[data-page-header="proposals.detail"]');
const more = (page: Page) => header(page).getByRole("combobox", { name: "More", exact: true });
const sendProposal = (page: Page) => header(page).getByRole("button", { name: "Send proposal", exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Send proposal" });
const shortDate = /[A-Z][a-z]{2} \d{1,2}/;

// The gala as a lead at P Creation whose client can be emailed, with its
// proposal: no version yet, one with a stored PDF, or one with a Word file only.
async function seed(page: Page, file: "none" | "pdf" | "docx") {
  const dana = { ...juniper().contacts[0], name: "Dana Alder", email: "dana.alder@example.com" };
  await seedRecords({ clients: [{ ...juniper(), contacts: [dana] }], events: [{ ...fallGala(), status: "p_creation" }] });
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText("Sample gala proposal", { x: 72, y: 700, size: 24, font: await doc.embedFont(StandardFonts.Helvetica) });
  const pdf = Buffer.from(await doc.save());
  const docx = Buffer.from(syntheticProposalTemplate());
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: proposalId, leadId, clientId: juniper().id, title: "Gala proposal", active: true });
    if (file === "none") return;
    await db.insert(proposalVersions).values({
      id: versionId, proposalId, number: 1, status: "ready", completedAt: new Date(),
      ...(file === "pdf"
        ? { pdf: { key: `proposal/${proposalId}/${versionId}/proposal.pdf`, fileName: "Gala.pdf", contentType: PDF_TYPE, size: pdf.length } }
        : { docx: { key: `proposal/${proposalId}/${versionId}/proposal.docx`, fileName: "Gala.docx", contentType: DOCX_TYPE, size: docx.length } }),
    });
    await db.update(proposals).set({ currentVersionId: versionId }).where(eq(proposals.id, proposalId));
  });
  const uploads: string[] = [];
  await page.route(/\.storage\.supabase\.co\//, (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === "PUT") {
      uploads.push(pathname);
      return route.fulfill({ status: 200, headers: cors });
    }
    return pathname.endsWith(".docx") ? route.fulfill({ body: docx, contentType: DOCX_TYPE, headers: cors })
      : route.fulfill({ body: pdf, contentType: PDF_TYPE, headers: cors });
  });
  return { uploads };
}
const open = async (page: Page) => {
  await page.goto(`/#/proposals/${proposalId}`);
  await expect(header(page).getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
};
const sent = () => browserDb(async (db) => {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  const [proposal] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
  return { lead, proposal, emails: await db.select().from(clientEmails).where(eq(clientEmails.leadId, leadId)) };
});

test("with no saved version, Send proposal is greyed out and says what is missing", async ({ page }) => {
  await seed(page, "none");
  await open(page);
  await expect(sendProposal(page)).toBeDisabled();
  await expect(sendProposal(page)).toHaveAttribute("title", "Add a version before it can be sent");
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["proposal-page.send", "record-header.more"]);
  expect(await optionTexts(more(page))).not.toContain("Send again…");
});

test("Send proposal emails the current version once: the dialog, a refused address, then Sent with the toast and Send again… under More", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { uploads } = await seed(page, "pdf");
  await open(page);
  await expect(sendProposal(page)).toBeEnabled();
  await expect(sendProposal(page)).not.toHaveAttribute("title", /./);

  // What goes out: the version, its PDF, the client's address and the company template filled in.
  await sendProposal(page).click();
  const form = dialog(page);
  await expect(form).toContainText(new RegExp(`Version 1 · saved ${shortDate.source}`));
  await expect(form).toContainText("PDF attached");
  await expect(form.getByLabel("To", { exact: true })).toHaveValue("dana.alder@example.com");
  await expect(form.getByLabel("Subject", { exact: true })).toHaveValue("Your proposal for Fall gala");
  await expect(form.getByLabel("Message")).toHaveValue(/^Hi Dana,\n\nYour proposal for Fall gala on Nov 14, 2026 is attached\./);
  await expect(form).toContainText("Filled in from the company template Proposal sent.");
  await expect(form).toContainText("Sends once. The proposal is marked Sent.");

  // An address that can't be one blocks Send, with the reason under the field.
  await form.getByLabel("To", { exact: true }).fill("dana.alder");
  await form.getByRole("button", { name: "Send", exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText("Enter a valid email address.");
  await expect(form).toBeVisible();
  expect((await sent()).emails).toHaveLength(0);

  // The subject as edited is what is sent.
  await form.getByLabel("To", { exact: true }).fill("dana.alder@example.com");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByLabel("Subject", { exact: true }).fill("Fall gala: your proposal");
  await form.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".app-toast")).toContainText("Proposal sent to dana.alder@example.com");
  await expect(form).toHaveCount(0);

  // The page shows it as sent, and sending it again is under More.
  await expect(header(page).getByTestId("proposal-sent")).toHaveText(new RegExp(`^Sent ${shortDate.source}$`));
  await expect(sendProposal(page)).toHaveCount(0);
  await expect.poll(() => optionTexts(more(page))).toContain("Send again…");
  const after = await sent();
  expect(after.lead.status).toBe("p_sent");
  expect(after.proposal.sentMethod).toBe("app_email");
  expect(after.proposal.sentAt).not.toBeNull();
  expect(after.emails).toHaveLength(1);
  expect(after.emails[0]).toMatchObject({ kind: "proposal_sent", proposalVersionId: versionId, toEmail: "dana.alder@example.com", subject: "Fall gala: your proposal" });
  // The stored PDF is the attachment: the browser uploaded none.
  expect(uploads).toHaveLength(0);

  // Send again… opens the same dialog and says the version already went out.
  await choose(more(page), { label: "Send again…" });
  await expect(dialog(page)).toContainText(/This version was already sent on [A-Z][a-z]{2} \d{1,2}\./);
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await sent()).emails).toHaveLength(1);
});

test("a version with a Word file only is sent as the PDF the browser makes and uploads", async ({ page }) => {
  // Laying the .docx out as a PDF takes longer than a usual step.
  test.setTimeout(120_000);
  const { uploads } = await seed(page, "docx");
  await open(page);
  await sendProposal(page).click();
  await expect(dialog(page).getByLabel("To", { exact: true })).toHaveValue("dana.alder@example.com");
  await dialog(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".app-toast")).toContainText("Proposal sent to dana.alder@example.com", { timeout: 90_000 });
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toContain(`proposal/${proposalId}/${versionId}/sent/`);
  const after = await sent();
  expect(after.proposal.sentMethod).toBe("app_email");
  expect(after.emails).toHaveLength(1);
});

// The dialog is modal, so the page editor can't be open behind it: the header
// with Send proposal is checked with the editor open, the dialog at the same
// size without it.
test("Send proposal at 1280×800: the header with the page editor open, and the dialog", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, "pdf");
  await open(page);
  await expect(sendProposal(page)).toBeVisible();
  await startEditing(page);
  await expect(sendProposal(page)).toBeVisible();
  await expectNoCrowding(header(page).locator(".page-header-right"));
  await cancelEditing(page);
  await sendProposal(page).click();
  const form = dialog(page);
  await expect(form.getByLabel("Message")).toBeVisible();
  await expectNoCrowding(form.locator(".app-dialog-body"));
  await expectNoCrowding(form.locator(".app-dialog-actions"));
  await expect(form.getByRole("button", { name: "Send", exact: true })).toBeInViewport();
  await expect(form.getByRole("button", { name: "Cancel" })).toBeInViewport();
});

import { eq } from "drizzle-orm";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { beos, proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { syntheticProposalTemplate } from "../../fixtures/proposals/synthetic-proposal-template";
import { answerDialog } from "../dialog";
import { expectPdfPrinted, stubPdfFramePrint, watchNewPages } from "../print";
import { PDFDocument } from "pdf-lib";

// FLOW-419: a proposal's own page with a PDF view and toolbar; FLOW-420: its
// Edit fields with synced event details and priced lines that total
// themselves; FLOW-418: moving to Closing asks only for a payment method. As
// the seeded Admin. E2E has no file storage: the signed storage link is
// answered here.

const gala = { proposal: "f0000000-0000-4000-8000-000000000419", v1: "a0000000-0000-4000-8000-000000004191" };
const template = Buffer.from(syntheticProposalTemplate());

async function seedProposal(stage: "negotiation" | "lost" = "negotiation") {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 120 }] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage,
      ...(stage === "lost" && { lostReason: "Went elsewhere" }) });
    await db.insert(proposalVersions).values({ id: gala.v1, proposalId: gala.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: template.length } });
    await db.update(proposals).set({ currentVersionId: gala.v1 }).where(eq(proposals.id, gala.proposal));
  });
}

test("a proposal opens on its own page with the PDF, More and its rail; old links land there (FLOW-419, FLOW-611)", async ({ page }) => {
  // Laying the .docx out and drawing its pages takes longer than a usual step.
  test.setTimeout(120_000);
  await seedProposal();
  await page.route(/\.storage\.supabase\.co\/.*proposal\/gala\/v1\/proposal\.docx/, (route) =>
    route.fulfill({ body: template, contentType: DOCX_TYPE, headers: { "Access-Control-Allow-Origin": "*" } }));
  // AC1: an old drawer link lands on the page.
  await page.goto(`/#/events/${fallGala().id}?proposal=${gala.proposal}`);
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  const main = page.locator("#main-content");
  await expect(main.getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
  // AC2: every page of the version (a .docx-only one) as a PDF, in the Document card.
  await expect(main.locator("canvas.proposal-pdf-page").first()).toBeVisible({ timeout: 60_000 });
  const pdfWidth = await main.locator("canvas.proposal-pdf-page").first().evaluate((canvas) => canvas.getBoundingClientRect().width);
  const areaWidth = await main.locator(".proposal-pdf-pages").evaluate((area) => area.clientWidth);
  expect(pdfWidth).toBeGreaterThan(areaWidth * 0.9);
  const documentCard = main.locator('[data-block-id="document"]');
  await expect(documentCard.getByRole("link", { name: "Open PDF" })).toHaveAttribute("target", "_blank");
  await expect(documentCard.getByRole("link", { name: "Open PDF" })).toHaveAttribute("href", /^blob:/);
  await expect(documentCard.getByTestId("document-pages")).toHaveText(/^Page 1 of \d+$/);
  // FLOW-611: Download is in More.
  const [download] = await Promise.all([page.waitForEvent("download"), choose(page.getByRole("combobox", { name: "More" }), { label: "Download" })]);
  expect(download.suggestedFilename()).toBe("Fall gala - Proposal v1.pdf");
  // The versions list and the Change log are in the rail.
  await expect(main.getByRole("list", { name: "Versions" })).toContainText("Version 1 (current)");
  await expect(main.locator('[data-block-id="change-log"]')).toContainText("No changes yet.");

  // AC1: the event's Proposals card opens the page.
  await page.goto(`/#/events/${fallGala().id}`);
  await page.getByRole("listitem", { name: "Gala proposal" }).getByRole("button", { name: "Gala proposal", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));

  // AC5: More › Delete removes it and leaves the page.
  await choose(page.getByRole("combobox", { name: "More" }), { label: "Delete" });
  await page.getByRole("button", { name: "Delete proposal" }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await expect(page.locator(".proposal-row", { hasText: "Gala proposal" })).toHaveCount(0);
});

test("Edit shows synced event details and priced lines whose totals update as typed (FLOW-420 AC1, AC2)", async ({ page }) => {
  await seedProposal();
  await page.goto(`/#/proposals/${gala.proposal}`);
  const main = page.locator("#main-content");
  // FLOW-611: Edit is on the Proposal details card.
  const facts = main.locator('[data-block-id="proposal-facts"]');
  await facts.getByRole("button", { name: "Edit", exact: true }).click();
  // AC1: the event's details, as they are on the event.
  const details = main.getByRole("region", { name: "Event details" });
  await expect(details.getByLabel("Guests")).toHaveValue("120");
  await expect(details.getByLabel("Event name")).toHaveValue("Fall gala");
  // AC2: 3 × $25.00 and 1 × $100.00.
  const lines = main.getByRole("region", { name: "Line items" });
  await lines.getByRole("button", { name: "Add line" }).click();
  await lines.getByLabel("Name for line 1").fill("Short rib");
  await lines.getByLabel("Quantity for Short rib").fill("3");
  await lines.getByLabel("Unit price for Short rib").fill("25.00");
  await lines.getByRole("button", { name: "Add line" }).click();
  await lines.getByLabel("Name for line 2").fill("Chef station");
  await expect(lines.getByText("No price (counts as $0)")).toBeVisible();
  await lines.getByLabel("Unit price for Chef station").fill("100");
  await expect(lines.getByLabel("Total for Short rib")).toHaveText("$75.00");
  await expect(lines.getByLabel("Total for Chef station")).toHaveText("$100.00");
  await expect(lines.getByLabel("Subtotal")).toHaveText("$175.00");
  await expect(lines.getByLabel("Total", { exact: true })).toHaveText("$175.00");
  // Q2 B: a percentage row on the subtotal.
  await lines.getByRole("button", { name: "Add percentage (tax, fee)" }).click();
  await lines.getByLabel("Name for percentage row 1").fill("Sales tax");
  await lines.getByLabel("Percent for Sales tax").fill("10");
  await expect(lines.getByLabel("Amount for Sales tax")).toHaveText("$17.50");
  await expect(lines.getByLabel("Total", { exact: true })).toHaveText("$192.50");
  // Cancel goes back to the PDF view without saving.
  await facts.getByRole("button", { name: "Cancel" }).click();
  await answerDialog(page, "Discard");
  await expect(main.getByRole("region", { name: "Line items" })).toHaveCount(0);
  await expect(main.getByLabel("Proposal PDF")).toBeVisible();
});

test("a stage that takes no versions refuses Upload with the existing message (FLOW-419)", async ({ page }) => {
  await seedProposal("lost");
  await page.goto(`/#/proposals/${gala.proposal}`);
  await page.locator('[data-block-id="versions"]').getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "A Lost proposal takes no new versions." })).toBeVisible();
});

const second = "f0000000-0000-4000-8000-000000000611";
const v3 = "a0000000-0000-4000-8000-000000006113";
async function seedOptionA({ stage = "negotiation" as "negotiation" | "closing", beo = false } = {}) {
  await seedProposal();
  await browserDb(async (db) => {
    await db.update(proposals).set({ active: true, stage }).where(eq(proposals.id, gala.proposal));
    await db.insert(proposals).values({ id: second, eventId: fallGala().id, clientId: juniper().id, title: "Buffet proposal", stage: "p_creation" });
    if (beo) {
      await db.insert(proposalVersions).values({ id: v3, proposalId: gala.proposal, number: 3, status: "ready", completedAt: new Date(),
        docx: { key: "proposal/gala/v3/proposal.docx", fileName: "Gala v3.docx", contentType: DOCX_TYPE, size: template.length } });
      await db.insert(beos).values({ eventId: fallGala().id, sourceProposalId: gala.proposal, sourceVersionId: v3 });
    }
  });
}

test("FLOW-611: the proposal page in Option A: Status bubble, Active proposal or Make active, More, no old cards, rail order", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOptionA();
  await page.goto(`/#/proposals/${gala.proposal}`);
  const main = page.locator("#main-content");
  await expect(main.getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
  // AC1: Status, never Stage. FLOW-743 AC1: shown once, as the header's bubble;
  // the glance and Proposal details don't repeat it.
  await expect(page.getByRole("combobox", { name: "Proposal status" })).toHaveAttribute("data-value", "negotiation");
  await expect(main.locator(".glance-tiles .status-pill--negotiation")).toHaveCount(0);
  await expect(main.locator('[data-block-id="proposal-facts"] .status-pill--negotiation')).toHaveCount(0);
  await expect(main.locator('[data-glance="stage"]')).toHaveCount(0);
  await expect(main.locator('[data-block-id="proposal-facts"]').getByText("Status", { exact: true })).toHaveCount(0);
  await expect(main.getByText(/\bStage\b/)).toHaveCount(0);
  // The glance: Event, Client, Total, Version and BEO.
  await expect(main.locator(".glance-tile small")).toHaveText(["Event", "Client", "Total", "Version", "BEO"]);
  await expect(main.locator('[data-glance="currentVersion"]')).toContainText("★ Active proposal");
  // AC2: the active proposal wears the badge.
  await expect(page.getByTestId("active-proposal-badge")).toHaveText("Active proposal");
  // AC4: More lists every action; FLOW-826: in the record header's order.
  await expect.poll(() => optionTexts(page.getByRole("combobox", { name: "More" }))).toEqual(
    ["Print", "Download", "Request approval", "Record addendum sent", "Generate BEO", "Upload new version", "New from template", "Delete"]);
  // AC5: no Review, Stage history or Stage and booking card.
  for (const id of ["review", "history", "workflow"]) await expect(main.locator(`[data-block-id="${id}"]`)).toHaveCount(0);
  // AC6: the rail is Event, Client, Versions and Change log, beside the wide column.
  const box = async (id: string) => (await main.locator(`[data-block-id="${id}"]`).first().boundingBox())!;
  const [documentBox, event, client, versions, log] = await Promise.all(["document", "event", "client", "versions", "change-log"].map(box));
  expect(event.x).toBeGreaterThan(documentBox.x + documentBox.width - 1);
  expect(event.y).toBeLessThan(client.y);
  expect(client.y).toBeLessThan(versions.y);
  expect(versions.y).toBeLessThan(log.y);
  // The editor open at 1280×800: the header and glance aren't crowded.
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="proposals.detail"] .page-header-right'));
  await expectNoCrowding(page.locator(".glance-tiles"));
  await cancelEditing(page);

  // AC2: another proposal of the event offers Make active, which moves the badge.
  await page.goto(`/#/proposals/${second}`);
  await expect(page.getByTestId("active-proposal-badge")).toHaveCount(0);
  await page.getByRole("button", { name: "Make Buffet proposal the active proposal" }).click();
  await expect(page.getByTestId("active-proposal-badge")).toHaveText("Active proposal");
  await page.goto(`/#/proposals/${gala.proposal}`);
  await expect(page.getByRole("button", { name: "Make Gala proposal the active proposal" })).toBeVisible();
});

test("FLOW-611 AC3: Lost asks why; Closing asks for a payment method; P Creation needs no form", async ({ page }) => {
  await seedOptionA();
  await page.goto(`/#/proposals/${gala.proposal}`);
  const status = page.getByRole("combobox", { name: "Proposal status" });
  await choose(status, { label: "P Creation" });
  await expect(status).toHaveAttribute("data-value", "p_creation");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await choose(status, { label: "Closing" });
  const closing = page.getByRole("alertdialog");
  await expect(closing).toContainText("Move to Closing?");
  await closing.getByRole("button", { name: "Confirm" }).click();
  await expect(status).toHaveAttribute("data-value", "closing");
  await choose(status, { label: "Lost" });
  const lost = page.getByRole("dialog", { name: "Mark this proposal Lost?" });
  await lost.getByLabel("Why was it lost? *").fill("Went elsewhere");
  await lost.getByRole("button", { name: "Mark lost" }).click();
  await expect(page.getByTestId("proposal-status")).toHaveText("Lost");
  await expect(page.locator('[data-block-id="proposal-facts"]')).toContainText("Lost: Went elsewhere");
});

test("FLOW-634: the proposal page's BEO tile offers Generate BEO before there is one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // AC2: no BEO yet: the tile offers Generate BEO.
  await seedOptionA({ stage: "closing" });
  await page.goto(`/#/proposals/${gala.proposal}`);
  const tile = page.locator('[data-glance="beo"]');
  await expect(tile).toContainText("No BEO yet");
  await expect(tile.getByRole("button", { name: "Generate BEO" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open BEO" })).toHaveCount(0);
});

test("FLOW-634: a BEO built from v3 shows on the tile, and Documents › BEO opens it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOptionA({ stage: "closing", beo: true });
  await page.goto(`/#/proposals/${gala.proposal}`);
  // AC1: the BEO's Status and the version it was built from.
  const tile = page.locator('[data-glance="beo"]');
  await expect(tile.locator(".status-pill--beo-working_on")).toHaveText("Working on");
  await expect(tile).toContainText("built from v3");
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="proposals.detail"] .page-header-right'));
  await expectNoCrowding(page.locator(".glance-tiles"));
  await cancelEditing(page);
  // FLOW-826: Open BEO is gone from the header; Documents covers it.
  await expect(page.getByRole("link", { name: "Open BEO" })).toHaveCount(0);
  await choose(page.locator('[data-page-header="proposals.detail"]').getByRole("combobox", { name: "Documents" }), "beo");
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
});

// FLOW-826: the record header rule. Edit, Documents and More; Documents is the
// event's menu, with this proposal marked when it is the active one.
test("FLOW-826 AC1, AC2: the header shows Edit, Documents and More; Documents opens the BEO, whose Documents leads back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOptionA({ stage: "closing", beo: true });
  await page.goto(`/#/proposals/${gala.proposal}`);
  const header = page.locator('[data-page-header="proposals.detail"]');
  await expect(header.getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
  const actions = await header.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["proposal-page.edit-document", "events.docs.menu", "record-header.more"]);
  // AC1: Edit opens the proposal editor.
  await expect(header.getByRole("link", { name: "Edit", exact: true })).toHaveAttribute("href", `#/proposals/${gala.proposal}/edit`);
  await expect(header.getByRole("link", { name: "Open BEO" })).toHaveCount(0);
  await expect(header.getByRole("button", { name: "Print", exact: true })).toHaveCount(0);
  // The editor open at 1280×800: the header doesn't crowd.
  await startEditing(page);
  await expectNoCrowding(header);
  await cancelEditing(page);
  // This page's entry is marked and stays put.
  const documents = header.getByRole("combobox", { name: "Documents", exact: true });
  await documents.click();
  const current = page.getByRole("listbox", { name: "Documents" }).locator('[role="option"][data-value="proposal"]');
  await expect(current).toHaveAttribute("aria-selected", "true");
  await current.click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  // AC2: Documents › BEO opens the event's BEO; its Documents leads back to the active proposal.
  await choose(documents, "beo");
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/[0-9a-f-]{36}$`));
  await choose(page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "Documents", exact: true }), "proposal");
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
});

test("moving the event to Closing asks only for a payment method, shown on the event and pre-selected for a payment (FLOW-418)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "negotiation" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Event status" });
  const chooseClosing = async () => {
    await status.click();
    await page.getByRole("listbox").last().getByRole("option", { name: "Closing", exact: true }).click();
  };
  // Cancel leaves the status.
  await chooseClosing();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Move to Closing?");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(status).toHaveAttribute("data-value", "negotiation");
  // Confirm with a method.
  await chooseClosing();
  await choose(confirm.getByLabel("Payment method"), { label: "Zelle" });
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(status).toHaveAttribute("data-value", "closing");
  // FLOW-601: the payment method is among the full event facts on Operations.
  // FLOW-718: the payment method is in the event page's Event details.
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator("section.panel", { has: page.getByRole("heading", { name: "Event details", exact: true }) }).first()).toContainText("Zelle");
  // AC4: recording a payment pre-selects it.
  await page.getByRole("button", { name: "Record payment" }).first().click();
  await expect(page.getByRole("dialog").getByLabel("Method")).toHaveAttribute("data-value", "zelle");
});

// FLOW-450 (Q1 D): while the proposal's PDF is slow, the page shows the top bar
// and "Loading proposal…" in the PDF view until its pages are drawn (AC1, AC3).
test("shows the loading indicator until the proposal's PDF is drawn (FLOW-450)", async ({ page }) => {
  test.setTimeout(120_000);
  await seedProposal();
  let release: () => void = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/\.storage\.supabase\.co\/.*proposal\/gala\/v1\/proposal\.docx/, async (route) => {
    await held;
    await route.fulfill({ body: template, contentType: DOCX_TYPE, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.goto(`/#/proposals/${gala.proposal}`);
  const view = page.getByLabel("Proposal PDF");
  const status = view.getByRole("status", { name: "Loading records" });
  await expect(status).toHaveText("Loading proposal…");
  await expect(status.locator(".loading-spinner")).toBeVisible();
  await expect(view).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("[data-loading-bar]")).toBeVisible();
  release();
  await expect(view.locator("canvas.proposal-pdf-page").first()).toBeVisible({ timeout: 60_000 });
  await expect(status).toHaveCount(0);
  await expect(view).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("[data-loading-bar]")).toHaveCount(0);
});

// FLOW-682 AC1: Print opens the print dialog over the proposal page with the
// version's PDF, from a blob: URL in a hidden frame; no new tab or window.
// FLOW-826: Print is in More, greyed out and with a spinner beside More while
// the PDF is fetched.
test("Print prints the proposal's PDF in place, spinning while it is fetched (FLOW-682)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport; the editor is desktop.");
  await seedProposal();
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const pdf = Buffer.from(await doc.save());
  await browserDb((db) => db.update(proposalVersions).set({ pdf: { key: "proposal/gala/v1/proposal.pdf", fileName: "Gala.pdf", contentType: "application/pdf", size: pdf.length } }).where(eq(proposalVersions.id, gala.v1)));
  let release: () => void = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/\.storage\.supabase\.co\/.*proposal\/gala\/v1\/proposal\.pdf/, async (route) => {
    await held;
    await route.fulfill({ body: pdf, contentType: "application/pdf", headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await stubPdfFramePrint(page);
  const opened = watchNewPages(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/proposals/${gala.proposal}`);
  const header = page.locator('[data-page-header="proposals.detail"]');
  const more = header.getByRole("combobox", { name: "More", exact: true });
  // The header with the editor open at 1280×800 (agents workflow §4.3).
  await startEditing(page);
  await expect(more).toBeVisible();
  await expectNoCrowding(page.locator('[data-page-header="proposals.detail"] .page-header-right'));
  await cancelEditing(page);
  await choose(more, { label: "Print" });
  await expect(header.locator(".record-more .loading-spinner")).toBeVisible();
  await more.click();
  await expect(page.getByRole("listbox", { name: "More" }).getByRole("option", { name: "Print", exact: true })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  release();
  await expectPdfPrinted(page);
  await expect(header.locator(".record-more .loading-spinner")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  expect(opened).toEqual([]);
});

// FLOW-742 AC1: the header's Edit (FLOW-826, was Edit document) on a proposal
// with no version opens the structured editor, filled from the event and the
// default template.
test("FLOW-742: Edit on a proposal with no version opens the editor from the default template", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 120 }] });
  await browserDb((db) => db.insert(proposals).values({ id: gala.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "p_creation" }));
  await page.goto(`/#/proposals/${gala.proposal}`);
  const main = page.locator("#main-content");
  await main.locator('[data-page-header="proposals.detail"]').getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}/edit$`));
  await expect(main.getByText("Nothing to edit yet")).toHaveCount(0);
  // Filled from the event.
  await expect(main.locator(".structured-editor")).toContainText("Fall gala", { timeout: 15_000 });
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="proposals.editor"] .page-header-right'));
  await cancelEditing(page);
});

// FLOW-743 AC2: a greyed-out More item says why, as its tooltip.
test("FLOW-743: disabled More items explain themselves", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposal();
  await page.goto(`/#/proposals/${gala.proposal}`);
  await page.getByRole("combobox", { name: "More" }).click();
  const list = page.getByRole("listbox").last();
  const generate = list.getByRole("option", { name: "Generate BEO" });
  await expect(generate).toHaveAttribute("aria-disabled", "true");
  await expect(generate).toHaveAttribute("title", "A BEO is generated once the proposal reaches Closing or Closed.");
  await expect(list.getByRole("option", { name: "Record addendum sent" })).toHaveAttribute("title", /approved version that was sent/);
  // Items that can be chosen carry no tooltip.
  await expect(list.getByRole("option", { name: "Download" })).not.toHaveAttribute("title", /./);
  await page.keyboard.press("Escape");
});

// FLOW-743 AC3: in Edit, a time's hour, minute and AM/PM stay on one line at 1280px.
test("FLOW-743: the event's time boxes stay on one line in Edit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposal();
  await page.goto(`/#/proposals/${gala.proposal}`);
  const main = page.locator("#main-content");
  await main.locator('[data-block-id="proposal-facts"]').getByRole("button", { name: "Edit", exact: true }).click();
  const details = main.getByRole("region", { name: "Event details" });
  for (const name of ["Start time", "End time"]) {
    const time = details.getByRole("group", { name, exact: true });
    const boxes = await Promise.all([time.locator(".time-input__hour"), time.locator(".time-input__minute"), time.locator(".time-input__period")]
      .map(async (box) => (await box.boundingBox())!));
    // One line: every box starts within the first one's height.
    for (const box of boxes) expect(Math.abs(box.y - boxes[0].y)).toBeLessThan(boxes[0].height);
  }
  await expectNoCrowding(details.locator(".info-item-inputs").filter({ has: page.locator(".time-input") }));
});

// FLOW-743: the Client card counts every event of the client, not only past ones.
test("FLOW-743: the Client card counts the client's events", async ({ page }) => {
  await seedProposal();
  await page.goto(`/#/proposals/${gala.proposal}`);
  await expect(page.locator('[data-block-id="client"]')).toContainText("1 event");
});

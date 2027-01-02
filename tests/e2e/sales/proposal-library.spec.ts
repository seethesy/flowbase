import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { glanceTile } from "../event-page";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { contracts, leads, proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE, PDF_TYPE } from "../../../shared/proposals";

// The Proposals library as the seeded Admin on the real Worker and
// database: one file per event, labels, views, links, rename, search and filter,
// and the Sales tracker's home under Sales › Analytics.

const gala = { proposal: "f0000000-0000-4000-8000-000000000276", v1: "a0000000-0000-4000-8000-000000002761", v2: "a0000000-0000-4000-8000-000000002762" };
const brunch = { event: "e0000000-0000-4000-8000-000000000276", proposal: "f0000000-0000-4000-8000-000000000277", v1: "a0000000-0000-4000-8000-000000002771" };
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const stored = (key: string, fileName: string, contentType = DOCX_TYPE) => ({ key, fileName, contentType, size: 10 });

async function seedLibrary() {
  await seedRecords({ clients: [juniper()], events: [fallGala(), { ...fallGala(), id: brunch.event, title: "Spring brunch", date: "2027-03-14" }] });
  await browserDb(async (db) => {
    await db.insert(proposals).values([
      { id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true },
      { id: brunch.proposal, leadId: leadIdOf(brunch.event), clientId: juniper().id, title: "Brunch proposal", active: true },
    ]);
    await db.insert(proposalVersions).values([
      { id: gala.v1, proposalId: gala.proposal, number: 1, status: "ready", completedAt: daysAgo(3), docx: stored("proposal/gala/v1/proposal.docx", "Gala v1.docx") },
      { id: gala.v2, proposalId: gala.proposal, number: 2, status: "ready", completedAt: daysAgo(2),
        docx: stored("proposal/gala/v2/proposal.docx", "Gala v2.docx"), pdf: stored("proposal/gala/v2/proposal.pdf", "Gala v2.pdf", PDF_TYPE) },
      { id: brunch.v1, proposalId: brunch.proposal, number: 1, status: "ready", completedAt: daysAgo(100), docx: stored("proposal/brunch/v1/proposal.docx", "Brunch.docx") },
    ]);
    await db.update(proposals).set({ currentVersionId: gala.v2 }).where(eq(proposals.id, gala.proposal));
    await db.update(proposals).set({ currentVersionId: brunch.v1 }).where(eq(proposals.id, brunch.proposal));
    // Final: the client signed the contract for the gala's latest version.
    await db.insert(contracts).values({ eventId: fallGala().id, proposalId: gala.proposal, versionId: gala.v2,
      signedAt: daysAgo(1), clientSigner: "Client", salespersonSigner: "Salesperson" });
  });
}

test("lists one file per event with labels, links, search and the upload-date filter", async ({ page }) => {
  await seedLibrary();
  await page.goto("/#/proposals");
  await expect(page.getByRole("heading", { name: "Proposals", exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Proposal Files" });
  await expect(table.getByRole("row")).toHaveCount(3);
  const galaRow = table.getByRole("row", { name: /Gala proposal/ });
  const brunchRow = table.getByRole("row", { name: /Brunch proposal/ });
  // Labels for the shown version only.
  await expect(galaRow.getByText("Final", { exact: true })).toBeVisible();
  await expect(brunchRow.getByText("Final", { exact: true })).toHaveCount(0);
  // The event shows by its name, with no other details.
  await expect(galaRow).toContainText("Fall gala");
  await expect(table).not.toContainText("2026-11-14");
  // The latest version's file types; as plain labels, not links.
  await expect(galaRow.locator(".proposal-file-type")).toHaveText(["DOCX", "PDF"]);
  await expect(brunchRow.locator(".proposal-file-type")).toHaveText(["DOCX"]);
  await expect(galaRow.getByRole("link")).toHaveCount(0);
  // A row's Delete is red, outlined: red text and border on no fill.
  const rowDelete = galaRow.getByRole("button", { name: "Delete Gala proposal" });
  await expect(rowDelete).toHaveCSS("color", "rgb(169, 30, 52)");
  await expect(rowDelete).toHaveCSS("border-top-color", "rgb(169, 30, 52)");
  await expect(rowDelete).toHaveCSS("background-color", "rgb(255, 255, 255)");
  // Search by name, then the upload-date filter.
  await page.getByPlaceholder("Search proposals").fill("brunch");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(brunchRow).toBeVisible();
  // A file's name finds its proposal too.
  await page.getByPlaceholder("Search proposals").fill("gala v2.pdf");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(galaRow).toBeVisible();
  await page.getByPlaceholder("Search proposals").fill("");
  await choose(page.getByLabel("Uploaded"), { label: "Last 90 Days" });
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(galaRow).toBeVisible();
  await choose(page.getByLabel("Uploaded"), { label: "Last 7 Days" });
  await expect(galaRow).toBeVisible();
});

test("filters by the status of the proposal's lead", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedLibrary();
  await browserDb((db) => db.update(leads).set({ status: "negotiation" }).where(eq(leads.id, leadIdOf(brunch.event))));
  await page.goto("/#/proposals");
  const rows = page.getByRole("table", { name: "Proposal Files" }).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  const status = page.getByRole("combobox", { name: "Lead Status" });
  await choose(status, { label: "Negotiation" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Brunch proposal");
  await choose(status, { label: "Closed" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Gala proposal");
  await choose(status, { label: "P Sent" });
  await expect(page.getByText("No proposals", { exact: true })).toBeVisible();
  await choose(status, { label: "All Statuses" });
  await expect(rows).toHaveCount(2);
  await startEditing(page);
  await expectNoCrowding(page.locator('.filter-row[data-filter-row="proposals.library.files"]'));
  await cancelEditing(page);
});

test("names can't be edited in the library; they change on the event page", async ({ page }) => {
  await seedLibrary();
  await page.goto("/#/proposals");
  const table = page.getByRole("table", { name: "Proposal Files" });
  await expect(table.getByRole("row", { name: /Gala proposal/ })).toBeVisible();
  await expect(table.locator(".table-edit-trigger")).toHaveCount(0);
  await expect(table.getByRole("textbox")).toHaveCount(0);
  await browserDb(async (db) => { await db.update(proposals).set({ title: "Gala proposal final" }).where(eq(proposals.id, gala.proposal)); });
  await page.reload();
  await expect(table.getByRole("row", { name: /Gala proposal final/ })).toBeVisible();
});

test("switches between list and grid views and remembers the choice", async ({ page }) => {
  await seedLibrary();
  await page.goto("/#/proposals");
  await expect(page.getByRole("table", { name: "Proposal Files" })).toBeVisible();
  // A quiet segmented switch, not a second primary button.
  const views = page.getByRole("radiogroup", { name: "View" });
  await expect(views.getByRole("radio", { name: "List" })).not.toHaveCSS("background-color", await page.getByRole("button", { name: "New Proposal" }).evaluate((element) => getComputedStyle(element).backgroundColor));
  await views.getByRole("radio", { name: "Grid" }).click();
  const grid = page.getByRole("list", { name: "Proposal Files" });
  await expect(grid.getByRole("listitem")).toHaveCount(2);
  await expect(grid.getByRole("listitem").filter({ hasText: "Gala proposal" }).getByText("Final", { exact: true })).toBeVisible();
  await page.reload();
  await expect(views.getByRole("radio", { name: "Grid" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("list", { name: "Proposal Files" })).toBeVisible();
  await views.getByRole("radio", { name: "List" }).click();
  await page.reload();
  await expect(page.getByRole("table", { name: "Proposal Files" })).toBeVisible();
});

test("the Sales tracker and its reports are Sales › Analytics", async ({ page }) => {
  await seedLibrary();
  await page.goto("/#/sales/analytics");
  await expect(page).toHaveURL(/#\/sales\/analytics$/);
  await expect(page.getByRole("heading", { name: "Sales Tracker", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Sales Tracker" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Sales Reports" }).click();
  await expect(page).toHaveURL(/#\/sales\/analytics\?view=reports$/);
  await expect(page.getByRole("heading", { name: "Sales Reports", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Sales Tracker" }).click();
  await expect(page).toHaveURL(/#\/sales\/analytics$/);
  // The tracker has no "Sales reports" link of its own; its tab opens it.
  await page.getByRole("tab", { name: "Sales Reports" }).click();
  await expect(page.getByRole("heading", { name: "Sales Reports", exact: true })).toBeVisible();
  // The view is in the address, so it opens directly (the old /sales
  // addresses are gone).
  await page.goto("/#/sales/analytics?view=reports");
  await expect(page.getByRole("heading", { name: "Sales Reports", exact: true })).toBeVisible();
});

// Every proposal shows, including a second one on the same event and
// one with no file uploaded yet.
test("lists every proposal, including one with no file yet", async ({ page }) => {
  await seedLibrary();
  const draft = "f0000000-0000-4000-8000-000000000360";
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: draft, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala draft proposal" });
  });
  await page.goto("/#/proposals");
  const table = page.getByRole("table", { name: "Proposal Files" });
  await expect(table.getByRole("row")).toHaveCount(4);
  const row = table.getByRole("row", { name: /Gala draft proposal/ });
  await expect(row).toContainText("No file yet");
  await expect(row.locator(".proposal-file-type")).toHaveCount(0);
  await expect(table.getByRole("row", { name: /Gala proposal/ }).first()).toBeVisible();
  // A proposal with no file opens its page too.
  await row.getByText("No file yet").click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${draft}$`));
});

// Clicking anywhere on a row or card, the file type included, opens
// the proposal's page and never downloads; row controls keep their clicks.
test("opens the proposal page from anywhere on a row or card, never downloading", async ({ page }) => {
  await seedLibrary();
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  await page.goto("/#/proposals");
  const table = page.getByRole("table", { name: "Proposal Files" });
  const galaRow = table.getByRole("row", { name: /Gala proposal/ });
  await galaRow.locator(".proposal-file-type", { hasText: "DOCX" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  await page.goto("/#/proposals");
  await table.getByRole("row", { name: /Brunch proposal/ }).getByText("Spring brunch").click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${brunch.proposal}$`));
  await page.goto("/#/proposals");
  // Keyboard: Enter on a focused row.
  await table.getByRole("row", { name: /Gala proposal/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  // Grid cards, by the file type and by Enter.
  await page.goto("/#/proposals");
  await page.getByRole("radio", { name: "Grid" }).click();
  const grid = page.getByRole("list", { name: "Proposal Files" });
  await grid.locator(".proposal-file-card", { hasText: "Brunch proposal" }).locator(".proposal-file-type").click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${brunch.proposal}$`));
  await page.goto("/#/proposals");
  await page.locator(".proposal-file-card", { hasText: "Gala proposal" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`));
  expect(downloads).toBe(0);
});

// An event with two proposals shows no warning; one is marked Active
// and the other offers Make Active. A generated draft with details
// missing is tagged "Unfinished".
test("marks the Active proposal of an event with two and tags an unfinished generated draft", async ({ page }) => {
  await seedLibrary();
  const second = { proposal: "f0000000-0000-4000-8000-000000000377", v1: "a0000000-0000-4000-8000-000000003771" };
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: second.proposal, leadId: leadIdOf(brunch.event), clientId: juniper().id, title: "Brunch second proposal" });
    await db.insert(proposalVersions).values({ id: second.v1, proposalId: second.proposal, number: 1, status: "ready", completedAt: daysAgo(1),
      docx: stored("proposal/brunch2/v1/proposal.docx", "Brunch-second-draft.docx"),
      draft: { values: { clientName: "Olivia", date: "March 14, 2027" }, unfilled: ["Menu option"] } });
    await db.update(proposals).set({ currentVersionId: second.v1 }).where(eq(proposals.id, second.proposal));
  });
  await page.goto("/#/proposals");
  const table = page.getByRole("table", { name: "Proposal Files" });
  await expect(table.getByRole("row")).toHaveCount(4);
  // The base default structured template exists, so there is
  // no template warning (a Word template is no longer asked for).
  await expect(page.locator(".proposal-template-missing")).toHaveCount(0);
  await expect(page.getByText(/No proposal template yet|No default proposal template yet/)).toHaveCount(0);
  // No warning anywhere; one Active per event.
  await expect(page.getByText(/more than one proposal|it should only have one/)).toHaveCount(0);
  const first = table.getByRole("row", { name: "Open Brunch proposal", exact: true });
  const other = table.getByRole("row", { name: "Open Brunch second proposal", exact: true });
  await expect(first.getByText("Active", { exact: true })).toHaveCSS("background-color", "rgb(220, 252, 231)");
  await expect(other.getByText("Active", { exact: true })).toHaveCount(0);
  await expect(first.getByRole("button", { name: /Make .* the Active Proposal/ })).toHaveCount(0);
  // Make Active moves the mark, without opening the proposal.
  await other.getByRole("button", { name: "Make Brunch second proposal the Active Proposal" }).click();
  await expect(other.getByText("Active", { exact: true })).toBeVisible();
  await expect(first.getByText("Active", { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/#\/proposals$/);
  // The generated draft is tagged Unfinished in grey; uploaded files aren't.
  const draft = table.getByRole("row", { name: /Brunch second proposal/ });
  await expect(draft.getByText("Unfinished", { exact: true })).toHaveCSS("background-color", "rgb(231, 231, 234)");
  await expect(table.getByRole("row", { name: /Gala proposal/ }).getByText("Unfinished", { exact: true })).toHaveCount(0);
  // Its own page wears the same tag; its event's At a glance doesn't.
  await page.goto(`/#/proposals/${second.proposal}`);
  await expect(page.locator('[data-page-header="proposals.detail"]').getByText("Unfinished", { exact: true })).toBeVisible();
  await page.goto(`/#/events/${brunch.event}`);
  const tile = glanceTile(page, "proposal");
  await expect(tile.getByRole("link", { name: "Brunch second proposal" })).toBeVisible();
  await expect(tile.getByText("Unfinished", { exact: true })).toHaveCount(0);
  await page.goto("/#/proposals");
  // The list/grid toggle keeps both.
  await page.getByRole("radio", { name: "Grid" }).click();
  await expect(page.locator(".proposal-file-card", { hasText: "Brunch second proposal" }).getByText("Unfinished", { exact: true })).toBeVisible();
});

// With no default structured template, the Admin sees a notice
// linking to Company settings › Company › Templates. (The base default is always seeded here, so
// the status route answers as it would without one.)
test("with no default structured template, the list shows a notice linking to Company settings › Company › Templates", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/api/proposals/template", (route) => route.fulfill({ json: { exists: false, structured: false } }));
  await page.goto("/#/proposals");
  const notice = page.getByRole("status").filter({ hasText: "No default proposal template yet" });
  await expect(notice).toHaveClass(/proposal-template-missing/);
  await expect(notice.getByRole("link", { name: "Set one up in Company Settings › Company › Templates" })).toHaveAttribute("href", "#/company-settings/company?tab=templates");
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="proposals.library"] .page-header-right'));
  await cancelEditing(page);
});

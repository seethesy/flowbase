import { choose, optionTexts } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { strToU8, zipSync } from "fflate";
import { eq } from "drizzle-orm";
import * as s from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { glanceTile } from "../event-page";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper } from "../fixtures";

const proposalId = "c3000000-0000-4000-8000-000000000001";
const versionId = "c3000000-0000-4000-8000-000000000002";
const word = Buffer.from(zipSync({ "word/document.xml": strToU8(
  `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Mains</w:t></w:r></w:p><w:p><w:r><w:t>Tuscan Chicken</w:t></w:r></w:p><w:p><w:r><w:t>Gold chairs</w:t></w:r></w:p></w:body></w:document>`,
) }));

test("reviews a Word proposal, suggests a recipe and blocks an unmatched rental", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.update(s.events).set({ endsAt: new Date("2026-11-15T03:00:00.000Z") }).where(eq(s.events.id, fallGala().id));
    await db.insert(s.recipes).values({ name: "Tuscan Chicken", category: "Mains" });
    await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true });
    await db.insert(s.proposalVersions).values({ id: versionId, proposalId, number: 1, status: "ready", docx: { key: `proposal/${proposalId}/${versionId}/proposal.docx`, fileName: "proposal.docx", contentType: DOCX_TYPE, size: word.length }, completedAt: new Date() });
    await db.update(s.proposals).set({ currentVersionId: versionId }).where(eq(s.proposals.id, proposalId));
  });
  await page.route(/proposal\.docx\?/, (route) => route.fulfill({ status: 200, body: word, contentType: DOCX_TYPE, headers: { "access-control-allow-origin": "*" } }));
  await page.goto(`/#/events/${fallGala().id}`);
  // The event's At a glance opens the proposal's page.
  await glanceTile(page, "proposal").getByRole("link", { name: "Gala proposal" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`));
  // Its BEO is made from the reviewed values, so the review opens first.
  await page.getByRole("button", { name: "Generate BEO" }).click();
  const dialog = page.getByRole("dialog", { name: "Review the Current Version" });
  await expect(dialog.getByRole("heading", { name: "Review and Map" })).toBeVisible();
  await dialog.getByLabel("Proposal Total (USD) *").fill("1250.00");
  await expect(dialog.getByText("Not Extracted").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Add Line", exact: true }).click();
  const menu = dialog.locator(".proposal-mapping-line").first();
  await menu.getByLabel("Section").fill("Mains");
  await menu.getByLabel("Line Name").fill("Tuscan Chicken");
  await expect.poll(() => optionTexts(menu.getByLabel("Catalog Match for Tuscan Chicken"))).toContain("Suggested: Tuscan Chicken");
  await choose(menu.getByLabel("Catalog Match for Tuscan Chicken"), { label: "Suggested: Tuscan Chicken" });
  await dialog.getByRole("button", { name: "Add Line", exact: true }).click();
  const rental = dialog.locator(".proposal-mapping-line").last();
  await choose(rental.getByLabel("Line Kind"), "rental");
  await rental.getByLabel("Line Name").fill("Gold chairs");
  await dialog.getByRole("button", { name: "Save Review" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Gold chairs" })).toBeVisible();
  await rental.getByLabel("Not Tracked").check();
  await dialog.getByRole("button", { name: "Add Staffing Line" }).click();
  await dialog.getByLabel("Staff Position").fill("Server");
  await dialog.getByLabel("Staff Count").fill("2");
  await dialog.getByRole("button", { name: "Add payment schedule Line" }).click();
  await dialog.getByLabel("Payment schedule 1").fill("Deposit $500 due at signing");
  await dialog.getByRole("button", { name: "Save Review" }).click();
  await expect(dialog).toBeHidden();
  // Saving it goes on to the BEO.
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/`));
  const [mapping] = await browserDb((db) => db.select().from(s.proposalMappings).where(eq(s.proposalMappings.proposalId, proposalId)));
  expect(JSON.stringify(mapping.data)).toContain("Tuscan Chicken");
  expect(JSON.stringify(mapping.data)).toContain("Server");
  expect(JSON.stringify(mapping.data)).toContain("Deposit $500 due at signing");
});

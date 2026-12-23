import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { glanceTile } from "../event-page";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";

// Deleting a proposal as the seeded Admin on the real Worker and database: Delete in
// Sales › Proposals removes the proposal there and on the event page; Company settings ›
// Archived restores it with its versions.

const gala = { proposal: "f0000000-0000-4000-8000-000000000400", v1: "a0000000-0000-4000-8000-000000004001" };

async function seedProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: gala.v1, proposalId: gala.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala v1.docx", contentType: DOCX_TYPE, size: 10 } });
    await db.update(proposals).set({ currentVersionId: gala.v1 }).where(eq(proposals.id, gala.proposal));
  });
}

test("deletes a proposal from Sales › Proposals and restores it from Company settings › History", async ({ page }) => {
  await seedProposal();
  await page.goto("/#/proposals");
  const table = page.getByRole("table", { name: "Proposal files" });
  await expect(table.getByRole("row", { name: /Gala proposal/ })).toBeVisible();

  // The row's Delete is outlined red (red text and border, no fill).
  await expect(table.getByRole("button", { name: "Delete Gala proposal" })).toHaveClass(/btn-danger-outline/);
  await page.goto(`/#/leads/${leadIdOf(fallGala().id)}`);
  await expect(page.locator(".proposal-row", { hasText: "Gala proposal" }).getByRole("button", { name: "Delete Proposal" })).toHaveClass(/btn-danger-ghost/);
  await page.goto("/#/proposals");
  await table.getByRole("button", { name: "Delete Gala proposal" }).click();
  await expect(page.getByText('"Gala proposal" and all its versions will be deleted.', { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Delete proposal" }).click();
  await expect(table).toHaveCount(0);
  await expect(page.getByText("No proposals", { exact: true })).toBeVisible();

  await page.goto(`/#/events/${fallGala().id}`);
  await expect(glanceTile(page, "proposal").getByRole("button", { name: "Create Proposal" })).toBeVisible();

  await page.goto("/#/company-settings/history");
  const archived = page.getByRole("row", { name: /Gala proposal/ });
  await expect(archived).toContainText("Proposal");
  await expect(archived.getByRole("button", { name: "Delete Gala proposal permanently" })).toBeVisible();
  await archived.getByRole("button", { name: "Restore Gala proposal" }).click();
  await expect(page.getByText("Nothing has been deleted.")).toBeVisible();

  await page.goto(`/#/events/${fallGala().id}`);
  await expect(glanceTile(page, "proposal").getByRole("link", { name: "Gala proposal" })).toBeVisible();
  await page.goto("/#/proposals");
  await expect(page.getByRole("table", { name: "Proposal files" }).getByRole("row", { name: /Gala proposal/ })).toBeVisible();
});

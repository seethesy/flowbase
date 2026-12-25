import { and, eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { beos, proposalMappings, proposals, proposalVersions, rolePermissions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { proposalMappingSchema } from "../../../shared/proposal-mapping";

// The proposal's BEO field: with an event and no BEO it makes one and lands on
// its page, which names the proposal and version it came from; with a BEO it
// links to it; before Closing, and for people who can't make one, it doesn't.
const ids = { proposal: "f0000000-0000-4000-8000-000000000337", version: "a0000000-0000-4000-8000-000000003371" };

async function seedReviewed() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: ids.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: ids.version, proposalId: ids.proposal, number: 3, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v3/proposal.docx", fileName: "Gala v3.docx", contentType: DOCX_TYPE, size: 10 } });
    await db.update(proposals).set({ currentVersionId: ids.version }).where(eq(proposals.id, ids.proposal));
    await db.insert(proposalMappings).values({ proposalId: ids.proposal, versionId: ids.version,
      data: proposalMappingSchema.parse({ versionId: ids.version, totalCents: 500_000,
        timeline: [{ value: "6:00 PM - Guests arrive", sourceBlockId: "t1" }] }) });
  });
}
const field = (page: Page) => page.locator('[data-glance="beo"]');

test("Generate BEO makes the event's BEO and opens it; then the field links to it", async ({ page }) => {
  await seedReviewed();
  await page.goto(`/#/proposals/${ids.proposal}`);
  // The button says so while it works, and a second press does nothing.
  let presses = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/api\/proposals\/[^/]+\/beo$/, async (route) => { presses += 1; await held; await route.continue(); });
  await field(page).getByRole("button", { name: "Generate BEO" }).click();
  await expect(field(page).getByRole("button", { name: "Generating…" })).toBeDisabled();
  // eslint-disable-next-line playwright/no-force-option -- A second press while the first is on its way must do nothing, and Playwright presses a disabled button only when forced.
  await field(page).getByRole("button", { name: "Generating…" }).click({ force: true });
  release();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/`));
  expect(presses).toBe(1);
  await expect(page.getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
  const beoUrl = page.url().replace(/^[^#]*#/, "");

  await page.goto(`/#/proposals/${ids.proposal}`);
  await expect(field(page).getByRole("link", { name: "Fall gala" })).toHaveAttribute("href", `#${beoUrl}`);
  await expect(field(page)).toContainText("built from v3");
  await expect(field(page).getByRole("button")).toHaveCount(0);
  // One BEO, made from the proposal's version.
  const made = await browserDb((db) => db.select({ proposal: beos.sourceProposalId, version: beos.sourceVersionId }).from(beos).where(eq(beos.eventId, fallGala().id)));
  expect(made).toEqual([{ proposal: ids.proposal, version: ids.version }]);
});

test("a BEO someone else made meanwhile shows in the field, and none is made over it", async ({ page }) => {
  await seedReviewed();
  await page.goto(`/#/proposals/${ids.proposal}`);
  const button = field(page).getByRole("button", { name: "Generate BEO" });
  await expect(button).toBeVisible();
  const [made] = await browserDb((db) => db.insert(beos).values({ eventId: fallGala().id }).returning());
  await button.click();
  await expect(field(page).getByRole("link", { name: "Fall gala" })).toHaveAttribute("href", `#/events/${fallGala().id}/beo/${made.id}`);
  await expect(page).toHaveURL(new RegExp(`#/proposals/${ids.proposal}$`));
});

test("before Closing the button is greyed out, available from Closing", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // A lead at Negotiation has no event yet.
  const early = { ...fallGala(), status: "negotiation" as const };
  await seedRecords({ clients: [juniper()], events: [early] });
  await browserDb((db) => db.insert(proposals).values({ id: ids.proposal, leadId: early.id, clientId: juniper().id, title: "Gala proposal" }));
  await page.goto(`/#/proposals/${ids.proposal}`);
  await expect(field(page).getByRole("button", { name: "Generate BEO" })).toBeDisabled();
  await expect(field(page)).toContainText("Available from Closing");
  await expectNoCrowding(page.locator(".glance-tiles"));
  await startEditing(page);
  await expectNoCrowding(page.locator(".glance-tiles"));
  await cancelEditing(page);
});

test("someone who can't make a BEO reads None", async ({ browser }) => {
  await seedReviewed();
  await browserDb(async (db) => {
    await db.delete(rolePermissions).where(and(eq(rolePermissions.role, "sales_manager"), eq(rolePermissions.area, "events")));
    await db.insert(rolePermissions).values({ role: "sales_manager", area: "events", level: "read" });
  });
  const reader = await openAs(browser, "sales_manager");
  await reader.goto(`/#/proposals/${ids.proposal}`);
  await expect(field(reader)).toContainText("None");
  await expect(field(reader).getByRole("button")).toHaveCount(0);
  await reader.context().close();
});

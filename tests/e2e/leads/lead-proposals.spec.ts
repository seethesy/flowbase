import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { lead } from "../fixtures";
import { browserDb, seedLeads } from "../database";
import { proposalsCard } from "../create-proposal";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { PDF_TYPE } from "../../../shared/proposals";

// The lead page's Proposals card: each proposal's title and salesperson, the
// Active chip or Make Active under them, its Budget and the red trash can.
const seller = seedUsers.find((user) => user.role === "salesperson")!;
const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding", status: "pitching", assignedSalespersonId: seller.id });
const ids = { stations: "f0000000-0000-4000-8000-000000000801", buffet: "f0000000-0000-4000-8000-000000000802" };
const versions = { stations: "a0000000-0000-4000-8000-000000000801", buffet: "a0000000-0000-4000-8000-000000000802" };
const row = (page: Page, title: string) => proposalsCard(page).getByRole("listitem", { name: title });

// One Active proposal priced at $18,400, and one whose only version is a file
// with no prices.
async function seedProposals(title = "Stations menu") {
  await seedLeads([maya]);
  const file = (key: string) => ({ key: `proposal/${key}/v1/proposal.pdf`, fileName: `${key}.pdf`, contentType: PDF_TYPE, size: 10 });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values([
      { id: ids.stations, leadId: maya.id, title, active: true, assignedSalespersonId: seller.id, createdAt: new Date("2026-10-20T14:00:00.000Z") },
      { id: ids.buffet, leadId: maya.id, title: "Buffet menu", active: false, assignedSalespersonId: seller.id, createdAt: new Date("2026-10-21T14:00:00.000Z") },
    ]);
    await db.insert(s.proposalVersions).values([
      { id: versions.stations, proposalId: ids.stations, number: 1, status: "ready", completedAt: new Date(), pdf: file("stations"),
        pricing: { lines: [{ id: "food", kind: "menu", section: "", name: "Stations", notes: "", quantity: 1, unitPriceCents: 1_840_000 }], percentRows: [], subtotalCents: 1_840_000, totalCents: 1_840_000 } },
      { id: versions.buffet, proposalId: ids.buffet, number: 1, status: "ready", completedAt: new Date(), pdf: file("buffet") },
    ]);
    for (const key of ["stations", "buffet"] as const) await db.update(s.proposals).set({ currentVersionId: versions[key] }).where(eq(s.proposals.id, ids[key]));
  });
}

test("a row shows the title, salesperson, Active or Make Active, its own Budget and the trash can, and nothing else", async ({ page }) => {
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  await expect(row(page, "Stations menu")).toHaveText(`Stations menu${seller.name}ActiveBudget: $18,400.00`);
  await expect(row(page, "Buffet menu")).toHaveText(`Buffet menu${seller.name}Make ActiveBudget: Not Set`);
  for (const title of ["Stations menu", "Buffet menu"]) {
    const trash = row(page, title).getByRole("button", { name: "Delete Proposal" });
    await expect(trash).toHaveText("");
    await expect(trash).toHaveAttribute("title", "Delete Proposal");
    await expect(trash).toHaveClass(/btn-danger-ghost/);
  }
  // The card's one button, and none of the actions a proposal's page has.
  await expect(proposalsCard(page).locator(".section-heading").getByRole("button", { name: "Create Proposal" })).toBeVisible();
  await expect(proposalsCard(page).getByText(/Open proposal|New from template|Version \d|Unfinished|History/i)).toHaveCount(0);
});

test("Make Active moves the Active chip and At a glance's Active Proposal at once", async ({ page }) => {
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  const glance = page.locator('[data-glance="activeProposal"]');
  await expect(glance).toContainText("Stations menu");
  await row(page, "Buffet menu").getByRole("button", { name: "Make Buffet menu the Active Proposal" }).click();
  await expect(row(page, "Buffet menu").getByText("Active", { exact: true })).toBeVisible();
  await expect(row(page, "Stations menu").getByRole("button", { name: "Make Stations menu the Active Proposal" })).toBeVisible();
  await expect(glance).toContainText("Buffet menu");
  await expect(page).toHaveURL(new RegExp(`#/leads/${maya.id}$`));
});

test("the trash can asks first, then deletes the proposal", async ({ page }) => {
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  await row(page, "Buffet menu").getByRole("button", { name: "Delete Proposal" }).click();
  await expect(page.getByText('"Buffet menu" and all its versions will be deleted.', { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(row(page, "Buffet menu")).toBeVisible();
  await row(page, "Buffet menu").getByRole("button", { name: "Delete Proposal" }).click();
  await page.getByRole("button", { name: "Delete Proposal", exact: true }).click();
  await expect(row(page, "Buffet menu")).toHaveCount(0);
  await expect(row(page, "Stations menu")).toBeVisible();
});

databaseTest("someone who can't delete a proposal sees no trash can", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  await expect(row(page, "Buffet menu")).toBeVisible();
  await expect(proposalsCard(page).getByRole("button", { name: "Delete Proposal" })).toHaveCount(0);
});

test("clicking a row or its title opens the proposal's page", async ({ page }) => {
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  await row(page, "Stations menu").getByText("Budget: $18,400.00").click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${ids.stations}$`));
  await page.goto(`/#/leads/${maya.id}`);
  await row(page, "Buffet menu").getByRole("button", { name: "Buffet menu", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${ids.buffet}$`));
});

test("at 390px a long title wraps and Budget and the trash can stay on the row", async ({ page }) => {
  const title = "Harbor lights anniversary dinner with stations, a late buffet and a midnight snack";
  await page.setViewportSize({ width: 390, height: 844 });
  await seedProposals(title);
  await page.goto(`/#/leads/${maya.id}`);
  await openCard(page, "proposal");
  const item = row(page, title);
  await item.scrollIntoViewIfNeeded();
  const [whole, name, budget, trash] = await Promise.all([item, item.locator(".proposal-row-open"), item.locator(".proposal-row-total"), item.getByRole("button", { name: "Delete Proposal" })]
    .map(async (part) => (await part.boundingBox())!));
  // More than one line of the title.
  expect(name.height).toBeGreaterThan(30);
  expect(budget.x).toBeGreaterThanOrEqual(name.x + name.width);
  expect(trash.x).toBeGreaterThanOrEqual(budget.x + budget.width);
  expect(budget.y).toBeLessThan(name.y + name.height);
  expect(trash.x + trash.width).toBeLessThanOrEqual(whole.x + whole.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the Proposals card doesn't crowd at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposals();
  await page.goto(`/#/leads/${maya.id}`);
  await expect(row(page, "Buffet menu")).toBeVisible();
  await startEditing(page);
  const block = page.locator('[data-block-id="proposal"]').first();
  await expect(block.locator(".proposal-row")).toHaveCount(2);
  await expectNoCrowding(block);
  await cancelEditing(page);
});

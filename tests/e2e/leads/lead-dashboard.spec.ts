import { test, expect } from "../auth-fixture";
import { juniper, lead } from "../fixtures";
import { browserDb, seedRecords, seedLeads, leadIdOf } from "../database";
import * as schema from "../../../worker/db/schema";
import { eq } from "drizzle-orm";
import { seedUsers } from "../../../worker/db/seed";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Closed value is the record's proposal totals (current versions).
async function seedProposal(eventId: string, totalCents: number) {
  await browserDb(async (db) => {
    const [proposal] = await db.insert(schema.proposals).values({ leadId: leadIdOf(eventId), title: "Proposal", stage: "closed" }).returning({ id: schema.proposals.id });
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id,
      number: 1,
      status: "ready",
      completedAt: new Date(),
      docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
      pricing: { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
    }).returning({ id: schema.proposalVersions.id });
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
  });
}

test("the lead dashboard shows real conversion, closed value from proposals and response time by source", async ({
  page,
}) => {
  // Each lead is its own Events record, so no separate event is
  // seeded: it would count as one more lead.
  await seedRecords({ clients: [juniper()] });
  const receivedAt = new Date(Date.now() - 86_400_000).toISOString();
  const firstRespondedAt = new Date(
    Date.parse(receivedAt) + 7_200_000,
  ).toISOString();
  const closedA = lead({
    receivedAt,
    firstRespondedAt,
    // Its own record reached Closed: converted and closed business.
    status: "closed",
    convertedClientId: juniper().id,
    budget: "$50k",
    purchased: true,
  });
  const closedB = lead({
    receivedAt,
    firstRespondedAt,
    // Its own record reached Closed: converted and closed business.
    status: "closed",
    convertedClientId: juniper().id,
  });
  await seedLeads([
    closedA,
    closedB,
    lead({ receivedAt }),
    lead({
      receivedAt,
      source: "Thumbtack",
      status: "pitching",
      budget: "$5,000",
    }),
    lead({ receivedAt, source: "Thumbtack", status: "pitching" }),
  ]);
  await seedProposal(closedA.id, 1_000_000);
  await seedProposal(closedB.id, 750_000);
  const asked: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/leads/dashboard") asked.push(url.search);
  });
  await page.goto("/#/leads/dashboard");
  await expect(
    page.getByRole("heading", { name: "Lead dashboard", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Conversion rate 40%/ }),
  ).toBeVisible();
  await expect(page.getByText("$17,500").first()).toBeVisible();
  await expect(page.getByText("From proposal totals")).toBeVisible();
  const sources = page.getByRole("table").first();
  await expect(sources.getByText("Bark")).toBeVisible();
  await expect(sources.getByText("1 / 2")).toBeVisible();
  await expect(sources.getByText("2h 0m").first()).toBeVisible();
  await expect(page.getByText("By salesperson")).toBeVisible();
  await page.getByLabel("From").fill("2026-10-01");
  await expect.poll(() => asked.at(-1)).toContain("from=2026-10-01");
});

// Names (never ids), blank sources as "Unknown", By status as a
// table, the closed-value tip, and nothing clipped at 1280 with the editor open.
test("the lead dashboard names salespeople, shows Unknown sources and a By status table at 1280 with the editor open", async ({
  page,
}) => {
  const [sam, sue] = seedUsers.filter((user) => user.role === "salesperson");
  const receivedAt = new Date(Date.now() - 86_400_000).toISOString();
  await seedLeads([
    lead({ receivedAt, assignedSalespersonId: sam.id }),
    lead({ receivedAt, assignedSalespersonId: sue.id, source: "" }),
    lead({ receivedAt, source: "Thumbtack", status: "pitching" }),
  ]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads/dashboard");
  // With no saved layout the blocks have no data-block-id frames until live
  // edit opens, so the view-mode checks find the tables by their rows.
  const bySalesperson = page.getByRole("table").filter({ hasText: "No salesperson" });
  await expect(bySalesperson.getByRole("link", { name: sam.name })).toBeVisible();
  await expect(bySalesperson.getByRole("link", { name: sue.name })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  await expect(page.getByRole("note")).toHaveCount(0);
  await expect(page.getByRole("img", { name: /^Closed value adds up/ })).toBeVisible();
  await startEditing(page);
  await expect(page.locator('[data-block-id="by-salesperson"]').getByRole("link", { name: sam.name })).toBeVisible();
  await expect(page.locator('[data-block-id="by-source"]').getByRole("table")).toContainText("Unknown");
  const byStatus = page.locator('[data-block-id="by-status"]').getByRole("table");
  await expect(byStatus).toContainText("Closed value");
  await expect(byStatus.getByRole("row").filter({ hasText: "Pitching" })).toContainText("1");
  for (const block of ["by-source", "by-channel", "by-status", "by-salesperson"]) {
    const table = page.locator(`[data-block-id="${block}"]`).getByRole("table");
    await expect(table).toBeVisible();
    // No column is cut: the table fits inside its card.
    const fits = await table.evaluate((element) => {
      const card = element.closest("[data-block-id]")!.getBoundingClientRect();
      return element.getBoundingClientRect().right <= card.right + 1;
    });
    expect(fits, block).toBe(true);
  }
  await expectNoCrowding(page.locator('[data-block-id="by-status"]').getByRole("table"));
  await cancelEditing(page);
});

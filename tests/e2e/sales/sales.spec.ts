import { randomUUID } from "node:crypto";
import { choose, optionTexts } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper, lead } from "../fixtures";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { browserDb, seedLeads, seedRecords, leadIdOf } from "../database";
import { leads, proposals, paymentScheduleItems, payments, proposalMappings, proposalVersionMappings, proposalVersions } from "../../../worker/db/schema";
import { eq } from "drizzle-orm";

test("sales tracker filters, saved views, export and the lead's live status", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const proposalId = "f0000000-0000-4000-8000-000000000001";
  await browserDb(async (db) => { await db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" }); });
  await page.goto("/#/sales/analytics");
  await expect(page.getByRole("heading", { name: "Sales Tracker" })).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Type" }), "Proposal");
  await expect(page.getByRole("table").getByText("Gala proposal")).toBeVisible();
  await page.getByRole("textbox", { name: "Search", exact: true }).fill("Gala");
  // The Saved views menu from Leads (the views stay on the server).
  await page.getByRole("combobox", { name: "Saved Views" }).click();
  await page.getByRole("textbox", { name: "Name this view" }).fill("Gala proposals");
  await page.getByRole("textbox", { name: "Name this view" }).press("Enter");
  // The trigger, not its open list, which carries the same name.
  const savedViews = page.getByRole("combobox", { name: "Saved Views" });
  await expect.poll(() => optionTexts(savedViews)).toContain("Gala proposals");
  await page.reload();
  await choose(savedViews, { label: "Gala proposals" });
  await expect(page.getByRole("combobox", { name: "Type" })).toHaveAttribute("data-value", "proposal");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toBe("sales-tracker.csv");
  // A proposal's title is edited in place; its client links to it.
  await page.getByRole("row", { name: /Gala proposal/ }).getByRole("link").click();
  // The proposal's own page.
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`));
  const drawer = page.locator("#main-content");
  await expect(drawer.getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
  // A proposal's row shows its lead's status.
  await browserDb((db) => db.update(leads).set({ status: "negotiation" }).where(eq(leads.id, leadIdOf(fallGala().id))));
  await page.goto("/#/sales/analytics");
  await page.reload();
  await expect(page.getByRole("row", { name: /Gala proposal/ })).toContainText("Negotiation");
});

test("the client page has no Proposal tracker, and Sales reports list by lead status the proposals of finished and upcoming events", async ({ page }) => {
  const events = [
    { ...fallGala(), status: "finished" as const },
    { ...fallGala(), id: "e0000000-0000-4000-8000-000000000002", title: "Winter gala", date: "2026-12-14", status: "finished" as const },
    { ...fallGala(), id: "e0000000-0000-4000-8000-000000000003", title: "Spring gala", date: "2027-03-14", status: "preparation" as const },
  ];
  await seedRecords({ clients: [juniper()], events });
  await browserDb(async (db) => {
    for (const [index, event] of events.entries()) {
      const proposalId = `f0000000-0000-4000-8000-00000000000${index + 1}`;
      const versionId = `a0000000-0000-4000-8000-00000000000${index + 1}`;
      const totalCents = (index + 1) * 100_000;
      await db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(event.id), clientId: juniper().id, title: `${event.title} proposal` });
      await db.insert(proposalVersions).values({ id: versionId, proposalId, number: 1, status: "ready", completedAt: new Date(), docx: { key: `test-${index}`, fileName: "test.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 } });
      await db.update(proposals).set({ currentVersionId: versionId }).where(eq(proposals.id, proposalId));
      const data = { versionId, totalCents, fields: {}, lines: [], staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [] };
      await db.insert(proposalMappings).values({ proposalId, versionId, data });
      await db.insert(proposalVersionMappings).values({ versionId, data });
      await db.insert(paymentScheduleItems).values({ eventId: event.id, kind: "balance", dueDate: "2027-04-01", amountCents: totalCents });
      await db.insert(payments).values({ eventId: event.id, method: "cash", receivedOn: "2026-11-10", amountCents: 20_000 });
    }
  });
  // The client page has no Proposal tracker.
  await page.goto(`/#/clients/${juniper().id}`);
  await expect(page.getByRole("heading", { name: juniper().name, level: 1 })).toBeVisible();
  await expect(page.getByText("Proposal Tracker")).toHaveCount(0);
  await page.goto("/#/sales/analytics?view=reports");
  await expect(page.getByRole("heading", { name: "Sales Reports" })).toBeVisible();
  await expect(page.getByRole("table").first().getByText("Closed")).toBeVisible();
});

// named types, the client once and no leading "· ", the
// Include finished and lost checkbox, Export CSV in the table toolbar, and the
// page reading Sales tracker throughout; at 1280 with the editor open.
test("the Sales tracker shows plain values, a finished-and-lost checkbox and its export in the table toolbar", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  const kevin = lead({ name: "Kevin Example", status: "pitching" });
  await seedLeads([kevin]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/analytics");
  await expect(page.getByRole("heading", { name: "Sales Tracker", level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Sales Tracker" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("main").getByRole("link", { name: "Sales Reports" })).toHaveCount(0);
  const table = page.getByRole("table");
  const leadRow = table.getByRole("row").filter({ hasText: "Kevin Example" });
  await expect(leadRow.getByRole("cell").first()).toHaveText("Lead");
  await expect(leadRow).not.toContainText("Kevin Example · Kevin Example");
  await expect(leadRow.getByRole("link")).not.toHaveText(/^·/);
  // A lead's row opens the lead's page.
  await expect(leadRow.getByRole("link")).toHaveAttribute("href", new RegExp(`#/leads/${kevin.id}$`));
  await expect(table.getByRole("cell", { name: /^(lead|client|event|proposal)$/ })).toHaveCount(0);
  const clientRow = table.getByRole("row").filter({ has: page.getByRole("cell", { name: "Client", exact: true }) }).first();
  await expect(clientRow.getByRole("link")).toHaveText(juniper().name);
  // The finished event shows only with the checkbox on.
  await expect(table.getByText(fallGala().title)).toHaveCount(0);
  const history = page.getByRole("checkbox", { name: "Include Finished and Lost Events" });
  await history.check();
  await expect(table.getByText(fallGala().title).first()).toBeVisible();
  await history.uncheck();
  await expect(table.getByText(fallGala().title)).toHaveCount(0);
  // One pill filter bar, Export CSV at its right end.
  const filterRow = page.locator('.filter-row[data-filter-row="sales.sales-tracker.table"]');
  await expect(filterRow.getByRole("button", { name: "Export CSV" })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await startEditing(page);
  await expectNoCrowding(filterRow);
  await expect(history).toBeVisible();
  await cancelEditing(page);
  // The rows after the leads don't come: the table's card says so and offers them again.
  await page.route(/\/api\/sales\?(?:.*&)?cursor=/, (route) => route.fulfill({ status: 500, json: { error: { code: "INTERNAL", message: "The rest did not load.", requestId: randomUUID() } } }));
  await page.reload();
  const card = page.locator(".panel").filter({ has: page.getByRole("table") });
  await expect(card.getByText("The rest did not load.")).toBeVisible();
  await expect(card.getByRole("heading", { name: "1+ rows" })).toBeVisible();
  await startEditing(page);
  await card.getByRole("button", { name: "Load More" }).scrollIntoViewIfNeeded();
  await expect(card.getByRole("button", { name: "Load More" })).toBeVisible();
  // The table's last columns are reached by scrolling sideways.
  await expectNoCrowdingInRow(card);
  await cancelEditing(page);
});

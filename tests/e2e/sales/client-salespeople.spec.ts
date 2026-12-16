import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { chosenSalespeople, pickSalespeople } from "../salespeople-picker";
import { editRecord, saveRecord } from "../record-page";

// On the real Worker and database: a client has several salespeople
// (the first is the lead); the client page and the Clients table show them
// all; the Sales table shows a proposal's lead's salespeople read-only, and
// the proposal's own Salesperson cell still picks one person.

const [jamie, jenna] = seedUsers.filter((user) => user.role === "salesperson");
const clientSalespeople = async (id: string) =>
  (await browserDb((db) => db.select().from(s.clientSalespeople).where(eq(s.clientSalespeople.clientId, id)).orderBy(s.clientSalespeople.position)))
    .map((row) => row.userId);

test("the Admin sets two salespeople; both show on the client page and the Clients table", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [{ ...juniper(), assignedSalespersonId: jamie.id }] });
  await page.goto(`/#/clients/${juniper().id}`);
  const facts = page.locator(".account-info");
  // Outside Edit, Client facts shows them as names; the page's Edit picks them.
  const shown = facts.locator('.record-bubble[data-record-kind="person"]');
  const names = facts.locator(".salespeople-bubble .salespeople-bubble__name");
  await expect(shown).toHaveText([jamie.name]);
  await editRecord(page, "clients.detail");
  await expect(names).toHaveText([jamie.name]);
  await pickSalespeople(facts, [jenna.name]);
  expect(await chosenSalespeople(facts)).toEqual([jamie.name, jenna.name]);
  await expect(facts.locator(".salespeople-bubble.is-lead")).toContainText(jamie.name);
  await saveRecord(page, "clients.detail");
  await expect.poll(() => clientSalespeople(juniper().id)).toEqual([jamie.id, jenna.id]);
  await expect(shown).toHaveText([jamie.name, jenna.name]);

  await page.reload();
  await expect(page.locator('.account-info .record-bubble[data-record-kind="person"]')).toHaveText([jamie.name, jenna.name]);

  await page.goto("/#/sales/network");
  const row = page.getByRole("row", { name: /Juniper & Co\./ });
  await expect(row.locator('.record-bubble[data-record-kind="person"]')).toHaveText([jamie.name, jenna.name]);
});

test("the Sales table shows the salespeople of a proposal's lead; the proposal's Salesperson still picks one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: jamie.id }] });
  const proposalId = "f0000000-0000-4000-8000-000000000811";
  await browserDb(async (db) => {
    // The lead's first salesperson is the one it was seeded with.
    await db.insert(s.leadSalespeople).values({ leadId: leadIdOf(fallGala().id), userId: jenna.id, position: 1 });
    await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
  });
  await page.goto("/#/sales/analytics");
  await choose(page.getByRole("combobox", { name: "Type" }), "Proposal");
  await expect(page.getByRole("columnheader", { name: "Event salespeople" })).toBeVisible();
  const row = page.getByRole("row", { name: /Gala proposal/ });
  await expect(row.locator('.record-bubble[data-record-kind="person"]')).toHaveText([jamie.name, jenna.name]);
  // The proposal's own Salesperson cell is the one-person select it was.
  await expect(row.getByTitle("Salesperson", { exact: true })).toBeVisible();

  // The editor open at 1280×800 doesn't crowd the names.
  await startEditing(page);
  await expectNoCrowding(row.locator(".salespeople-names"));
});

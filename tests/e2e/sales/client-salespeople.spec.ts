import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { chosenSalespeople, pickSalespeople } from "../salespeople-picker";

// On the real Worker and database: a client has several salespeople
// (the first is the lead); the client page and the Clients table show them
// all; the Sales table shows each event's salespeople read-only, and a
// proposal's own Salesperson cell still picks one person.

const [jamie, jenna] = seedUsers.filter((user) => user.role === "salesperson");
const clientSalespeople = async (id: string) =>
  (await browserDb((db) => db.select().from(s.clientSalespeople).where(eq(s.clientSalespeople.clientId, id)).orderBy(s.clientSalespeople.position)))
    .map((row) => row.userId);

test("the Admin sets two salespeople; both show on the client page and the Clients table", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [{ ...juniper(), assignedSalespersonId: jamie.id }] });
  await page.goto(`/#/clients/${juniper().id}`);
  const facts = page.locator(".account-info");
  const names = (within: typeof facts) => within.locator(".salespeople-bubble .salespeople-bubble__name");
  await expect(names(facts)).toHaveText([jamie.name]);
  await pickSalespeople(facts, [jenna.name]);
  await expect.poll(() => clientSalespeople(juniper().id)).toEqual([jamie.id, jenna.id]);
  expect(await chosenSalespeople(facts)).toEqual([jamie.name, jenna.name]);
  await expect(facts.locator(".salespeople-bubble.is-lead")).toContainText(jamie.name);

  await page.reload();
  await expect(names(page.locator(".account-info"))).toHaveText([jamie.name, jenna.name]);

  await page.goto("/#/sales/network");
  const row = page.getByRole("row", { name: /Juniper & Co\./ });
  await expect(row.locator('.record-bubble[data-record-kind="person"]')).toHaveText([jamie.name, jenna.name]);
});

test("the Sales table shows the event's salespeople; the proposal's Salesperson still picks one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: jamie.id }] });
  const proposalId = "f0000000-0000-4000-8000-000000000811";
  await browserDb(async (db) => {
    await db.insert(s.eventSalespeople).values({ eventId: fallGala().id, userId: jenna.id, position: 1 });
    await db.insert(s.proposals).values({ id: proposalId, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal" });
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

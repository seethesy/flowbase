import type { Locator } from "@playwright/test";
import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";
import { editEvent, saveEvent } from "../event-page";
import { openEventWithRecordCard } from "../settings/page-grid-helpers";
import { chosenSalespeople, openSalespeople, pickSalespeople } from "../salespeople-picker";
import { expectNextTo, expectOnTop } from "../on-top";

// The event form's salespeople on the real Worker and database: the
// Salespeople picker (several people, the first marked Lead) in the event
// page's Edit, on a card an Admin added, and New lead; tables and the Owner filter show and match every
// salesperson; Kitchen Staff and Staff are never offered.

const [jamie, jenna] = seedUsers.filter((user) => user.role === "salesperson");
const kitchen = seedUsers.find((user) => user.role === "kitchen_staff")!;
const staffer = seedUsers.find((user) => user.role === "staff")!;
const nameSalespeople = () => browserDb(async (db) => {
  await db.update(s.users).set({ name: "Jamie Lee" }).where(eq(s.users.id, jamie.id));
  await db.update(s.users).set({ name: "Jenna Cho" }).where(eq(s.users.id, jenna.id));
});
const eventRow = async (id: string) => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, id))))[0];
const salespeopleOf = async (id: string) =>
  (await browserDb((db) => db.select().from(s.eventSalespeople).where(eq(s.eventSalespeople.eventId, id)).orderBy(s.eventSalespeople.position)))
    .map((row) => row.userId);
const leadSalespeopleOf = async (id: string) =>
  (await browserDb((db) => db.select().from(s.leadSalespeople).where(eq(s.leadSalespeople.leadId, id)).orderBy(s.leadSalespeople.position)))
    .map((row) => row.userId);

test("Edit picks Jamie and Jenna; both show as bubbles and Jamie is the Lead", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await nameSalespeople();
  const people = await openEventWithRecordCard(page, fallGala().id, "People", ["assignedSalespersonId"]);
  await editEvent(page);
  await pickSalespeople(people, ["Jamie Lee", "Jenna Cho"]);
  expect(await chosenSalespeople(people)).toEqual(["Jamie Lee", "Jenna Cho"]);
  await expect(people.locator(".salespeople-bubble.is-lead")).toContainText("Jamie Lee");
  await expect(people.locator(".salespeople-bubble.is-lead .salespeople-bubble__lead")).toHaveText("Lead");
  // The picker open at 1280×800 doesn't crowd its card.
  await expectNoCrowding(people);
  await saveEvent(page);
  await expect.poll(() => salespeopleOf(fallGala().id)).toEqual([jamie.id, jenna.id]);
  expect((await eventRow(fallGala().id)).assignedSalespersonId).toBe(jamie.id);
  // Both as person bubbles on the card.
  const bubbles = people.locator('.record-bubble[data-record-kind="person"]');
  await expect(bubbles).toHaveCount(2);
  await expect(bubbles.nth(0)).toHaveAttribute("href", new RegExp(`/staff/${jamie.id}$`));
  await expect(bubbles.nth(1)).toHaveAttribute("href", new RegExp(`/staff/${jenna.id}$`));
  // Making Jenna the lead reorders the list.
  await editEvent(page);
  await people.getByRole("button", { name: "Make Jenna Cho lead" }).click();
  expect(await chosenSalespeople(people)).toEqual(["Jenna Cho", "Jamie Lee"]);
  await saveEvent(page);
  await expect.poll(() => salespeopleOf(fallGala().id)).toEqual([jenna.id, jamie.id]);
  // The card in live edit at 1280×800.
  await startEditing(page);
  await expect(page.locator('[data-block-id="card-1"]').first()).toBeVisible();
  await expectNoCrowding(page.locator('[data-block-id="card-1"]').first());
});

test("the Leads table shows both salespeople and Owner = Jenna lists the shared lead", async ({ page }) => {
  const shared = lead({ name: "Maya Ortiz", assignedSalespersonId: jamie.id });
  const own = lead({ name: "Noah Kim", assignedSalespersonId: jamie.id });
  await seedLeads([shared, own]);
  await nameSalespeople();
  await browserDb((db) => db.insert(s.leadSalespeople).values({ leadId: shared.id, userId: jenna.id, position: 1 }));
  await page.goto("/#/leads");
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Maya Ortiz", exact: true }) });
  await expect(row.getByRole("link", { name: "Jamie Lee" })).toBeVisible();
  await expect(row.getByRole("link", { name: "Jenna Cho" })).toBeVisible();
  // The Owner filter matches any salesperson.
  await page.goto(`/#/leads?owners=${jenna.id}`);
  await expect(page.getByRole("link", { name: "Maya Ortiz", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Noah Kim", exact: true })).toHaveCount(0);
  await page.goto(`/#/leads?owners=${jamie.id}`);
  await expect(page.getByRole("link", { name: "Maya Ortiz", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Noah Kim", exact: true })).toBeVisible();
});

test("New lead saves two salespeople; the picker offers no Kitchen Staff or Staff", async ({ page }) => {
  await nameSalespeople();
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead" }).click();
  const form = page.getByRole("dialog", { name: "New lead" });
  await form.getByLabel("Name", { exact: true }).fill("Priya Shah");
  // The list has salespeople, never Kitchen Staff or Staff.
  const search = form.getByRole("combobox", { name: "Salespeople" });
  await search.click();
  const list = page.locator(".salespeople-popover").getByRole("listbox");
  await expect(list.getByRole("option", { name: /Jamie Lee/ })).toBeVisible();
  await expect(list.getByRole("option", { name: new RegExp(kitchen.name.replace(/[()]/g, "\\$&")) })).toHaveCount(0);
  await expect(list.getByRole("option", { name: new RegExp(staffer.name.replace(/[()]/g, "\\$&")) })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pickSalespeople(form, ["Jenna Cho", "Jamie Lee"]);
  await form.getByRole("button", { name: "Create lead" }).click();
  await expect(form).toHaveCount(0);
  const [row] = await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.name, "Priya Shah")));
  expect(row.assignedSalespersonId).toBe(jenna.id);
  expect(await leadSalespeopleOf(row.id)).toEqual([jenna.id, jamie.id]);
});

// The list opens under the box and above the dialog around it, in every
// form: New event, New client, New lead and the event page's Edit.
async function expectListUnderBox(within: Locator) {
  const list = await openSalespeople(within);
  const popover = within.page().locator(".salespeople-popover");
  await expectOnTop(popover);
  await expectNextTo(popover, within.locator(".salespeople-box").first());
  await expect(list.getByRole("option", { name: /Jamie Lee/ })).toBeVisible();
  await expect(list.getByRole("option", { name: /Jenna Cho/ })).toBeVisible();
  return list;
}

test("New event and New client list the salespeople above the dialog; typing narrows it and Enter picks", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords();
  await nameSalespeople();
  for (const { path, open } of [
    { path: "/events/overview", open: "New event" },
    { path: "/sales/network", open: "New client" },
  ]) {
    await page.goto(`/#${path}`);
    await page.getByRole("button", { name: open, exact: true }).first().click();
    const form = page.getByRole("dialog", { name: open });
    const list = await expectListUnderBox(form);
    const search = form.getByRole("combobox", { name: "Salespeople" });
    await search.fill("jen");
    await expect(list.getByRole("option")).toHaveCount(1);
    await expect(list.getByRole("option", { name: /Jenna Cho/ })).toBeVisible();
    await search.press("Enter");
    expect(await chosenSalespeople(form)).toEqual(["Jenna Cho"]);
  }
});

test("New lead and the event page's Edit list the salespeople under the box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await nameSalespeople();
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead" }).click();
  await expectListUnderBox(page.getByRole("dialog", { name: "New lead" }));
  await page.keyboard.press("Escape");

  const people = await openEventWithRecordCard(page, fallGala().id, "People", ["assignedSalespersonId"]);
  await editEvent(page);
  await expectListUnderBox(people);
});

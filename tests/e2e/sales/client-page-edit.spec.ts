import { asc, eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { juniper } from "../fixtures";
import { choose } from "../dropdown";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";

// The client page's one Edit (page-wide, as on the event page): the header's
// Edit turns the name, Client facts and every contact into inputs at once;
// Save changes saves them in one press; no card has its own Edit, Save or
// Cancel. The client's notes are its Notes card, outside Edit. Invented data
// only.
const pageKey = "clients.detail";
const header = (page: import("@playwright/test").Page) => recordHeader(page, pageKey);
const cards = ["at-a-glance", "notes", "events", "contacts", "communications", "client-facts", "files"];
const second = { id: "c0000000-0000-4000-8000-0000000008a2", name: "Quinn Spencer", role: "event_coordinator" as const, email: "quinn@juniper.example", phone: "202-555-0102", notes: "" };
const seed = (client = juniper()) => seedRecords({ clients: [{ ...client, contacts: [...client.contacts, second] }] });
const clientRow = async () => (await browserDb((db) => db.select().from(s.clients).where(eq(s.clients.id, juniper().id))))[0];
const contactRows = () => browserDb((db) => db.select().from(s.clientContacts).where(eq(s.clientContacts.clientId, juniper().id)).orderBy(asc(s.clientContacts.sortOrder)));
const contact = (page: import("@playwright/test").Page, n: number) => block(page, "contacts").getByRole("group", { name: `Contact ${n}`, exact: true });

test("Edit makes the name, type, salespeople and every contact editable at once; no card has its own Edit or a Notes field", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/clients/${juniper().id}`);
  await expect(page.getByRole("heading", { name: "Juniper & Co.", level: 1 })).toBeVisible();
  // The record header rule: Edit, then More.
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["clients.detail.edit", "record-header.more"]);
  await expectNoCardEdit(page, cards);
  // Outside Edit the facts are values, not inputs.
  await expect(block(page, "client-facts").getByRole("textbox")).toHaveCount(0);

  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Client · Editing");
  await expect(header(page).getByRole("textbox", { name: "Client Name" })).toHaveValue("Juniper & Co.");
  const facts = block(page, "client-facts");
  await expect(facts.getByRole("combobox", { name: "Type" })).toBeVisible();
  await expect(facts.getByRole("combobox", { name: /Salespeople/ }).first()).toBeVisible();
  await expect(facts.getByRole("textbox", { name: "Tags", exact: true })).toBeVisible();
  // Notes are no field of the form: the Notes card keeps them.
  await expect(facts.getByRole("textbox", { name: "Notes", exact: true })).toHaveCount(0);
  await expect(facts.getByText("Notes", { exact: true })).toHaveCount(0);
  for (const n of [1, 2]) {
    await expect(contact(page, n).getByLabel("Contact Name *", { exact: true })).toBeVisible();
    await expect(contact(page, n).getByLabel("Email", { exact: true })).toBeVisible();
    await expect(contact(page, n).getByLabel("Phone", { exact: true })).toBeVisible();
  }
  await expect(block(page, "contacts").getByRole("button", { name: "Add Contact" })).toBeVisible();
  await expect(block(page, "contacts").getByRole("button", { name: "Remove Contact" })).toHaveCount(2);
  // More stays while editing.
  await expect(header(page).getByRole("combobox", { name: "More", exact: true })).toBeVisible();
  await expectNoCardEdit(page, cards);
  await cancelRecord(page, pageKey);
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("the name and one contact's phone, changed together, save in one press", async ({ page }) => {
  await seed();
  await page.goto(`/#/clients/${juniper().id}`);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/clients\/[^/]+$/.test(request.url()) && request.method() === "PUT") writes.push(request.url());
  });
  await editRecord(page, pageKey);
  await header(page).getByRole("textbox", { name: "Client Name" }).fill("Juniper Holdings");
  await contact(page, 2).getByLabel("Phone", { exact: true }).fill("202-555-0199");
  await saveRecord(page, pageKey);
  await expect(page.getByRole("heading", { name: "Juniper Holdings", level: 1 })).toBeVisible();
  expect(writes).toHaveLength(1);
  await expect.poll(async () => (await clientRow()).name).toBe("Juniper Holdings");
  expect((await contactRows()).map((row) => row.phone)).toEqual(["202-555-0101", "202-555-0199"]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Juniper Holdings", level: 1 })).toBeVisible();
  await expect(block(page, "contacts")).toContainText("(202) 555-0199");
});

test("an invalid contact email saves nothing, names the field and keeps every typed value", async ({ page }) => {
  await seed();
  await page.goto(`/#/clients/${juniper().id}`);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/clients\/[^/]+$/.test(request.url()) && request.method() === "PUT") writes.push(request.url());
  });
  await editRecord(page, pageKey);
  await header(page).getByRole("textbox", { name: "Client Name" }).fill("Juniper Holdings");
  const email = contact(page, 2).getByLabel("Email", { exact: true });
  await email.fill("quinn-at-juniper");
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Contacts › Contact 2 email: Enter a valid email address." })).toBeVisible();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toBeFocused();
  // Still in Edit, every value as typed, nothing sent.
  await expectEditing(page, pageKey);
  await expect(header(page).getByRole("textbox", { name: "Client Name" })).toHaveValue("Juniper Holdings");
  await expect(email).toHaveValue("quinn-at-juniper");
  expect(writes).toHaveLength(0);
  expect((await clientRow()).name).toBe("Juniper & Co.");
  // Fixed, it saves.
  await email.fill("quinn@juniper.example");
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await clientRow()).name).toBe("Juniper Holdings");
});

test("with unsaved changes, a sidebar link or Cancel asks before discarding", async ({ page }) => {
  await seed();
  await page.goto(`/#/clients/${juniper().id}`);
  await editRecord(page, pageKey);
  await contact(page, 1).getByLabel("Contact Name *", { exact: true }).fill("Olivia Bennett-Ray");
  // A sidebar link asks; Keep editing stays with the typed value.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" }).click();
  await answerDialog(page, "Keep Editing");
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
  await expect(contact(page, 1).getByLabel("Contact Name *", { exact: true })).toHaveValue("Olivia Bennett-Ray");
  // Cancel asks too; Discard puts the page back.
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(block(page, "contacts")).toContainText("Olivia Bennett");
  await expect(block(page, "contacts")).not.toContainText("Bennett-Ray");
  // Removing a contact and leaving by a sidebar link asks; Discard leaves.
  await editRecord(page, pageKey);
  await contact(page, 2).getByRole("button", { name: "Remove Contact" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" }).click();
  await answerDialog(page, "Discard");
  await expect(page).not.toHaveURL(/#\/clients\//);
  expect(await contactRows()).toHaveLength(2);
});

test("a role that can't change clients sees no Edit", async ({ browser }) => {
  await seed();
  const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
  // A Software Engineer makes Clients read-only for Salespeople.
  const engineer = await openAs(browser, "software_engineer");
  await engineer.goto("/#/developer/roles");
  const cell = engineer.getByLabel("Clients for Salesperson", { exact: true });
  await choose(cell, { label: "Read" });
  await engineer.getByRole("button", { name: "Save Permissions" }).click();
  await expect(engineer.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto(`/#/clients/${juniper().id}`);
  await expect(other.getByRole("heading", { name: "Juniper & Co.", level: 1 })).toBeVisible();
  await expect(other.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Save Changes", exact: true })).toHaveCount(0);
  await context.close();

  // The Worker keeps the matrix in memory: put the seeded rule back.
  await choose(cell, { label: "Own" });
  await engineer.getByRole("button", { name: "Save Permissions" }).click();
  await expect(engineer.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();
  await engineer.context().close();
});

test("a long value in Client facts wraps onto a second line at 1280 wide, in and out of Edit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // One long word: it can only wrap by breaking inside it.
  const tags = ["Northwindconsolidatedhospitalitygroupholdings"];
  await seed({ ...juniper(), tags });
  await page.goto(`/#/clients/${juniper().id}`);
  const facts = block(page, "client-facts");
  const value = facts.locator(".info-item, .account-info > div").filter({ hasText: "Tags" }).locator(".field-value");
  await expect(value).toContainText("Northwind");
  const wraps = async () => {
    const card = (await facts.boundingBox())!;
    const box = (await value.boundingBox())!;
    const line = parseFloat(await value.evaluate((node) => getComputedStyle(node).lineHeight)) || 20;
    // Inside the card, on more than one line.
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 0.5);
    expect(box.height).toBeGreaterThan(line * 1.5);
  };
  await wraps();
  await editRecord(page, pageKey);
  await expect(facts.getByRole("textbox", { name: "Tags" })).toHaveValue(tags.join(", "));
  await cancelRecord(page, pageKey);
  await wraps();
});

test("the header and cards don't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/clients/${juniper().id}`);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "client-facts"));
  await expectNoCrowding(block(page, "contacts"));
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "client-facts"));
  await expectNoCrowding(block(page, "contacts"));
});

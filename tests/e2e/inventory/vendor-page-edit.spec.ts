import { and, asc, eq, isNull } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, insertNote } from "../database";
import { noteText, space } from "../notes-card";
import { choose, optionTexts } from "../dropdown";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";

// The vendor page's one Edit (page-wide, as on the client and event pages),
// on a distributor and on a Marketing partner (the same page): the header's
// Edit turns the name, the header facts, Ordering instructions, Ordering facts,
// Contacts and a partner's handles and marketing status into inputs at once;
// Save changes saves them in one press; the Items list stays as it is; no card
// has its own Edit, Save or Cancel. Invented data only.
const pageKey = "vendors.detail";
const vendorId = "e0000000-0000-4000-8000-000000000829";
const partnerId = "e0000000-0000-4000-8000-00000000082a";
const vendorCards = ["at-a-glance", "notes", "vendor-items", "ordering-instructions", "vendor-facts", "vendor-contacts"];
const partnerCards = ["at-a-glance", "notes", "vendor-items", "vendor-marketing", "vendor-facts", "vendor-contacts"];
const header = (page: Page) => recordHeader(page, pageKey);
const contact = (page: Page, n: number) => block(page, "vendor-contacts").getByRole("group", { name: `Vendor Contact ${n}`, exact: true });
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });
const marketer = () => seedUsers.find((user) => user.role === "marketing")!;

async function seedVendors() {
  await browserDb(async (db) => {
    await db.insert(s.vendors).values([
      {
        id: vendorId, name: "Synthetic Produce Co", type: "food_distributor", portalUrl: "https://orders.produce.example",
        accountNumber: "SYN-4410", orderCutoff: "Monday noon", deliveryDays: ["tue", "fri"], minimumOrderCents: 25000, leadTimeDays: 2,
        orderingInstructions: "Order through the portal.",
      },
      {
        id: partnerId, name: "Synthetic Lens Studio", type: "photographer", marketingStatus: "potential",
        handles: [{ platform: "instagram", handle: "@syntheticlens" }],
      },
    ]);
    await insertNote(db, { title: "Vendor notes", text: "Ask for the cold truck.", vendorId, source: `vendor:${vendorId}` });
    await insertNote(db, { title: "Vendor notes", text: "Shoots weddings.", vendorId: partnerId, source: `vendor:${partnerId}` });
    await db.insert(s.vendorContacts).values({ vendorId, name: "Avery Quinn", role: "Sales rep", email: "avery@produce.example", phone: "202-555-0161", sortOrder: 0 });
  });
}
const vendorRow = async (id = vendorId) => (await browserDb((db) => db.select().from(s.vendors).where(eq(s.vendors.id, id))))[0];
const contactRows = () => browserDb((db) => db.select().from(s.vendorContacts)
  .where(and(eq(s.vendorContacts.vendorId, vendorId), isNull(s.vendorContacts.archivedAt)))
  .orderBy(asc(s.vendorContacts.sortOrder)));
// Counts the vendor's PUTs from here on.
const vendorWrites = (page: Page) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/vendors\/[^/]+$/.test(request.url()) && request.method() === "PUT") writes.push(request.url());
  });
  return writes;
};

test("Edit makes the header facts, Ordering instructions, Ordering facts and Contacts editable at once", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedVendors();
  await page.goto(`/#/vendors/${vendorId}`);
  await expect(page.getByRole("heading", { name: "Synthetic Produce Co", level: 1 })).toBeVisible();
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["vendors.detail.edit", "record-header.more"]);
  await expectNoCardEdit(page, vendorCards);

  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Vendor · Editing");
  await expect(header(page).getByRole("textbox", { name: "Vendor name" })).toHaveValue("Synthetic Produce Co");
  await expect(block(page, "ordering-instructions").getByRole("textbox", { name: "Ordering Instructions", exact: true })).toHaveValue("Order through the portal.");
  const facts = block(page, "vendor-facts");
  // The header facts (At a glance shows them) are inputs in Ordering facts.
  await expect(facts.getByRole("textbox", { name: "Order Cutoff", exact: true })).toHaveValue("Monday noon");
  const days = facts.getByRole("group", { name: "Delivery Days" });
  await expect(days.getByRole("checkbox", { name: "Tue" })).toBeChecked();
  await expect(days.getByRole("checkbox", { name: "Wed" })).not.toBeChecked();
  await expect(facts.getByRole("spinbutton", { name: "Minimum order ($)" })).toHaveValue("250.00");
  await expect(facts.getByRole("spinbutton", { name: "Lead time (days)" })).toHaveValue("2");
  await expect(facts.getByRole("textbox", { name: "Vendor portal URL" })).toHaveValue("https://orders.produce.example");
  await expect(facts.getByRole("textbox", { name: "Account number" })).toHaveValue("SYN-4410");
  // Notes are no field of the form: the Notes card keeps them, outside Edit.
  await expect(facts.getByRole("textbox", { name: "Notes", exact: true })).toHaveCount(0);
  await expect(space(block(page, "notes"), "Company", 1)).toBeChecked();
  await expect(noteText(block(page, "notes"), "Vendor notes")).toHaveText("Ask for the cold truck.");
  await expect(contact(page, 1).getByLabel("Contact name *", { exact: true })).toHaveValue("Avery Quinn");
  await expect(block(page, "vendor-contacts").getByRole("button", { name: "Add contact" })).toBeVisible();
  // The Items list stays as it is; More stays while editing.
  await expect(block(page, "vendor-items").getByRole("textbox")).toHaveCount(0);
  await expect(header(page).getByRole("combobox", { name: "More", exact: true })).toBeVisible();
  await expectNoCardEdit(page, vendorCards);
  await cancelRecord(page, pageKey);
});

test("changes on several cards save in one press", async ({ page }) => {
  await seedVendors();
  await page.goto(`/#/vendors/${vendorId}`);
  const writes = vendorWrites(page);
  await editRecord(page, pageKey);
  const facts = block(page, "vendor-facts");
  await facts.getByRole("textbox", { name: "Order cutoff", exact: true }).fill("Tuesday 2 pm");
  await facts.getByRole("group", { name: "Delivery days" }).getByRole("checkbox", { name: "Thu" }).check();
  await block(page, "ordering-instructions").getByRole("textbox", { name: "Ordering instructions", exact: true }).fill("Call before 10 am.");
  await facts.getByRole("textbox", { name: "Account number" }).fill("SYN-4411");
  await block(page, "vendor-contacts").getByRole("button", { name: "Add contact" }).click();
  await contact(page, 2).getByLabel("Contact name *", { exact: true }).fill("Jordan Lee");
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  await expect.poll(async () => (await vendorRow()).orderCutoff).toBe("Tuesday 2 pm");
  const row = await vendorRow();
  expect(row.deliveryDays).toEqual(["tue", "thu", "fri"]);
  expect(row.orderingInstructions).toBe("Call before 10 am.");
  expect(row.accountNumber).toBe("SYN-4411");
  expect((await contactRows()).map((contact) => contact.name)).toEqual(["Avery Quinn", "Jordan Lee"]);
});

test("Save changes names the first field that stops it and keeps every typed value", async ({ page }) => {
  await seedVendors();
  await page.goto(`/#/vendors/${vendorId}`);
  const writes = vendorWrites(page);
  await editRecord(page, pageKey);
  const facts = block(page, "vendor-facts");
  await facts.getByRole("textbox", { name: "Account number" }).fill("Kept as typed");
  const portal = facts.getByRole("textbox", { name: "Vendor portal URL" });
  await portal.fill("orders.produce.example");
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Ordering facts › Vendor portal: Enter the portal address, starting with https://." })).toBeVisible();
  await expect(portal).toHaveAttribute("aria-invalid", "true");
  await expect(portal).toBeFocused();
  await expectEditing(page, pageKey);
  await expect(facts.getByRole("textbox", { name: "Account number" })).toHaveValue("Kept as typed");
  expect(writes).toHaveLength(0);
  await portal.fill("https://orders.produce.example");
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await vendorRow()).accountNumber).toBe("Kept as typed");
});

// Today's rule (vendors docs, Partners): marketing.write without inventory
// write edits a partner-type vendor, never a distributor or rental vendor, and
// keeps it a partner type.
databaseTest("a Marketing writer edits a partner's handles and marketing status; a distributor has no Edit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedVendors();
  await mockBrowserAuth(page, { userId: marketer().id });
  await page.goto(`/#/vendors/${partnerId}`);
  await expect(page.getByRole("heading", { name: "Synthetic Lens Studio", level: 1 })).toBeVisible();
  await expectNoCardEdit(page, partnerCards);
  const writes = vendorWrites(page);
  await editRecord(page, pageKey);
  await expectNoCardEdit(page, partnerCards);
  const marketing = block(page, "vendor-marketing");
  await choose(marketing.getByRole("combobox", { name: "Status for Marketing" }), { label: "Worked With" });
  await marketing.getByRole("textbox", { name: "Handle 1", exact: true }).fill("@syntheticlens.studio");
  await marketing.getByRole("button", { name: "Add Handle" }).click();
  await choose(marketing.getByRole("combobox", { name: "Handle 2 Platform" }), { label: "Website" });
  await marketing.getByRole("textbox", { name: "Handle 2", exact: true }).fill("https://lens.example");
  // A partner has no ordering, and its type stays a partner type.
  await expect(page.getByRole("textbox", { name: "Order Cutoff", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Ordering Instructions", exact: true })).toHaveCount(0);
  expect(await optionTexts(block(page, "vendor-facts").getByRole("combobox", { name: "Type", exact: true }))).toEqual(["Photographer", "Videographer", "Event Partner"]);
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  await expect.poll(async () => (await vendorRow(partnerId)).marketingStatus).toBe("worked_with");
  expect((await vendorRow(partnerId)).handles).toEqual([
    { platform: "instagram", handle: "@syntheticlens.studio" },
    { platform: "website", handle: "https://lens.example" },
  ]);
  await expect(block(page, "vendor-marketing").getByRole("list", { name: "Handles" })).toContainText("@syntheticlens.studio");

  // A distributor is not Marketing's to change: no Edit.
  await page.goto(`/#/vendors/${vendorId}`);
  await expect(page.getByRole("heading", { name: "Synthetic Produce Co", level: 1 })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expectNoCardEdit(page, vendorCards);
});

test("with unsaved changes, leaving the page or Cancel asks first", async ({ page }) => {
  await seedVendors();
  await page.goto(`/#/vendors/${vendorId}`);
  await editRecord(page, pageKey);
  const cutoff = block(page, "vendor-facts").getByRole("textbox", { name: "Order Cutoff", exact: true });
  await cutoff.fill("Friday 9 am");
  await sidebarLink(page).click();
  await answerDialog(page, "Keep Editing");
  await expect(page).toHaveURL(new RegExp(`#/vendors/${vendorId}$`));
  await expect(cutoff).toHaveValue("Friday 9 am");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await editRecord(page, pageKey);
  await block(page, "ordering-instructions").getByRole("textbox", { name: "Ordering Instructions", exact: true }).fill("Not saved");
  await sidebarLink(page).click();
  await answerDialog(page, "Discard");
  await expect(page).not.toHaveURL(/#\/vendors\//);
  const row = await vendorRow();
  expect(row.orderCutoff).toBe("Monday noon");
  expect(row.orderingInstructions).toBe("Order through the portal.");
});

test("the vendor and partner pages don't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedVendors();
  await page.goto(`/#/vendors/${vendorId}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["ordering-instructions", "vendor-facts", "vendor-contacts"]) await expectNoCrowding(block(page, id));
  // In the narrow right column a contact's inputs take a line each.
  const name = (await contact(page, 1).getByLabel("Contact Name *", { exact: true }).boundingBox())!;
  const role = (await contact(page, 1).getByLabel("Role", { exact: true }).boundingBox())!;
  expect(role.y).toBeGreaterThanOrEqual(name.y + name.height);
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["notes", "ordering-instructions", "vendor-facts", "vendor-contacts"]) await expectNoCrowding(block(page, id));
  await cancelEditing(page);

  await page.goto(`/#/vendors/${partnerId}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  const marketing = block(page, "vendor-marketing");
  await expectNoCrowding(marketing);
  // A handle row in the narrow column: platform and Remove on one line, the
  // handle on the next, as wide as the row.
  const platform = (await marketing.getByRole("combobox", { name: "Handle 1 Platform" }).boundingBox())!;
  const handle = (await marketing.getByRole("textbox", { name: "Handle 1", exact: true }).boundingBox())!;
  expect(handle.y).toBeGreaterThanOrEqual(platform.y + platform.height);
  expect(handle.width).toBeGreaterThan(platform.width);
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(marketing);
});

import { and, asc, eq, isNull } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";
import * as s from "../../../worker/db/schema";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";

// The venue page's one Edit (page-wide, as on the client and event pages): the
// header's Edit turns the name, Venue facts (with its areas) and every venue
// contact into inputs at once; Save changes saves them in one press; Event
// history stays a read-only table; no card has its own Edit, Save or Cancel.
// Invented data only.
const pageKey = "venues.detail";
const venueId = "d0000000-0000-4000-8000-000000000829";
const cards = ["at-a-glance", "event-history", "venue-facts", "floor-plans", "aerial-images", "venue-contacts"];
const header = (page: Page) => recordHeader(page, pageKey);
const contact = (page: Page, n: number) => block(page, "venue-contacts").getByRole("group", { name: `Venue contact ${n}`, exact: true });
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });

async function seedVenue() {
  await browserDb(async (db) => {
    await db.insert(s.venues).values({
      id: venueId, name: "Synthetic Orchard Hall", address: "12 Synthetic Lane", loadInNotes: "Dock on the east side", parkingNotes: "Lot B",
    });
    await db.insert(s.venueAreas).values({ venueId, name: "Main hall", sortOrder: 0 });
    await db.insert(s.venueContacts).values({ venueId, name: "Riley Park", role: "manager", email: "riley@orchard.example", phone: "202-555-0141", sortOrder: 0 });
  });
}
const venueRow = async () => (await browserDb((db) => db.select().from(s.venues).where(eq(s.venues.id, venueId))))[0];
const contactRows = () => browserDb((db) => db.select().from(s.venueContacts)
  .where(and(eq(s.venueContacts.venueId, venueId), isNull(s.venueContacts.archivedAt)))
  .orderBy(asc(s.venueContacts.sortOrder)));
// Counts the venue's PUTs from here on.
const venueWrites = (page: Page) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/venues\/[^/]+$/.test(request.url()) && request.method() === "PUT") writes.push(request.url());
  });
  return writes;
};

test("AC1, AC4: Edit makes Venue facts and Contacts editable at once; no card has its own Edit, Save or Cancel", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedVenue();
  await page.goto(`/#/venues/${venueId}`);
  await expect(page.getByRole("heading", { name: "Synthetic Orchard Hall", level: 1 })).toBeVisible();
  // The record header rule: Edit, then More.
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["venues.detail.edit", "record-header.more"]);
  await expectNoCardEdit(page, cards);
  await expect(block(page, "venue-facts").getByRole("textbox")).toHaveCount(0);

  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Venue · Editing");
  await expect(header(page).getByRole("textbox", { name: "Venue name" })).toHaveValue("Synthetic Orchard Hall");
  const facts = block(page, "venue-facts");
  await expect(facts.getByRole("combobox", { name: "Jurisdiction" })).toBeVisible();
  await expect(facts.getByRole("combobox", { name: "Address", exact: true })).toHaveValue("12 Synthetic Lane");
  await expect(facts.getByRole("textbox", { name: "Load-in notes" })).toHaveValue("Dock on the east side");
  await expect(facts.getByRole("textbox", { name: "Parking notes" })).toHaveValue("Lot B");
  await expect(facts.getByRole("textbox", { name: "Area 1" })).toHaveValue("Main hall");
  await expect(facts.getByRole("button", { name: "Add area" })).toBeVisible();
  await expect(contact(page, 1).getByLabel("Contact name *", { exact: true })).toHaveValue("Riley Park");
  await expect(contact(page, 1).getByLabel("Email", { exact: true })).toHaveValue("riley@orchard.example");
  await expect(contact(page, 1).getByLabel("Phone", { exact: true })).toBeVisible();
  await expect(block(page, "venue-contacts").getByRole("button", { name: "Add venue contact" })).toBeVisible();
  // Event history stays a read-only table; More stays while editing.
  await expect(block(page, "event-history").getByRole("textbox")).toHaveCount(0);
  await expect(header(page).getByRole("combobox", { name: "More", exact: true })).toBeVisible();
  await expectNoCardEdit(page, cards);
  await cancelRecord(page, pageKey);
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("AC1: a changed address and a new contact save in one press", async ({ page }) => {
  await seedVenue();
  await page.goto(`/#/venues/${venueId}`);
  const writes = venueWrites(page);
  await editRecord(page, pageKey);
  await block(page, "venue-facts").getByRole("combobox", { name: "Address", exact: true }).fill("48 Synthetic Avenue");
  await block(page, "venue-contacts").getByRole("button", { name: "Add venue contact" }).click();
  await contact(page, 2).getByLabel("Contact name *", { exact: true }).fill("Sam Ortiz");
  await contact(page, 2).getByLabel("Email", { exact: true }).fill("sam@orchard.example");
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  await expect.poll(async () => (await venueRow()).address).toBe("48 Synthetic Avenue");
  expect((await contactRows()).map((row) => row.name)).toEqual(["Riley Park", "Sam Ortiz"]);
  await page.reload();
  await expect(block(page, "venue-facts")).toContainText("48 Synthetic Avenue");
  await expect(block(page, "venue-contacts")).toContainText("Sam Ortiz");
});

test("Save changes names the first field that stops it, scrolls to it and keeps every typed value", async ({ page }) => {
  await seedVenue();
  await page.goto(`/#/venues/${venueId}`);
  const writes = venueWrites(page);
  await editRecord(page, pageKey);
  const facts = block(page, "venue-facts");
  await facts.getByRole("textbox", { name: "Load-in notes" }).fill("Use the ramp by gate 2");
  await facts.getByRole("textbox", { name: "Area 1" }).fill("");
  await contact(page, 1).getByLabel("Email", { exact: true }).fill("riley-at-orchard");
  await header(page).getByRole("button", { name: "Save changes", exact: true }).click();
  // Venue facts comes before Contacts: the area is named first.
  await expect(page.getByRole("alert").filter({ hasText: "Venue facts › Area 1: the area name is required." })).toBeVisible();
  const area = facts.getByRole("textbox", { name: "Area 1" });
  await expect(area).toHaveAttribute("aria-invalid", "true");
  await expect(area).toBeFocused();
  await expectEditing(page, pageKey);
  await expect(facts.getByRole("textbox", { name: "Load-in notes" })).toHaveValue("Use the ramp by gate 2");
  expect(writes).toHaveLength(0);
  // With the area named, the contact's email is next.
  await area.fill("Garden terrace");
  await header(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Contacts › Venue contact 1 email: Enter a valid email address." })).toBeVisible();
  await expect(contact(page, 1).getByLabel("Email", { exact: true })).toBeFocused();
  expect(writes).toHaveLength(0);
  await contact(page, 1).getByLabel("Email", { exact: true }).fill("riley@orchard.example");
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await venueRow()).loadInNotes).toBe("Use the ramp by gate 2");
});

test("AC5: with unsaved changes, leaving the page or Cancel asks first", async ({ page }) => {
  await seedVenue();
  await page.goto(`/#/venues/${venueId}`);
  await editRecord(page, pageKey);
  const parking = block(page, "venue-facts").getByRole("textbox", { name: "Parking notes" });
  await parking.fill("Lot C after 6 pm");
  // A sidebar link asks; Keep editing stays with the typed value.
  await sidebarLink(page).click();
  await answerDialog(page, "Keep editing");
  await expect(page).toHaveURL(new RegExp(`#/venues/${venueId}$`));
  await expect(parking).toHaveValue("Lot C after 6 pm");
  // Cancel asks too; Discard puts the page back.
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(block(page, "venue-facts")).toContainText("Lot B");
  // Removing a contact and leaving asks; Discard leaves with nothing saved.
  await editRecord(page, pageKey);
  await contact(page, 1).getByRole("button", { name: "Remove contact" }).click();
  await sidebarLink(page).click();
  await answerDialog(page, "Discard");
  await expect(page).not.toHaveURL(/#\/venues\//);
  expect(await contactRows()).toHaveLength(1);
  expect((await venueRow()).parkingNotes).toBe("Lot B");
});

test("the header and cards don't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedVenue();
  await page.goto(`/#/venues/${venueId}`);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await editRecord(page, pageKey);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "venue-facts"));
  await expectNoCrowding(block(page, "venue-contacts"));
  // In the narrow right column a contact's inputs take a line each.
  const name = (await contact(page, 1).getByLabel("Contact name *", { exact: true }).boundingBox())!;
  const email = (await contact(page, 1).getByLabel("Email", { exact: true }).boundingBox())!;
  expect(email.y).toBeGreaterThanOrEqual(name.y + name.height);
  expect(Math.abs(email.width - name.width)).toBeLessThanOrEqual(1);
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(block(page, "venue-facts"));
  await expectNoCrowding(block(page, "venue-contacts"));
});

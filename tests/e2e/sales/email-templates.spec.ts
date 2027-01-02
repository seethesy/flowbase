import { and, eq } from "drizzle-orm";
import { test, expect, databaseTest, mockBrowserAuth, signedInUser } from "../auth-fixture";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// Email templates with fill-in fields. Drafting from the event page
// fills the fields, highlights the empty ones and opens Gmail's compose
// window; Company settings › Company › Templates keeps the company's templates and
// Settings › My Templates a person's own. Invented data only.

const seed = () => seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: signedInUser.id }] });
const header = (page: import("@playwright/test").Page) => page.locator("[data-page-header]").first();
// Email is in the event header's More menu.
const more = (page: import("@playwright/test").Page) => header(page).getByRole("combobox", { name: "More", exact: true });

// window.open is replaced so the test reads the Gmail address without leaving.
async function captureOpens(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const opened: string[] = [];
    (window as unknown as { opened: string[] }).opened = opened;
    window.open = ((url?: string | URL) => { opened.push(String(url)); return null; }) as typeof window.open;
  });
}

test("Email › Proposal sent fills the event, highlights the empty field and opens Gmail", async ({ page }) => {
  await seed();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await captureOpens(page);
  await choose(more(page), { label: "Email" });
  const card = page.getByRole("dialog", { name: "Draft an Email" });
  await expect(card).toHaveClass(/form-card/);
  await choose(card.getByRole("combobox", { name: "Template" }), "Proposal sent");
  // First name, event date and salesperson name in the preview.
  const preview = card.getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("Your proposal for Fall gala");
  await expect(preview).toContainText("Hi Olivia,");
  await expect(preview).toContainText("Nov 14, 2026");
  await expect(preview).toContainText("Test Admin");
  await expect(preview).not.toContainText("{{");
  // Every field of the template has a value, so nothing is highlighted.
  await expect(preview.locator("mark.email-missing")).toHaveCount(0);
  // A field with no value stands as its label, highlighted.
  const message = card.getByRole("textbox", { name: "Message" });
  await message.fill(`${await message.inputValue()}\n\nSee it here: [Proposal Link]`);
  await expect(preview.locator("mark.email-missing", { hasText: "[Proposal Link]" })).toBeVisible();
  await expect(preview.getByRole("note")).toContainText("have no value");
  // Typing the value in clears the highlight.
  await message.fill((await message.inputValue()).replace("[Proposal Link]", "https://example.com/p/1"));
  await expect(preview.locator("mark.email-missing")).toHaveCount(0);
  // Gmail's compose window with To, Subject and Body filled.
  await card.getByRole("button", { name: "Open in Gmail" }).click();
  const [opened] = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  const url = new URL(opened);
  expect(url.hostname).toBe("mail.google.com");
  expect(url.searchParams.get("view")).toBe("cm");
  expect(url.searchParams.get("to")).toBe("olivia@juniper.example");
  expect(url.searchParams.get("su")).toBe("Your proposal for Fall gala");
  expect(url.searchParams.get("body")).toContain("Hi Olivia,");
  expect(url.searchParams.get("body")).toContain("https://example.com/p/1");
  // The draft is noted on the event's communication log.
  await expect.poll(async () => (await browserDb((db) => db.select().from(s.communications)
    .where(and(eq(s.communications.eventId, fallGala().id), eq(s.communications.kind, "email"))))).map((row) => row.summary))
    .toEqual(["Email drafted from Proposal sent"]);
});

test("Email opens ready to write: a subject and message go to Gmail with no template, noted once", async ({ page }) => {
  await seed();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await captureOpens(page);
  await choose(more(page), { label: "Email" });
  const card = page.getByRole("dialog", { name: "Draft an Email" });
  await expect(card.getByRole("combobox", { name: "Template" })).toHaveText("No template");
  await expect(card.getByRole("textbox", { name: "To" })).toHaveValue("olivia@juniper.example");
  await expect(card.getByRole("button", { name: "Open in Gmail" })).toBeDisabled();
  await card.getByRole("textbox", { name: "Subject" }).fill("Parking for Saturday");
  await card.getByRole("textbox", { name: "Message" }).fill("Vendors park behind the hall.");
  await expect(card.getByRole("region", { name: "Preview" })).toHaveCount(0);
  await expectNoCrowding(card);
  await card.getByRole("button", { name: "Open in Gmail" }).click();
  await card.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Copied. Paste it into your email.");
  const [opened] = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  const url = new URL(opened);
  expect(url.searchParams.get("to")).toBe("olivia@juniper.example");
  expect(url.searchParams.get("su")).toBe("Parking for Saturday");
  expect(url.searchParams.get("body")).toBe("Vendors park behind the hall.");
  await expect.poll(async () => (await browserDb((db) => db.select().from(s.communications)
    .where(and(eq(s.communications.eventId, fallGala().id), eq(s.communications.kind, "email"))))).map((row) => row.summary))
    .toEqual(["Email drafted: Parking for Saturday"]);
  // Picking a template over typed text asks first.
  await choose(card.getByRole("combobox", { name: "Template" }), "Proposal sent");
  await page.getByRole("alertdialog").getByRole("button", { name: "No, Keep It" }).click();
  await expect(card.getByRole("textbox", { name: "Subject" })).toHaveValue("Parking for Saturday");
  await expect(card.getByRole("combobox", { name: "Template" })).toHaveText("No template");
});

test("Copy puts the subject and message on the clipboard", async ({ page }) => {
  await seed();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/#/events/${fallGala().id}`);
  await choose(more(page), { label: "Email" });
  const card = page.getByRole("dialog", { name: "Draft an Email" });
  await choose(card.getByRole("combobox", { name: "Template" }), "Follow-up after inquiry");
  await card.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Copied. Paste it into your email.");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^Subject: Your event with /);
  expect(copied).toContain("Hi Olivia,");
});

test("Company settings › Company › Templates: a new email template with a field from the menu, then drafted from the event", async ({ page }) => {
  await seed();
  await page.goto("/#/company-settings/company?tab=templates");
  const section = page.getByRole("region", { name: "Email Templates" });
  await expect(section.getByText("Proposal sent")).toBeVisible();
  await expect(section.getByText("Invitation to an event")).toBeVisible();
  await section.getByRole("button", { name: "New Email Template" }).click();
  const card = page.getByRole("dialog", { name: "New Email Template" });
  await expect(card).toHaveClass(/form-card/);
  await card.getByRole("textbox", { name: "Name" }).fill("Tasting invite");
  await card.getByRole("textbox", { name: "Subject" }).fill("A tasting for ");
  await choose(card.getByRole("combobox", { name: "Insert Field in Subject" }), "Event Name");
  await expect(card.getByRole("textbox", { name: "Subject" })).toHaveValue("A tasting for {{event_name}}");
  await card.getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.type("Hi ");
  await choose(card.getByRole("combobox", { name: "Insert Field in Message" }), "Client First Name");
  await card.getByRole("button", { name: "Save Template" }).click();
  await expect(card).toHaveCount(0);
  await expect(section.getByText("Tasting invite")).toBeVisible();

  await page.goto(`/#/events/${fallGala().id}`);
  await choose(more(page), { label: "Email" });
  const draft = page.getByRole("dialog", { name: "Draft an Email" });
  await choose(draft.getByRole("combobox", { name: "Template" }), "Tasting invite");
  await expect(draft.getByRole("region", { name: "Preview" })).toContainText("A tasting for Fall gala");
  await expect(draft.getByRole("region", { name: "Preview" })).toContainText("Hi Olivia");
});

databaseTest("Staff get no Templates page and no email templates to edit", async ({ page }) => {
  await seed();
  const staff = seedUsers.find((user) => user.role === "staff")!;
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto("/#/company-settings/company?tab=templates");
  await expect(page.getByTestId("no-access")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company Settings" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Email Templates" })).toHaveCount(0);
});

databaseTest("a Sales Manager gets Company settings › Company › Templates with only the email templates", async ({ page }) => {
  await seed();
  const manager = seedUsers.find((user) => user.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  await page.goto("/#/company-settings/company?tab=templates");
  const section = page.getByRole("region", { name: "Email Templates" });
  await expect(section.getByText("Proposal sent")).toBeVisible();
  await expect(section.getByRole("button", { name: "Edit Proposal sent" })).toBeVisible();
  await expect(page.locator('[data-block-id="builder"]')).toHaveCount(0);
});

// The card covers the page and its Edit page button, so the header is checked
// with the editor open and the card at the same size without it.
test("1280×800: the email card doesn't crowd, nor the event header's More with the editor open", async ({ page }) => {
  await seed();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await choose(more(page), { label: "Email" });
  const card = page.getByRole("dialog", { name: "Draft an Email" });
  await expect(card.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expectNoCrowding(card.locator(".email-draft"));
  await expectNoCrowding(card.getByRole("button", { name: "Open in Gmail" }).locator(".."));
  await expect(card.getByRole("button", { name: "Open in Gmail" })).toBeInViewport();
  await card.getByRole("textbox", { name: "Message" }).press("Escape");
  await expect(card).toHaveCount(0);
  await startEditing(page);
  await expect(more(page)).toBeVisible();
  await expectNoCrowding(more(page).locator("xpath=ancestor::*[@data-header-action][1]/.."));
});

// Your fields: the sign-off is whoever drafts, not the event's salesperson.
databaseTest("Your fields: a Sales Manager drafts Proposal sent and it signs off as them", async ({ page }) => {
  await seed();
  const manager = seedUsers.find((user) => user.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await choose(more(page), { label: "Email" });
  const card = page.getByRole("dialog", { name: "Draft an Email" });
  await choose(card.getByRole("combobox", { name: "Template" }), "Proposal sent");
  const preview = card.getByRole("region", { name: "Preview" });
  await expect(preview).toContainText(manager.name);
  await expect(preview).toContainText(manager.email);
  await expect(preview).toContainText(manager.mobile);
  // The event's salesperson (the signed-in test Admin) isn't the sign-off.
  await expect(preview).not.toContainText("Test Admin");
});

test("Your fields in the Insert field menu; 1280×800 with the editor open the menu doesn't crowd", async ({ page }) => {
  await seed();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  const section = page.getByRole("region", { name: "Email Templates" });
  await section.getByRole("button", { name: "New Email Template" }).click();
  const card = page.getByRole("dialog", { name: "New Email Template" });
  const insert = card.getByRole("combobox", { name: "Insert Field in Subject" });
  await expect(insert).toBeVisible();
  await expectNoCrowding(insert.locator(".."));
  await choose(insert, "Your Name");
  await expect(card.getByRole("textbox", { name: "Subject" })).toHaveValue("{{your_name}}");
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(card).toHaveCount(0);
  // With the editor open, the list's New button row doesn't crowd.
  await startEditing(page);
  await expectNoCrowding(section.getByRole("button", { name: "New Email Template" }).locator(".."));
});

// Personal templates: everyone who drafts keeps their own in My Templates.
databaseTest("a Salesperson makes a personal template in Settings › My Templates and drafts from it on a lead", async ({ page }) => {
  const seller = seedUsers.find((user) => user.role === "salesperson")!;
  const maya = lead({ name: "Maya Ortiz", email: "maya@example.com", eventName: "Ortiz wedding", assignedSalespersonId: seller.id });
  await seedLeads([maya]);
  await mockBrowserAuth(page, { userId: seller.id });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?tab=templates");
  // Company templates are there to copy only.
  const company = page.getByRole("list", { name: "Company Email Templates" });
  await expect(company.getByText("Proposal sent")).toBeVisible();
  await expect(company.getByRole("button", { name: "Edit Proposal sent" })).toHaveCount(0);
  await company.getByRole("button", { name: "Make My Copy of Proposal sent" }).click();
  const card = page.getByRole("dialog", { name: "New Email Template" });
  // A personal template: no Shared choice for them.
  await expect(card.getByRole("checkbox", { name: "Shared With Everyone" })).toHaveCount(0);
  await card.getByRole("textbox", { name: "Name" }).fill("My proposal note");
  await card.getByRole("button", { name: "Save Template" }).click();
  await expect(card).toHaveCount(0);
  const mine = page.getByRole("list", { name: "My Email Templates" });
  await expect(mine.getByText("My proposal note")).toBeVisible();
  // 1280×800, the rows' buttons don't crowd (Edit page is the Admin's; the
  // editor-open check is my-templates.spec.ts).
  await expectNoCrowding(company.getByRole("listitem").filter({ hasText: "Proposal sent" }));
  await expectNoCrowding(mine.getByRole("listitem").filter({ hasText: "My proposal note" }));
  await mine.getByRole("button", { name: "Duplicate My proposal note" }).click();
  await expect(mine.getByRole("listitem")).toHaveCount(2);
  await mine.getByRole("button", { name: "Delete Copy of My proposal note" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(mine.getByRole("listitem")).toHaveCount(1);

  await page.goto(`/#/leads/${maya.id}`);
  await header(page).getByRole("button", { name: "Email", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "Draft an Email" });
  const picker = draft.getByRole("combobox", { name: "Template" });
  await picker.click();
  // My templates first, then Company templates.
  const groups = page.getByRole("listbox").last().getByRole("group");
  await expect(groups.first()).toHaveAttribute("aria-label", "My Templates");
  await expect(groups.nth(1)).toHaveAttribute("aria-label", "Company Templates");
  await page.getByRole("listbox").last().getByRole("option", { name: "My proposal note" }).click();
  await expect(draft.getByRole("region", { name: "Preview" })).toContainText("Your proposal for Ortiz wedding");
});

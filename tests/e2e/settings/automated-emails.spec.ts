import { eq } from "drizzle-orm";
import { test, expect, databaseTest, mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { inquirySources } from "../../../shared/client-emails";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Company Settings › Company › Templates › Automated Emails: how sending is set up, the
// switches of the emails the app sends to clients by itself, and Send me a
// test. The test Worker sends in test mode: nothing leaves it.

const ADDRESS = "/#/company-settings/company?tab=templates&section=automated-emails";
// Templates' two sections, a switch above the page.
const sections = (page: Page) => page.getByRole("radiogroup", { name: "Template Pages" });
const panel = (page: Page) => page.locator("#sub-panel");
const card = (page: Page, name: string) =>
  panel(page).locator("section.panel").filter({ has: page.getByRole("heading", { name, exact: true, level: 2 }) });
const sources = (page: Page) => card(page, "Inquiry Received").getByRole("group", { name: "Sources" });
const saved = (page: Page) =>
  page.waitForResponse((response) => new URL(response.url()).pathname === "/api/automated-emails" && response.request().method() === "PUT" && response.ok());
async function open(page: Page) {
  await page.goto(ADDRESS);
  await expect(page.getByRole("heading", { name: "Company", level: 1 })).toBeVisible();
  await expect(card(page, "Inquiry Received")).toBeVisible();
}

test("an Admin opens Automated Emails from Templates and sees test mode, both emails and the sources", async ({ page }) => {
  await page.goto("/#/company-settings/company?tab=templates");
  await expect(page.getByRole("heading", { name: "Company", level: 1 })).toBeVisible();
  await expect(sections(page).getByRole("radio")).toHaveText(["Templates", "Automated Emails"]);
  // The page's own content is the first section.
  await expect(page.getByRole("region", { name: "Email Templates" })).toBeVisible();
  await sections(page).getByRole("radio", { name: "Automated Emails" }).click();
  await expect(page).toHaveURL(/tab=templates&section=automated-emails$/);
  await expect(page.getByRole("region", { name: "Email Templates" })).toHaveCount(0);

  await expect(panel(page).locator("[data-setup='test']")).toHaveText("Test mode: emails go only to the shared inbox");
  await expect(panel(page).getByRole("link", { name: "Client Email Setup" })).toHaveCount(0);

  const inquiry = card(page, "Inquiry Received");
  await expect(inquiry.getByRole("switch", { name: "Send Inquiry Received Emails" })).toBeChecked();
  await expect(inquiry).toContainText("Sent once when a new inquiry arrives from an allowed source with an email address.");
  await expect(inquiry.getByRole("link", { name: "We got your inquiry" })).toBeVisible();
  await expect(inquiry.getByRole("button", { name: "Send Me a Test" })).toBeEnabled();
  // A switch per inquiry source; only Website Form starts on.
  await expect(sources(page).locator("label")).toHaveText(inquirySources.map((source) => source.label));
  await expect(sources(page).locator("input:checked")).toHaveCount(1);
  await expect(sources(page).getByRole("switch", { name: "Website Form" })).toBeChecked();

  const proposal = card(page, "Proposal Delivery");
  await expect(proposal.getByRole("switch", { name: "Send Proposal Delivery Emails" })).toBeChecked();
  await expect(proposal).toContainText("Sent only when a salesperson presses Send Proposal.");
  await expect(proposal.getByRole("link", { name: "Proposal sent" })).toBeVisible();
  await expect(proposal.getByRole("button", { name: "Send Me a Test" })).toBeEnabled();
  await expect(proposal.getByRole("group", { name: "Sources" })).toHaveCount(0);
});

test("a source switch saves as it is pressed and keeps its state after a reload", async ({ page }) => {
  await open(page);
  const thumbtack = () => sources(page).getByRole("switch", { name: "Thumbtack" });
  await expect(thumbtack()).not.toBeChecked();
  let done = saved(page);
  await thumbtack().click();
  await expect(thumbtack()).toBeChecked();
  await done;
  await expect(page.locator(".app-toast")).toContainText("Saved");
  await page.reload();
  await expect(thumbtack()).toBeChecked();
  // The other switches are as they were.
  await expect(sources(page).getByRole("switch", { name: "Website Form" })).toBeChecked();
  await expect(sources(page).locator("input:checked")).toHaveCount(2);
  await expect(card(page, "Proposal Delivery").getByRole("switch")).toBeChecked();

  // Off again, and an email's own switch.
  done = saved(page);
  await thumbtack().click();
  await done;
  // The audit log has each change, with who made it.
  const log = await browserDb((db) => db.select().from(s.auditLog).where(eq(s.auditLog.entityType, "setting")).orderBy(s.auditLog.createdAt));
  expect(log.map((entry) => [entry.createdBy, entry.changes])).toEqual([
    [signedInUser.id, { "source.thumbtack": { before: false, after: true } }],
    [signedInUser.id, { "source.thumbtack": { before: true, after: false } }],
  ]);
  done = saved(page);
  await card(page, "Proposal Delivery").getByRole("switch", { name: "Send Proposal Delivery Emails" }).click();
  await done;
  await page.reload();
  await expect(thumbtack()).not.toBeChecked();
  await expect(card(page, "Proposal Delivery").getByRole("switch")).not.toBeChecked();
  await expect(card(page, "Inquiry Received").getByRole("switch", { name: "Send Inquiry Received Emails" })).toBeChecked();
});

test("Send Me a Test says it went to the signed-in person", async ({ page }) => {
  await open(page);
  for (const name of ["Inquiry Received", "Proposal Delivery"]) {
    await expect(card(page, name).getByRole("status")).toHaveCount(0);
    await card(page, name).getByRole("button", { name: "Send Me a Test" }).click();
    await expect(card(page, name).getByRole("status")).toHaveText(`Test sent to ${signedInUser.email}`);
  }
  // A test is nobody's email: no lead gets a row for it.
  expect(await browserDb((db) => db.select().from(s.clientEmails))).toEqual([]);
});

test("an email's template name opens that template's editor in Templates", async ({ page }) => {
  await open(page);
  await card(page, "Inquiry Received").getByRole("link", { name: "We got your inquiry" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/company\?tab=templates&email-template=[0-9a-f-]+$/);
  const editor = page.getByRole("dialog", { name: "Edit Email Template" });
  await expect(editor.getByRole("textbox", { name: "Name" })).toHaveValue("We got your inquiry");
  // Closing it leaves Templates, with the editor's address gone.
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toHaveCount(0);
  await expect(page).toHaveURL(/#\/company-settings\/company\?tab=templates$/);
  await expect(page.getByRole("region", { name: "Email Templates" })).toBeVisible();
});

test("Automated Emails fits at 1280×800 with the editor open and at 390 px without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await startEditing(page);
  await expectNoCrowding(sections(page));
  await expect(panel(page).locator("[data-setup]")).toBeVisible();
  for (const name of ["Inquiry Received", "Proposal Delivery"]) {
    const one = card(page, name);
    await one.scrollIntoViewIfNeeded();
    await expect(one.getByRole("switch").first()).toBeVisible();
    await expect(one.getByRole("link")).toBeVisible();
    await expect(one.getByRole("button", { name: "Send Me a Test" })).toBeVisible();
    await expectNoCrowding(one);
  }
  await expect(sources(page).getByRole("switch")).toHaveCount(inquirySources.length);
  await cancelEditing(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  for (const name of ["Inquiry Received", "Proposal Delivery"]) {
    await expect(card(page, name).getByRole("button", { name: "Send Me a Test" })).toBeVisible();
    await expectNoCrowding(card(page, name));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

databaseTest("a Sales Manager has Automated Emails too", async ({ page }) => {
  const manager = seedUsers.find((user) => user.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  await page.goto("/#/company-settings/company?tab=templates");
  await expect(page.getByRole("heading", { name: "Company", level: 1 })).toBeVisible();
  await expect(sections(page).getByRole("radio")).toHaveText(["Templates", "Automated Emails"]);
  await sections(page).getByRole("radio", { name: "Automated Emails" }).click();
  await expect(card(page, "Inquiry Received").getByRole("switch", { name: "Send Inquiry Received Emails" })).toBeChecked();
  await card(page, "Proposal Delivery").getByRole("button", { name: "Send Me a Test" }).click();
  await expect(card(page, "Proposal Delivery").getByRole("status")).toHaveText(`Test sent to ${manager.email}`);
});

databaseTest("a Salesperson has no Automated Emails section, by its address either, and the API refuses them", async ({ page }) => {
  const seller = seedUsers.find((user) => user.role === "salesperson")!;
  await mockBrowserAuth(page, { userId: seller.id });
  const anyApi = page.waitForRequest((request) => request.url().includes("/api/") && Boolean(request.headers().authorization));
  await page.goto(ADDRESS);
  const authorization = (await anyApi).headers().authorization ?? "";
  await expect(page.getByRole("heading", { name: "Company", level: 1 })).toBeVisible();
  // Their Templates page as it is without the section: no switch, and no row of
  // sub-tabs, as Templates is the only page of Company they open.
  await expect(page.getByRole("region", { name: "Email Templates" })).toBeVisible();
  await expect(sections(page)).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "Sections" })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Automated Emails" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Inquiry Received", exact: true })).toHaveCount(0);
  const refused = await page.request.get("/api/automated-emails", { headers: { authorization } });
  expect(refused.status()).toBe(403);
});

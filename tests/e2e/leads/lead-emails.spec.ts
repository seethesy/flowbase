import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { lead } from "../fixtures";
import { browserDb, seedLeads } from "../database";
import { block } from "../record-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The lead page's Emails card: every email the app sent the lead's client,
// newest first, each with its status tag; a row opens to what was sent, and a
// bounced or failed one can be sent again to a corrected address.
const seller = seedUsers.find((user) => user.role === "salesperson")!;
const manager = seedUsers.find((user) => user.role === "sales_manager")!;
const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding", status: "pitching", email: "maya@example.com" });
const ids = {
  inquiry: "f0000000-0000-4000-8000-000000000901",
  bounced: "f0000000-0000-4000-8000-000000000902",
  delivered: "f0000000-0000-4000-8000-000000000903",
  skipped: "f0000000-0000-4000-8000-000000000904",
};
type SeedEmail = Omit<typeof s.clientEmails.$inferInsert, "identity" | "leadId">;

// The acknowledgment of the inquiry, sent by the app itself.
const inquiry: SeedEmail = {
  id: ids.inquiry, kind: "inquiry_received", label: "We got your inquiry", toEmail: "maya@example.com", status: "sent",
  subject: "We got your inquiry", body: "Hello Maya,\n\nThank you for writing to us.",
  createdAt: new Date("2026-12-10T14:15:00.000Z"),
};
// A proposal sent to a mistyped address, which bounced.
const bounced: SeedEmail = {
  id: ids.bounced, kind: "proposal_sent", label: "Proposal sent · v2", toEmail: "maya@exmaple.com", status: "bounced", reason: "Address not found",
  subject: "Your proposal for the Ortiz wedding", body: "Hello Maya,\n\nYour proposal is attached.\n\nSky",
  createdBy: seller.id, createdAt: new Date("2026-12-11T15:00:00.000Z"),
};
const delivered: SeedEmail = {
  id: ids.delivered, kind: "proposal_sent", label: "Proposal sent · v3", toEmail: "maya@example.com", status: "delivered",
  subject: "Your updated proposal for the Ortiz wedding", body: "Hello Maya,\n\nThe new version is attached.\n\nSky",
  createdBy: seller.id, createdAt: new Date("2026-12-12T20:04:00.000Z"),
};

async function seedEmails(rows: SeedEmail[], of = maya) {
  await seedLeads([of]);
  if (rows.length)
    await browserDb((db) => db.insert(s.clientEmails).values(rows.map((row) => ({ ...row, leadId: of.id, identity: `spec:${row.id}` }))));
}
const emailsCard = (page: Page) => block(page, "emails");
const rows = (page: Page) => emailsCard(page).getByRole("listitem");
const row = (page: Page, label: string) => emailsCard(page).getByRole("listitem", { name: label, exact: true });

test("the card lists a delivered proposal email, a bounced one and the automatic acknowledgment, newest first, each with its tag", async ({ page }) => {
  await seedEmails([inquiry, bounced, delivered]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(emailsCard(page).getByRole("heading", { name: "Emails", exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).locator(".lead-email-label")).toHaveText(["Proposal sent · v3", "Proposal sent · v2", "We got your inquiry"]);
  await expect(rows(page).locator(".lead-email-meta")).toHaveText([
    `To maya@example.com · Dec 12, 2026, 3:04 PM · ${seller.name}`,
    `To maya@exmaple.com · Dec 11, 2026, 10:00 AM · ${seller.name}`,
    "To maya@example.com · Dec 10, 2026, 9:15 AM · Automatic",
  ]);
  // Each tag says its status in a word, with an icon beside it.
  const tags = rows(page).locator(".status-pill");
  await expect(tags).toHaveText(["Delivered", "Bounced", "Sent"]);
  for (const index of [0, 1, 2]) await expect(tags.nth(index).locator("svg")).toBeVisible();
  // A row opens to the subject and the message as it was sent.
  const first = row(page, "Proposal sent · v3");
  const open = first.getByRole("button", { name: "Proposal sent · v3" });
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await expect(first.getByText("Your updated proposal for the Ortiz wedding")).toBeVisible();
  // The message keeps its line breaks.
  const message = first.locator(".lead-email-body");
  expect(await message.evaluate((node) => node.textContent)).toBe(delivered.body);
  expect(await message.evaluate((node) => getComputedStyle(node).whiteSpace)).toBe("pre-wrap");
  // The one that bounced says why once it is open.
  await row(page, "Proposal sent · v2").getByRole("button", { name: "Proposal sent · v2" }).click();
  await expect(row(page, "Proposal sent · v2").getByText("Bounced: address not found")).toBeVisible();
  // Only the bounced email can be sent again.
  await expect(emailsCard(page).getByRole("button", { name: "Fix and Resend" })).toHaveCount(1);
  await expect(row(page, "Proposal sent · v2").getByRole("button", { name: "Fix and Resend" })).toBeVisible();
});

test("Fix and Resend with a corrected address adds a new row on top and leaves the bounced row as it was", async ({ page }) => {
  await seedEmails([inquiry, bounced]);
  await page.goto(`/#/leads/${maya.id}`);
  await row(page, "Proposal sent · v2").getByRole("button", { name: "Fix and Resend" }).click();
  const dialog = page.getByRole("dialog", { name: "Fix and Resend" });
  const address = dialog.getByRole("textbox", { name: "Email Address" });
  await expect(address).toHaveValue("maya@exmaple.com");
  await expect(dialog.getByRole("checkbox", { name: "Save This Address to the Client" })).not.toBeChecked();
  await expectNoCrowding(dialog);
  // An address that can't be one is refused before anything is sent.
  await address.fill("maya at example");
  await dialog.getByRole("button", { name: "Resend" }).click();
  await expect(dialog.getByText("Enter a valid email address.")).toBeVisible();
  await address.fill("maya.ortiz@example.com");
  await expect(dialog.getByText("Enter a valid email address.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Resend" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".app-toast")).toContainText("Email sent again");
  await expect(page.locator(".app-toast")).toContainText("maya.ortiz@example.com");
  // The new email is a row of its own, on top; nothing leaves in a browser test.
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).locator(".lead-email-label")).toHaveText(["Proposal sent · v2", "Proposal sent · v2", "We got your inquiry"]);
  const sent = rows(page).first();
  await expect(sent.locator(".lead-email-meta")).toContainText("To maya.ortiz@example.com");
  await expect(sent.locator(".lead-email-meta")).toContainText("Test Admin");
  await expect(sent.locator(".status-pill")).toHaveText("Sent");
  await expect(sent.getByText("Test", { exact: true })).toBeVisible();
  await expect(sent.getByRole("button", { name: "Fix and Resend" })).toHaveCount(0);
  // The email that bounced keeps its address, its tag and its Fix and Resend.
  const old = rows(page).nth(1);
  await expect(old.locator(".lead-email-meta")).toContainText("To maya@exmaple.com");
  await expect(old.locator(".status-pill")).toHaveText("Bounced");
  await expect(old.getByRole("button", { name: "Fix and Resend" })).toBeVisible();
  const stored = await browserDb((db) => db.select().from(s.clientEmails).where(eq(s.clientEmails.resendOfId, ids.bounced)));
  expect(stored.map((email) => [email.toEmail, email.status, email.label])).toEqual([["maya.ortiz@example.com", "sent", "Proposal sent · v2"]]);
  // The address on the lead is as it was: saving it to the client was not asked for.
  const [kept] = await browserDb((db) => db.select({ email: s.leads.email }).from(s.leads).where(eq(s.leads.id, maya.id)));
  expect(kept.email).toBe("maya@example.com");
});

test("Fix and Resend saves the corrected address to the client when asked", async ({ page }) => {
  await seedEmails([bounced]);
  await page.goto(`/#/leads/${maya.id}`);
  const client = page.locator('[data-glance="name"]');
  await expect(client.getByRole("link", { name: "maya@example.com" })).toBeVisible();
  await row(page, "Proposal sent · v2").getByRole("button", { name: "Fix and Resend" }).click();
  const dialog = page.getByRole("dialog", { name: "Fix and Resend" });
  await dialog.getByRole("textbox", { name: "Email Address" }).fill("maya.ortiz@example.com");
  await dialog.getByRole("checkbox", { name: "Save This Address to the Client" }).check();
  await dialog.getByRole("button", { name: "Resend" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  // At a Glance shows the new address without a reload.
  await expect(client.getByRole("link", { name: "maya.ortiz@example.com" })).toBeVisible();
});

test("an acknowledgment that was not sent is a quiet row with its reason", async ({ page }) => {
  const noEmail = lead({ name: "Noah Kim", eventName: "Kim brunch", status: "inquiry", email: "" });
  await seedEmails([{
    id: ids.skipped, kind: "inquiry_received", label: "We got your inquiry", status: "skipped", reason: "No email address",
    createdAt: new Date("2026-12-10T14:15:00.000Z"),
  }], noEmail);
  await page.goto(`/#/leads/${noEmail.id}`);
  const quiet = row(page, "We got your inquiry");
  await expect(quiet.locator(".lead-email-meta")).toHaveText("Not sent: no email address · Dec 10, 2026, 9:15 AM · Automatic");
  await expect(quiet).toHaveClass(/lead-email--quiet/);
  // No status tag, nothing to open and nothing to send again.
  await expect(quiet.locator(".status-pill")).toHaveCount(0);
  await expect(quiet.getByRole("button")).toHaveCount(0);
});

test("a lead with no emails says so", async ({ page }) => {
  await seedEmails([]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(emailsCard(page).getByRole("heading", { name: "Emails", exact: true })).toBeVisible();
  await expect(emailsCard(page).getByText("No emails sent yet.")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

databaseTest("someone who may open the lead but not change it reads the emails and has no Fix and Resend", async ({ page }) => {
  await browserDb((db) => db.insert(s.rolePermissions).values({ role: "sales_manager", area: "leads", level: "read" })
    .onConflictDoUpdate({ target: [s.rolePermissions.role, s.rolePermissions.area], set: { level: "read" } }));
  await mockBrowserAuth(page, { userId: manager.id });
  await seedEmails([inquiry, bounced, delivered]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).locator(".status-pill")).toHaveText(["Delivered", "Bounced", "Sent"]);
  await expect(emailsCard(page).getByRole("button", { name: "Fix and Resend" })).toHaveCount(0);
  // The row still opens to what was sent and why it bounced.
  await row(page, "Proposal sent · v2").getByRole("button", { name: "Proposal sent · v2" }).click();
  await expect(row(page, "Proposal sent · v2").getByText("Bounced: address not found")).toBeVisible();
  await expect(row(page, "Proposal sent · v2").getByText("Your proposal for the Ortiz wedding")).toBeVisible();
});

test("at 390px each email has what it was and its tag on the first line and the rest under them, and nothing spills out of the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedEmails([inquiry, bounced, { ...delivered, toEmail: "maya.ortiz-events.planning@example.com" }]);
  await page.goto(`/#/leads/${maya.id}`);
  await openCard(page, "emails");
  await expect(rows(page)).toHaveCount(3);
  await rows(page).first().scrollIntoViewIfNeeded();
  const card = (await emailsCard(page).boundingBox())!;
  for (const index of [0, 1, 2]) {
    const item = rows(page).nth(index);
    const [whole, label, tag, meta] = await Promise.all([item, item.locator(".lead-email-label"), item.locator(".status-pill"), item.locator(".lead-email-meta")]
      .map(async (part) => (await part.boundingBox())!));
    // What it was and its tag share the first line, the tag on the right.
    expect(tag.x).toBeGreaterThanOrEqual(label.x + label.width);
    expect(Math.abs(tag.x + tag.width - (whole.x + whole.width))).toBeLessThanOrEqual(1);
    expect(tag.y).toBeLessThan(label.y + label.height);
    // Who it went to, when and who sent it are under them.
    expect(meta.y).toBeGreaterThanOrEqual(Math.max(label.y + label.height, tag.y + tag.height) - 1);
    expect(Math.abs(meta.x - whole.x)).toBeLessThanOrEqual(1);
    for (const part of [whole, label, tag, meta]) {
      expect(part.x).toBeGreaterThanOrEqual(card.x);
      expect(part.x + part.width).toBeLessThanOrEqual(card.x + card.width);
    }
  }
  // Fix and Resend stays inside the card too.
  const resend = (await emailsCard(page).getByRole("button", { name: "Fix and Resend" }).boundingBox())!;
  expect(resend.x).toBeGreaterThanOrEqual(card.x);
  expect(resend.x + resend.width).toBeLessThanOrEqual(card.x + card.width);
  await expectNoCrowding(emailsCard(page).locator(".lead-email-list"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("the Emails card doesn't crowd at 1280×800, with a row open and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedEmails([inquiry, bounced, { ...delivered, testMode: true }]);
  await page.goto(`/#/leads/${maya.id}`);
  await expect(rows(page)).toHaveCount(3);
  await expect(row(page, "Proposal sent · v3").getByText("Test", { exact: true })).toBeVisible();
  await expect(emailsCard(page).getByRole("button", { name: "Fix and Resend" })).toBeVisible();
  await expectNoCrowding(emailsCard(page));
  await row(page, "Proposal sent · v2").getByRole("button", { name: "Proposal sent · v2" }).click();
  await expect(row(page, "Proposal sent · v2").getByText("Bounced: address not found")).toBeVisible();
  await expectNoCrowding(emailsCard(page));
  await startEditing(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(emailsCard(page).getByRole("button", { name: "Fix and Resend" })).toBeVisible();
  await expectNoCrowding(emailsCard(page));
  await cancelEditing(page);
});

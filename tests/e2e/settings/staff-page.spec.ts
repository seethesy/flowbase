import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { expectScreenWide } from "../screen-wide";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { userDeliverySchema } from "../../../shared/users";

// Company Settings › Staff: one table of everyone who works here, and the header's
// Invite User and Create Staff, the only two ways to add a person.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const page1280 = { width: 1280, height: 800 };
const search = (page: Page) => page.getByRole("textbox", { name: "Search name or email…" });
const table = (page: Page) => page.locator("#record-panel").getByRole("table");
const openInvite = async (page: Page) => {
  await page.getByRole("button", { name: "Invite User", exact: true }).click();
  return page.getByRole("dialog", { name: "Invite User" });
};
const openCreate = async (page: Page) => {
  await page.getByRole("button", { name: "Create Staff", exact: true }).click();
  return page.getByRole("dialog", { name: "Create Staff" });
};

test("opens straight to the table, its search at the left, with no filter, no Clear and no other card", async ({ page }) => {
  await page.setViewportSize(page1280);
  await page.goto("/#/company-settings/staff?tab=people");
  await expect(page.getByRole("heading", { name: "Staff", level: 1 })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Sections" })).toHaveCount(0);
  await expect(page.locator("#record-panel section.panel")).toHaveCount(0);
  await expect(page.getByText("Invite a User")).toHaveCount(0);
  await expect(page.getByText(/Time tracking is on/)).toHaveCount(0);

  const bar = page.locator("#record-panel .filter-row");
  await expect(search(page)).toBeVisible();
  const [box, row] = [(await search(page).boundingBox())!, (await bar.boundingBox())!];
  expect(box.x - row.x).toBeLessThan(60);
  await expect(bar.getByRole("combobox")).toHaveCount(0);
  await expect(bar.getByRole("button", { name: /^Clear/ })).toHaveCount(0);

  // By name, then by email, and a column still sorts.
  await search(page).fill(staffUser.name);
  await expect(table(page).locator("tbody tr")).toHaveCount(1);
  await expect(table(page)).toContainText(staffUser.email);
  await search(page).fill(staffUser.email);
  await expect(table(page).locator("tbody tr")).toHaveCount(1);
  await expect(table(page)).toContainText(staffUser.name);
  await search(page).fill("seed.sales");
  const emails = table(page).locator("tbody tr td:nth-child(2)");
  await expect(emails.first()).toBeVisible();
  await table(page).getByRole("columnheader", { name: "Email" }).getByRole("button").first().click();
  await expect.poll(async () => { const shown = await emails.allTextContents(); return shown.length > 1 && shown.join() === [...shown].sort().join(); }).toBe(true);

  await startEditing(page);
  await expectNoCrowding(page.locator(".fixed-page-header"));
  await expectNoCrowding(bar);
  await cancelEditing(page);
});

test("Create Staff adds someone with no sign-in, and they are in the table at once", async ({ page }) => {
  await page.goto("/#/company-settings/staff");
  await expect(table(page)).toBeVisible();
  const form = await openCreate(page);
  await form.getByLabel("Name", { exact: true }).fill("Robin Runner");
  await form.getByLabel("Phone Number", { exact: true }).fill("2025550142");
  await form.getByRole("button", { name: "Create Staff", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.locator(".app-toast")).toContainText("Staff member created · Robin Runner");
  const row = table(page).getByRole("row", { name: /Robin Runner/ });
  await expect(row).toContainText("No Account");
  await expect(row.getByRole("button")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/company-settings\/staff$/);
});

test("Invite User sends the invite and says who it went to", async ({ page }) => {
  // Invitation delivery depends on Supabase mail, so the invite call is answered here.
  let sent: unknown = null;
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: userDeliverySchema.parse({ ...signedInUser,
      id: "36000000-0000-4000-8000-000000000009", name: "new@example.com", email: "new@example.com",
      status: "pending", role: "staff", delivery: "invite" }) });
  });
  await page.goto("/#/company-settings/staff");
  const drawer = await openInvite(page);
  await drawer.getByLabel("Email", { exact: true }).fill("new@example.com");
  await drawer.getByLabel("Mobile Number", { exact: true }).fill("2025550199");
  await drawer.getByRole("button", { name: "Send Invite" }).click();
  // The check on the button, then the form closes and the toast names the email.
  await expect(drawer.getByRole("button", { name: "Added" })).toBeVisible();
  await expect(drawer).toBeHidden();
  await expect(page.locator(".app-toast")).toHaveText(/^Invite sent · new@example\.com$/);
  expect(sent).toMatchObject({ email: "new@example.com", role: "staff", mobile: "2025550199" });
});

test("on a phone the two buttons and the search fit, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/company-settings/staff");
  await expect(table(page)).toBeVisible();
  await expectScreenWide(page);
  for (const name of ["Invite User", "Create Staff"]) await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  await search(page).fill(staffUser.email);
  await expect(table(page)).toContainText(staffUser.name);
  await expectScreenWide(page);
  const form = await openInvite(page);
  await expect(form.getByLabel("Email", { exact: true })).toBeVisible();
  await expectScreenWide(page);
});

test("the time tracking notice is under Time Tracking's reports, and fits with the editor open", async ({ page }) => {
  await page.setViewportSize(page1280);
  await page.goto("/#/sales/time-tracking");
  const notice = page.locator("section.panel", { hasText: "Time tracking is on." });
  await expect(notice).toContainText("Time is credited to the lead, client, event, proposal or task on screen");
  const report = page.locator("section.panel", { has: page.getByRole("heading", { name: "Time By Person" }) });
  await expect(report).toBeVisible();
  expect((await notice.boundingBox())!.y).toBeGreaterThan((await report.boundingBox())!.y + (await report.boundingBox())!.height);
  await page.goto("/#/sales/time-tracking?tab=operations");
  await expect(notice).toBeVisible();
  await page.goto("/#/sales/time-tracking");
  await expect(report).toBeVisible();
  await startEditing(page);
  await expect(notice).toBeVisible();
  await expectNoCrowding(notice);
  await expectNoCrowding(page.locator(".fixed-page-header"));
});

// Create Staff is an add form: Name in the Required box, the no-invite note behind
// the ⓘ beside the title, and a missing name shown under the field after the first
// press of its Create Staff.
test("Create Staff asks for a name under the field and keeps its no-invite note behind ⓘ", async ({ page }) => {
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/staff")) posted.push(request.url());
  });
  await page.goto("/#/company-settings/staff");
  const form = await openCreate(page);
  const required = form.getByRole("region", { name: "Required" });
  await expect(required.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
  await expect(required.locator(".add-form__tag")).toHaveText(["Required"]);
  await expect(form.getByRole("region", { name: "Optional" }).getByRole("textbox", { name: "Phone Number", exact: true })).toBeVisible();
  await expect(form.getByRole("group", { name: "Positions" })).toBeVisible();
  // No line under the title; the note is the title's ⓘ.
  await expect(form.locator(".drawer-head p")).toHaveCount(0);
  const note = "No invite is sent and they can't sign in. They can be scheduled on shifts and never get notifications.";
  await expect(form.getByText(note)).toBeHidden();
  const tip = form.getByRole("button", { name: "About Create Staff" });
  await expect(tip).toHaveAccessibleDescription(note);
  await tip.hover();
  await expect(form.getByText(note)).toBeVisible();
  // Nothing red before the first press.
  await expect(form.getByText("Enter the staff member's name.")).toHaveCount(0);
  await form.getByRole("button", { name: "Create Staff", exact: true }).click();
  await expect(form.getByText("Enter the staff member's name.")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await expect(form.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  expect(posted).toEqual([]);
  await expect(form).toBeVisible();
});

test("Create Staff's Name and Phone Number labels follow the copy editor", async ({ page }) => {
  await browserDb((db) => db.insert(s.uiCopy).values([
    { key: "staff.add-staff-form.name", text: "Full name" },
    { key: "staff.add-staff-form.phone-number", text: "Cell" },
  ]));
  await page.goto("/#/company-settings/staff");
  const form = await openCreate(page);
  await expect(form.getByRole("textbox", { name: "Full name", exact: true })).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Cell", exact: true })).toBeVisible();
});

// Invite User: Email (its note behind ⓘ), Role and Mobile number in the
// Required box; an empty email shows its message under the field, never the
// browser's own pop-up, and nothing is sent.
test("Invite User shows its required fields and an empty email's message under Email", async ({ page }) => {
  const sent: unknown[] = [];
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.abort();
  });
  await page.goto("/#/company-settings/staff");
  const form = await openInvite(page);
  const required = form.getByRole("region", { name: "Required" });
  await expect(required.locator(".add-field__label")).toHaveText([/^Email\s*Required/, /^Role\s*Required/, /^Mobile Number\s*Required/]);
  await expect(required.getByRole("combobox", { name: "Role" })).toBeVisible();
  await expect(form.locator(".drawer-head p")).toHaveCount(0);
  await expect(form.getByRole("button", { name: "About Email" }))
    .toHaveAccessibleDescription("They get an email to sign in with Google. The account activates on first sign-in.");
  // The browser never checks the fields itself.
  await expect(form.locator("form")).toHaveAttribute("novalidate", "");
  await expect(form.locator("[required]")).toHaveCount(0);
  await form.getByLabel("Mobile Number", { exact: true }).fill("2025550199");
  await form.getByRole("button", { name: "Send Invite" }).click();
  await expect(required.getByText("Enter an email address.")).toBeVisible();
  await expect(form.getByLabel("Email", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByLabel("Email", { exact: true })).toBeFocused();
  await expect(form.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  await form.getByLabel("Email", { exact: true }).fill("not-an-email");
  await form.getByRole("button", { name: "Send Invite" }).click();
  await expect(required.getByText("Enter a valid email address.")).toBeVisible();
  expect(sent).toEqual([]);
});

// An email that isn't a valid address counts like a missing one: its
// message under Email, the banner, no "Required fields filled" and no invite.
// Correcting it clears all three and Send Invite sends.
test("Invite User counts an invalid email as not filled until it is corrected", async ({ page }) => {
  const sent: unknown[] = [];
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: userDeliverySchema.parse({ ...signedInUser,
      id: "36000000-0000-4000-8000-00000000000a", name: "fixed@example.com", email: "fixed@example.com",
      status: "pending", role: "staff", delivery: "invite" }) });
  });
  await page.goto("/#/company-settings/staff");
  const form = await openInvite(page);
  const email = form.getByLabel("Email", { exact: true });
  const banner = form.getByRole("alert").filter({ hasText: "1 required field is empty." });
  await email.fill("not-an-email");
  await form.getByLabel("Mobile Number", { exact: true }).fill("2025550199");
  await form.getByRole("button", { name: "Send Invite" }).click();
  await expect(form.getByText("Enter a valid email address.")).toBeVisible();
  await expect(banner).toBeVisible();
  await expect(form.getByText("Required fields filled")).toHaveCount(0);
  await expect(form.getByText("Fill in 1 required field")).toBeVisible();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toBeFocused();
  expect(sent).toEqual([]);

  await email.fill("fixed@example.com");
  await expect(form.getByText("Enter a valid email address.")).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  await expect(form.getByText("Required fields filled")).toBeVisible();
  await form.getByRole("button", { name: "Send Invite" }).click();
  await expect(form).toBeHidden();
  expect(sent).toMatchObject([{ email: "fixed@example.com", mobile: "2025550199" }]);
});

// Both forms at 1280×800: the Required box, its labels and the footer don't
// crowd. (They are modal drawers, so the page editor can't be open behind
// them; the page's header with the editor open is checked above.)
test("Invite User and Create Staff don't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize(page1280);
  await page.goto("/#/company-settings/staff");
  const invite = await openInvite(page);
  await invite.getByRole("button", { name: "Send Invite" }).click();
  await expectNoCrowding(invite.getByRole("region", { name: "Required" }));
  for (const label of await invite.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expectNoCrowding(invite.locator(".form-actions"));
  await page.keyboard.press("Escape");
  await expect(invite).toHaveCount(0);
  const add = await openCreate(page);
  await expectNoCrowding(add.locator(".drawer-title"));
  await expectNoCrowding(add.getByRole("region", { name: "Required" }));
  await expectNoCrowding(add.locator(".form-actions"));
  await expect(add.getByRole("button", { name: "Create Staff", exact: true })).toBeInViewport();
});

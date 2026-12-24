import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { userDeliverySchema } from "../../../shared/users";
import { signedInUser } from "../auth-fixture";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staffing › Staff directory: Invite staff is the main button, Add
// without an account sits in its More menu, and Positions shows what someone is
// scheduled as when their profile has no positions.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const gala = "c4100000-0000-4000-8000-0000000000e1";
const today = utcToBusinessTime(new Date()).date;
const on = (time: string) => businessTimeToUtc(addLocalDays(today, 3), time);

test("Invite staff sends an invite from the directory; More holds Add without an account", async ({ page }) => {
  // Invitation delivery depends on Supabase mail, so the invite call is answered here.
  let sent: unknown = null;
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: userDeliverySchema.parse({ ...signedInUser,
      id: "36000000-0000-4000-8000-000000000009", name: "new@example.com", email: "new@example.com",
      status: "pending", role: "staff", delivery: "invite" }) });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staff");
  await expect(page.getByRole("button", { name: "Add staff without an account" })).toHaveCount(0);
  await page.getByRole("button", { name: "Invite Staff" }).click();
  const drawer = page.getByRole("dialog", { name: "Invite Staff" });
  await drawer.getByLabel("Email", { exact: true }).fill("new@example.com");
  await drawer.getByLabel("Mobile Number", { exact: true }).fill("2025550199");
  await drawer.getByRole("button", { name: "Send Invite" }).click();
  // The check on the button, then the form closes and the toast names the email.
  await expect(drawer.getByRole("button", { name: "Added" })).toBeVisible();
  await expect(drawer).toBeHidden();
  await expect(page.locator(".app-toast")).toHaveText(/^Invite sent · new@example\.com$/);
  expect(sent).toMatchObject({ email: "new@example.com", role: "staff", mobile: "2025550199" });
  await choose(page.getByRole("combobox", { name: "More Ways to Add Staff" }), "Add Without an Account");
  await expect(page.getByRole("dialog", { name: "New Staff Member Without an Account" })).toBeVisible();
  await page.keyboard.press("Escape");
  // 1280×800 with the page editor open: the header's buttons don't crowd.
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "Invite Staff" }).locator(".."));
});

// Add without an account is an add form: Name in the Required box, the
// no-invite note behind the ⓘ beside the title, and a missing name shown under
// the field after the first Create staff member.
test("Add without an account asks for a name under the field and keeps its no-invite note behind ⓘ", async ({ page }) => {
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/staff")) posted.push(request.url());
  });
  await page.goto("/#/staff");
  await choose(page.getByRole("combobox", { name: "More Ways to Add Staff" }), "Add Without an Account");
  const form = page.getByRole("dialog", { name: "New Staff Member Without an Account" });
  const required = form.getByRole("region", { name: "Required" });
  await expect(required.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
  await expect(required.locator(".add-form__tag")).toHaveText(["Required"]);
  await expect(form.getByRole("region", { name: "Optional" }).getByRole("textbox", { name: "Phone Number", exact: true })).toBeVisible();
  await expect(form.getByRole("group", { name: "Positions" })).toBeVisible();
  // No line under the title; the note is the title's ⓘ.
  await expect(form.locator(".drawer-head p")).toHaveCount(0);
  const note = "No invite is sent and they can't sign in. They can be scheduled on shifts and never get notifications.";
  await expect(form.getByText(note)).toBeHidden();
  const tip = form.getByRole("button", { name: "About New staff member without an account" });
  await expect(tip).toHaveAccessibleDescription(note);
  await tip.hover();
  await expect(form.getByText(note)).toBeVisible();
  // Nothing red before the first press.
  await expect(form.getByText("Enter the staff member's name.")).toHaveCount(0);
  await form.getByRole("button", { name: "Create Staff Member" }).click();
  await expect(form.getByText("Enter the staff member's name.")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await expect(form.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  expect(posted).toEqual([]);
  await expect(form).toBeVisible();
});

test("Add without an account's Name and Phone number labels follow the copy editor", async ({ page }) => {
  await browserDb((db) => db.insert(s.uiCopy).values([
    { key: "staff.add-staff-form.name", text: "Full name" },
    { key: "staff.add-staff-form.phone-number", text: "Cell" },
  ]));
  await page.goto("/#/staff");
  await choose(page.getByRole("combobox", { name: "More Ways to Add Staff" }), "Add Without an Account");
  const form = page.getByRole("dialog", { name: "New Staff Member Without an Account" });
  await expect(form.getByRole("textbox", { name: "Full name", exact: true })).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Cell", exact: true })).toBeVisible();
});

// Invite staff: Email (its note behind ⓘ), Role and Mobile number in the
// Required box; an empty email shows its message under the field, never the
// browser's own pop-up, and nothing is sent.
test("Invite staff shows its required fields and an empty email's message under Email", async ({ page }) => {
  const sent: unknown[] = [];
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.abort();
  });
  await page.goto("/#/staff");
  await page.getByRole("button", { name: "Invite Staff" }).click();
  const form = page.getByRole("dialog", { name: "Invite Staff" });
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
// Correcting it clears all three and Send invite sends.
test("Invite staff counts an invalid email as not filled until it is corrected", async ({ page }) => {
  const sent: unknown[] = [];
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: userDeliverySchema.parse({ ...signedInUser,
      id: "36000000-0000-4000-8000-00000000000a", name: "fixed@example.com", email: "fixed@example.com",
      status: "pending", role: "staff", delivery: "invite" }) });
  });
  await page.goto("/#/staff");
  await page.getByRole("button", { name: "Invite Staff" }).click();
  const form = page.getByRole("dialog", { name: "Invite Staff" });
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
// them; the directory's header with the editor open is checked above.)
test("Invite staff and Add without an account don't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staff");
  await page.getByRole("button", { name: "Invite Staff" }).click();
  const invite = page.getByRole("dialog", { name: "Invite Staff" });
  await invite.getByRole("button", { name: "Send Invite" }).click();
  await expectNoCrowding(invite.getByRole("region", { name: "Required" }));
  for (const label of await invite.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expectNoCrowding(invite.locator(".form-actions"));
  await page.keyboard.press("Escape");
  await expect(invite).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "More Ways to Add Staff" }), "Add Without an Account");
  const add = page.getByRole("dialog", { name: "New Staff Member Without an Account" });
  await expectNoCrowding(add.locator(".drawer-title"));
  await expectNoCrowding(add.getByRole("region", { name: "Required" }));
  await expectNoCrowding(add.locator(".form-actions"));
  await expect(add.getByRole("button", { name: "Create Staff Member" })).toBeInViewport();
});

test("someone scheduled as a Server with no profile positions shows Server in Positions", async ({ page }) => {
  await browserDb(async (db) => {
    await db.update(s.users).set({ positions: [] }).where(eq(s.users.id, staffUser.id));
    await db.insert(s.events).values({ id: gala, title: "Fall gala", startsAt: on("17:00"), status: "preparation" });
    const [shift] = await db.insert(s.eventShifts).values({ eventId: gala, kind: "event_day", startsAt: on("16:00"), endsAt: on("23:00") })
      .returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: staffUser.id,
      notifiedAssigneeId: staffUser.id, notifiedDetail: { date: addLocalDays(today, 3), position: "Server", time: "4PM–11PM", eventTitle: "Fall gala" } });
  });
  await page.goto("/#/staff");
  await page.getByPlaceholder("Search name or email…").fill(staffUser.name);
  const row = page.getByRole("row", { name: staffUser.name });
  await expect(row.locator(".staff-position-chips")).toHaveText("Server");
});

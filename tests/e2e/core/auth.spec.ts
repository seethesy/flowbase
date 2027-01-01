import { choose } from "../dropdown";
import { databaseTest as test, expect } from "../auth-fixture";
import { apiErrorSchema } from "../../../shared/api";
import { staffAccessSchema, userSchema } from "../../../shared/users";
import { mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";

// The invited person's row in the table on Company Settings › Staff.
const staffRow = (page: Page) => page.getByRole("row").filter({ hasText: "staff@gmail.com" });

test("an invited Google account reaches its current route and can sign out", async ({
  page,
}) => {
  await mockBrowserAuth(page);
  await page.goto("/#/profile");
  await expect(page.getByRole("heading", { name: "Test Admin" })).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("button", { name: "Sign Out", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Sign in to Flowbase" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\?tab=profile$/);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Sign in to Flowbase" }),
  ).toBeVisible();
});
test("an uninvited account sees a clear refusal without mounting the workspace", async ({
  page,
}) => {
  await mockBrowserAuth(page, { allowed: false });
  await page.goto("/#/proposals?view=table");
  await expect(page.getByRole("alert")).toContainText(
    "isn't invited or is inactive",
  );
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Proposals", exact: true }),
  ).toHaveCount(0);
});
test("OAuth callback errors clear the callback and show an invitation message", async ({
  page,
}) => {
  await mockBrowserAuth(page, { signedIn: false });
  await page.goto("/?error=access_denied&error_description=not_invited");
  await expect(page.getByRole("alert")).toContainText("isn't invited");
  await expect(page).not.toHaveURL(/error_description/);
});
test("a 401 returns to Google sign-in and retains the route and its filters", async ({
  page,
}) => {
  await mockBrowserAuth(page);
  await page.route("**/api/admin/users", (route) =>
    route.fulfill({
      status: 401,
      json: apiErrorSchema.parse({
        error: {
          code: "UNAUTHENTICATED",
          message: "Expired session.",
          requestId: "36000000-0000-4000-8000-000000000099",
        },
      }),
    }),
  );
  await page.goto("/#/company-settings/staff");
  await expect(
    page.getByRole("heading", { name: "Sign in to Flowbase" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => sessionStorage.getItem("flowbase.return-route")),
  ).toBe("#/company-settings/staff");
});
test("a PKCE callback returns an invited user to the saved route", async ({
  page,
}) => {
  await mockBrowserAuth(page, { signedIn: false });
  await page.addInitScript(() => {
    sessionStorage.setItem("flowbase.return-route", "#/profile");
    localStorage.setItem(
      "sb-test-auth-token-code-verifier",
      JSON.stringify("test-code-verifier"),
    );
  });
  await page.goto("/?code=mock-oauth-code");
  await expect(page.getByRole("heading", { name: "Test Admin" })).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\?tab=profile$/);
});

test("Admin can invite staff, resend/revoke pending invites, and deactivate/reactivate active users", async ({
  page,
}) => {
  await mockBrowserAuth(page);
  // Invitation delivery depends on Supabase mail; retain this transport scenario.
  let staff = {
    ...signedInUser,
    id: "36000000-0000-4000-8000-000000000004",
    name: "staff@gmail.com",
    email: "staff@gmail.com",
    status: "pending",
    role: "staff",
    hasAccount: true,
  };
  let added = false;
  let invited: unknown;
  await page.route("**/api/admin/users**", async (route) => {
    const method = route.request().method();
    const path = new URL(route.request().url()).pathname;
    if (method === "GET")
      return route.fulfill({
        json: staffAccessSchema.array().parse(added ? [staff] : []),
      });
    if (path === "/api/admin/users") {
      invited = route.request().postDataJSON();
      staff = { ...staff, ...route.request().postDataJSON() };
      added = true;
    } else {
      const action = path.split("/").at(-1);
      if (action === "revoke") staff.status = "revoked";
      if (action === "deactivate") staff.status = "deactivated";
      if (action === "reactivate") staff.status = "active";
    }
    return route.fulfill({
      json: userSchema.parse(staff),
      status: path === "/api/admin/users" ? 201 : 200,
    });
  });
  await page.goto("/#/company-settings/staff");
  await page.getByRole("button", { name: "Invite User", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Invite User" });
  await form.getByLabel(/^Email/).fill(staff.email);
  await choose(form.getByRole("combobox", { name: "Role" }), "part_time_staff");
  await form.getByLabel(/^Mobile Number/).fill("2025550102");
  await form.getByRole("button", { name: "Send Invite", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(staffRow(page)).toBeVisible();
  expect(invited).toMatchObject({
    email: "staff@gmail.com",
    role: "part_time_staff",
    mobile: "2025550102",
  });
  await page.getByRole("button", { name: "Resend Invite" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Invitation email sent\.$/ })).toBeVisible();
  await page.getByRole("button", { name: "Revoke Invite" }).click();
  await expect(staffRow(page)).toContainText(/\(202\) 555-0102.*Revoked/);
  staff = { ...staff, name: "Staff Person", status: "active" };
  await page.reload();
  await page.getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(staffRow(page)).toContainText(/\(202\) 555-0102.*Deactivated/);
  await page.getByRole("button", { name: "Reactivate", exact: true }).click();
  await expect(page.getByText("Staff Person", { exact: true })).toBeVisible();
  await expect(staffRow(page)).toContainText(/\(202\) 555-0102.*Active/);
});

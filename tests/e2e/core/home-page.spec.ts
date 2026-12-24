import { databaseTest as test, expect, mockBrowserAuth, signInHere, signedInUser } from "../auth-fixture";
import { browserDb } from "../database";
import { expectNoCrowding } from "../no-crowding";
import { settings } from "../../../worker/db/schema";

// The public home page at the root address, for someone who isn't signed in.
// It is outside the live editor, so there is no editor-open check.

// The CRM Name of the business, which Google's sign-in screen shows too. A new
// database has another one.
test.beforeEach(() => browserDb((db) => db.insert(settings).values({ key: "company", value: { name: "Example Catering", crmName: "Ace CRM" } })));

test("the home page reads and links with JavaScript off", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page).toHaveTitle("Ace CRM");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ace CRM");
  await expect(page.getByText("private workspace our catering and events team uses")).toBeVisible();
  await expect(page.locator("#splash")).toBeHidden();
  for (const [link, title] of [["Privacy Policy", "Ace CRM privacy policy"], ["Terms of Service", "Ace CRM terms of service"]]) {
    await page.goto("/");
    await page.getByRole("link", { name: link }).click();
    await expect(page).toHaveTitle(title);
  }
  await context.close();
});

test("Sign In opens the sign-in page, which links back", async ({ page }) => {
  await mockBrowserAuth(page, { signedIn: false });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Ace CRM", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/flowbase/i);
  await page.getByRole("link", { name: "Sign In", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Ace CRM" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(page.locator("#home")).toBeHidden();
  await expect(page.locator("#root")).not.toContainText(/flowbase/i);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in to Ace CRM" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the Home Page" }).click();
  await expect(page.locator("#home")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in to Ace CRM" })).toHaveCount(0);
});

test("a signed-in person goes straight into the app", async ({ page }) => {
  await mockBrowserAuth(page);
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.locator("#home")).toBeHidden();
  // The sign-in page's address opens the first page too.
  await page.goto("/#/sign-in");
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("a link into the app asks a signed-out person to sign in, then opens its page", async ({ page }) => {
  await mockBrowserAuth(page, { signedIn: false });
  await page.goto("/#/profile");
  await expect(page.getByRole("heading", { name: "Sign in to Ace CRM" })).toBeVisible();
  await expect(page.locator("#home")).toBeHidden();
  await signInHere(page, signedInUser.id);
  await expect(page.getByRole("heading", { name: signedInUser.name })).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\?tab=profile$/);
});

for (const theme of ["light", "dark"])
  test(`the home page fits a phone in ${theme}, with every link in reach`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((value) => localStorage.setItem("flowbase.appearance.choice", value), theme);
    await mockBrowserAuth(page, { signedIn: false });
    await page.goto("/");
    const home = page.locator("#home");
    await expect(home).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await expectNoCrowding(home);
    for (const name of ["Sign In", "Privacy Policy", "Terms of Service"])
      await home.getByRole("link", { name, exact: true }).click({ trial: true });
  });

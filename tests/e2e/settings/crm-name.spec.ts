import { databaseTest, test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { browserDb } from "../database";
import { settings } from "../../../worker/db/schema";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Company settings › Company › CRM Name: what the CRM calls itself, on every
// screen and signed out, while the static pages keep their own name.

const field = (page: Page) => page.getByRole("textbox", { name: "CRM Name" });
const save = (page: Page) => page.getByRole("button", { name: "Save Company Profile" });
const named = (crmName: string) => browserDb((db) => db.insert(settings).values({ key: "company", value: { name: "Example Catering", crmName } }));

test("a new CRM Name shows in the sidebar, the tab and the footer, and the company keeps its own name", async ({ page, isMobile }) => {
  test.skip(isMobile, "The sidebar is closed on a phone.");
  await page.goto("/#/company-settings/company");
  await expect(field(page)).toHaveValue("Flowbase");
  await page.getByRole("textbox", { name: "Company Name" }).fill("Example Catering");
  await field(page).fill("Harbor CRM");
  await save(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  await page.reload();
  await expect(page.locator(".sidebar .logo-text")).toHaveText("Harbor CRM.");
  await expect(page).toHaveTitle("Harbor CRM");
  await expect(page.locator(".app-footer")).toContainText("Harbor CRM workspace.");
  await expect(field(page)).toHaveValue("Harbor CRM");
  await expect(page.getByRole("textbox", { name: "Company Name" })).toHaveValue("Example Catering");
  // Who changed it, in Company settings › History.
  await page.goto("/#/company-settings/history");
  const change = page.getByRole("row").filter({ hasText: "Company Profile" }).filter({ hasText: "CRM Name" });
  await expect(change).toContainText("Test Admin");
  await expect(change).toContainText(/CRM Name: Flowbase → Harbor CRM/);
});

databaseTest("everyone sees the name, and it fits the sidebar at its longest", async ({ page, isMobile }) => {
  databaseTest.skip(isMobile, "The sidebar is closed on a phone.");
  const longest = "Harborview Events & Catering Coordinator";
  await named(longest);
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "salesperson")!.id });
  await page.goto("/#/tasks");
  await expect(page).toHaveTitle(longest);
  const brand = page.locator(".sidebar .logo-text");
  await expect(brand).toHaveAttribute("title", longest);
  const [name, sidebar] = [await brand.boundingBox(), await page.locator(".sidebar").boundingBox()];
  expect(name!.x + name!.width).toBeLessThanOrEqual(sidebar!.x + sidebar!.width);
  expect(name!.height).toBeLessThan(50);
});

databaseTest("the sign-in page names the CRM, signed out", async ({ page }) => {
  await named("Harbor CRM");
  await mockBrowserAuth(page, { signedIn: false });
  await page.goto("/#/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in to Harbor CRM" })).toBeVisible();
  await expect(page).toHaveTitle("Harbor CRM");
});

databaseTest("the public home page and the static pages still say Ace CRM", async ({ page }) => {
  await named("Harbor CRM");
  await mockBrowserAuth(page, { signedIn: false });
  // Come back to, the home page has its own name again.
  await page.goto("/#/sign-in");
  await page.getByRole("link", { name: "Back to the Home Page" }).click();
  for (const visit of ["from the sign-in page", "opened again"]) {
    await expect(page.getByRole("heading", { level: 1 }), visit).toHaveText("Ace CRM");
    await expect(page, visit).toHaveTitle("Ace CRM");
    await expect(page.locator("#home"), visit).not.toContainText("Harbor CRM");
    await page.reload();
  }
  for (const [path, title] of [["/", "Ace CRM"], ["/privacy.html", "Ace CRM privacy policy"], ["/terms.html", "Ace CRM terms of service"]]) {
    const html = await (await page.request.get(path)).text();
    expect(html, path).toContain(`<title>${title}</title>`);
    expect(html, path).not.toContain("Harbor CRM");
  }
});

test("an empty or too long name is refused on the field, and nothing is saved", async ({ page }) => {
  await page.goto("/#/company-settings/company");
  await expect(field(page)).toHaveValue("Flowbase");
  for (const [value, message] of [["", "Enter the CRM name."], ["x".repeat(41), "Use 40 characters or fewer for the CRM name."]]) {
    await field(page).fill(value);
    await save(page).click();
    await expect(page.locator(".add-field", { has: field(page) }).locator(".add-field__error")).toHaveText(message);
    await expect(field(page)).toHaveAccessibleDescription(message);
  }
  expect(await browserDb((db) => db.select().from(settings)).then((rows) => rows.filter((row) => row.key === "company"))).toEqual([]);
});

test("the CRM Name field fits at 1280 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company");
  await expect(field(page)).toHaveValue("Flowbase");
  await startEditing(page);
  const input = page.getByLabel("CRM Name", { exact: true });
  await expect(input).toBeVisible();
  await expectNoCrowding(input.locator("xpath=ancestor::*[contains(@class,'add-field')][1]"));
  // Beside the company's name, inside the card.
  const [name, crm, card] = await Promise.all([
    page.getByRole("textbox", { name: "Company Name" }).boundingBox(), input.boundingBox(), page.locator("[data-field-card='company']").boundingBox(),
  ]);
  expect(crm!.x).toBeGreaterThanOrEqual(name!.x + name!.width + 4);
  expect(crm!.x + crm!.width).toBeLessThanOrEqual(card!.x + card!.width);
});

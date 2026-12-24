import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Vendor and distributor directory: create a vendor, then find it from
// the header search.
test("creates a vendor and finds it in the global search", async ({ page }) => {
  await page.goto("/#/vendors");
  await page.getByRole("button", { name: "New Vendor", exact: true }).click();
  const dialog = page.getByRole("dialog");
  // The form has no password field.
  await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
  await expect(dialog.getByLabel(/password/i)).toHaveCount(0);
  await dialog.getByLabel("Name", { exact: true }).fill("Imperio");
  // A select's accessible name includes its selected option ("Type Food
  // distributor"), so match the start.
  await choose(dialog
    .getByRole("combobox", { name: /^Type\b/ }), { label: "Beverage Distributor" });
  await dialog
    .getByLabel("Vendor Portal URL", { exact: true })
    .fill("https://portal.imperio.example");
  await dialog.getByLabel("Account Number", { exact: true }).fill("IMP-4410");
  await dialog
    .getByLabel("Order Cutoff", { exact: true })
    .fill("Tuesday 2 pm for Thursday delivery");
  await dialog.getByLabel("Thu", { exact: true }).check();
  await dialog.getByRole("button", { name: "Add Contact" }).click();
  await dialog.getByLabel("Contact Name *", { exact: true }).fill("Dana Reyes");
  await dialog.getByLabel("Email", { exact: true }).fill("dana@imperio.example");
  await dialog.getByRole("button", { name: "Create Vendor" }).click();
  await expect(
    page.getByRole("heading", { name: "Imperio", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("IMP-4410")).toBeVisible();
  await expect(page.getByText("Dana Reyes")).toBeVisible();
  await expect(page.getByText("No items yet.")).toBeVisible();

  await page.goto("/#/");
  await page.getByRole("button", { name: "Search Anything" }).click();
  await page
    .getByPlaceholder("Search pages, clients, leads, events, venues, items, vendors, recipes…")
    .fill("imperoi");
  const result = page.getByRole("button", { name: /Imperio/ });
  await expect(result).toContainText("Vendor · Beverage distributor");
  await result.click();
  await expect(
    page.getByRole("heading", { name: "Imperio", level: 1 }),
  ).toBeVisible();
});

// New vendor is an add form: Name in the Required box, no line under the
// title, the portal note behind the vendor portal field's ⓘ, no hint text
// under any field, and a missing name shown under the field.
test("New vendor asks for a name under the field and keeps the portal note behind ⓘ", async ({ page }) => {
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/vendors")) posted.push(request.url());
  });
  await page.goto("/#/vendors");
  await page.getByRole("button", { name: "New Vendor", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New Vendor" });
  await expect(dialog.locator(".drawer-head p")).toHaveCount(0);
  await expect(dialog.getByText("Saved to Flowbase.", { exact: false })).toHaveCount(0);
  const required = dialog.getByRole("region", { name: "Required" });
  await expect(required.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
  await expect(required.locator(".add-form__tag")).toHaveText(["Required"]);
  expect(await required.textContent()).not.toContain("*");
  await expect(dialog.getByRole("button", { name: "About Vendor portal URL" }))
    .toHaveAccessibleDescription("Portal passwords are never stored here.");
  await expect(dialog.getByText("Portal passwords are never stored here.")).toBeHidden();
  await expect(dialog.locator("small")).toHaveCount(0);
  // Contacts come last, under Optional.
  const optional = dialog.getByRole("region", { name: "Optional" });
  await expect(optional.locator("h3.form-subheading").last()).toHaveText("Contacts");
  await dialog.getByRole("button", { name: "Create Vendor" }).click();
  await expect(required.getByText("Enter the vendor's name.")).toBeVisible();
  await expect(required.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await expect(dialog.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  expect(posted).toEqual([]);
});

// The form at 1280×800: the Required box, its labels and the footer don't
// crowd (a modal drawer, so the editor can't be open behind it); the page's
// New vendor button doesn't crowd with the editor open.
test("New vendor doesn't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/vendors");
  await page.getByRole("button", { name: "New Vendor", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New Vendor" });
  await dialog.getByRole("button", { name: "Create Vendor" }).click();
  await expectNoCrowding(dialog.getByRole("region", { name: "Required" }));
  for (const label of await dialog.locator(".add-field__label, .form-field--tipped").all()) await expectNoCrowding(label);
  await expectNoCrowding(dialog.locator(".form-actions"));
  await expect(dialog.getByRole("button", { name: "Create Vendor" })).toBeInViewport();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "New Vendor", exact: true }).locator(".."));
});

import { test, expect } from "../auth-fixture";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// On the real Worker and database: Developer › Connections › Usage
// (/settings/usage opens it too) shows Supabase Storage against the Supabase
// Pro plan's 100 GB, and no R2 row.
test.use({ signInAs: "software_engineer" });

test("the usage page shows Supabase Storage and the Pro plan limits", async ({ page }) => {
  await page.goto("/#/settings/usage");
  await expect(page).toHaveURL(/#\/developer\/connections\?tab=usage$/);
  const rows = page.getByRole("listitem");
  const storage = rows.filter({ hasText: "Supabase Storage:" });
  await expect(storage).toHaveCount(1);
  await expect(storage).toContainText("/ 102400.0 MB");
  await expect(rows.filter({ hasText: "Supabase Database:" })).toContainText("/ 8192.0 MB");
  await expect(page.getByText(/R2 storage/)).toHaveCount(0);
  // Storage limits are entered in GB.
  await expect(page.getByLabel(/^Supabase Storage/)).toHaveValue("100");
  await expect(page.getByLabel(/^Supabase Database/)).toHaveValue("8");
});

// A 100 GB limit saves as 107374182400 bytes, with a real Save
// limits button; the form fits at 1280×800 with the editor open.
test("a 100 GB limit saves as 107374182400 bytes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/developer/connections?tab=usage");
  const database = page.getByLabel(/^Supabase Database/);
  await database.fill("100");
  const saved = page.waitForRequest((r) => r.url().endsWith("/api/settings/defaults") && r.method() === "PUT");
  await page.getByRole("button", { name: "Save Limits", exact: true }).click();
  const limits = (await saved).postDataJSON().freeTierLimits;
  expect(limits.supabaseBytes).toBe(107374182400);
  expect(limits.storageBytes).toBe(107374182400);
  await expect(page.getByRole("status").filter({ hasText: "Limits saved." })).toBeVisible();
  await page.reload();
  await expect(database).toHaveValue("100");
  await expect(page.getByRole("listitem").filter({ hasText: "Supabase Database:" })).toContainText("/ 102400.0 MB");

  await startEditing(page);
  const form = page.locator("form.usage-limits");
  await form.scrollIntoViewIfNeeded();
  await expect(form.getByRole("button", { name: "Save Limits", exact: true })).toBeVisible();
  for (const field of await form.locator(".usage-limit").all()) await expectNoCrowding(field);
});

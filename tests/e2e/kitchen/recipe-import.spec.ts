import { databaseTest, mockBrowserAuth, test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";

// An Admin sees Import recipes on Kitchen › Recipes and it opens the
// Recipes importer, which Company settings › Imports lists too; the kitchen lead sees
// neither.
test("an Admin opens the Recipes importer from Kitchen › Recipes", async ({ page }) => {
  await page.goto("/#/recipes");
  await page.getByRole("link", { name: "Import recipes" }).click();
  await expect(page).toHaveURL(/#\/settings\/imports\/recipes$/);
  await expect(page.getByRole("heading", { name: "Import Recipes" })).toBeVisible();
  await page.getByRole("link", { name: "All imports" }).click();
  await expect(page.getByRole("list", { name: "Importers" }).getByRole("link", { name: "Recipes", exact: true })).toBeVisible();
});

databaseTest("the kitchen lead sees no Import recipes and can't open the importer", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "kitchen_lead")!.id });
  await page.goto("/#/recipes");
  await expect(page.getByRole("link", { name: "Client recipe book" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Import recipes" })).toHaveCount(0);
  await page.goto("/#/settings/imports/recipes");
  await expect(page.getByText("Only an Admin can import spreadsheets.")).toBeVisible();
});

import { test, expect } from "../auth-fixture";
import { openAs } from "../notes-card";

// Whoever runs imports sees Import Recipes on Kitchen › Recipes and it opens the
// Recipes importer, which Developer › Imports lists too; nobody else sees either.
test.describe("for a Software Engineer", () => {
  test.use({ signInAs: "software_engineer" });

  test("Import Recipes opens the Recipes importer from Kitchen › Recipes", async ({ page }) => {
    await page.goto("/#/recipes");
    await page.getByRole("link", { name: "Import Recipes" }).click();
    await expect(page).toHaveURL(/#\/settings\/imports\/recipes$/);
    await expect(page.getByRole("heading", { name: "Import Recipes" })).toBeVisible();
    await page.getByRole("link", { name: "All Imports" }).click();
    await expect(page.getByRole("list", { name: "Importers" }).getByRole("link", { name: "Recipes", exact: true })).toBeVisible();
  });
});

test("an Admin and the kitchen lead see no Import Recipes and can't open the importer", async ({ browser }) => {
  for (const role of ["admin", "kitchen_lead"] as const) {
    const page = await openAs(browser, role);
    await page.goto("/#/recipes");
    await expect(page.getByRole("link", { name: "Client recipe book" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Import Recipes" }), role).toHaveCount(0);
    await page.goto("/#/settings/imports/recipes");
    await expect(page.getByTestId("no-access"), role).toContainText("You don't have access to Imports.");
    await page.context().close();
  }
});

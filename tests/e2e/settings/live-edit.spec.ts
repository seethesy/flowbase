import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { editPage, startEditing as openEditor, saveAndExit, saveChanges } from "../live-edit";

// Admin live text editing, against the real Worker and database.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const editor = (page: Page) => page.getByRole("dialog", { name: "Edit Text" });
const startEditing = async (page: Page) => {
  await openEditor(page);
  await expect(saveChanges(page)).toBeDisabled();
};
// No sidebar while editing; sidebar names are renamed in Company settings ›
// Navigation (settings/navigation-settings.spec.ts).

test("saves page wording for everyone", async ({ page, browser }) => {
  await page.goto("/#/sales/network?view=venues");
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await startEditing(page);
  await page.getByText("Nothing here yet").dblclick();
  await editor(page).getByRole("textbox", { name: "Text" }).fill("<b>No venues yet</b>");
  await saveAndExit(page);

  // Another user sees the new wording, as plain text, and no pencil.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/sales/network?view=venues");
  await expect(other.getByText("<b>No venues yet</b>")).toBeVisible();
  await expect(editPage(other)).toHaveCount(0);
  await context.close();
});

test("Cancel discards every pending edit", async ({ page }) => {
  await page.goto("/#/sales/network?view=venues");
  await startEditing(page);
  await page.getByText("Nothing here yet").dblclick();
  await editor(page).getByRole("textbox", { name: "Text" }).fill("Nothing yet");
  await editor(page).getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editPage(page)).toBeVisible();
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Nothing here yet")).toBeVisible();
});

// Live values show as chips; removing one is allowed, Insert value
// puts it back, and a value the text can't show is refused.
test("live values are chips that can be removed and put back", async ({ page }) => {
  await page.goto("/#/sales/network?view=venues");
  await startEditing(page);
  // The left edge: the list label ("venues") is its own string at the end.
  await page.getByText(/^0–0 of 0/).dblclick({ position: { x: 2, y: 4 } });
  const box = editor(page).getByRole("textbox", { name: "Text" });
  await expect(box).toHaveAttribute("data-text", "{first}–{last} of {total} {label}");
  await expect(box.locator("[data-placeholder]")).toHaveCount(4);
  await expect(box.locator("[data-placeholder='first']")).toHaveText(/first/);
  // Remove two values; the screen shows the text without them.
  await box.getByRole("button", { name: "Remove first" }).click();
  await box.getByRole("button", { name: "Remove last" }).click();
  await expect(box).toHaveAttribute("data-text", "– of {total} {label}");
  await expect(editor(page).getByRole("alert")).toHaveCount(0);
  await editor(page).getByRole("button", { name: "Done" }).click();
  await saveAndExit(page);
  await page.reload();
  await expect(page.getByText(/^– of 0/)).toBeVisible();

  // Insert value puts one back.
  await startEditing(page);
  await page.getByText(/^– of 0/).dblclick({ position: { x: 2, y: 4 } });
  await editor(page).getByRole("button", { name: /Insert value/ }).click();
  await editor(page).getByRole("menuitem", { name: "first" }).click();
  await expect(box).toHaveAttribute("data-text", /\{first\}/);
  await expect(box.locator("[data-placeholder='first']")).toHaveCount(1);
  await expect(saveChanges(page)).toBeEnabled();

  // A value typed by hand that the text can't show is refused.
  await box.fill("{foo} of {total} {label}");
  await expect(editor(page).getByRole("alert")).toHaveText("{foo} isn't a value this text can show");
  await expect(saveChanges(page)).toBeDisabled();
  await box.fill("{first}–{last} of {total} {label} shown");
  await expect(saveChanges(page)).toBeEnabled();
});

test("resets a saved string to its default", async ({ page }) => {
  await page.goto("/#/sales/network?view=venues");
  await startEditing(page);
  await page.getByText("Nothing here yet").dblclick();
  await editor(page).getByRole("textbox", { name: "Text" }).fill("Nothing to list");
  await editor(page).getByRole("button", { name: "Done" }).click();
  await saveAndExit(page);
  await expect(page.getByText("Nothing to list")).toBeVisible();
  await startEditing(page);
  await page.getByText("Nothing to list").dblclick();
  await editor(page).getByRole("button", { name: "Use Original" }).click();
  await editor(page).getByRole("button", { name: "Done" }).click();
  await saveAndExit(page);
  await page.reload();
  await expect(page.getByText("Nothing here yet")).toBeVisible();
});

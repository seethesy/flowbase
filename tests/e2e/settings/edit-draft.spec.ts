import { test, expect, type Page } from "../auth-fixture";
import { builtin, editBlock, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { cancelEditing, editorBar, saveAndExit, startEditing } from "../live-edit";

// On the real Worker and database: unsaved live-edit changes survive
// a reload on this device. The next Edit page offers them; Pick up shows them
// as unsaved, Throw them away and Save leave no notice behind.

const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
// No sidebar while editing; the changes are the page's own words.
const words = (page: Page, text: string) => page.locator(".page-zoom").getByText(text, { exact: true });
const editText = (page: Page) => page.getByRole("dialog", { name: "Edit Text" });
const notice = (page: Page) => page.getByRole("region", { name: "Unsaved changes" });

async function seed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PATH);
  expect((await putLayout(page, KEY, rowsDoc([row([5000, 5000], 3000)], [builtin("filters", 0, 0), builtin("gallery", 1, 0)]))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
}
async function rename(page: Page, from: string, to: string) {
  await words(page, from).first().dblclick();
  await editText(page).getByRole("textbox", { name: "Text" }).fill(to);
  await editText(page).getByRole("button", { name: "Done" }).click();
  await expect(words(page, to).first()).toBeVisible();
}
// Three changes: a page layout (Filters moves right) and two wordings.
async function threeChanges(page: Page) {
  await startEditing(page);
  await namedBlock(page, KEY, "Photo Filters").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /row 1, column 2/);
  await rename(page, "Upload Photos", "Add photos");
  // The header hides its subheading by default; rename the page title.
  await rename(page, "Inventory Photos", "Stockroom");
  await expect(editorBar(page).getByText("3 unsaved changes")).toBeVisible();
  // Kept a second after the last change: wait until the kept draft has it,
  // not only the earlier changes.
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) =>
    key.startsWith("flowbase.live-edit-draft.") && (localStorage.getItem(key) ?? "").includes("Stockroom")))).toBe(true);
}

test("3 changes survive a reload: the notice offers them and Pick up shows all 3 as unsaved", async ({ page }) => {
  await seed(page);
  await threeChanges(page);
  await page.reload();
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
  // Nothing was saved.
  await expect(words(page, "Upload Photos")).toBeVisible();
  await startEditing(page);
  await expect(notice(page)).toContainText("You have 3 unsaved changes from");
  await notice(page).getByRole("button", { name: "Pick Up Where I Left Off" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(editorBar(page).getByText("3 unsaved changes")).toBeVisible();
  await expect(editBlock(page, KEY, "filters")).toHaveAttribute("aria-label", /row 1, column 2/);
  await expect(words(page, "Add photos")).toBeVisible();
  await expect(words(page, "Stockroom").first()).toBeVisible();
  await cancelEditing(page);
});

test("Throw them away clears the draft: the next Edit page shows no notice", async ({ page }) => {
  await seed(page);
  await threeChanges(page);
  await page.reload();
  await startEditing(page);
  await notice(page).getByRole("button", { name: "Throw Them Away" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(editorBar(page).getByText(/unsaved change/)).toHaveCount(0);
  await cancelEditing(page);
  await page.reload();
  await startEditing(page);
  await expect(editorBar(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await cancelEditing(page);
});

test("after Save, reloading and editing shows no notice", async ({ page }) => {
  await seed(page);
  await threeChanges(page);
  await saveAndExit(page);
  await page.reload();
  await expect(words(page, "Add photos")).toBeVisible();
  await startEditing(page);
  await expect(editorBar(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await cancelEditing(page);
});

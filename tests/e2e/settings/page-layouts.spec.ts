import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { startEditing, saveAndExit, saveChanges, tableSettings, blockTab, addTile, resetPage, styleSection } from "../live-edit";

// Page layouts, against the real Worker and database: an Admin
// hides a column, adds a text block and colors it, saves for everyone, and
// resets the page.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;

test("saves columns and a text block for everyone, then resets the page", async ({ page, browser }) => {
  await page.goto("/#/sales/network?view=venues");
  await expect(page.getByRole("columnheader", { name: /Address/ })).toBeVisible();
  await startEditing(page);
  const toolbar = page.getByRole("toolbar", { name: "Page Layout" });
  await expect(toolbar).toBeVisible();

  // Columns: Venue is required; Address can go.
  const picker = await tableSettings(page);
  await expect(picker.getByRole("checkbox", { name: "Show Venue" })).toBeDisabled();
  await picker.getByRole("checkbox", { name: "Show Address" }).click();
  await expect(page.getByRole("columnheader", { name: /Address/ })).toHaveCount(0);

  // A heading block, colored; a low-contrast pair blocks Save.
  await addTile(page, "Heading");
  // A canvas text opens for typing on a double click.
  await page.getByRole("textbox", { name: "Heading Text" }).dblclick();
  await page.getByRole("textbox", { name: "Heading Text" }).fill("Partner venues");
  const style = await blockTab(page, "Card", "Style");
  await styleSection(style, "Text");
  await style.getByRole("button", { name: "Pick Text Color", exact: true }).click();
  await style.getByRole("textbox", { name: "Text Color Hex" }).fill("#e8e7e7");
  await expect(style.getByRole("alert")).toContainText("hard to read");
  await expect(saveChanges(page)).toBeDisabled();
  await style.getByRole("button", { name: "Text Color: Brand Green" }).click();
  await expect(style.getByRole("alert")).toHaveCount(0);
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Partner venues" })).toBeVisible();

  // Everyone sees the saved layout; no layout chrome without layout.edit.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/sales/network?view=venues");
  await expect(other.getByRole("heading", { name: "Partner venues" })).toBeVisible();
  await expect(other.getByRole("columnheader", { name: /Address/ })).toHaveCount(0);
  await expect(other.getByRole("toolbar", { name: "Page Layout" })).toHaveCount(0);
  await context.close();

  // Reset this page to the original: back to the code default, colors included.
  await startEditing(page);
  await resetPage(page);
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Partner venues" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: /Address/ })).toBeVisible();
});

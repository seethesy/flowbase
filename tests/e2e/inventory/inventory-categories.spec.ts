import { test, expect } from "../auth-fixture";
import { editRecord } from "../record-page";

test("Admin creates a category and type inside the New Item form and saves both", async ({ page }) => {
  await page.goto("/#/inventory");
  await page.getByRole("button", { name: "New Item", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Item", { exact: true }).fill("Synthetic rental item");
  const category = dialog.getByRole("combobox", { name: "Category", exact: true });
  await category.click();
  await dialog.getByRole("textbox", { name: "Add Option" }).fill("Synthetic equipment");
  await dialog.getByRole("button", { name: "New Category" }).click();
  await expect(category).toContainText("Synthetic equipment");
  const type = dialog.getByRole("combobox", { name: "Type", exact: true });
  await type.click();
  await dialog.getByRole("textbox", { name: "Add Option" }).fill("Synthetic type");
  await dialog.getByRole("button", { name: "New Type" }).click();
  await expect(type).toContainText("Synthetic type");
  await dialog.getByRole("button", { name: "Create Item" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  // The item page edits in place, from its header's Edit.
  await editRecord(page, "inventory.detail");
  await expect(page.getByRole("combobox", { name: "Category", exact: true })).toContainText("Synthetic equipment");
  await expect(page.getByRole("combobox", { name: "Type", exact: true })).toContainText("Synthetic type");
});

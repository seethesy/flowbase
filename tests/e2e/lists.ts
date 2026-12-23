import type { Page } from "@playwright/test";

// Company settings › Lists' picker: the field naming the chosen list, and the
// panel it opens.
export const listField = (page: Page) => page.getByRole("button", { name: /^List / });
export const listPanel = (page: Page) => page.getByRole("dialog", { name: "Search lists" });
// Opens the picker and chooses a list by its name.
export async function chooseList(page: Page, name: string) {
  await listField(page).click();
  await listPanel(page).getByRole("option", { name: new RegExp(`^${name}(,|$)`) }).click();
}

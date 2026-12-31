import { expect, type Page } from "@playwright/test";

// At phone width a list's filters, Saved Views, Columns and Export CSV are in the
// sheet its Filters button opens. The button is named "Filters", then how many
// are in use.
export const filtersButton = (page: Page) => page.getByRole("button", { name: /^Filters( \d+)?$/ });
export const filterSheet = (page: Page) => page.getByRole("dialog", { name: "Filters", exact: true });
export const filterChips = (page: Page) => page.getByRole("list", { name: "Filters in Use" }).getByRole("listitem");

// Opens the sheet and returns it.
export async function openFilters(page: Page) {
  await filtersButton(page).click();
  await expect(filterSheet(page)).toBeVisible();
  return filterSheet(page);
}
export async function showResults(page: Page) {
  await filterSheet(page).getByRole("button", { name: "Show Results" }).click();
  await expect(filterSheet(page)).toHaveCount(0);
}

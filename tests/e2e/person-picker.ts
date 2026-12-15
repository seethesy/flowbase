import { expect, type Locator } from "@playwright/test";

// The staffing sheet's (and the event card's) person picker. Opens
// the picker from its Person box, types into its search and presses Enter:
// the first match is picked, or the text is kept as typed when it names nobody.
export async function pickPerson(box: Locator, text: string) {
  const page = box.page();
  await box.click();
  const search = page.locator(".person-picker-popover").getByRole("combobox", { name: "Search people" });
  await expect(search).toBeFocused();
  await search.fill(text);
  await search.press("Enter");
  await expect(page.locator(".person-picker-popover")).toHaveCount(0);
}

import type { Locator, Page } from "@playwright/test";

// Company settings › Setup › Lists' picker: the field naming the chosen list, and the
// panel it opens.
export const listField = (page: Page) => page.getByRole("button", { name: /^List / });
export const listPanel = (page: Page) => page.getByRole("dialog", { name: "Search Lists" });
// Opens the picker and chooses a list by its name.
export async function chooseList(page: Page, name: string) {
  await listField(page).click();
  await listPanel(page).getByRole("option", { name: new RegExp(`^${name}(,|$)`) }).click();
}

// The handle that puts a value, a skill category or a skill in order.
export const dragHandle = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name: `Reorder ${name}. Drag, or press the arrow keys.`, exact: true });
// Drags a row's handle over the top edge of another row and stops there, still held.
export async function dragAbove(page: Page, root: Page | Locator, name: string, above: string) {
  // Away from the window's edges, where a held row scrolls the page under the pointer.
  // A page just reloaded is held at its old place until the person scrolls or presses
  // (`holdScroll` in src/app/back-state.ts): the wheel ends that, or the rows move back
  // between the two measurements.
  await dragHandle(root, above).evaluate((handle) => {
    window.dispatchEvent(new WheelEvent("wheel"));
    handle.scrollIntoView({ block: "center" });
  });
  const from = (await dragHandle(root, name).boundingBox())!;
  const to = (await dragHandle(root, above).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 8 });
}

import { expect, type Locator } from "@playwright/test";

// The Salespeople picker (event page Edit, New event, New lead, the
// Operations lead section, the lead tables' Assign). `within` is any box that
// holds one picker. openSalespeople focuses its search and returns the open
// list; pickSalespeople types each name and presses Enter on the first match,
// then closes the list.
export async function openSalespeople(within: Locator) {
  const page = within.page();
  const search = within.getByRole("combobox", { name: /Salespeople|Assign selected to/ }).first();
  await search.click();
  const list = page.locator(".salespeople-popover").getByRole("listbox");
  await expect(list).toBeVisible();
  return list;
}

export async function pickSalespeople(within: Locator, names: string[]) {
  const page = within.page();
  const search = within.getByRole("combobox", { name: /Salespeople|Assign selected to/ }).first();
  for (const name of names) {
    await search.click();
    await search.fill(name);
    // A plain string matches part of the name, parentheses included ("(salesperson)").
    const option = page.locator(".salespeople-popover").getByRole("option", { name }).first();
    await expect(option).toBeVisible();
    await search.press("Enter");
    await expect(within.locator(".salespeople-bubble", { hasText: name })).toBeVisible();
  }
  await search.press("Escape");
  await expect(page.locator(".salespeople-popover")).toHaveCount(0);
}

// The names of the picker's bubbles, in order.
export const chosenSalespeople = (within: Locator) => within.locator(".salespeople-bubble .salespeople-bubble__name").allTextContents();

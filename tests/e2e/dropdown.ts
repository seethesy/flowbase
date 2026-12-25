import type { Locator } from "@playwright/test";

// Screens use the shared Dropdown, not a native select, so Playwright's
// selectOption doesn't apply. choose() opens the dropdown and clicks the option,
// matched by value (data-value) or by its label, like selectOption. An array sets
// exactly those options on a multiple dropdown. The list is in a portal on the page.
type Choice = string | { label: string } | string[];
export async function choose(trigger: Locator, choice: Choice) {
  const page = trigger.page();
  const control = trigger.and(page.getByRole("combobox")).first();
  if ((await control.getAttribute("aria-expanded")) !== "true") await control.click();
  const listbox = page.getByRole("listbox").last();
  await listbox.waitFor();
  const byValueOrLabel = (pick: string) =>
    listbox.locator(`[role="option"][data-value="${pick.replace(/"/g, '\\"')}"]`).or(listbox.getByRole("option", { name: pick, exact: true })).first();
  if (Array.isArray(choice)) {
    // A list that is still loading offers only part of its options: every
    // wanted one is there before any is counted.
    for (const pick of choice) await byValueOrLabel(pick).waitFor();
    // Like selectOption([...]) on a multiple select: exactly these end up picked.
    const options = listbox.getByRole("option");
    const count = await options.count();
    for (let index = 0; index < count; index += 1) {
      const option = options.nth(index);
      const value = await option.getAttribute("data-value");
      const text = (await option.textContent())?.trim();
      const wanted = choice.some((pick) => pick === value || pick === text);
      const picked = (await option.getAttribute("aria-selected")) === "true";
      if (wanted !== picked) await option.click();
    }
    await page.keyboard.press("Escape");
    return;
  }
  const option =
    typeof choice === "string"
      ? byValueOrLabel(choice)
      : listbox.getByRole("option", { name: choice.label, exact: true });
  await option.click();
}

// The option labels a dropdown offers (it opens and closes it). Use with
// expect.poll, as the options of a native select were checked with toHaveCount.
export async function optionTexts(trigger: Locator): Promise<string[]> {
  const page = trigger.page();
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
  const texts = await page.getByRole("listbox").last().getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  return texts.map((text) => text.trim());
}

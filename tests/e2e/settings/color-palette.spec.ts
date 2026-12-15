import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { addTile, blockTab, saveAndExit, saveChanges, startEditing, styleSection } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// The live-edit color palette (Flowbase colors, then the Admin's
// saved colors) and the app's red #a91e34, against the real Worker and database.

const openHeadingStyle = async (page: Page) => {
  await page.goto("/#/sales/network?view=venues");
  await startEditing(page);
  await addTile(page, "Heading");
  // A canvas text opens for typing on a double click.
  await page.getByRole("textbox", { name: "Heading text" }).dblclick();
  await page.getByRole("textbox", { name: "Heading text" }).fill("Palette check");
  return blockTab(page, "Card", "Style");
};

test("an Admin's saved color shows in every Style control after reload, and removes", async ({ page, browser }) => {
  const style = await openHeadingStyle(page);
  await style.getByRole("button", { name: "Pick background color", exact: true }).click();
  const flowbase = style.getByRole("group", { name: "Background color: Flowbase colors" });
  // Grouped, Brand first.
  await expect(flowbase.getByRole("button").first()).toHaveAttribute("aria-label", "Background color: Flowbase green #327459");
  await expect(flowbase.getByRole("button").nth(1)).toHaveAttribute("aria-label", "Background color: Dark green #20543f");
  await expect(flowbase.getByRole("button", { name: "Background color: Red #a91e34" })).toBeVisible();

  const yours = style.getByRole("group", { name: "Background color: Your colors" });
  await yours.getByRole("button", { name: "+ Add color (hex)" }).click();
  await yours.getByRole("textbox", { name: "Background color: new color hex" }).fill("#0f766e");
  await yours.getByRole("button", { name: "Add", exact: true }).click();
  await styleSection(style, "Text");
  await style.getByRole("button", { name: "Pick text color", exact: true }).click();
  await expect(style.getByRole("group", { name: "Text color: Your colors" }).getByRole("button", { name: "Text color: Your color #0f766e" })).toBeVisible();
  await saveAndExit(page);

  // Another Admin session sees it after reload.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other);
  await other.goto("/#/sales/network?view=venues");
  await startEditing(other);
  const otherStyle = await blockTab(other, "Card", "Style");
  await otherStyle.getByRole("button", { name: "Pick border color", exact: true }).click();
  const otherYours = otherStyle.getByRole("group", { name: "Border color: Your colors" });
  await expect(otherYours.getByRole("button", { name: "Border color: Your color #0f766e" })).toBeVisible();

  // Removing works.
  await otherYours.getByRole("button", { name: "Remove #0f766e from Your colors" }).click();
  await expect(otherYours.getByRole("button", { name: /#0f766e/ })).toHaveCount(0);
  await saveAndExit(other);
  await context.close();

  await page.reload();
  await startEditing(page);
  const reloaded = await blockTab(page, "Card", "Style");
  await styleSection(reloaded, "Text");
  await reloaded.getByRole("button", { name: "Pick text color", exact: true }).click();
  await expect(reloaded.getByRole("button", { name: /Your color #0f766e/ })).toHaveCount(0);
});

test("a low-contrast pair is still refused, its reason in the app's red", async ({ page }) => {
  const style = await openHeadingStyle(page);
  await styleSection(style, "Text");
  await style.getByRole("button", { name: "Pick text color", exact: true }).click();
  await style.getByRole("textbox", { name: "Text color hex" }).fill("#e8e7e7");
  const reason = style.getByRole("alert");
  await expect(reason).toContainText("hard to read");
  await expect(reason).toHaveCSS("color", "rgb(169, 30, 52)");
  await expect(saveChanges(page)).toBeDisabled();
  await style.getByRole("button", { name: "Text color: Flowbase green #327459" }).click();
  await expect(reason).toHaveCount(0);
});

// The Flowbase colors in named groups, each swatch named on hover and
// focus, and picked with the keyboard; at 1280×800 with the editor open
// (agents workflow §4.3), nothing in the picker is crowded.
test("the picker groups and names the Flowbase colors and works with the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const style = await openHeadingStyle(page);
  await style.getByRole("button", { name: "Pick background color", exact: true }).click();
  const flowbase = style.getByRole("group", { name: "Background color: Flowbase colors" });
  for (const group of ["Brand", "Neutrals and text", "Accents", "Status backgrounds", "Pastels"]) {
    await expect(flowbase.getByRole("group", { name: group, exact: true })).toBeVisible();
    await expect(flowbase.getByText(group, { exact: true })).toBeVisible();
  }
  await expect(flowbase.getByRole("group", { name: "Accents", exact: true }).getByRole("button"))
    .toHaveCount(3);
  const name = flowbase.locator(".layout-palette-name");
  await flowbase.getByRole("button", { name: "Background color: Blue #1d4ed8" }).hover();
  await expect(name).toHaveText("Blue #1d4ed8");
  await expectNoCrowding(flowbase);
  await expectNoCrowding(style.getByRole("group", { name: "Background color: Your colors" }));

  // Keyboard: Tab into the groups, arrows to a swatch, Enter picks.
  await flowbase.getByRole("button", { name: "Background color: Flowbase green #327459" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(flowbase.getByRole("button", { name: "Background color: White #ffffff" })).toBeFocused();
  await expect(name).toHaveText("White #ffffff");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(flowbase.getByRole("button", { name: "Background color: Amber #92400e" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(flowbase.getByRole("button", { name: "Background color: Amber #92400e" })).toHaveAttribute("aria-pressed", "true");
  await expect(style.getByRole("textbox", { name: "Background color hex" })).toHaveValue("#92400e");

  // Your colors still adds and picks below the groups.
  const yours = style.getByRole("group", { name: "Background color: Your colors" });
  await yours.getByRole("button", { name: "+ Add color (hex)" }).click();
  await yours.getByRole("textbox", { name: "Background color: new color hex" }).fill("#0f766e");
  await yours.getByRole("button", { name: "Add", exact: true }).click();
  await yours.getByRole("button", { name: "Background color: Your color #0f766e" }).click();
  await expect(style.getByRole("textbox", { name: "Background color hex" })).toHaveValue("#0f766e");
});

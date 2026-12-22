import { test, expect } from "../auth-fixture";
import { activeRoleKeys, builtinRoleLabels } from "../../../shared/access";
import { inspectorTab, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { boxOf, builtin, editBlock, putLayout, row, rowsDoc } from "./page-grid-helpers";

// Edit mode on a card limited to some roles: the person editing (an Admin)
// sees it at full color with a label naming who doesn't, and dimmed only when
// the Admin or everyone doesn't see it.
const KEY = "staff.list";
const everyoneBut = (...hidden: string[]) => activeRoleKeys().filter((role) => !hidden.includes(role));
const opacity = (card: import("@playwright/test").Locator) =>
  card.locator("> .layout-block-body").evaluate((body) => getComputedStyle(body).opacity);

test("Staff directory in edit mode labels the staff table with the roles that don't see it, at full color", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staff");
  const seed = (visibleTo?: string[]) => putLayout(page, KEY, rowsDoc([row([10000], 6000)], [builtin("list", 0, 0, 1, 1, { visibleTo })]));
  expect((await seed(everyoneBut("staff", "part_time_staff"))).status).toBe(200);
  await page.reload();
  await startEditing(page);
  const card = editBlock(page, KEY, "list");
  const label = card.getByRole("button", { name: /^Hidden from/ });
  await expect(label).toHaveText(`Hidden from ${builtinRoleLabels.staff} and ${builtinRoleLabels.part_time_staff}`);
  expect(await opacity(card)).toBe("1");
  await expect(card.getByText("Hidden", { exact: true })).toHaveCount(0);
  // The label sits above the card's content.
  const [labelBox, bodyBox] = await Promise.all([boxOf(label), boxOf(card.locator("> .layout-block-body"))]);
  expect(labelBox.y + labelBox.height).toBeLessThanOrEqual(bodyBox.y + 1);
  await expectNoCrowding(page.locator('.filter-row[data-filter-row="staff.staff-directory"]'));
  // From the keyboard it opens the card's settings, which name the roles too.
  await label.focus();
  await page.keyboard.press("Enter");
  await expect(await inspectorTab(page, "Visibility")).toContainText(`Hidden from ${builtinRoleLabels.staff}, ${builtinRoleLabels.part_time_staff}.`);
  await expectNoCrowding(page.locator(".editor-top-bar"));

  // Three roles are counted, their names in the tooltip.
  expect((await seed(everyoneBut("staff", "part_time_staff", "kitchen_lead"))).status).toBe(200);
  await page.reload();
  await startEditing(page);
  await expect(label).toHaveText("Hidden from 3 roles");
  await expect(label).toHaveAttribute("title", new RegExp(builtinRoleLabels.kitchen_lead));
});

test("a card hidden from the Admin editing, or from every role, is dimmed and says Hidden; one everyone sees has no label", async ({ page }) => {
  await page.goto("/#/staff");
  const card = editBlock(page, KEY, "list");
  for (const { visibleTo, dimmed } of [
    { visibleTo: everyoneBut("admin"), dimmed: true },
    { visibleTo: [], dimmed: true },
    { visibleTo: undefined, dimmed: false },
  ]) {
    expect((await putLayout(page, KEY, rowsDoc([row([10000], 6000)], [builtin("list", 0, 0, 1, 1, { visibleTo })]))).status).toBe(200);
    await page.reload();
    await startEditing(page);
    await expect(card).toBeVisible();
    await expect(card.getByText("Hidden", { exact: true })).toHaveCount(dimmed ? 1 : 0);
    expect(await opacity(card)).toBe(dimmed ? "0.55" : "1");
    await expect(card.getByRole("button", { name: /^Hidden from/ })).toHaveCount(0);
  }
});

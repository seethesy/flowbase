import type { Locator } from "@playwright/test";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { test, expect } from "../auth-fixture";

// FLOW-515 as the seeded Admin: the base default proposal is listed, a block
// moves with the keyboard, Publish makes the draft the next live version, and
// the sample preview renders the draft.

test("reorders a block and publishes the draft as version 2 (AC2, AC4)", async ({ page }) => {
  await page.goto("/#/settings?view=templates");
  const list = page.locator("section.template-list");
  await expect(list.getByRole("button", { name: /Base default proposal/ })).toBeVisible();
  await expect(list.getByRole("button", { name: /Base default BEO/ })).toBeVisible();
  await list.getByRole("button", { name: /Base default proposal/ }).click();
  await expect(page.getByText("Live version 1")).toBeVisible();

  const header = page.getByRole("listitem", { name: /^Header, Locked text, block 1 of/ });
  await header.focus();
  await page.keyboard.press("Alt+ArrowDown");
  // Focus stays on the moved block.
  await expect(page.getByRole("listitem", { name: /^Header, Locked text, block 2 of/ })).toBeFocused();

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Live version 2")).toBeVisible();
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Preview with a sample event" }).click();
  await expect(page.getByRole("button", { name: "Back to the builder" })).toBeVisible();
  await expect(page.locator("svg.document-preview-page").first()).toBeVisible();
});

test("previews the default invoice with its number and deposit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?view=templates");
  await page.getByRole("button", { name: /Base default invoice/ }).click();
  await page.getByRole("button", { name: "Preview with a sample event" }).click();
  const preview = page.locator("svg.document-preview-page").first();
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("INV-1205");
  // FLOW-704: the statement's totals.
  await expect(preview).toContainText("Balance due");
  await page.getByRole("button", { name: "Back to the builder" }).click();
  // Editor open (FLOW-525: a click selects, so the page acts before it opens).
  // The builder's card remounts in edit mode; the picked template stays.
  await startEditing(page);
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue(/Base default invoice/);
  const actions = page.locator(".template-builder-actions");
  await expect(actions.getByRole("button", { name: "Preview with a sample event" })).toBeVisible();
  await expectNoCrowding(page.locator(".template-builder-head"));
});

// The note sits on its own line, at least 4 px clear of the Name box above
// and the text box below. (expectNoCrowding on the whole block settings would
// also check the text box's toolbar, which this change doesn't touch.)
const expectNoteClear = async (settings: Locator) => {
  const note = settings.locator(".template-header-note");
  await expect(note).toBeVisible();
  const [name, text, below] = await Promise.all([
    settings.getByRole("textbox", { name: "Block name" }).boundingBox(),
    note.boundingBox(),
    note.evaluate((el) => el.nextElementSibling!.getBoundingClientRect().top),
  ]);
  expect(text!.y - (name!.y + name!.height)).toBeGreaterThanOrEqual(4);
  expect(below - (text!.y + text!.height)).toBeGreaterThanOrEqual(4);
};

// FLOW-683: a BEO's page header prints on page 1 only, so a BEO template's
// Locked text says so instead of offering the every-page header; a proposal
// template keeps the checkbox.
test("BEO templates say the header prints on the first page only; proposals keep the checkbox (FLOW-683)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Settings › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?view=templates");
  const list = page.locator("section.template-list");
  const settings = page.getByRole("region", { name: "Block settings" });
  await list.getByRole("button", { name: /Base default proposal/ }).click();
  await page.getByRole("listitem", { name: /^Header, Locked text, block 1 of/ }).locator(".template-block-name").click();
  await expect(settings.getByText("Print at the top of every page (page header)")).toBeVisible();
  await expect(settings.getByText("On BEOs the header prints on the first page only")).toHaveCount(0);

  await list.getByRole("button", { name: /Base default BEO/ }).click();
  await choose(page.getByRole("combobox", { name: "Add block" }), { label: "Locked text" });
  await expect(settings.getByText("On BEOs the header prints on the first page only")).toBeVisible();
  await expect(settings.getByText("Print at the top of every page (page header)")).toHaveCount(0);
  await expectNoteClear(settings);
  // Editor open at 1280×800 (agents workflow §4.3): the block settings stay uncrowded.
  await startEditing(page);
  await expect(settings).toBeVisible();
  // Opening the editor drops the block selection and the editor takes the
  // page's clicks, so the panel shows its "Pick a block" line; it stays
  // uncrowded and the every-page checkbox is still not offered.
  const pick = settings.locator(":scope > p").first();
  await expect(pick).toHaveText(/Pick a block to see its settings/);
  await expectNoCrowding(pick);
  await expect(settings.getByText("Print at the top of every page (page header)")).toHaveCount(0);
});

// FLOW-835: a proposal template's Style chooses the menu layout; the control
// stays clear of its neighbours at 1280×800 with the page editor open.
test("a proposal template's Style offers the Menu layout, uncrowded with the editor open (FLOW-835)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Settings › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?view=templates");
  const list = page.locator("section.template-list");
  await list.getByRole("button", { name: /Base default proposal/ }).click();
  const style = page.locator("details.template-style");
  await style.locator("summary").click();
  const layout = style.getByRole("combobox", { name: "Menu layout" });
  await expect(layout).toBeVisible();
  await choose(layout, { label: "Grouped by course" });
  await expect(layout).toContainText("Grouped by course");
  await choose(layout, { label: "Centred list" });
  await expect(layout).toContainText("Centred list");
  await expect(page.getByText("Draft not published")).toBeVisible();
  // BEO templates have no menu layout.
  await list.getByRole("button", { name: /Base default BEO/ }).click();
  await page.locator("details.template-style summary").click();
  await expect(page.locator("details.template-style").getByRole("combobox", { name: "Menu layout" })).toHaveCount(0);

  await list.getByRole("button", { name: /Base default proposal/ }).click();
  await startEditing(page);
  // The editor takes the page's clicks: open Style directly.
  await page.locator("details.template-style").evaluate((element) => { (element as HTMLDetailsElement).open = true; });
  const setting = page.locator("details.template-style label.template-setting").filter({ has: page.getByRole("combobox", { name: "Menu layout" }) });
  await expect(setting).toBeVisible();
  await expectNoCrowding(setting);
});

import type { Locator, Page } from "@playwright/test";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { mockAttachmentsApi } from "../mock-api";
import { expectNoCrowding } from "../no-crowding";
import { test, expect } from "../auth-fixture";

// Opens the page editor on Company settings › Company › Templates. The editor lays the page
// out again in its own grid, the builder's card with it, so the keys go to
// the builder once it is in that grid. The page keeps its columns while an
// Admin edits: the list stays beside the builder, not a dropdown.
async function editTemplates(page: Page) {
  await startEditing(page);
  const builder = page.locator(".layout-block-frame[data-block-id='builder'] .template-builder");
  const list = page.locator(".layout-block-frame[data-block-id='templates'] section.template-list");
  await expect(builder.getByRole("tab", { name: "Blocks" })).toBeVisible();
  await expect(list.locator(".template-list-item").first()).toBeVisible();
  await expect(list.getByRole("combobox", { name: "Template" })).toHaveCount(0);
  const [listBox, builderBox] = [(await list.boundingBox())!, (await builder.boundingBox())!];
  expect(builderBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width);
}

// As the seeded Admin: the base default proposal is listed, a block
// moves with the keyboard, Publish makes the draft the next live version, and
// the sample preview renders the draft.

test("reorders a block and publishes the draft as version 2", async ({ page }) => {
  await page.goto("/#/company-settings/company?tab=templates");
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

  // Preview (the page is too narrow for the preview beside the builder).
  await page.locator(".template-builder-bar").getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("button", { name: "Back to Builder" })).toBeVisible();
  await expect(page.locator("svg.document-preview-page").first()).toBeVisible();
});

test("previews the default invoice with its number and deposit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  await page.getByRole("button", { name: /Base default invoice/ }).click();
  await page.locator(".template-builder-bar").getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.locator("svg.document-preview-page").first();
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("INV-1205");
  // The statement's totals.
  await expect(preview).toContainText("Balance due");
  await page.getByRole("button", { name: "Back to Builder" }).click();
  // Editor open (a click selects, so the page acts before it opens).
  // The builder's card remounts in edit mode; the picked template stays.
  await startEditing(page);
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue(/Base default invoice/);
  await expect(page.locator(".template-builder-bar").getByRole("button", { name: "Preview", exact: true })).toBeVisible();
  await expectNoCrowding(page.locator(".template-builder-head"));
});

// The note sits on its own line, at least 4 px clear of the Name box above
// and the text box below. (expectNoCrowding on the whole block settings would
// also check the text box's toolbar, which this change doesn't touch.)
const expectNoteClear = async (settings: Locator) => {
  const note = settings.locator(".template-header-note");
  await expect(note).toBeVisible();
  const [name, text, below] = await Promise.all([
    settings.getByRole("textbox", { name: "Block Name" }).boundingBox(),
    note.boundingBox(),
    note.evaluate((el) => el.nextElementSibling!.getBoundingClientRect().top),
  ]);
  expect(text!.y - (name!.y + name!.height)).toBeGreaterThanOrEqual(4);
  expect(below - (text!.y + text!.height)).toBeGreaterThanOrEqual(4);
};

// A BEO in color has its page header in the band on every page: the template's
// header says so, and other Locked text says nothing of it. A proposal template
// has the checkbox instead.
test("a BEO template says where its page header prints; proposals keep the checkbox", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  const list = page.locator("section.template-list");
  const settings = page.getByRole("region", { name: "Block Settings" });
  await list.getByRole("button", { name: /Base default proposal/ }).click();
  await page.getByRole("listitem", { name: /^Header, Locked text, block 1 of/ }).locator(".template-block-name").click();
  await expect(settings.getByText("Print At the Top of Every Page (Page Header)")).toBeVisible();
  await expect(settings.getByText("Prints at the right of the band at the top of every page")).toHaveCount(0);

  await list.getByRole("button", { name: /Base default BEO/ }).click();
  await page.getByRole("listitem", { name: /^Booking Manager, Locked text, block 1 of/ }).locator(".template-block-name").click();
  await expect(settings.getByText("Prints at the right of the band at the top of every page")).toBeVisible();
  await expect(settings.getByText("Print At the Top of Every Page (Page Header)")).toHaveCount(0);
  await expectNoteClear(settings);
  await choose(page.getByRole("combobox", { name: "Add Block" }), { label: "Locked text" });
  await expect(settings.getByRole("textbox", { name: "Block Name" })).toHaveValue("Locked text");
  await expect(settings.getByText("Prints at the right of the band at the top of every page")).toHaveCount(0);
  await expect(settings.getByText("Print At the Top of Every Page (Page Header)")).toHaveCount(0);
  // Editor open at 1280×800 (agents workflow §4.3): the block settings stay uncrowded.
  await startEditing(page);
  await expect(settings).toBeVisible();
  // Opening the editor drops the block selection and the editor takes the
  // page's clicks, so the panel shows its "Pick a block" line; it stays
  // uncrowded and the every-page checkbox is still not offered.
  const pick = settings.locator(":scope > p").first();
  await expect(pick).toHaveText(/Pick a block to see its settings/);
  await expectNoCrowding(pick);
  await expect(settings.getByText("Print At the Top of Every Page (Page Header)")).toHaveCount(0);
});

// A proposal template's Style chooses the menu layout; the control
// stays clear of its neighbours at 1280×800 with the page editor open.
test("a proposal template's Style offers the Menu layout, uncrowded with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  const list = page.locator("section.template-list");
  await list.getByRole("button", { name: /Base default proposal/ }).click();
  // Style is a tab of the builder.
  await page.getByRole("tab", { name: "Style" }).click();
  const style = page.locator(".template-style");
  const layout = style.getByRole("combobox", { name: "Menu Layout" });
  await expect(layout).toBeVisible();
  await choose(layout, { label: "Grouped by course" });
  await expect(layout).toContainText("Grouped by course");
  await choose(layout, { label: "Centred list" });
  await expect(layout).toContainText("Centred list");
  await expect(page.getByText("Draft not published")).toBeVisible();
  // BEO templates have no menu layout.
  await list.getByRole("button", { name: /Base default BEO/ }).click();
  await page.getByRole("tab", { name: "Style" }).click();
  await expect(page.locator(".template-style").getByRole("combobox", { name: "Body Font" })).toBeVisible();
  await expect(page.locator(".template-style").getByRole("combobox", { name: "Menu Layout" })).toHaveCount(0);

  await list.getByRole("button", { name: /Base default proposal/ }).click();
  await editTemplates(page);
  // The editor takes the page's clicks: the arrow key moves to the Style tab.
  const blocksTab = page.getByRole("tab", { name: "Blocks" });
  await blocksTab.focus();
  await expect(blocksTab).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Style" })).toHaveAttribute("aria-selected", "true");
  const setting = page.locator(".template-style label.template-setting").filter({ has: page.getByRole("combobox", { name: "Menu Layout" }) });
  await expect(setting).toBeVisible();
  await expectNoCrowding(setting);
});

// A small valid PNG, drawn in the page (an invented logo).
const png = async (page: Page) => Buffer.from(await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 100;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#2f5d50";
  context.fillRect(0, 0, 400, 100);
  return canvas.toDataURL("image/png").split(",")[1];
}), "base64");

// The base proposal template is in the house layout. The sample
// preview opens on a cover page (logo banner, title, details, schedule and
// nothing else) and the Contract ends with the client's and the company's
// signature lines; the Contract's settings stay uncrowded with the editor open.
test("the base proposal previews a cover page and ends with signature lines", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await mockAttachmentsApi(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  await page.locator("section.template-list").getByRole("button", { name: /Base default proposal/ }).click();
  await page.getByRole("tab", { name: "Style" }).click();
  const style = page.locator(".template-style");
  await style.getByLabel("Upload Logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: await png(page) });
  await expect(style.getByRole("img", { name: "Logo" })).toBeVisible();

  // The preview draws the draft as it stands, the new logo included. (The
  // upload is mocked, so once the draft is saved the server has no picture to
  // sign for it: the draft is saved after the preview.)
  const settings = page.getByRole("region", { name: "Block Settings" });
  await page.getByRole("tab", { name: "Blocks" }).click();
  await page.getByRole("listitem", { name: /^Contract, Locked text, block/ }).locator(".template-block-name").click();
  await expect(settings.getByRole("checkbox", { name: "Signature Lines" })).toBeChecked();

  await page.locator(".template-builder-bar").getByRole("button", { name: "Preview", exact: true }).click();
  const pages = page.locator("svg.document-preview-page");
  await expect(pages).toHaveCount(6);
  // The logo banner, the title, the details and the schedule, and nothing else.
  const cover = pages.first();
  await expect(cover.locator("image")).toHaveCount(1);
  const coverText = (await cover.locator("text").allTextContents()).join("\n");
  for (const line of ["Sample Winter Gala", "Robin Example", "SCHEDULE", "Dessert and dancing"]) expect(coverText).toContain(line);
  for (const heading of ["ABOUT OUR COMPANY", "THE TEAM", "CATERING QUOTE"]) expect(coverText).not.toContain(heading);
  await expect(pages.nth(1)).toContainText("ABOUT OUR COMPANY");
  // The last page ends with the two signature lines, each with a date line.
  const lastText = await pages.last().locator("text").allTextContents();
  const signatures = lastText.filter((line) => /^(Client|Company) signature _+ +Date _+$/.test(line));
  expect(signatures.map((line) => line.split(" ")[0])).toEqual(["Client", "Company"]);
  expect(lastText).toContain("Sam Sample");

  // Editor open at 1280×800 (agents workflow §4.3): the Contract's settings,
  // picked with the keyboard (the editor takes the page's clicks), stay uncrowded.
  await page.getByRole("button", { name: "Back to Builder" }).click();
  await page.getByRole("button", { name: "Save Draft" }).click();
  await expect(page.getByRole("button", { name: "Save Draft" })).toBeDisabled();
  await editTemplates(page);
  const contract = page.getByRole("listitem", { name: /^Contract, Locked text, block/ });
  await contract.focus();
  await expect(contract).toBeFocused();
  await page.keyboard.press("Enter");
  const option = settings.locator("label.template-check").filter({ hasText: "Signature Lines" });
  await expect(option).toBeVisible();
  await expectNoCrowding(option);
  // At least 4 px clear of the settings above and below it.
  const [above, box, below] = await option.evaluate((element) => [
    element.previousElementSibling!.getBoundingClientRect().bottom,
    element.getBoundingClientRect(),
    element.nextElementSibling!.getBoundingClientRect().top,
  ].map((one) => (typeof one === "number" ? { top: one, bottom: one } : { top: one.top, bottom: one.bottom })));
  expect(box.top - above.bottom).toBeGreaterThanOrEqual(4);
  expect(below.top - box.bottom).toBeGreaterThanOrEqual(4);
});

// The list beside the builder, Blocks and Style tabs, the live
// preview beside the builder on a wide page, plain block names.
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const middle = (box: Box) => box.y + box.height / 2;

test("the page opens on the default proposal template with the list beside its builder, the Blocks list in view", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  const list = page.locator("section.template-list");
  // The first template listed, the default proposal, is selected and open.
  const first = list.locator(".template-list-item").first();
  await expect(first).toHaveAccessibleName(/^Base default proposal/);
  await expect(first).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Base default proposal");
  await expect(list.locator("h3")).toHaveText(["Proposal", "BEO", "Invoice"]);
  // Two columns: the list, about a quarter of the width, then the builder.
  const [listBox, builderBox] = [await boxOf(list), await boxOf(page.locator(".template-builder"))];
  expect(builderBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width);
  expect(listBox.width).toBeLessThan((listBox.width + builderBox.width) * 0.35);
  // One compact row a template: the star, Default and Live v1 on the name's line.
  const row = await boxOf(first);
  expect(row.height).toBeLessThanOrEqual(36);
  const [name, tag] = [await boxOf(first.locator(".template-list-name")), await boxOf(first.getByText("Live v1", { exact: true }))];
  expect(Math.abs(middle(name) - middle(tag))).toBeLessThan(4);
  await expect(first.getByText("Default", { exact: true })).toBeVisible();
  // New template at the top right of the list column (its title row spans the
  // column, short of the corner the block's fold arrow keeps).
  const add = await boxOf(list.getByRole("button", { name: "New Template" }));
  const head = await boxOf(list.locator(".template-list-head"));
  expect(head.width).toBeGreaterThan(listBox.width - 48);
  expect(head.x + head.width - (add.x + add.width)).toBeLessThanOrEqual(2);
  expect(add.y + add.height).toBeLessThanOrEqual(row.y);
  await expectNoCrowding(list);
  await expectNoCrowding(page.locator(".template-builder-head"));
  // The Blocks list is on the first screen, the Style tab beside Blocks.
  await expect(page.getByRole("region", { name: "Blocks" }).getByRole("listitem").first()).toBeInViewport();
  await expect(page.getByRole("tab", { name: "Blocks" })).toHaveAttribute("aria-selected", "true");
  // Save draft, Publish and Make default in one row beside the name.
  const nameBox = await boxOf(page.getByRole("textbox", { name: "Template name" }));
  for (const action of ["Save Draft", "Publish", "Make Default"]) {
    const box = await boxOf(page.locator(".template-builder-actions").getByRole("button", { name: action }));
    expect(box.x).toBeGreaterThan(nameBox.x + nameBox.width);
    expect(Math.abs(middle(box) - middle(nameBox))).toBeLessThan(24);
  }

  // Editor open: the page keeps its columns, the list beside the builder;
  // neither crowds.
  await editTemplates(page);
  await expectNoCrowding(list);
  await expectNoCrowding(page.locator(".template-builder-head"));
});

test("below 1280 wide the list is one dropdown above the builder", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1180, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  const list = page.locator("section.template-list");
  const picker = list.getByRole("combobox", { name: "Template" });
  await expect(picker).toContainText("Base default proposal");
  await expect(list.locator(".template-list-item")).toHaveCount(0);
  expect((await boxOf(page.locator(".template-builder"))).y).toBeGreaterThan((await boxOf(picker)).y);
  await picker.click();
  await page.getByRole("listbox").last().getByRole("option", { name: /^Base default BEO/ }).click();
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Base default BEO");
  await expect(page.getByRole("region", { name: "Blocks" }).getByRole("listitem").first()).toBeInViewport();
});

test("at 1440 the preview is beside the builder and follows a Style change", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/company-settings/company?tab=templates");
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Base default proposal");
  const toggle = page.getByRole("switch", { name: "Preview" });
  await expect(toggle).toBeChecked();
  const panel = page.getByRole("complementary", { name: "Preview" });
  await expect(panel.locator("svg.document-preview-page").first()).toBeVisible();
  const [panelBox, blocksBox] = [await boxOf(panel), await boxOf(page.getByRole("region", { name: "Blocks" }))];
  expect(panelBox.x).toBeGreaterThanOrEqual(blocksBox.x + blocksBox.width);
  // A heading in the preview takes the new text and heading colour, with nothing else pressed.
  const heading = panel.locator("svg.document-preview-page text").filter({ hasText: /^ABOUT OUR COMPANY/ }).first();
  await expect(heading).toBeAttached();
  await expect(heading).not.toHaveAttribute("fill", "#aa3300");
  await page.getByRole("tab", { name: "Style" }).click();
  await page.getByLabel("Text and Heading Colour").fill("#aa3300");
  await expect(heading).toHaveAttribute("fill", "#aa3300", { timeout: 2_000 });
  // The switch hides the panel and shows it again.
  await toggle.uncheck();
  await expect(panel).toHaveCount(0);
  await toggle.check();
  await expect(panel.locator("svg.document-preview-page").first()).toBeVisible();
});

test("at 1280 Preview opens over the builder and Back to builder keeps unsaved changes", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  const name = page.getByRole("textbox", { name: "Template name" });
  await expect(name).toHaveValue("Base default proposal");
  await expect(page.getByRole("switch", { name: "Preview" })).toHaveCount(0);
  await name.fill("Synthetic house proposal");
  await page.getByRole("button", { name: "Remove Photos" }).click();
  await page.locator(".template-builder-bar").getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator("svg.document-preview-page").first()).toBeVisible();
  await expect(name).toHaveCount(0);
  await page.getByRole("button", { name: "Back to Builder" }).click();
  await expect(name).toHaveValue("Synthetic house proposal");
  await expect(page.getByRole("listitem", { name: /^Photos, Photos, block/ })).toHaveCount(0);
  await expect(page.getByText("Draft not published")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Draft" })).toBeEnabled();
});

test("a BEO template's priced blocks are Sections from the event named for their part; a proposal's stay Priced sections", async ({ page, isMobile }) => {
  test.skip(isMobile, "Company settings › Company › Templates is a desktop builder.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company?tab=templates");
  const list = page.locator("section.template-list");
  const builder = page.locator(".template-builder");
  // The proposal's Catering quote is a Priced section.
  await expect(page.getByRole("listitem", { name: /^Catering quote, Priced section, block/ })).toBeVisible();
  // In the BEO template, none is.
  await list.getByRole("button", { name: /Base default BEO/ }).click();
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Base default BEO");
  // Sections printed side by side say what they are beside.
  await expect(page.getByRole("listitem", { name: /^Food, Section from the event, block \d+ of \d+, beside Schedule$/ })).toBeVisible();
  for (const part of ["Food", "Drinks", "Staff", "Setup and Decor List"])
    await expect(page.getByRole("listitem", { name: new RegExp(`^${part.replace("/", "\\/")}, Section from the event, block`) })).toBeVisible();
  await expect(builder.getByText("Priced section")).toHaveCount(0);
  await page.getByRole("listitem", { name: /^Food, Section from the event, block/ }).locator(".template-block-name").click();
  const settings = page.getByRole("region", { name: "Block Settings" });
  await expect(settings.getByRole("heading", { name: "Section from the event" })).toBeVisible();
  await expect(settings.getByRole("combobox", { name: "Section" })).toContainText("Food");
  const add = page.getByRole("combobox", { name: "Add Block" });
  await add.click();
  const options = page.getByRole("listbox").last();
  await expect(options.getByRole("option", { name: "Section from the event" })).toBeVisible();
  await expect(options.getByRole("option", { name: "Priced section" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Its Style has a color for each part of the page. Neither tab is crowded with the page editor open.
  await editTemplates(page);
  await expectNoCrowding(page.getByRole("region", { name: "Blocks" }));
  const blocksTab = page.getByRole("tab", { name: "Blocks" });
  await blocksTab.focus();
  await page.keyboard.press("ArrowRight");
  await expectNoCrowding(page.locator(".template-style label.template-setting").filter({ has: page.getByLabel("Section Heading Colour") }));
});

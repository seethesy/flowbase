import { expect, type Locator, type Page } from "@playwright/test";

// The Workspace Builder's editor shell for every spec: the Edit page
// button, the top bar's Save changes ▾ and Cancel, and selecting an element on
// the page so its mini toolbar shows.

export const editPage = (page: Page) => page.getByRole("button", { name: "Edit Page" });
export const editorBar = (page: Page) => page.getByRole("toolbar", { name: "Page Editor" });
export const saveChanges = (page: Page) => editorBar(page).getByRole("button", { name: "Save Changes" });
export async function startEditing(page: Page) {
  await editPage(page).click();
  await expect(editorBar(page)).toBeVisible();
}
// Save changes ▾ › Save and exit; back to the Edit page button.
export async function saveAndExit(page: Page) {
  await saveChanges(page).click();
  await page.getByRole("menuitem", { name: "Save and Exit" }).click();
  await expect(editPage(page)).toBeVisible();
}
export async function saveAndKeepEditing(page: Page) {
  await saveChanges(page).click();
  await page.getByRole("menuitem", { name: "Save and Keep Editing" }).click();
  await expect(saveChanges(page)).toBeDisabled();
}
// "Discard your unsaved changes?", which leaving Edit mode asks.
export const discardQuestion = (page: Page) => page.getByRole("alertdialog", { name: "Discard your unsaved changes?" });
// Cancel leaves the editor, answering its question when changes are waiting.
export async function cancelEditing(page: Page) {
  await editorBar(page).getByRole("button", { name: "Cancel", exact: true }).click();
  const discard = discardQuestion(page).getByRole("button", { name: "Discard", exact: true });
  await expect(discard.or(editPage(page)).first()).toBeVisible();
  if (await discard.isVisible()) await discard.click();
  await expect(editPage(page)).toBeVisible();
}
// Selects an element (a page block or a card's box) by clicking its frame's
// edge, so its mini toolbar shows; returns the toolbar.
export async function select(page: Page, frame: Locator, name: string) {
  // Focusing the frame selects it as a press on its edge does, wherever the
  // editor's zoom draws that edge.
  await frame.evaluate((element) => (element as HTMLElement).blur());
  await frame.focus();
  const tools = page.getByRole("toolbar", { name: `${name} Tools` });
  await expect(tools).toBeVisible();
  return tools;
}
// Content sits in an organizer. Selecting the organizer (its page
// block) opens its inner grid; `innerBox` is then a box there by its name
// (its frame's label starts "<name>, row").
export const innerBox = (page: Page, name: string) =>
  page.locator('[data-grid-key^="card:"][data-box-id]').and(page.getByLabel(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, row \\d`))).first();
// Selects a content box inside the organizer `frame` named `organizer`; its mini toolbar.
export async function selectInside(page: Page, frame: Locator, organizer: string, box: string) {
  await select(page, frame, organizer);
  return select(page, innerBox(page, box), box);
}
// An element's mini-toolbar button: selects the page block or card
// box named `element` (its frame's label starts "<element>, row"), then
// returns the button, e.g. tool(page, "List", "Lock List").
export async function tool(page: Page, element: string, button: string) {
  const name = new RegExp(`^${element.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, row \\d`);
  const frame = page.locator("[data-grid-key][data-slot-key]").and(page.getByLabel(name)).first();
  const tools = await select(page, frame, element);
  return tools.getByRole("button", { name: button, exact: true });
}

// ---- The inspector ------------------------------------------

// The editor panel's Inspector tab.
export const inspector = (page: Page) => page.getByRole("tabpanel", { name: "Inspector", exact: true });
// One of the selected element's tabs: Content, Layout, Style or Visibility.
export async function inspectorTab(page: Page, name: "Content" | "Layout" | "Style" | "Visibility" | "Grid") {
  await inspector(page).getByRole("tab", { name, exact: true }).click();
  return inspector(page).getByRole("tabpanel");
}
// Selects a heading, words, a button, a filter bar or a table by its name,
// from the keyboard so no click reaches what's inside it.
export async function selectElement(page: Page, name: string | RegExp) {
  const element = page.locator("[data-selectable]").and(page.getByRole("group", { name, exact: typeof name === "string" })).first();
  await element.focus();
  await element.press("Enter");
  await expect(element).toHaveAttribute("data-selected", "true");
  return element;
}
// A table's Content tab (Columns, Filters, Rows): the first table on the page,
// or the one named ("Events table").
export async function tableSettings(page: Page, name?: string) {
  const table = name
    ? page.locator("[data-layout-table]").and(page.getByRole("group", { name, exact: true })).first()
    : page.locator("[data-layout-table]").first();
  await table.focus();
  await table.press("Enter");
  await expect(table).toHaveAttribute("data-selected", "true");
  return inspectorTab(page, "Content");
}
// A page block's or card box's tab, after selecting it with tool()'s frame.
export async function blockTab(page: Page, element: string, name: "Content" | "Layout" | "Style" | "Visibility" | "Grid") {
  await tool(page, element, `Edit ${element}`);
  return inspectorTab(page, name);
}
// Opens one part of the Style tab's accordion: "Card", "Title",
// "Text", "Buttons", "Table" (a box's is "Box", a button's "Button" and
// "Around the button"). The other parts close.
export async function styleSection(style: Locator, name: string) {
  const head = style.locator("button.layout-style-section-head").filter({ has: style.page().locator(".layout-style-section-title", { hasText: new RegExp(`^${name}$`) }) });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  return style.getByRole("group", { name, exact: true });
}
// ---- The editor panel's tabs ------------------------------------------

export const editorPanel = (page: Page) => page.getByRole("complementary", { name: "Editor Panel" });
export type PanelName = "Add" | "Grid" | "Deleted";
// Shows one of the editor panel's tabs and returns its body.
export async function openPanel(page: Page, name: PanelName) {
  const tab = page.getByRole("tablist", { name: "Editor Panel Tabs" }).getByRole("tab", { name, exact: true });
  const panel = page.getByRole("tabpanel", { name: `${name} Panel`, exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  await expect(panel).toBeVisible();
  return panel;
}
// The Add panel's tile: the organizers "Card",
// "Note", "Fields" and "Table", and the content "Heading", "Text", "Button",
// "List" and "Divider". It goes where the panel's "Adding to:" says (the
// page, unless an organizer or a nested grid is selected); content added to
// the page comes in a new Card in a new bottom row.
export async function addTile(page: Page, tile: string) {
  let panel = await openPanel(page, "Add");
  // With an organizer selected, organizers are refused there;
  // Esc (which may also close the panel) sends them to the page.
  if ((await panel.getByRole("button", { name: tile, exact: true }).getAttribute("aria-disabled")) === "true") {
    await page.keyboard.press("Escape");
    panel = await openPanel(page, "Add");
  }
  const button = panel.getByRole("button", { name: tile, exact: true });
  await expect(button).not.toHaveAttribute("aria-disabled", "true");
  await button.click();
  // With an empty cell it asks where (then: a new row at the bottom); else it goes in at once.
  const bottom = page.getByRole("button", { name: "New Row At Bottom", exact: true });
  const said = page.locator(".layout-grid-message").filter({ hasText: /goes into|Pick an empty cell/ });
  await expect(bottom.or(said).first()).toBeVisible();
  if (await bottom.isVisible()) await bottom.click();
}
// Add a Table organizer: it goes on the page,
// selected, with its Content tab open; returns that tab's "Card content" group.
export async function addCard(page: Page, tile: "Table" | "Fields" | "Card" | "Note" = "Table") {
  await addTile(page, tile);
  const content = inspector(page).getByRole("group", { name: "Card Content" });
  await expect(content).toBeVisible();
  return content;
}
// An organizer's title in its Content tab (required, so always there).
export async function setCardHeading(content: Locator, text: string) {
  await content.getByLabel("Title", { exact: true }).fill(text);
}
// The Deleted panel's lists.
export async function deletedPanel(page: Page) {
  return openPanel(page, "Deleted");
}
// Reset this page to the original, confirmed.
export async function resetPage(page: Page, label = "Reset This Page to the Original…") {
  const panel = await deletedPanel(page);
  await panel.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("alertdialog", { name: "Reset page layout?" }).getByRole("button", { name: "Reset", exact: true }).click();
}
// A card's Content tab, from its mini toolbar's Edit.
export async function cardContent(page: Page, name: string) {
  await (await tool(page, name, `Edit ${name}`)).click();
  const content = inspector(page).getByRole("group", { name: "Card Content" });
  await expect(content).toBeVisible();
  return content;
}
// A page block's "Show on phones" in its Layout tab (was the mini
// toolbar's "Hide on phone"): pressing it toggles the block on phones.
export async function phoneToggle(page: Page, element: string) {
  const layout = await blockTab(page, element, "Layout");
  return layout.getByRole("checkbox", { name: "Show on Phones" });
}

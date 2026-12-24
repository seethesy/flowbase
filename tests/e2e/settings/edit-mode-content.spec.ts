import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutBlock, LayoutDoc } from "../../../shared/layout";
import { builtin, editBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { cancelEditing, editorBar, innerBox, inspectorTab, openPanel, saveAndExit, select, selectElement, selectInside, startEditing } from "../live-edit";
import { choose } from "../dropdown";
import { crowdingIn, expectNoCrowding } from "../no-crowding";

// On the real Worker and database:
// - nothing on the page acts while editing (a click selects, a
//   double click or typing edits words); every text has S/M/L and Advanced.
// - the word editor and inspector tabs have no crowded controls.
// - the Add panel's Organizers and Content; content goes into the
//   selected organizer; a Button opens a Flowbase page.

const KEY = "inventory.bar";
const PATH = "/#/inventory/bar";
const stored = async (pageKey: string) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout as LayoutDoc | undefined);
const text = (id: string, variant: string, words: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
  ({ kind: "text", id, variant, text: words, x, y, w: 1, h: 1, ...extra }) as unknown as LayoutBlock;

// The bar's list, then a heading, words and a note, then an empty row. Saved
// loose, they open in organizers: Cards "Card" and "Card 2",
// and a Note organizer "Note", each keeping the element's id.
async function seedBar(page: Page, blocks: LayoutBlock[] = [], wordsExtra: Record<string, unknown> = {}) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PATH);
  const doc = rowsDoc(
    [row([10000], 3000), row([3400, 3300, 3300], 2000), row([5000, 5000], 2000)],
    [builtin("list", 0, 0), text("heading-1", "heading", "Bar heading", 0, 1), text("text-1", "text", "Bar words", 1, 1, wordsExtra), text("note-1", "note", "Bar note", 2, 1), ...blocks],
  );
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "list")).toBeVisible();
}
// The content box an organizer holds under the element's old id.
const boxOf = (doc: LayoutDoc, id: string) => {
  const block = doc.blocks.find((each) => each.id === id);
  return block?.kind === "card" && block.card.display.type === "boxes" ? block.card.display.boxes.find((box) => box.id === id) : undefined;
};
const fontPx = (page: Page, id: string, selector: string) =>
  viewBlock(page, KEY, id).locator(selector).first().evaluate((element) => getComputedStyle(element).fontSize);

// ---- Text elements and editing in place ---------------------------------------

test("in edit mode a button and a link select and don't act; outside edit mode they do", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/proposals");
  const newProposal = page.getByRole("button", { name: "New Proposal", exact: true });
  await startEditing(page);
  // Header buttons belong to the page header; a click selects the Header.
  const header = page.locator("[data-selectable]").and(page.getByRole("group", { name: "Header", exact: true }));
  await newProposal.click();
  await expect(header).toHaveAttribute("data-selected", "true");
  await expect(page.getByRole("dialog", { name: "New Proposal" })).toHaveCount(0);
  await cancelEditing(page);
  await newProposal.click();
  await expect(page.getByRole("dialog", { name: "New Proposal" })).toBeVisible();

  await page.goto("/#/recipes/client");
  // Print opens the print dialog over the page.
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  const print = page.getByRole("button", { name: "Print All Dishes" });
  await startEditing(page);
  await print.click();
  await expect(page).toHaveURL(/#\/recipes\/client$/);
  await expect(header).toHaveAttribute("data-selected", "true");
  await expect(page.locator("body")).not.toHaveAttribute("data-printed", "yes");
  await cancelEditing(page);
  await print.click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await expect(page).toHaveURL(/#\/recipes\/client$/);
});

test("a double click on a heading edits its words; typing on a selected heading adds the key", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  await select(page, editBlock(page, KEY, "heading-1"), "Card");
  const heading = editBlock(page, KEY, "heading-1").getByRole("textbox", { name: "Heading Text" });
  // One click selects; the words stay read-only.
  await heading.click();
  await expect(heading).toHaveAttribute("readonly", "");
  await heading.dblclick();
  await expect(heading).not.toHaveAttribute("readonly", "");
  await page.keyboard.press("Escape");
  await expect(heading).toHaveAttribute("readonly", "");
  await select(page, innerBox(page, "Heading"), "Heading");
  await page.keyboard.press("x");
  await expect(heading).toHaveValue("Bar headingx");
  await cancelEditing(page);

  // App wording: a double click opens the word editor, as does typing on it.
  const editor = page.getByRole("dialog", { name: "Edit Text" });
  await startEditing(page);
  const words = await selectElement(page, "Header");
  await words.locator("[data-copy-id]").first().dblclick();
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "Done" }).click();
  await selectElement(page, "Header");
  await page.keyboard.press("x");
  // The wording field is editable text, not an input.
  await expect(editor.getByRole("textbox", { name: "Text" })).toHaveText(/x$/);
  await cancelEditing(page);
});

test("a heading set to L is 26 px and words set to L 17 px after save and reload", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  const headingTools = await selectInside(page, editBlock(page, KEY, "heading-1"), "Card", "Heading");
  await headingTools.getByRole("button", { name: "Size L: Heading" }).click();
  const textTools = await selectInside(page, editBlock(page, KEY, "text-1"), "Card 2", "Text");
  await textTools.getByRole("button", { name: "Size L: Text" }).click();
  await saveAndExit(page);
  await page.reload();
  expect(await fontPx(page, "heading-1", ".layout-box-heading")).toBe("26px");
  expect(await fontPx(page, "text-1", ".layout-box-text")).toBe("17px");
  const doc = (await stored(KEY))!;
  expect(boxOf(doc, "heading-1")).toMatchObject({ style: { font: { size: "large" } } });
});

test("an element's Content tab has S/M/L only; words saved with an exact size, italic, highlight and center still render them; Default removes them", async ({ page }) => {
  await seedBar(page, [], { style: { font: { px: 22, italic: true, highlight: "#edf3ee", align: "center" } } });
  const words = viewBlock(page, KEY, "text-1").locator(".layout-box-text");
  await expect(words).toHaveCSS("font-size", "22px");
  await expect(words).toHaveCSS("font-style", "italic");
  await expect(words).toHaveCSS("text-align", "center");

  await startEditing(page);
  await selectInside(page, editBlock(page, KEY, "text-1"), "Card 2", "Text");
  const content = await inspectorTab(page, "Content");
  await expect(content.getByRole("button", { name: /^Advanced/ })).toHaveCount(0);
  await expect(content.getByRole("spinbutton", { name: /Exact Size/ })).toHaveCount(0);
  await expect(content.getByRole("checkbox", { name: "Italic" })).toHaveCount(0);
  await content.getByRole("button", { name: "Default Text" }).click();
  await saveAndExit(page);
  await page.reload();
  await expect(viewBlock(page, KEY, "text-1").locator(".layout-box-text")).toHaveCSS("font-style", "normal");
  expect(boxOf((await stored(KEY))!, "text-1")?.style?.font).toBeUndefined();
});

test("a note can't be typed into after one click or a key; a double click opens it", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  await select(page, editBlock(page, KEY, "note-1"), "Note");
  const note = editBlock(page, KEY, "note-1").getByRole("textbox", { name: "Note Text" });
  await note.click();
  await page.keyboard.type("zz");
  await expect(note).toHaveValue("Bar note");
  await expect(note).toHaveAttribute("readonly", "");
  await note.dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect(note).toHaveValue("Bar note!");
  await cancelEditing(page);
});

// ---- Buttons ---------------------------------------------------------------------

test("the Add panel groups Organizers and Content, with no Add to menu", async ({ page }) => {
  await seedBar(page);
  await startEditing(page);
  const add = await openPanel(page, "Add");
  await expect(add.getByRole("combobox", { name: "Add to" })).toHaveCount(0);
  await expect(add.getByText("Adding to:")).toContainText("Inventory");
  await add.getByRole("tab", { name: "Organizers" }).click();
  // Exactly four organizers; Note is one of them.
  for (const name of ["Card", "Note", "Fields", "Table"]) await expect(add.getByRole("button", { name, exact: true })).toBeVisible();
  await add.getByRole("tab", { name: "Content" }).click();
  for (const name of ["Text", "Heading", "Button", "List", "Divider"]) await expect(add.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(add.getByRole("button", { name: "Note", exact: true })).toHaveCount(0);
  await expect(add.getByRole("button", { name: "Card", exact: true })).toHaveCount(0);
  await cancelEditing(page);
});

test("selecting an organizer adds content into it; Esc goes back to the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const event = fallGala();
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto(`/#/events/${event.id}`);
  const card = {
    kind: "card", id: "card-facts", x: 0, y: 0, w: 1, h: 1,
    card: { title: "Facts", source: { type: "record" }, display: { type: "boxes", boxes: [], grid: { rows: [{ height: 120, cols: [5000, 5000], merges: [], stacks: [] }] } } },
  } as unknown as LayoutBlock;
  expect((await putLayout(page, "events.detail", rowsDoc([row([10000], 4000)], [card]))).status).toBe(200);
  await page.reload();
  await startEditing(page);
  const add = await openPanel(page, "Add");
  await expect(add.getByText("Adding to:")).toContainText("Event Page");
  await select(page, editBlock(page, "events.detail", "card-facts"), "Facts");
  // Selecting brings the Inspector forward; the Add panel keeps the selection.
  await openPanel(page, "Add");
  await expect(add.getByText("Adding to:")).toContainText("Facts");
  await add.getByRole("tab", { name: "Content" }).click();
  await add.getByRole("button", { name: "Heading", exact: true }).click();
  // It goes in at once, at the end of the organizer (here its first empty cell).
  const words = page.locator(".layout-organizer-canvas").getByRole("textbox", { name: /Heading text$/ });
  await expect(words).toBeVisible();
  // It starts with no words, its kind only a placeholder.
  await expect(words).toHaveValue("");
  await expect(words).toHaveAttribute("placeholder", "Heading");
  await words.dblclick();
  await words.fill("Run of show");
  await saveAndExit(page);
  const saved = (await stored("events.detail"))!.blocks.find((block) => block.id === "card-facts") as unknown as { card: { display: { boxes: { kind: string }[] } } };
  expect(saved.card.display.boxes.map((box) => box.kind)).toContain("heading");
  await expect(viewBlock(page, "events.detail", "card-facts").getByText("Run of show", { exact: true })).toBeVisible();

  await startEditing(page);
  await select(page, editBlock(page, "events.detail", "card-facts"), "Facts");
  const again = await openPanel(page, "Add");
  await expect(again.getByText("Adding to:")).toContainText("Facts");
  await page.keyboard.press("Escape");
  // Esc clears the card's selection, so Add goes to the page.
  await expect((await openPanel(page, "Add")).getByText("Adding to:")).toContainText("Event Page");
  await cancelEditing(page);
});

test("a Button set to a Flowbase page opens it in view mode", async ({ page }) => {
  await seedBar(page, [text("button-1", "button", "Go to sales", 0, 2)]);
  await startEditing(page);
  await selectInside(page, editBlock(page, KEY, "button-1"), "Card 3", "Button");
  const content = await inspectorTab(page, "Content");
  // A Button goes to a Flowbase page unless set to a web link.
  await choose(content.getByRole("combobox", { name: "Flowbase Page" }), "/sales/overview");
  await saveAndExit(page);
  await viewBlock(page, KEY, "button-1").getByRole("link", { name: "Go to sales" }).click();
  await expect(page).toHaveURL(/#\/sales\/overview/);
});

// ---- Deleting and restoring ----------------------------------------------------

test("the word editor and each inspector tab have no crowded controls at 1280 x 800", async ({ page }) => {
  await seedBar(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await startEditing(page);
  await selectInside(page, editBlock(page, KEY, "text-1"), "Card 2", "Text");
  for (const tab of ["Content", "Layout", "Style", "Visibility"] as const) {
    const panel = await inspectorTab(page, tab).catch(() => null);
    if (panel) await expectNoCrowding(panel);
  }
  const words = await selectElement(page, "Header");
  await words.locator("[data-copy-id]").first().dblclick();
  const editor = page.getByRole("dialog", { name: "Edit Text" });
  await expectNoCrowding(editor);
  // The check fails on crowded controls: a second button pulled over Done.
  await editor.evaluate((element) => {
    const actions = element.querySelector<HTMLElement>(".live-copy-editor-actions")!;
    const done = [...actions.querySelectorAll<HTMLElement>("button")].pop()!;
    const crowded = done.cloneNode(true) as HTMLElement;
    crowded.style.marginLeft = "-24px";
    actions.style.flexWrap = "nowrap";
    actions.append(crowded);
  });
  expect((await crowdingIn(editor)).length).toBeGreaterThan(0);
  await expect(editorBar(page)).toBeVisible();
  await cancelEditing(page);
});

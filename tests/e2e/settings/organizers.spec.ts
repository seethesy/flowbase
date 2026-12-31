import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutBlock, LayoutDoc } from "../../../shared/layout";
import { boxOf, builtin, editBlock, editGrid, putLayout, reloadWithLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { addCard, cancelEditing, editorBar, inspector, openPanel, saveAndExit, saveChanges, select, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Organizers (Card, Note, Fields and Table), content going into an organizer,
// every organizer's required title, and a Note as tall in the editor as in
// view mode, on the real
// Worker and database, at 1280 × 800 with the editor open.

// Inventory › Photos: Photo filters and Photo gallery (folded
// Inventory › Bar's Filters block into its List).
const KEY = "inventory.photos";
const PATH = "/#/inventory/photos";
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);
const cards = (doc: LayoutDoc | undefined) => (doc?.blocks ?? []).flatMap((block) => (block.kind === "card" ? [block] : []));
const boxKinds = (block: LayoutBlock | undefined) =>
  block?.kind === "card" && block.card.display.type === "boxes" ? block.card.display.boxes.map((box) => box.kind) : [];

// Filters and List side by side in row 1, row 2 empty (or holding `extra`).
async function seed(page: Page, extra: LayoutBlock[] = [], second = row([5000, 5000], 3000)) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
  const doc = rowsDoc([row([5000, 5000], 3000), second], [builtin("filters", 0, 0), builtin("gallery", 1, 0), ...extra]);
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await reloadWithLayout(page, KEY);
  await expect(viewBlock(page, KEY, "gallery")).toBeVisible();
}
const emptyCell = (page: Page, where: string) => editGrid(page, KEY).locator("[data-empty-cell]").and(page.getByLabel(new RegExp(`Empty cell, ${where}$`)));

test("the Add tab lists the four organizers, a Card holds Heading, Text, Button and List, and nothing says Display as", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  const add = await openPanel(page, "Add");
  await add.getByRole("tab", { name: "Organizers" }).click();
  const organizers = add.getByRole("region", { name: "Organizers" });
  await expect(organizers.getByRole("button")).toHaveText([/^Card/, /^Note/, /^Fields/, /^Table/]);
  await expectNoCrowding(organizers);
  await add.getByRole("tab", { name: "All" }).click();
  await expect(add.getByRole("button", { name: /^Rows/ })).toHaveCount(0);

  await addCard(page, "Card");
  // With the Card selected, each content tile goes into it at once.
  for (const tile of ["Heading", "Text", "Button", "List"]) {
    await (await openPanel(page, "Add")).getByRole("button", { name: tile, exact: true }).click();
    await expect(editorBar(page).getByRole("status")).toContainText(`${tile} goes into`);
  }
  await expect(page.getByText("Display as")).toHaveCount(0);
  await expect(page.getByText(/can only add to a cell/i)).toHaveCount(0);
  await select(page, editBlock(page, KEY, await cardId(page)), "Card");
  await expect(page.getByText("Display as")).toHaveCount(0);
  await expectNoCrowding(editGrid(page, KEY).locator("[data-block-id^=card-]"));
  await saveAndExit(page);
  const [card] = cards(await stored());
  expect(card).toMatchObject({ card: { title: "Card", organizer: "card" } });
  expect(boxKinds(card)).toEqual(["heading", "text", "button", "list"]);
});

async function cardId(page: Page, nth = 0) {
  return (await editGrid(page, KEY).locator("[data-block-id^=card-], [data-block-id^=note-]").nth(nth).getAttribute("data-block-id"))!;
}

test("Text dragged onto a Fields organizer goes in at the line; Heading dropped on an empty cell makes Card 2 in that cell", async ({ page }) => {
  // A saved loose heading in row 2, column 2 opens in a Card titled "Card".
  const heading = { kind: "text", id: "heading-1", variant: "heading", text: "Bar team", x: 1, y: 1, w: 1, h: 1 } as unknown as LayoutBlock;
  await seed(page, [heading], row([3333, 3333, 3334], 3000));
  await startEditing(page);
  await (await openPanel(page, "Add")).getByRole("button", { name: "Fields", exact: true }).click();
  await emptyCell(page, "row 2, column 1").click();
  await expect(page.locator(".page-zoom [data-selected='true']")).toHaveCount(1);
  await page.keyboard.press("Escape");
  const fields = editBlock(page, KEY, await cardId(page));
  const add = await openPanel(page, "Add");
  // Hovering a drag over the organizer shows where it goes in; one
  // DataTransfer carries the tile from its dragstart to the drop.
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await add.getByRole("button", { name: "Text", exact: true }).dispatchEvent("dragstart", { dataTransfer: transfer });
  await fields.scrollIntoViewIfNeeded();
  const target = (await fields.boundingBox())!;
  const at = { clientX: target.x + target.width / 2, clientY: Math.min(target.y + target.height / 2, 780), dataTransfer: transfer };
  await fields.dispatchEvent("dragenter", at);
  await fields.dispatchEvent("dragover", at);
  await expect(page.locator(".layout-insert-line")).toBeVisible();
  await fields.dispatchEvent("drop", at);
  await expect(editorBar(page).getByRole("status")).toContainText("Text goes into Fields.");

  // Dropped on an empty cell: a new Card in that cell.
  await (await openPanel(page, "Add")).getByRole("button", { name: "Heading", exact: true }).dragTo(emptyCell(page, "row 2, column 3"));
  await expect(editorBar(page).getByRole("status")).toContainText(/Card 2/);
  const rows = (await stored())?.grid.rows.length;
  await saveAndExit(page);
  const doc = (await stored())!;
  const fieldsCard = cards(doc).find((block) => block.card.title === "Fields");
  const wrapper = cards(doc).find((block) => block.card.title === "Card 2")!;
  expect(boxKinds(fieldsCard)).toContain("text");
  expect(cards(doc).find((block) => block.id === "heading-1")).toMatchObject({ card: { title: "Card", organizer: "card" } });
  expect(wrapper).toMatchObject({ card: { organizer: "card" } });
  expect(boxKinds(wrapper)).toEqual(["heading"]);
  expect(wrapper).toMatchObject({ x: 2, y: 1 });
  expect(doc.grid.rows.length).toBe(rows ?? 2);
  await expectNoCrowding(viewBlock(page, KEY, wrapper.id));
});

test("an empty title refuses Save, a hidden title keeps its name in the editor, and a second Note is Note 2 and asks for a name", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await (await openPanel(page, "Add")).getByRole("button", { name: "Note", exact: true }).click();
  await emptyCell(page, "row 2, column 1").click();
  const content = inspector(page).getByRole("group", { name: "Card Content" });
  const title = content.getByLabel("Title", { exact: true });
  await expect(title).toHaveValue("Note");
  await expectNoCrowding(content.locator(".organizer-title, fieldset").first());

  // Empty → an error, and Save is refused.
  await title.fill("");
  await expect(content.getByRole("alert")).toContainText("Enter a title");
  await expect(saveChanges(page)).toBeDisabled();
  await title.fill("Note");
  await expect(saveChanges(page)).toBeEnabled();

  // Hidden on the page, still named in the editor.
  await content.getByRole("checkbox", { name: "Show Header" }).uncheck();
  await expect(editBlock(page, KEY, await cardId(page))).toHaveAttribute("aria-label", /^Note, row 2/);

  // A second Note is "Note 2", and the editor asks for a name.
  await page.keyboard.press("Escape");
  await (await openPanel(page, "Add")).getByRole("button", { name: "Note", exact: true }).click();
  await emptyCell(page, "row 2, column 2").click();
  await expect(editorBar(page).getByRole("status")).toContainText("Another organizer is named Note, so this one is Note 2: give it a name in its Title field.");
  const second = inspector(page).getByRole("group", { name: "Card Content" }).getByLabel("Title", { exact: true });
  await expect(second).toHaveValue("Note 2");
  await expect(second).toBeFocused();
  await saveAndExit(page);
  const titles = cards(await stored()).map((block) => [block.card.title, Boolean(block.style?.titleHidden)]);
  expect(titles).toEqual([["Note", true], ["Note 2", false]]);
  await expect(page.getByRole("heading", { name: "Note", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Note 2", exact: true })).toBeVisible();
});

test("a Note is as tall in the editor as in view mode, folded and unfolded, and its row keeps its height", async ({ page }) => {
  const note = {
    kind: "text", id: "note-bar", variant: "note", text: "Restock limes on Fridays", noteTitle: "Bar notes", x: 0, y: 1, w: 1, h: 1,
    fold: { allowed: true, start: "open", stamp: "s1" },
  } as unknown as LayoutBlock;
  await seed(page, [note]);
  const card = (where: ReturnType<typeof viewBlock>) => where.locator(".layout-card--note").first();
  // The Note shows its plain text, shorter, until its text box has loaded.
  await expect(card(viewBlock(page, KEY, "note-bar")).locator(".rich-text-toolbar")).toBeVisible();
  // In CSS px: the editor draws the page at its fit-to-screen zoom.
  const measure = async (editing: boolean, folded: boolean) => {
    const block = editing ? editBlock(page, KEY, "note-bar") : viewBlock(page, KEY, "note-bar");
    const fold = block.locator(".organizer-fold").first();
    // Folded, the Note is its header alone.
    const note = folded ? fold : card(block);
    await expect(note).toBeVisible();
    const zoom = editing
      ? await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--page-zoom")) || 1)
      : 1;
    return {
      note: (await boxOf(note)).height / zoom,
      row: (await boxOf(fold)).height / zoom,
    };
  };
  for (const folded of [false, true]) {
    if (folded) await page.getByRole("button", { name: "Fold Bar notes", exact: true }).click();
    const view = await measure(false, folded);
    await startEditing(page);
    const edit = await measure(true, folded);
    expect(Math.abs(edit.note - view.note), `note, folded ${folded}`).toBeLessThanOrEqual(1);
    expect(Math.abs(edit.row - view.row), `row, folded ${folded}`).toBeLessThanOrEqual(1);
    // The fold header and title row; the notes toolbar is the shared rich-text one.
    await expectNoCrowding(editBlock(page, KEY, "note-bar").locator(".organizer-fold__head"));
    await cancelEditing(page);
  }
});

import { test, expect } from "../auth-fixture";
import { browserDb, insertNote, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { noteFromText } from "../../../shared/notes";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { answerDialog } from "../dialog";
import { choose, optionTexts } from "../dropdown";
import { cancelEvent, editEvent } from "../event-page";
import { newNote, notesCard, noteText, openAs, personOf, space, typeNote } from "../notes-card";

// The event's Notes card: Company notes everyone on the event reads, and each
// person's own, several titled notes in each. A note saves by itself and keeps
// its history. Invented people and text only.
const path = `/#/events/${fallGala().id}`;
const seed = (text: string | null = "Gate code 4411") =>
  seedRecords({ clients: [juniper()], events: [{ ...fallGala(), eventNotes: text === null ? null : noteFromText(text) }] });

test("the card opens on Company with the event's notes, and a personal note is its author's alone", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  const manager = await openAs(browser, "sales_manager");
  await manager.goto(path);
  const mine = notesCard(manager);
  await expect(space(mine, "Company", 1)).toBeChecked();
  await expect(noteText(mine, "Event notes")).toHaveText("Gate code 4411");
  await expect(mine.getByText("Personal", { exact: true })).toHaveCount(0);

  await space(mine, "My notes", 0).click();
  await expect(mine.getByText("No personal notes yet")).toBeVisible();
  await newNote(manager, mine, "Budget worry");
  await typeNote(manager, mine, "Budget worry", "The client may cut the bar");
  await expect(space(mine, "My notes", 1)).toBeChecked();
  await expect(space(mine, "Company", 1)).toBeVisible();
  await expect(mine.getByText("Personal", { exact: true })).toBeVisible();
  // Nothing moves a note to the other space.
  expect(await optionTexts(mine.getByRole("combobox", { name: "Note menu" }))).toEqual(["Rename", "Delete"]);
  await manager.reload();
  await space(mine, "My notes", 1).click();
  await expect(noteText(mine, "Budget worry")).toHaveText("The client may cut the bar");
  await manager.context().close();

  // The Admin, and someone else who opens every event.
  const marketer = await openAs(browser, "marketing");
  for (const other of [page, marketer]) {
    await other.goto(path);
    const card = notesCard(other);
    await expect(space(card, "Company", 1)).toBeChecked();
    await expect(card).toContainText("Gate code 4411");
    await space(card, "My notes", 0).click();
    await expect(card.getByText("No personal notes yet")).toBeVisible();
    await expect(other.getByText("Budget worry")).toHaveCount(0);
  }
  await marketer.context().close();
});

test("the editor has six controls and saves by itself, also when the person leaves right after typing", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(path);
  const card = notesCard(page);
  const toolbar = card.getByRole("toolbar", { name: "Event notes formatting" });
  await expect(toolbar.getByRole("button")).toHaveCount(6);
  for (const name of ["Bold", "Italic", "Underline", "Bulleted list", "Numbered list", "Link"])
    await expect(toolbar.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /^save/i })).toHaveCount(0);

  const editor = noteText(card, "Event notes");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  const bold = toolbar.getByRole("button", { name: "Bold", exact: true });
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await typeNote(page, card, "Event notes", "Side door");
  await expect(editor).toContainText("Side door");
  const savedAt = await card.getByRole("status").innerText();
  await page.reload();
  await expect(editor.locator("p")).toHaveText(["Gate code 4411", "Side door"]);
  await expect(card.getByRole("status")).toHaveText(savedAt);

  // No question and nothing lost on the way out.
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" then freight elevator");
  await page.getByRole("link", { name: "← All events" }).click();
  await expect(page).toHaveURL(/#\/events\/overview$/);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.goto(path);
  await expect(editor).toContainText("Side door then freight elevator");
});

test("History lists two people's sessions, views the older version and restores it as a new entry", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed("Gate code 4410");
  const manager = await openAs(browser, "sales_manager");
  await manager.goto(path);
  await typeNote(manager, notesCard(manager), "Event notes", ", ring twice");
  await manager.context().close();

  await page.goto(path);
  const card = notesCard(page);
  const editor = noteText(card, "Event notes");
  await expect(editor).toHaveText("Gate code 4410, ring twice");
  await typeNote(page, card, "Event notes", " and wait");
  await card.getByRole("button", { name: "History" }).click();
  const dialog = page.getByRole("dialog", { name: "History · Event notes" });
  const entries = dialog.getByRole("list", { name: "Versions" }).getByRole("listitem");
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText("Test Admin");
  await expect(entries.first()).toContainText("Current");
  await expect(entries.first()).toContainText(/Today, .+ · \d+ saves?/);
  await expect(entries.nth(1)).toContainText(personOf("sales_manager").name);
  await expect(entries.nth(2)).toContainText("Created the note");
  // The current text has nothing to restore.
  await expect(entries.first().getByRole("button")).toHaveText(["View"]);
  await expectNoCrowding(entries.nth(1));

  await entries.nth(1).getByRole("button", { name: "View" }).click();
  const view = page.getByRole("dialog", { name: /^Version from/ });
  await expect(view.locator(".note-doc-view")).toHaveText("Gate code 4410, ring twice");
  await view.getByRole("button", { name: "Close", exact: true }).click();
  await entries.nth(1).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(entries).toHaveCount(4);
  await expect(entries.first()).toContainText("Restored a version from");
  await expect(entries.first()).toContainText("Current");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(editor).toHaveText("Gate code 4410, ring twice");
  await page.reload();
  await expect(editor).toHaveText("Gate code 4410, ring twice");
});

test("someone who only reads events reads Company without an editor and writes notes of their own", async ({ browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  const reader = await openAs(browser, "marketing");
  await reader.goto(path);
  const card = notesCard(reader);
  await expect(card.locator(".note-doc-view")).toHaveText("Gate code 4411");
  await expect(card.getByRole("textbox")).toHaveCount(0);
  await expect(card.getByRole("toolbar")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "New note" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "History" })).toBeVisible();
  await space(card, "My notes", 0).click();
  await newNote(reader, card, "Photo list");
  await typeNote(reader, card, "Photo list", "The arch before guests arrive");
  await reader.reload();
  await space(card, "My notes", 1).click();
  await expect(noteText(card, "Photo list")).toHaveText("The arch before guests arrive");
  await reader.context().close();
});

test("a second Company note opens by its title, is deleted with a question, and Undo brings it back", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(path);
  const card = notesCard(page);
  await newNote(page, card, "Load-in");
  await typeNote(page, card, "Load-in", "Ramp at the back");
  const titles = card.getByRole("tablist", { name: "Notes" }).getByRole("tab");
  await expect(titles).toHaveText(["Load-in", "Event notes"]);
  await titles.filter({ hasText: "Event notes" }).click();
  await expect(noteText(card, "Event notes")).toHaveText("Gate code 4411");

  // Operations shows both, read-only, each under its title.
  await page.goto(`${path}/operations`);
  const view = notesCard(page).locator(".event-notes-text");
  await expect(view.locator("strong")).toHaveText(["Event notes", "Load-in"]);
  for (const text of ["Gate code 4411", "Ramp at the back"]) await expect(view).toContainText(text);
  await expect(notesCard(page).getByRole("textbox")).toHaveCount(0);

  await page.goto(path);
  await titles.filter({ hasText: "Load-in" }).click();
  await expect(noteText(card, "Load-in")).toBeVisible();
  await choose(card.getByRole("combobox", { name: "Note menu" }), { label: "Delete" });
  await answerDialog(page, "Delete");
  await expect(space(card, "Company", 1)).toBeVisible();
  await expect(titles).toHaveText(["Event notes"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(space(card, "Company", 2)).toBeVisible();
});

test("at 390px a note opens over the whole screen with its toolbar at the foot and History in reach", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed();
  await page.goto(path);
  const card = notesCard(page);
  await expect(card.getByRole("toolbar")).toHaveCount(0);
  await card.getByRole("list", { name: "Notes" }).getByRole("button", { name: /^Event notes/ }).click();
  const sheet = page.getByRole("dialog").filter({ has: page.getByRole("textbox", { name: "Note title" }) });
  await expect.poll(async () => {
    const box = await sheet.boundingBox();
    return box && [box.x, box.y, box.width, box.height].map(Math.round);
  }).toEqual([0, 0, 390, 844]);
  const text = (await noteText(sheet, "Event notes").boundingBox())!;
  const bold = (await sheet.getByRole("button", { name: "Bold", exact: true }).boundingBox())!;
  expect(bold.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
  expect(Math.round(bold.width)).toBeGreaterThanOrEqual(44);
  expect(Math.round(bold.height)).toBeGreaterThanOrEqual(44);
  await expectNoCrowding(sheet);
  await typeNote(page, sheet, "Event notes", ", ring twice");

  await sheet.getByRole("button", { name: "History" }).click();
  const history = page.getByRole("dialog", { name: "History · Event notes" });
  await expect(history.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(2);
  await history.getByRole("button", { name: "Close dialog" }).click();
  await expect(history).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await card.getByRole("list", { name: "Notes" }).getByRole("button", { name: /^Event notes/ }).click();
  await expect(noteText(sheet, "Event notes")).toHaveText("Gate code 4411, ring twice");
});

test("the Notes card at 1280×800 is uncrowded, also with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await browserDb(async (db) => {
    for (const title of ["Load-in", "Parking and shuttle plan", "Rain plan", "Family table", "Toast order"])
      await insertNote(db, { title, text: `${title}: to confirm`, eventId: fallGala().id });
  });
  await page.goto(path);
  await expect(notesCard(page).getByRole("combobox", { name: "More notes" })).toHaveText("More · 1");
  await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
  await expectNoCrowding(notesCard(page));
  await startEditing(page);
  await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
  await expectNoCrowding(notesCard(page));
  await cancelEditing(page);
});

test("neither Edit nor New event has Transportation, Guest allergies or internal notes boxes", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed(null);
  await page.goto(path);
  await editEvent(page);
  for (const name of [/Transportation/, /Guest allergies/, /^Internal/]) await expect(page.getByRole("textbox", { name })).toHaveCount(0);
  await cancelEvent(page);

  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  await expect(form.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
  for (const text of ["Transportation notes", "Internal notes", "Guest allergies & dietary restrictions"]) await expect(form.getByText(text)).toHaveCount(0);
});

test("the tab says Ace CRM on the home page and after moving to another page", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed(null);
  await page.goto("/#/");
  await expect(page).toHaveTitle("Ace CRM");
  await page.goto(path);
  await expect(page.getByRole("heading", { name: fallGala().title, level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Ace CRM");
});

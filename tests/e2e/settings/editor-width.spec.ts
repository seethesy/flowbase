import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { editorBar, editPage, saveChanges, startEditing } from "../live-edit";
import { editEvent, eventHeader, saveEvent } from "../event-page";
import { notesCard, noteText, typeNote } from "../notes-card";
import { noteFromText } from "../../../shared/notes";
import * as s from "../../../worker/db/schema";

// No page editing on phones and tablets: the page editor (Edit page) needs a
// window at least 1024px wide. Narrowing while editing keeps the edits and
// shows a bar; other editing (a record's Edit, Notes) works at any width.

const PATH = "/#/inventory/photos";
const words = (page: Page, text: string) => page.locator(".page-zoom").getByText(text, { exact: true });
const editText = (page: Page) => page.getByRole("dialog", { name: "Edit Text" });
const narrowBar = (page: Page) => editorBar(page).getByRole("alert").filter({ hasText: "Editing needs a wider window" });

test("no Edit page button at 1023px; it shows at 1024px", async ({ page }) => {
  await page.setViewportSize({ width: 1023, height: 800 });
  await page.goto(PATH);
  await expect(page.getByText("Upload Photos", { exact: true }).first()).toBeVisible();
  await expect(editPage(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(editPage(page)).toBeVisible();
});

test("at 768px neither the address nor a key press opens the page editor", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto(PATH);
  await expect(page.getByText("Upload Photos", { exact: true }).first()).toBeVisible();
  await page.goto(`${PATH}?edit=1`);
  await page.keyboard.press("e");
  await page.keyboard.press("Control+e");
  await expect(editPage(page)).toHaveCount(0);
  await expect(editorBar(page)).toHaveCount(0);
});

test("narrowing to 800px with unsaved edits shows the bar, and Save saves them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
  await startEditing(page);
  await words(page, "Upload Photos").first().dblclick();
  await editText(page).getByRole("textbox", { name: "Text" }).fill("Add photos");
  await editText(page).getByRole("button", { name: "Done" }).click();
  await expect(editorBar(page).getByText("1 unsaved change")).toBeVisible();
  await expect(narrowBar(page)).toHaveCount(0);
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(narrowBar(page)).toHaveText("Editing needs a wider window. Widen the window, or Save or Cancel.");
  await expect(editorBar(page).getByText("1 unsaved change")).toBeVisible();
  await saveChanges(page).click();
  await page.getByRole("menuitem", { name: "Save and Exit" }).click();
  await expect(editorBar(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Add photos", { exact: true }).first()).toBeVisible();
});

test("an event's Edit and its Notes still work at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), eventNotes: noteFromText("Gate code 4411") }] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(editPage(page)).toHaveCount(0);
  await editEvent(page);
  await eventHeader(page).getByRole("textbox", { name: "Event name" }).fill("Fall gala dinner");
  await saveEvent(page);
  await expect.poll(async () => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, fallGala().id))))[0].title).toBe("Fall gala dinner");
  const openNote = () => notesCard(page).getByRole("list", { name: "Notes" }).getByRole("button", { name: /^Event notes/ }).click();
  const sheet = page.getByRole("dialog");
  await openNote();
  await typeNote(page, sheet, "Event notes", ". Loading dock on the left.");
  await page.reload();
  await openNote();
  await expect(noteText(sheet, "Event notes")).toHaveText("Gate code 4411. Loading dock on the left.");
});

// The changed control at 1280×800, with the editor open.
test("the editor's top bar is uncrowded at 1280×800 and shows no narrow-window bar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
  await startEditing(page);
  await expect(narrowBar(page)).toHaveCount(0);
  await expectNoCrowding(editorBar(page));
});

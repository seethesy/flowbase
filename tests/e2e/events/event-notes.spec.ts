import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { paragraphsDoc } from "../../../shared/rich-text-plain";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { cancelEvent, editEvent, saveEvent } from "../event-page";

// The event's Notes card is one rich-text block with no built-in
// headings, on the event page and its Operations page. Transportation and Guest
// allergies are no longer fields. The tab says "Ace CRM". Invented
// data only.
const notesCard = (page: import("@playwright/test").Page) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: "Notes", exact: true }) }).first();

test("the page's Edit turns Notes into one editor; a heading, bold, underline and a list show after a reload", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const notes = notesCard(page);
  // The empty card's dashed box.
  await expect(notes.locator(".empty-box")).toContainText("No notes yet");
  await expect(notes.locator(".empty-box")).toContainText("Press Edit to add some.");
  await expect(notes.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await editEvent(page);
  // One editor, no field labels inside the card.
  await expect(notes.getByRole("textbox")).toHaveCount(1);
  for (const label of ["Transportation", "Internal", "Guest allergies & dietary restrictions"])
    await expect(notes.getByText(label, { exact: true })).toHaveCount(0);
  const editor = notes.getByRole("textbox", { name: "Event notes" });
  const toolbar = notes.getByRole("toolbar", { name: "Event notes formatting" });
  // Each toolbar press is awaited until the editor shows it, so typing never
  // races the toggle.
  const press = async (name: string, pressed: boolean) => {
    const button = toolbar.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", String(pressed));
  };
  await editor.click();
  await press("Heading 2", true);
  await page.keyboard.type("Load-in");
  await page.keyboard.press("Enter");
  await press("Bold", true);
  await page.keyboard.type("Side door");
  await expect(editor.locator("strong")).toHaveText("Side door");
  await press("Bold", false);
  await page.keyboard.type(" then ");
  await press("Underline", true);
  await page.keyboard.type("freight elevator");
  await expect(editor.locator("u")).toHaveText("freight elevator");
  await press("Underline", false);
  await page.keyboard.press("Enter");
  await press("Bulleted list", true);
  await page.keyboard.type("Linens");
  await expect(editor.locator("ul > li")).toHaveText("Linens");
  await saveEvent(page);
  await expect(notes.getByRole("textbox")).toHaveCount(0);

  await page.reload();
  const view = notesCard(page).locator(".event-notes-text");
  await expect(view.locator("h2")).toHaveText("Load-in");
  await expect(view.locator("strong")).toHaveText("Side door");
  await expect(view.locator("u")).toHaveText("freight elevator");
  await expect(view.locator("ul > li")).toHaveText("Linens");
});

test("the carried-over notes show with their bold lines, and Operations shows the same block", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  // The block the migration builds from Internal, Transportation and Guest allergies.
  const carried = {
    type: "doc",
    content: [
      ...paragraphsDoc("Menu tasting on Tuesday\nConfirm linens")!.content!,
      { type: "paragraph", content: [{ type: "text", text: "Transportation", marks: [{ type: "bold" }] }] },
      ...paragraphsDoc("Van leaves at 3")!.content!,
      { type: "paragraph", content: [{ type: "text", text: "Guest allergies & dietary restrictions", marks: [{ type: "bold" }] }] },
      ...paragraphsDoc("Two vegan guests")!.content!,
    ],
  };
  await browserDb((db) => db.update(s.events).set({ eventNotes: carried }).where(eq(s.events.id, fallGala().id)));
  await page.goto(`/#/events/${fallGala().id}`);
  const view = notesCard(page).locator(".event-notes-text");
  await expect(view.locator("strong")).toHaveText(["Transportation", "Guest allergies & dietary restrictions"]);
  for (const text of ["Menu tasting on Tuesday", "Confirm linens", "Van leaves at 3", "Two vegan guests"]) await expect(view).toContainText(text);

  // The event page edits the block; Operations shows the same block
  // read-only, as its first card.
  await editEvent(page);
  const editor = notesCard(page).getByRole("textbox", { name: "Event notes" });
  await expect(editor).toContainText("Van leaves at 3");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Ramp at the back");
  await saveEvent(page);
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(notesCard(page).locator(".event-notes-text")).toContainText("Ramp at the back");
  await expect(notesCard(page).getByRole("textbox")).toHaveCount(0);
});

test("Transportation and Guest allergies are no longer fields", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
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
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/");
  await expect(page).toHaveTitle("Ace CRM");
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: fallGala().title, level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Ace CRM");
});

test("the Notes card's editor at 1280×800 with the page editor open is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  // The toolbar's new Underline button fits beside the others (the toolbar's
  // own spacing is 2px between buttons).
  const toolbar = notesCard(page).getByRole("toolbar", { name: "Event notes formatting" });
  await expect(toolbar.getByRole("button", { name: "Underline" })).toBeVisible();
  await expectNoCrowding(toolbar, 2);
  await cancelEvent(page);
  await startEditing(page);
  await expect(notesCard(page)).toBeVisible();
  await expectNoCrowding(notesCard(page).locator(".event-notes-body"));
});

test("the Notes card's History lists each person's edits and restores the earlier notes", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  // An earlier edit by someone else, two hours ago.
  const manager = seedUsers.find((user) => user.role === "sales_manager")!;
  const earlier = paragraphsDoc("Gate code 4411");
  await browserDb(async (db) => {
    await db.update(s.events).set({ eventNotes: earlier }).where(eq(s.events.id, fallGala().id));
    await db.insert(s.auditLog).values({
      entityType: "event", entityId: fallGala().id, action: "update",
      changes: { eventNotes: { before: null, after: earlier } }, createdBy: manager.id, createdAt: new Date(Date.now() - 2 * 60 * 60_000),
    });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const editor = notesCard(page).getByRole("textbox", { name: "Event notes" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Gate code 4412");
  await saveEvent(page);
  await expect(notesCard(page).locator(".event-notes-text")).toHaveText("Gate code 4412");

  await notesCard(page).getByRole("button", { name: "History" }).click();
  const dialog = page.getByRole("dialog", { name: "History: Event notes" });
  const entries = dialog.getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Edited the notes");
  await expect(entries.first()).not.toContainText(manager.name);
  await expect(entries.nth(1)).toContainText(manager.name);
  await expectNoCrowding(entries.first());
  await entries.nth(1).getByRole("button", { name: "View" }).click();
  const view = page.getByRole("dialog", { name: /^Version from/ });
  await expect(view.locator(".note-doc-view")).toHaveText("Gate code 4411");
  await view.getByRole("button", { name: "Close" }).click();
  await entries.nth(1).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText("Restored a version from");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(notesCard(page).locator(".event-notes-text")).toHaveText("Gate code 4411");
});

test("the Notes card's History at 1280×800 with the page editor open is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await startEditing(page);
  const card = page.locator('[data-block-id="event-notes"]').first();
  await expect(card.getByRole("button", { name: "History" })).toBeVisible();
  await expectNoCrowding(card.locator(".section-heading").first());
});

import { test, expect, databaseTest, mockBrowserAuth, type Page } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { emptyLayout, type LayoutDoc } from "../../../shared/layout";
import { noteFromText } from "../../../shared/notes";
import { browserDb, insertNote } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { nameNote, newTabNote, noteText, openAs, space, typeNote } from "../notes-card";

// Notes docs: the Notes tab on Staffing, Marketing and Documents with its
// Company notes and each person's own, a note's page, the pinned Notes cards,
// and a live-edit Note edited in normal mode by the role the Admin picked.
// Synthetic titles and text only.
const headings = ["staffing", "marketing", "documents"] as const;
const list = (page: Page) => page.locator("section.notes-list");
const rowsOf = (page: Page) => list(page).getByRole("list", { name: "Notes" }).getByRole("listitem");
const notePage = (page: Page) => page.locator('[data-block-id="note"]');

test("the Notes tabs list the same docs, and the pinned one fills every Notes card", async ({ page }) => {
  await newTabNote(page, "documents", "Kitchen rules");
  const kitchenNote = page.url();
  // The note page keeps Linked records in its rail.
  await expect(page.locator('[data-block-id="linked-records"]')).toContainText("Not placed on a page.");
  await expect(page.locator(".page-heading").getByText("Pinned", { exact: true })).toHaveCount(0);
  await newTabNote(page, "documents", "Bar rules");

  // The same list on Marketing: pin Kitchen rules there.
  await page.goto("/#/marketing/notes");
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: "Kitchen rules" }).getByRole("button", { name: "Pin" }).click();
  await expect(rows.first()).toContainText("Kitchen rules");
  await expect(rows.first()).toContainText("Pinned");

  // Marketing › Overview no longer holds the pinned Notes card.
  for (const path of ["/#/documents/overview", "/#/staffing/schedule"]) {
    await page.goto(path);
    await expect(page.locator(".note-doc-heading h3")).toHaveText("Kitchen rules");
  }
  // Its page shows Pinned beside the title, and Linked records says where it shows.
  await page.goto(kitchenNote);
  await expect(page.locator(".page-heading").getByText("Pinned", { exact: true })).toBeVisible();
  await expect(page.locator('[data-block-id="linked-records"]')).toContainText("Shows in the Notes cards (pinned)");

  // Pinning another swaps it, seen from Staffing.
  await page.goto("/#/staffing/notes");
  await rows.filter({ hasText: "Bar rules" }).getByRole("button", { name: "Pin" }).click();
  await expect(rows.first()).toContainText("Bar rules");
  await expect(rows.filter({ hasText: "Kitchen rules" })).not.toContainText("Pinned");
  await page.goto("/#/documents/overview");
  await expect(page.locator(".note-doc-heading h3")).toHaveText("Bar rules");

  // Rename, then delete with Undo.
  await page.goto("/#/documents/notes");
  await rows.filter({ hasText: "Kitchen rules" }).getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("New Title for Kitchen rules").fill("Kitchen house rules");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rows.filter({ hasText: "Kitchen house rules" })).toHaveCount(1);
  // The row's Delete is outlined red, not filled.
  const noteDelete = rows.filter({ hasText: "Kitchen house rules" }).getByRole("button", { name: "Delete" });
  await expect(noteDelete).toHaveClass(/btn-danger-outline/);
  await expect(noteDelete).not.toHaveClass(/btn-danger(\s|$)/);
  await noteDelete.click();
  await expect(rows).toHaveCount(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(2);
  await page.goto("/#/marketing/notes");
  await expect(rows.filter({ hasText: "Kitchen house rules" })).toHaveCount(1);
});

test("a Note the Admin let Marketing edit is edited in normal mode, and saves by itself and with Ctrl+S", async ({ page }) => {
  const layout: LayoutDoc = {
    ...emptyLayout(),
    blocks: [{ kind: "text", id: "note-1", variant: "note", text: "Post on Fridays", noteTitle: "Socials plan", editRoles: ["marketing"], x: 0, y: 0, w: 1, h: 1 }],
  };
  await browserDb((db) => db.insert(s.uiLayout).values({ pageKey: "marketing.socials", layout }));
  const marketer = seedUsers.find((user) => user.role === "marketing")!;
  await mockBrowserAuth(page, { userId: marketer.id });
  await page.goto("/#/marketing/socials");
  const note = page.locator("[data-note-id]");
  await expect(noteText(note, "Socials plan")).toHaveText("Post on Fridays");
  await typeNote(page, note, "Socials plan", " and Tuesdays");
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/api/notes/") && response.ok());
  await page.keyboard.type(".");
  await page.keyboard.press("ControlOrMeta+s");
  await saved;
  await page.reload();
  await expect(noteText(note, "Socials plan")).toHaveText("Post on Fridays and Tuesdays.");
});

// A Company note's history is read from its audit log: one made by a sales
// manager and changed by them two hours later.
async function noteWithHistory(editRoles: string[] | null) {
  const id = crypto.randomUUID();
  const author = seedUsers.find((user) => user.role === "sales_manager")!;
  const hour = 60 * 60_000;
  await browserDb(async (db) => {
    await db.insert(s.notesDocs).values({ id, title: "Opening checklist", content: noteFromText("Unlock the side door"), editRoles, createdBy: author.id, updatedBy: author.id });
    await db.insert(s.auditLog).values([
      { entityType: "notes_doc", entityId: id, action: "create", changes: { content: { before: null, after: noteFromText("Unlock the front door") } }, createdBy: author.id, createdAt: new Date(Date.now() - 3 * hour) },
      { entityType: "notes_doc", entityId: id, action: "update", changes: { content: { before: noteFromText("Unlock the front door"), after: noteFromText("Unlock the side door") } }, createdBy: author.id, createdAt: new Date(Date.now() - hour) },
    ]);
  });
  return id;
}

test("a note's History views an older version and restores it, and the restore can be undone", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await noteWithHistory(null);
  await page.goto(`/#/notes/${id}`);
  const open = notePage(page).getByRole("button", { name: "History" });
  await open.click();
  const history = page.getByRole("dialog", { name: "History · Opening checklist" });
  const entries = history.getByRole("list", { name: "Versions" }).getByRole("listitem");
  const close = () => history.getByRole("button", { name: "Close", exact: true }).click();
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("1 save");
  await expect(entries.first()).toContainText("Current");
  await expect(entries.nth(1)).toContainText("Created the note");
  await entries.nth(1).getByRole("button", { name: "View" }).click();
  const view = page.getByRole("dialog", { name: /^Version From/ });
  await expect(view.locator(".note-doc-view")).toHaveText("Unlock the front door");
  await view.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(view).toHaveCount(0);
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText("Restored a version from");
  await close();
  const body = noteText(notePage(page), "Opening checklist");
  await expect(body).toHaveText("Unlock the front door");
  // Restoring the entry before it brings the newer text back.
  await open.click();
  await entries.nth(1).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(entries).toHaveCount(4);
  await expectNoCrowding(entries.nth(1));
  await close();
  await expect(body).toHaveText("Unlock the side door");
  // 1280×800 with the page editor open.
  await startEditing(page);
  await expectNoCrowding(notePage(page));
});

// databaseTest: `test` signs in as the Admin first, and the first sign-in sticks.
databaseTest("someone who reads a note opens its History from the Notes tab and views versions, with no Restore", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await noteWithHistory(["admin"]);
  const marketer = seedUsers.find((user) => user.role === "marketing")!;
  await mockBrowserAuth(page, { userId: marketer.id });
  await page.goto("/#/marketing/notes");
  const row = rowsOf(page).filter({ hasText: "Opening checklist" });
  await expect(row.getByRole("button", { name: "History" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Rename" })).toHaveCount(0);
  await row.getByRole("button", { name: "History" }).click();
  const dialog = page.getByRole("dialog", { name: "History · Opening checklist" });
  const entries = dialog.getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "View" })).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
  await expectNoCrowding(entries.first());
  await entries.nth(1).getByRole("button", { name: "View" }).click();
  const view = page.getByRole("dialog", { name: /^Version From/ });
  await expect(view.locator(".note-doc-view")).toHaveText("Unlock the front door");
  await expect(view.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
});

test("each Notes tab has the switch: the same Company notes, and a personal note only on its own tab, for its author", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await browserDb(async (db) => {
    await insertNote(db, { title: "Bar rules", text: "Two drinks a guest", pinned: true });
    await insertNote(db, { title: "Kitchen rules", text: "Hairnets on" });
  });
  const manager = await openAs(browser, "sales_manager");
  await manager.goto("/#/staffing/notes");
  await space(list(manager), "My Notes", 0).click();
  await expect(list(manager).getByText("No personal notes yet")).toBeVisible();
  await manager.getByRole("button", { name: "New Note" }).click();
  await expect(manager).toHaveURL(/#\/notes\/[0-9a-f-]+$/);
  await nameNote(manager, "Shift swaps");
  await typeNote(manager, notePage(manager), "Shift swaps", "Ask Sam about Sunday");
  await expect(manager.locator(".page-heading").getByText("Personal", { exact: true })).toBeVisible();
  await expect(manager.locator('[data-block-id="linked-records"]')).toContainText("On Staffing › Notes");
  const address = manager.url();

  // Each tab opens on Company; then its My Notes.
  const myNotes = async (heading: string, mine: number) => {
    await manager.goto(`/#/${heading}/notes`);
    await expect(space(list(manager), "Company", 2)).toBeChecked();
    await expect(rowsOf(manager)).toHaveText([/^Bar rules/, /^Kitchen rules/]);
    await space(list(manager), "My Notes", mine).click();
  };
  for (const heading of headings.filter((heading) => heading !== "staffing")) {
    await myNotes(heading, 0);
    await expect(list(manager).getByText("No personal notes yet")).toBeVisible();
  }
  // The manager's one personal note is under Staffing.
  await myNotes("staffing", 1);
  await expect(rowsOf(manager)).toHaveText([/^Shift swaps/]);
  await expect(rowsOf(manager).getByRole("button")).toHaveText(["History", "Rename", "Delete"]);
  await manager.context().close();

  // The Admin and someone else: no such note on the tab, and nothing at its address.
  const marketer = await openAs(browser, "marketing");
  for (const other of [page, marketer]) {
    await other.goto("/#/staffing/notes");
    await space(list(other), "My Notes", 0).click();
    await expect(list(other).getByText("No personal notes yet")).toBeVisible();
    await other.goto(address);
    await expect(other.getByRole("heading", { name: "Page Not Found", level: 1 })).toBeVisible();
    await expect(other.getByText("Shift swaps")).toHaveCount(0);
  }
  await marketer.context().close();
});

test("a note's page has the card's six controls, saves by itself and opens History", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await newTabNote(page, "marketing", "Autumn plan");
  const toolbar = notePage(page).getByRole("toolbar", { name: "Autumn plan Formatting" });
  await expect(toolbar.getByRole("button")).toHaveCount(6);
  await expect(notePage(page).getByRole("button", { name: /^save/i })).toHaveCount(0);
  await typeNote(page, notePage(page), "Autumn plan", "Pumpkin tasting in October");
  await page.reload();
  await expect(noteText(notePage(page), "Autumn plan")).toHaveText("Pumpkin tasting in October");
  await expect(notePage(page).getByRole("status")).toHaveText(/^Saved at \d/);
  await notePage(page).getByRole("button", { name: "History" }).click();
  await expect(page.getByRole("dialog", { name: "History · Autumn plan" }).getByRole("listitem")).toHaveCount(2);
});

test("Marketing › Notes at 1280×800 with the page editor open is uncrowded, its Tab notes above the list", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await browserDb(async (db) => {
    await insertNote(db, { title: "Bar rules", text: "Two drinks a guest", pinned: true });
    await insertNote(db, { title: "Kitchen rules", text: "Hairnets on" });
  });
  await page.goto("/#/marketing/notes");
  await expect(page.getByRole("heading", { name: "Tab Notes" })).toBeVisible();
  await expect(rowsOf(page)).toHaveCount(2);
  await startEditing(page);
  await expect(rowsOf(page)).toHaveCount(2);
  await expectNoCrowding(list(page));
  await cancelEditing(page);
});

import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { emptyLayout, type LayoutDoc } from "../../../shared/layout";
import { noteFromText } from "../../../shared/notes";
import { browserDb } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Notes docs (FLOW-355/356): the Notes tab on Staffing, Marketing and
// Documents, the pinned Notes cards, and a live-edit Note edited in normal
// mode by the role the Admin picked. Synthetic titles and text only.

test("the Notes tabs list the same docs, and the pinned one fills every Notes card (FLOW-356, FLOW-355 AC4)", async ({ page }) => {
  await page.goto("/#/documents/notes");
  const title = page.getByLabel("New note title");
  await title.fill("Kitchen rules");
  await page.getByRole("button", { name: "New note" }).click();
  await expect(page).toHaveURL(/#\/notes\/[0-9a-f-]+$/);
  const kitchenNote = page.url();
  // FLOW-607: the note page keeps Linked records and History in its rail.
  await expect(page.locator('[data-block-id="linked-records"]')).toContainText("Not placed on a page.");
  await expect(page.locator('[data-block-id="history"]')).toContainText("Last edited by");
  await expect(page.locator(".page-heading").getByText("Pinned", { exact: true })).toHaveCount(0);
  await page.goto("/#/documents/notes");
  await title.fill("Bar rules");
  await page.getByRole("button", { name: "New note" }).click();
  await expect(page).toHaveURL(/#\/notes\/[0-9a-f-]+$/);

  // The same list on Marketing: pin Kitchen rules there.
  await page.goto("/#/marketing/notes");
  const rows = page.getByRole("list", { name: "Notes" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: "Kitchen rules" }).getByRole("button", { name: "Pin" }).click();
  await expect(rows.first()).toContainText("Kitchen rules");
  await expect(rows.first()).toContainText("Pinned");

  // FLOW-851: Marketing › Overview no longer holds the pinned Notes card.
  for (const path of ["/#/documents/overview", "/#/staffing/schedule"]) {
    await page.goto(path);
    await expect(page.locator(".note-doc-heading h3")).toHaveText("Kitchen rules");
  }
  // Its page shows Pinned beside the title, and Linked records says where it shows.
  await page.goto(kitchenNote);
  await expect(page.locator(".page-heading").getByText("Pinned", { exact: true })).toBeVisible();
  await expect(page.locator('[data-block-id="linked-records"]')).toContainText("Shows in the Notes cards (pinned)");

  // Pinning another swaps it (AC3), seen from Staffing.
  await page.goto("/#/staffing/notes");
  await rows.filter({ hasText: "Bar rules" }).getByRole("button", { name: "Pin" }).click();
  await expect(rows.first()).toContainText("Bar rules");
  await expect(rows.filter({ hasText: "Kitchen rules" })).not.toContainText("Pinned");
  await page.goto("/#/documents/overview");
  await expect(page.locator(".note-doc-heading h3")).toHaveText("Bar rules");

  // Rename, then delete with Undo (AC2).
  await page.goto("/#/documents/notes");
  await rows.filter({ hasText: "Kitchen rules" }).getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("New title for Kitchen rules").fill("Kitchen house rules");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rows.filter({ hasText: "Kitchen house rules" })).toHaveCount(1);
  // FLOW-738: the row's Delete is outlined red, not filled.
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

test("a Note the Admin let Marketing edit is edited in normal mode, autosaved and saved with Ctrl+S (FLOW-355 AC1, AC2)", async ({ page }) => {
  const layout: LayoutDoc = {
    ...emptyLayout(),
    blocks: [{ kind: "text", id: "note-1", variant: "note", text: "Post on Fridays", noteTitle: "Socials plan", editRoles: ["marketing"], x: 0, y: 0, w: 1, h: 1 }],
  };
  await browserDb((db) => db.insert(s.uiLayout).values({ pageKey: "marketing.socials", layout }));
  const marketer = seedUsers.find((user) => user.role === "marketing")!;
  await mockBrowserAuth(page, { userId: marketer.id });
  await page.clock.install();
  await page.goto("/#/marketing/socials");
  const editor = page.getByRole("textbox", { name: "Socials plan" });
  await expect(editor).toContainText("Post on Fridays");
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and Tuesdays");
  await expect(page.getByRole("status").filter({ hasText: "Unsaved changes" })).toBeVisible();
  // Autosave after a minute.
  await page.clock.runFor(60_000);
  await expect(page.getByRole("status").filter({ hasText: "Saved at" })).toBeVisible();
  // Ctrl+S saves at once.
  await editor.click();
  await page.keyboard.type(".");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("status").filter({ hasText: "Saved at" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Socials plan" })).toContainText("Post on Fridays and Tuesdays.");
});

// Note History (FLOW-812): a note with an earlier version in its audit log, as
// saved before History existed (AC5).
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

test("a note's History views an older version and restores it, and the restore can be undone (FLOW-812 AC2, AC3, AC5)", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await noteWithHistory(null);
  await page.goto(`/#/notes/${id}`);
  const history = page.locator('[data-block-id="history"]');
  const entries = history.getByRole("list", { name: "Versions" }).getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Edited the body");
  await expect(entries.first()).toContainText("Current");
  await expect(entries.nth(1)).toContainText("Created the note");
  await entries.nth(1).getByRole("button", { name: "View" }).click();
  const view = page.getByRole("dialog", { name: /^Version from/ });
  await expect(view.locator(".note-doc-view")).toHaveText("Unlock the front door");
  await view.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(view).toHaveCount(0);
  const body = page.getByRole("textbox", { name: "Opening checklist" });
  await expect(body).toHaveText("Unlock the front door");
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText("Restored a version from");
  // Restoring the entry before it brings the newer text back.
  await entries.nth(1).getByRole("button", { name: "Restore", exact: true }).click();
  await expect(body).toHaveText("Unlock the side door");
  await expect(entries).toHaveCount(4);
  // 1280×800 with the editor open: the History card's rows don't crowd.
  await startEditing(page);
  await expectNoCrowding(history.locator(".version-history__entry").first());
});

// databaseTest: `test` signs in as the Admin first, and the first sign-in sticks.
databaseTest("someone who reads a note opens its History from the Notes tab and views versions, with no Restore (FLOW-812 AC4)", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await noteWithHistory(["admin"]);
  const marketer = seedUsers.find((user) => user.role === "marketing")!;
  await mockBrowserAuth(page, { userId: marketer.id });
  await page.goto("/#/marketing/notes");
  const row = page.getByRole("list", { name: "Notes" }).getByRole("listitem").filter({ hasText: "Opening checklist" });
  await expect(row.getByRole("button", { name: "History" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Rename" })).toHaveCount(0);
  await row.getByRole("button", { name: "History" }).click();
  const dialog = page.getByRole("dialog", { name: "History: Opening checklist" });
  const entries = dialog.getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "View" })).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
  await expectNoCrowding(entries.first());
  await entries.nth(1).getByRole("button", { name: "View" }).click();
  const view = page.getByRole("dialog", { name: /^Version from/ });
  await expect(view.locator(".note-doc-view")).toHaveText("Unlock the front door");
  await expect(view.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
});

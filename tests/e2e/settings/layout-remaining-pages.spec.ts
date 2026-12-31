import type { Browser, Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { editGrid, halfWidthAndMove } from "./page-grid-helpers";
import { startEditing, saveAndExit, tool } from "../live-edit";
import { newNote, noteText, typeNote } from "../notes-card";

type Entry = { key: string; block: string; name: string };
const blockOf = (entry: Entry) => `.page-grid[data-page-layout="${entry.key}"] > .grid-line > [data-block-id="${entry.block}"]`;

// Makes the block half width and moves it, saves, and sees it moved as someone
// else too. `steps` are a page's own: before the save, and on the other
// person's page.
async function expectMovesAndSaves(
  page: Page,
  browser: Browser,
  path: string,
  entry: Entry,
  steps: { beforeSave?: () => Promise<void>; other?: (other: Page) => Promise<void> } = {},
) {
  await startEditing(page);
  // A second column in its row: the block is half width, then moves.
  await halfWidthAndMove(page, entry.key, entry.name);
  await steps.beforeSave?.();
  await saveAndExit(page);
  await expect(page.locator(blockOf(entry))).toHaveCSS("grid-column-end", "span 1");
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: seedUsers.find((u) => u.role === "sales_manager")!.id });
  await other.goto(path);
  await expect(other.locator(blockOf(entry))).toHaveCSS("grid-column-end", "span 1");
  await steps.other?.(other);
  await context.close();
}

for (const entry of [
  { path: "/#/documents", key: "documents.library", block: "documents-table", name: "Documents" },
  { path: "/#/settings?tab=profile", key: "staff.detail", block: "notification-preferences", name: "Notification Preferences" },
]) {
  test(`${entry.key} moves, saves and keeps its record controls`, async ({ page, browser }) => {
    await page.goto(entry.path);
    await expectMovesAndSaves(page, browser, entry.path, entry);
  });
}

// The SOP and task pages open in columns under a full-width At a glance row
// (the other cards are stacked in the columns), so At a glance is the block
// that sits alone in its row. The task page has no checklist now.
test("sops.detail moves, saves and keeps its record controls", async ({ page, browser }) => {
  const entry = { key: "sops.detail", block: "at-a-glance", name: "At a Glance" };
  await page.goto("/#/sops/new");
  await page.getByLabel("SOP Title", { exact: true }).fill("Sample procedure");
  await page.getByLabel("Category", { exact: true }).fill("Production");
  await page.getByRole("textbox", { name: "SOP Content" }).fill("Keep this record text intact.");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  // Saved: the new SOP's own page (the title input already reads as the heading).
  await expect(page).toHaveURL(/#\/sops\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Sample procedure" })).toBeVisible();
  await expectMovesAndSaves(page, browser, page.url(), entry, {
    // A deleted card stays deleted for everyone and on every SOP. (SOP facts,
    // are the At a glance tiles now.)
    beforeSave: async () => {
      await expect(editGrid(page, entry.key)).toBeVisible();
      await (await tool(page, "Attachments", "Delete Attachments")).click();
      await page.getByRole("dialog", { name: "Delete Attachments?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
    },
    other: async (other) => {
      await expect(other.locator('[data-block-id="attachments"]')).toHaveCount(0);
      await expect(other.getByText("Keep this record text intact.", { exact: true })).toBeVisible();
    },
  });
  await expect(page.getByText("Keep this record text intact.", { exact: true })).toBeVisible();
  // The header's one Edit (no "Edit SOP", no Edit on the card).
  await expect(page.getByRole("button", { name: "Edit SOP", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-block-id="procedure"]').getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  const sopHeader = page.locator('[data-page-header="sops.detail"]');
  await sopHeader.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "SOP Content" }).fill("Changed only through the SOP editor.");
  await sopHeader.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(sopHeader.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByText("Changed only through the SOP editor.", { exact: true })).toBeVisible();
  // A second record inherits the same page layout, while its procedure is its own data.
  await page.goto("/#/sops/new");
  await page.getByLabel("SOP Title", { exact: true }).fill("Another procedure");
  await page.getByLabel("Category", { exact: true }).fill("Kitchen");
  await page.getByRole("textbox", { name: "SOP Content" }).fill("Another record's own procedure.");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/#\/sops\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Another procedure", exact: true })).toBeVisible();
  await expect(page.locator('[data-block-id="attachments"]')).toHaveCount(0);
  await expect(page.locator(blockOf(entry))).toHaveCSS("grid-column-end", "span 1");
});

test("tasks.detail moves, saves and keeps its record controls", async ({ page, browser }) => {
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title", { exact: true }).fill("Sample task");
  await form.getByRole("button", { name: "Create Task" }).click();
  await page.getByRole("link", { name: "Sample task", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sample task" })).toBeVisible();
  await expectMovesAndSaves(page, browser, page.url(), { key: "tasks.detail", block: "at-a-glance", name: "At a Glance" });
  // The Notes card still writes the task's notes (there is no checklist).
  const notes = page.locator('[data-block-id="notes"]').first();
  await newNote(page, notes, "Crate");
  await typeNote(page, notes, "Crate", "Check sample crate");
  await page.reload();
  await expect(noteText(page.locator('[data-block-id="notes"]').first(), "Crate")).toHaveText("Check sample crate");
});

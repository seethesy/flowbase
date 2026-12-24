import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { editGrid, halfWidthAndMove } from "./page-grid-helpers";
import { startEditing, saveAndExit, tool } from "../live-edit";

for (const entry of [
  { path: "/#/documents", key: "documents.library", block: "documents-table", name: "Documents" },
  { path: "/#/settings?tab=profile", key: "notifications.settings", block: "preferences", name: "Notification preferences" },
  // The SOP and task pages open in columns under a full-width At a
  // glance row (the other cards are stacked in the columns), so At a glance is
  // the block that sits alone in its row. The task page has no checklist now.
  { path: "sop", key: "sops.detail", block: "at-a-glance", name: "At a glance" },
  { path: "task", key: "tasks.detail", block: "at-a-glance", name: "At a glance" },
]) {
  test(`${entry.key} moves, saves and keeps its record controls`, async ({ page, browser }) => {
    let path = entry.path;
    if (path === "sop") {
      await page.goto("/#/sops/new");
      await page.getByLabel("SOP title", { exact: true }).fill("Sample procedure");
      await page.getByLabel("Category", { exact: true }).fill("Production");
      await page.getByRole("textbox", { name: "SOP content" }).fill("Keep this record text intact.");
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
      // Saved: the new SOP's own page (the title input already reads as the heading).
      await expect(page).toHaveURL(/#\/sops\/[0-9a-f-]{36}$/);
      await expect(page.getByRole("heading", { name: "Sample procedure" })).toBeVisible();
      path = page.url();
    } else if (path === "task") {
      await page.goto("/#/tasks/all");
      await page.getByRole("button", { name: "New task" }).first().click();
      const form = page.getByRole("dialog");
      await form.getByLabel("Title", { exact: true }).fill("Sample task");
      await form.getByRole("button", { name: "Create task" }).click();
      await page.getByRole("link", { name: "Sample task", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Sample task" })).toBeVisible();
      path = page.url();
    } else await page.goto(path);
    await startEditing(page);
    // A second column in its row: the block is half width, then moves.
    await halfWidthAndMove(page, entry.key, entry.name);
    if (entry.path === "sop") {
      // A deleted card stays deleted for everyone and on every SOP. (SOP facts,
      // are the At a glance tiles now.)
      await expect(editGrid(page, entry.key)).toBeVisible();
      await (await tool(page, "Attachments", "Delete Attachments")).click();
      await page.getByRole("dialog", { name: "Delete Attachments?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
    }
    await saveAndExit(page);
    const selector = `.page-grid[data-page-layout="${entry.key}"] > .grid-line > [data-block-id="${entry.block}"]`;
    await expect(page.locator(selector)).toHaveCSS("grid-column-end", "span 1");
    const context = await browser.newContext();
    const other = await context.newPage();
    await mockBrowserAuth(other, { userId: seedUsers.find((u) => u.role === "sales_manager")!.id });
    await other.goto(path);
    await expect(other.locator(selector)).toHaveCSS("grid-column-end", "span 1");
    if (entry.path === "sop") {
      await expect(other.locator('[data-block-id="attachments"]')).toHaveCount(0);
      await expect(other.getByText("Keep this record text intact.", { exact: true })).toBeVisible();
    }
    await context.close();
    if (entry.path === "sop") {
      await expect(page.getByText("Keep this record text intact.", { exact: true })).toBeVisible();
      // The header's one Edit (no "Edit SOP", no Edit on the card).
      await expect(page.getByRole("button", { name: "Edit SOP", exact: true })).toHaveCount(0);
      await expect(page.locator('[data-block-id="procedure"]').getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
      const sopHeader = page.locator('[data-page-header="sops.detail"]');
      await sopHeader.getByRole("button", { name: "Edit", exact: true }).click();
      await page.getByRole("textbox", { name: "SOP content" }).fill("Changed only through the SOP editor.");
      await sopHeader.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(sopHeader.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
      await expect(page.getByText("Changed only through the SOP editor.", { exact: true })).toBeVisible();
      // A second record inherits the same page layout, while its procedure is its own data.
      await page.goto("/#/sops/new");
      await page.getByLabel("SOP title", { exact: true }).fill("Another procedure");
      await page.getByLabel("Category", { exact: true }).fill("Kitchen");
      await page.getByRole("textbox", { name: "SOP content" }).fill("Another record's own procedure.");
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(page).toHaveURL(/#\/sops\/[0-9a-f-]{36}$/);
      await expect(page.getByRole("heading", { name: "Another procedure", exact: true })).toBeVisible();
      await expect(page.locator('[data-block-id="attachments"]')).toHaveCount(0);
      await expect(page.locator(selector)).toHaveCSS("grid-column-end", "span 1");
    }
    if (entry.path === "task") {
      // The header's Edit still saves the Notes card (there is no checklist).
      const taskHeader = page.locator('[data-page-header="tasks.detail"]');
      const notes = page.locator('[data-block-id="notes"]');
      await taskHeader.getByRole("button", { name: "Edit", exact: true }).click();
      await notes.getByLabel("Task notes").fill("Check sample crate");
      await taskHeader.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(notes.getByText("Check sample crate", { exact: true })).toBeVisible();
    }
  });
}

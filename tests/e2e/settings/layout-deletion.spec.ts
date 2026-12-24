import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb, seedLeads, seedRecords } from "../database";
import { juniper, lead } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { uiLayout, clients, auditLog } from "../../../worker/db/schema";
import type { LayoutDocV1 } from "../../../shared/layout";
import { eq } from "drizzle-orm";
import { editPage, saveAndExit, tool, phoneToggle, openPanel } from "../live-edit";
const edit = (page: Page) => editPage(page).click();
const save = async (page: Page) => {
  await saveAndExit(page);
};
async function remove(page: Page, name: string, permanent = false) {
  // A block on the page is deleted from its mini toolbar; a deleted one for
  // good from the Deleted panel.
  if (permanent) await openPanel(page, "Deleted");
  const button = page.getByRole("button", { name: `${permanent ? "Delete forever" : "Delete"} ${name}`, exact: true });
  // A table or the page subtitle is selected first; its Delete is
  // in its mini toolbar. Page blocks expose Delete through theirs too.
  if (name.endsWith(" table") || name === "Page subtitle") {
    const element = name.endsWith(" table")
      ? page.locator(`[data-layout-table="${name.replace(/ table$/, "")}"]`).first()
      : page.locator("[data-selectable]").and(page.getByRole("group", { name, exact: true })).first();
    await element.focus();
    await element.press("Enter");
    await expect(button).toBeVisible();
  }
  else if (!permanent && !(await button.count())) await tool(page, name, `Delete ${name}`);
  await button.click();
  const dialog = page.getByRole("dialog", { name: `${permanent ? "Delete forever" : "Delete"} ${name}?`, exact: true });
  if (permanent) await expect(dialog.getByText(/This can't be undone/)).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
}
async function saved(pageKey: string) {
  return browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout);
}
for (const entry of [
  { key: "dashboard.home", path: "/#/", id: "my-tasks", name: "My Tasks" },
  // A lead's cards are on the lead's own page.
  { key: "leads.detail", path: "lead", id: "details", name: "Details" },
  { key: "staff.list", path: "/#/staff", id: "list", name: "List" },
]) test(`delete, restore, permanently remove, reset and cancel on ${entry.key}`, async ({ page, browser }) => {
  const record = lead({ name: "Lifecycle record" }); await seedLeads([record]);
  const path = entry.path === "lead" ? `/#/leads/${record.id}` : entry.path;
  // Saved before the page grid (version 1); it reads as a page grid.
  const doc: LayoutDocV1 = { version: 1, tables: {}, fieldBoxes: {}, blocks: [
    { kind: "builtin", id: entry.id, x: 0, y: 0, w: 6, h: 12, style: { background: "#ffffff" }, visibleTo: ["admin", "sales_manager"] },
    // A Note element, read as a Note organizer titled "Note".
    { kind: "text", id: "note-1", variant: "note", text: "Layout note", x: 0, y: 100, w: 6, h: 3 },
    { kind: "card", id: "card-1", x: 6, y: 100, w: 6, h: 8, card: { title: "Lifecycle custom", source: { type: "list", list: "events" }, limit: 5, filters: [], display: { type: "table", columns: [{ key: "title" }] } } },
    // A page keeps its last card, so one stays while the others are deleted.
    { kind: "text", id: "heading-1", variant: "heading", text: "Stays on the page", x: 0, y: 200, w: 12, h: 2 },
  ] };
  await browserDb((db) => db.insert(uiLayout).values({ pageKey: entry.key, layout: doc }));
  await page.goto(path); await edit(page);
  // Save once as a page grid (version 2) before measuring the last saved position.
  await (await phoneToggle(page, entry.name)).click(); await save(page);
  const original = (await saved(entry.key)).blocks.find((b) => b.id === entry.id);
  await edit(page); await remove(page, entry.name);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editPage(page)).toBeVisible();
  expect((await saved(entry.key)).blocks.find((b) => b.id === entry.id)?.deleted).toBeUndefined();
  await edit(page);
  for (const name of [entry.name, "Note", "Lifecycle custom"]) await remove(page, name);
  // The Deleted panel lists them with who deleted them and when.
  const panel = await openPanel(page, "Deleted");
  const tray = panel.getByRole("list", { name: "Deleted on this page" });
  await expect(tray.getByText(/Deleted by/)).toHaveCount(3);
  await expect(panel.getByRole("heading", { name: "Hidden (0)", exact: true }).first()).toBeVisible();
  await save(page);
  const otherContext = await browser.newContext(); const other = await otherContext.newPage();
  await mockBrowserAuth(other, { userId: seedUsers.find((u) => u.role === "sales_manager")!.id });
  await other.goto(path);
  await expect(other.locator(`[data-page-layout="${entry.key}"]`).getByText("Stays on the page")).toBeVisible();
  for (const id of [entry.id, "note-1", "card-1"]) await expect(other.locator(`.page-grid[data-page-layout="${entry.key}"] [data-block-id="${id}"]`)).toHaveCount(0);
  await expect(other.getByRole("button", { name: /Delete|Deleted items|Hidden items/ })).toHaveCount(0);
  await otherContext.close();
  await edit(page); await openPanel(page, "Deleted");
  for (let n = 0; n < 3; n++) await tray.getByRole("button", { name: /^Restore / }).first().click();
  await save(page);
  expect((await saved(entry.key)).blocks.find((b) => b.id === entry.id)).toEqual(original);
  await edit(page);
  for (const name of [entry.name, "Note", "Lifecycle custom"]) await remove(page, name);
  // The editor reopens in its default view: open the Deleted panel again.
  await openPanel(page, "Deleted");
  await expect(panel.getByRole("heading", { name: "Deleted (3)", exact: true }).first()).toBeVisible();
  for (const name of [entry.name, "Note", "Lifecycle custom"]) await remove(page, name, true);
  await save(page);
  const permanent = await saved(entry.key);
  expect(permanent.blocks.find((b) => b.id === entry.id)?.removed).toBe(true);
  expect(permanent.blocks.some((b) => b.id === "note-1" || b.id === "card-1")).toBe(false);
  await page.reload(); await edit(page);
  // This page comes first in the Deleted panel; cards that hold a page of
  // their own (Staff, Timeline, …) follow with their own lists and Reset.
  const thisPage = (await openPanel(page, "Deleted")).getByRole("region", { name: "This page" });
  await expect(thisPage.getByRole("heading", { name: "Deleted (0)", exact: true })).toBeVisible();
  await thisPage.getByRole("button", { name: "Reset this page to the original…", exact: true }).click();
  // The question is the app's centered dialog.
  const reset = page.getByRole("alertdialog", { name: "Reset page layout?" });
  await expect(reset.getByText(/Permanently removed built-in items return/)).toBeVisible();
  await reset.getByRole("button", { name: "Reset", exact: true }).click(); await save(page);
  expect(await saved(entry.key)).toBeUndefined();
  const audits = await browserDb((db) => db.select().from(auditLog).where(eq(auditLog.entityType, "ui_layout")));
  const changes = JSON.stringify(audits);
  for (const action of ["delete", "restore", "permanent-delete"]) expect(changes).toContain(action);
});

test("independent table, section header and optional field deletion preserves the record's data", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  const before = await browserDb((db) => db.select().from(clients));
  await page.goto(`/#/clients/${juniper().id}`); await edit(page);
  await remove(page, "Created");
  await save(page);
  expect((await saved("clients.detail")).fieldBoxes["client-facts"].boxes.find((b) => b.field === "createdAt")?.deleted).toBeTruthy();
  expect(await browserDb((db) => db.select().from(clients))).toEqual(before);
  await page.goto("/#/staff"); await edit(page);
  await remove(page, "staff.staff-directory table"); await save(page);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect((await saved("staff.list")).tables["staff.staff-directory"].deleted).toBeTruthy();
  await edit(page);
  const tray = (await openPanel(page, "Deleted")).getByRole("list", { name: "Deleted on this page" });
  await expect(tray.getByRole("button", { name: /^Restore / })).toHaveCount(1);
  await tray.getByRole("button", { name: /^Restore / }).first().click(); await save(page);
  await expect(page.getByRole("table")).toBeVisible();
});

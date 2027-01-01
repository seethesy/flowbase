import type { Locator, Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedRecords } from "../database";
import { juniper } from "../fixtures";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { startEditing } from "../live-edit";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "../settings/page-grid-helpers";
import { seedUsers } from "../../../worker/db/seed";

// The one empty look: an icon in a soft green circle, one line, the card's
// or table's main action as an outline button, centred; a card keeps its
// size. A filtered table says no rows match and offers Clear filters.

const empty = (scope: Locator) => scope.locator(".empty-state");
const height = async (locator: Locator) => Math.round((await locator.boundingBox())!.height);

async function expectCentred(card: Locator, look: Locator) {
  const [outer, inner] = await Promise.all([card.boundingBox(), look.boundingBox()]);
  const left = inner!.x - outer!.x;
  const right = outer!.x + outer!.width - (inner!.x + inner!.width);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
}

test("an empty All tasks card shows the clipboard, No tasks yet. and New task, at the same height", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // All tasks laid out in a row of its own: the card fills its cell.
  await page.goto("/#/tasks");
  const saved = await putLayout(page, "tasks.dashboard", rowsDoc([row([10000], 4000)], [builtin("all-tasks", 0, 0)]));
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.reload();
  const cell = viewBlock(page, "tasks.dashboard", "all-tasks");
  const card = cell.getByRole("region", { name: "All Tasks" });
  const look = empty(card);
  await expect(look.locator(".empty-state__icon svg.lucide-clipboard-list")).toBeVisible();
  await expect(look.locator(".empty-state__text")).toHaveText("No tasks yet.");
  await expect(look.locator("p")).toHaveCount(1);
  const add = look.getByRole("button", { name: "New Task", exact: true });
  await expect(add).toHaveClass(/btn-outline/);
  await expectCentred(card, look);
  const emptyHeight = await height(cell);

  // The empty card's own New task adds the first one; the card keeps its size.
  await add.click();
  const form = page.getByRole("dialog", { name: "New Task" });
  await form.getByRole("textbox", { name: "Title" }).fill("Confirm the florist");
  await form.getByRole("button", { name: "Create Task" }).click();
  await expect(card.locator("tbody tr")).toHaveCount(1);
  await expect(empty(card)).toHaveCount(0);
  expect(await height(cell)).toBe(emptyHeight);
});

test("Needs approval shows the check and no button", async ({ page }) => {
  await page.goto("/#/tasks");
  const look = empty(page.getByRole("region", { name: "Needs Approval" }));
  await expect(look.locator(".empty-state__icon svg.lucide-check")).toBeVisible();
  await expect(look).toContainText("Nothing is waiting for your approval.");
  await expect(look.getByRole("button")).toHaveCount(0);
});

test("an empty Clients table shows people, No clients yet. and New client", async ({ page }) => {
  await page.goto("/#/sales/network");
  const look = empty(page.locator(".table-card"));
  await expect(look.locator(".empty-state__icon svg.lucide-users")).toBeVisible();
  await expect(look.locator(".empty-state__text")).toHaveText("No clients yet.");
  await look.getByRole("button", { name: "New Client", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New Client" })).toBeVisible();
});

test("a filtered Clients table says no clients match, and Clear filters brings the rows back", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/sales/network");
  const table = page.locator(".table-card");
  await expect(table.getByText("Juniper & Co.")).toBeVisible();
  await page.getByPlaceholder(/Search clients/).fill("nobody by this name");
  const look = empty(table);
  await expect(look.locator(".empty-state__text")).toHaveText("No clients match these filters.");
  await expect(look.locator(".empty-state__icon svg.lucide-search")).toBeVisible();
  await look.getByRole("button", { name: "Clear Filters", exact: true }).click();
  await expect(table.getByText("Juniper & Co.")).toBeVisible();
  await expect(page.getByPlaceholder(/Search clients/)).toHaveValue("");
  await expect(empty(table)).toHaveCount(0);
});

test("someone who can't add clients sees the empty Clients table with no New client", async ({ browser }) => {
  const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
  // A Software Engineer makes Clients read-only for Salespeople.
  const engineer = await openAs(browser, "software_engineer");
  await engineer.goto("/#/developer/roles");
  const cell = engineer.getByLabel("Clients for Salesperson", { exact: true });
  await choose(cell, { label: "Read" });
  await engineer.getByRole("button", { name: "Save Permissions" }).click();
  await expect(engineer.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/sales/network");
  const look = empty(other.locator(".table-card"));
  await expect(look.locator(".empty-state__text")).toHaveText("No clients yet.");
  await expect(other.getByRole("button", { name: "New Client", exact: true })).toHaveCount(0);
  await context.close();

  // The Worker keeps the matrix in memory: put the seeded rule back.
  await choose(cell, { label: "Own" });
  await engineer.getByRole("button", { name: "Save Permissions" }).click();
  await expect(engineer.getByRole("status").filter({ hasText: "Permissions saved" })).toBeVisible();
  await engineer.context().close();
});

for (const [where, path, look] of [
  ["Tasks", "/#/tasks", (p: Page) => empty(p.getByRole("region", { name: "All Tasks" }))],
  ["the Dashboard", "/#/", (p: Page) => empty(p.locator(".dashboard-card")).first()],
] as const) {
  test(`with the editor open at 1280×800 the empty look on ${where} doesn't crowd`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(path);
    await expect(look(page)).toBeVisible();
    await startEditing(page);
    await expectNoCrowding(look(page));
  });
}

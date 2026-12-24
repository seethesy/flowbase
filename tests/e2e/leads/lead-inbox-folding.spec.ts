import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "../settings/page-grid-helpers";
import type { CardFoldConfig } from "../../../shared/layout";

// Sales › Leads is one table, a single-row page: no page Collapse / Expand,
// and its cards don't fold, until an Admin turns either on in live editing.
test.use({ openCards: false, viewport: { width: 1280, height: 800 } });

const foldAll = (page: Page) => page.getByRole("button", { name: /^(Collapse|Expand)$/ });
const reminders = {
  kind: "card", id: "synthetic-card", x: 0, y: 1, w: 1, h: 1,
  card: {
    title: "Reminders", organizer: "card", source: { type: "list", list: "events" }, limit: 1, filters: [],
    display: {
      type: "boxes",
      grid: { rows: [{ height: 120, cols: [10000], merges: [], stacks: [] }] },
      boxes: [{ id: "text-box", kind: "text", text: "Lock the synthetic van.", x: 0, y: 0, w: 1, h: 1 }],
    },
  },
};
// The page with the table and the added card; `fold` is the card's saved
// collapse setting, when someone chose one.
const withCard = (table: string, fold?: CardFoldConfig) =>
  rowsDoc([row([10000], 3000), row([10000], 2000)], [builtin(table, 0, 0), fold ? { ...reminders, fold } : reminders] as never);
const arrows = (page: Page) => page.locator(".section-fold");

test("Sales › Leads has no Collapse or Expand and no fold arrows; a card someone allowed to collapse still folds", async ({ page }) => {
  await seedLeads([lead({ name: "Maya Ortiz" })]);
  await page.goto("/#/leads");
  await expect(page.getByRole("link", { name: "Maya Ortiz", exact: true })).toBeVisible();
  await expect(foldAll(page)).toHaveCount(0);
  await expect(arrows(page)).toHaveCount(0);

  // A saved layout with no collapse choice follows the page: nothing folds.
  expect((await putLayout(page, "leads.inbox", withCard("lead-table"))).status).toBe(200);
  await page.reload();
  const card = viewBlock(page, "leads.inbox", "synthetic-card");
  await expect(card).toContainText("Lock the synthetic van.");
  await expect(page.getByRole("link", { name: "Maya Ortiz", exact: true })).toBeVisible();
  await expect(foldAll(page)).toHaveCount(0);
  await expect(arrows(page)).toHaveCount(0);
  // With no fold wrapper around it, the table's card still fills its cell: it
  // reaches down to the pager, and the pager ends the cell.
  const table = viewBlock(page, "leads.inbox", "lead-table");
  await expect.poll(async () => {
    const [cell, surface, pager] = await Promise.all([table.boundingBox(), table.locator(".table-card").first().boundingBox(), table.locator(".pagination").boundingBox()]);
    if (!cell || !surface || !pager) return null;
    return Math.abs(cell.y + cell.height - pager.y - pager.height) <= 1 && Math.abs(pager.y - surface.y - surface.height) <= 1;
  }).toBe(true);

  // A card someone explicitly allowed to collapse keeps its arrow; the table
  // has none, and the page still offers no Collapse.
  expect((await putLayout(page, "leads.inbox", withCard("lead-table", { allowed: true, start: "open", stamp: "s1" }))).status).toBe(200);
  await page.reload();
  await expect(card).toContainText("Lock the synthetic van.");
  await card.getByRole("button", { name: "Fold Reminders", exact: true }).click();
  await expect(card.getByText("Lock the synthetic van.")).toBeHidden();
  await card.getByRole("button", { name: "Unfold Reminders", exact: true }).click();
  await expect(card.getByText("Lock the synthetic van.")).toBeVisible();
  await expect(arrows(page)).toHaveCount(1);
  await expect(foldAll(page)).toHaveCount(0);

  // With the page's switch saved on as well, Collapse is back.
  expect((await putLayout(page, "leads.inbox", { ...withCard("lead-table", { allowed: true, start: "open", stamp: "s1" }), pageHeader: { foldAll: true } })).status).toBe(200);
  await page.reload();
  await expect(card).toContainText("Lock the synthetic van.");
  await expect(foldAll(page)).toBeVisible();

  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="leads.inbox"]'));
});

test("Sales › Pipeline and an event page, with several rows of cards, keep the control", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/sales/pipeline");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  expect((await putLayout(page, "sales.pipeline", withCard("lead-table"))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, "sales.pipeline", "synthetic-card")).toBeVisible();
  await expect(foldAll(page)).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(foldAll(page)).toBeVisible();
});

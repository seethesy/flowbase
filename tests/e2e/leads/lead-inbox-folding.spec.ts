import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "../settings/page-grid-helpers";

// Leads › Overview is one table, so it has no page Collapse / Expand; a card an
// Admin adds there folds by its own arrow.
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
const withCard = (table: string) => rowsDoc([row([10000], 3000), row([10000], 2000)], [builtin(table, 0, 0), reminders] as never);

test("Leads › Overview has no Collapse or Expand, and an added card folds by its own arrow", async ({ page }) => {
  await seedLeads([lead({ name: "Maya Ortiz" })]);
  await page.goto("/#/leads");
  await expect(page.getByRole("link", { name: "Maya Ortiz", exact: true })).toBeVisible();
  await expect(foldAll(page)).toHaveCount(0);

  expect((await putLayout(page, "leads.inbox", withCard("lead-table"))).status).toBe(200);
  await page.reload();
  const card = viewBlock(page, "leads.inbox", "synthetic-card");
  await expect(card).toContainText("Lock the synthetic van.");
  await expect(foldAll(page)).toHaveCount(0);
  await card.getByRole("button", { name: "Fold Reminders", exact: true }).click();
  await expect(card.getByText("Lock the synthetic van.")).toBeHidden();
  await card.getByRole("button", { name: "Unfold Reminders", exact: true }).click();
  await expect(card.getByText("Lock the synthetic van.")).toBeVisible();

  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="leads.inbox"]'));
});

test("Sales › Leads and an event page keep the control", async ({ page }) => {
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

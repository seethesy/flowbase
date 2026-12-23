import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { events, uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import type { Condition } from "../../../shared/show-when";
import type { EventStatus } from "../../../shared/core-records";
import { choose } from "../dropdown";
import { builtin, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { inspectorTab, saveAndExit, select, startEditing } from "../live-edit";

// On the real Worker and database: a card shows only when the page's
// record meets its conditions.
test.beforeEach(() => {
  seeded = false;
});
const KEY = "events.detail";
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);
const layoutWith = (showWhen: Condition[]) =>
  rowsDoc([row([10000], 3000), row([10000], 3000)], [builtin("event-details", 0, 0), builtin("payments", 0, 1, 1, 1, { showWhen })]);

let seeded = false;
// The event at this status and guest count (seeded once, then updated in the database).
async function open(page: Page, status: EventStatus, guestCount: number, showWhen: Condition[]) {
  if (!seeded) await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status, guestCount }] });
  else await browserDb((db) => db.update(events).set({ status, guestCount }).where(eq(events.id, fallGala().id)));
  seeded = true;
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await putLayout(page, KEY, layoutWith(showWhen))).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "event-details")).toBeVisible();
}

test("Payments set to Status is at or after Preparation: hidden at Pending, shown at Preparation without a reload, and at Finished", async ({ page }) => {
  await open(page, "pending", 120, [{ field: "status", op: "at_or_after", value: "preparation" }]);
  await expect(viewBlock(page, KEY, "payments")).toHaveCount(0);
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Event status" });
  await status.click();
  await page.getByRole("listbox").last().getByRole("option", { name: "Preparation", exact: true }).click();
  // Its lead moves to Closed, which asks about the missing payment first.
  await page.getByRole("alertdialog").getByRole("button", { name: "Already sent" }).click();
  await expect(status).toHaveAttribute("data-value", "preparation");
  await expect(viewBlock(page, KEY, "payments")).toBeVisible();
  // Still shown once the event is Finished.
  await open(page, "finished", 120, [{ field: "status", op: "at_or_after", value: "preparation" }]);
  await expect(viewBlock(page, KEY, "payments")).toBeVisible();
});

test("two conditions both have to hold", async ({ page }) => {
  const rule: Condition[] = [
    { field: "status", op: "at_or_after", value: "preparation" },
    { field: "guestCount", op: "gt", value: 100 },
  ];
  await open(page, "preparation", 80, rule);
  await expect(viewBlock(page, KEY, "payments")).toHaveCount(0);
  await open(page, "preparation", 150, rule);
  await expect(viewBlock(page, KEY, "payments")).toBeVisible();
  await open(page, "pending", 150, rule);
  await expect(viewBlock(page, KEY, "payments")).toHaveCount(0);
});

test("the rule saves and reloads; an invalid field or operator is refused with its path", async ({ page }) => {
  await open(page, "pending", 120, []);
  const bad = await putLayout(page, KEY, layoutWith([{ field: "nope", op: "is", value: "x" }]));
  expect(bad.status).toBe(400);
  expect(JSON.stringify(bad.body)).toContain("blocks.1.showWhen.0.field");
  const badOp = await putLayout(page, KEY, layoutWith([{ field: "guestCount", op: "contains", value: "1" }]));
  expect(badOp.status).toBe(400);
  expect(JSON.stringify(badOp.body)).toContain("blocks.1.showWhen.0.op");

  // Set in the Visibility tab, saved and read back.
  await startEditing(page);
  await select(page, namedBlock(page, KEY, "Payments"), "Payments");
  const visibility = await inspectorTab(page, "Visibility");
  await visibility.getByRole("button", { name: "+ Add condition" }).click();
  const condition = visibility.getByRole("group", { name: "Condition 1" });
  await choose(condition.getByRole("combobox", { name: "Condition 1 operator" }), { label: "is at or after" });
  await choose(condition.getByRole("combobox", { name: "Condition 1 value" }), { label: "Preparation" });
  // In edit mode the card shows, tagged Conditional.
  await expect(namedBlock(page, KEY, "Payments").locator(".layout-conditional-tag")).toHaveText("Conditional");
  await expect(namedBlock(page, KEY, "Payments").locator(".layout-conditional-tag")).toHaveAttribute("title", "Shows only when Status is at or after Preparation.");
  await saveAndExit(page);
  expect((await stored())?.blocks.find((block) => block.id === "payments")?.showWhen).toEqual([{ field: "status", op: "at_or_after", value: "preparation" }]);
  await page.reload();
  await expect(viewBlock(page, KEY, "event-details")).toBeVisible();
  await expect(viewBlock(page, KEY, "payments")).toHaveCount(0);
});

test("edit mode shows a conditional card with a Conditional tag", async ({ page }) => {
  await open(page, "pending", 120, [{ field: "status", op: "at_or_after", value: "preparation" }]);
  await expect(viewBlock(page, KEY, "payments")).toHaveCount(0);
  await startEditing(page);
  await expect(namedBlock(page, KEY, "Payments")).toBeVisible();
  await expect(namedBlock(page, KEY, "Payments").locator(".layout-conditional-tag")).toHaveText("Conditional");
});

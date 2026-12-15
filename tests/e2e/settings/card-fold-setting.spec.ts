import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { CardFoldConfig, LayoutDoc } from "../../../shared/layout";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { inspectorTab, saveAndExit, select, startEditing } from "../live-edit";
import { namedBlock } from "./page-grid-helpers";

// On the real Worker and database: every card folds,
// and the Admin chooses how each starts; each viewer's own fold is still
// remembered, and reset once when the Admin changes how a card starts.
test.use({ openCards: false });

const KEY = "events.detail";
const card = (page: Page, name: string) => page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) }).first();
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);

async function open(page: Page, details: CardFoldConfig | undefined, payments: CardFoldConfig | undefined) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "negotiation" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Event details")).toBeVisible();
  const doc = rowsDoc(
    [row([10000], 3000), row([10000], 3000)],
    [builtin("event-details", 0, 0, 1, 1, details ? { fold: details } : {}), builtin("payments", 0, 1, 1, 1, payments ? { fold: payments } : {})],
  );
  expect((await putLayout(page, KEY, doc)).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "payments")).toBeVisible();
}

test("a card saved as can't collapse (in the older form) still folds, and Starts collapsed opens collapsed for a new viewer", async ({ page }) => {
  await open(page, { allowed: false, start: "open" }, { allowed: true, start: "collapsed", stamp: "s1" });
  await expect(card(page, "Event details").getByRole("button", { name: "Fold Event details" })).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, "Payments").getByRole("button", { name: "Unfold Payments" })).toHaveAttribute("aria-expanded", "false");
});

test("a viewer's own choice is reset once when the Admin changes how the card starts, then remembered again", async ({ page }) => {
  await open(page, undefined, { allowed: true, start: "collapsed", stamp: "s1" });
  await card(page, "Payments").getByRole("button", { name: "Unfold Payments" }).click();
  await page.reload();
  await expect(card(page, "Payments").getByRole("button", { name: "Fold Payments" })).toHaveAttribute("aria-expanded", "true");
  // The Admin changes the start state: a new stamp.
  const doc = (await stored())!;
  const next = { ...doc, blocks: doc.blocks.map((block) => (block.id === "payments" ? { ...block, fold: { allowed: true, start: "collapsed" as const, stamp: "s2" } } : block)) };
  expect((await putLayout(page, KEY, next)).status).toBe(200);
  await page.reload();
  await expect(card(page, "Payments").getByRole("button", { name: "Unfold Payments" })).toHaveAttribute("aria-expanded", "false");
  await card(page, "Payments").getByRole("button", { name: "Unfold Payments" }).click();
  await page.reload();
  await expect(card(page, "Payments").getByRole("button", { name: "Fold Payments" })).toHaveAttribute("aria-expanded", "true");
});

test("Collapse all folds every card, one saved as can't collapse included", async ({ page }) => {
  await open(page, { allowed: false, start: "open" }, { allowed: true, start: "open", stamp: "s1" });
  // Every event card has mounted and registered its fold first (as in
  // fold-all.spec.ts); some start folded, so the control reads Expand.
  // Notes starts open, so it shows Fold.
  await expect(page.getByRole("button", { name: "Fold Notes", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Unfold Venue", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Expand", exact: true }).click();
  await page.getByRole("button", { name: "Collapse", exact: true }).click();
  await expect(card(page, "Payments").getByRole("button", { name: "Unfold Payments" })).toBeVisible();
  await expect(card(page, "Event details").getByRole("button", { name: "Unfold Event details" })).toBeVisible();
});

test("the Admin sets it in the inspector's Layout tab, and it saves with a stamp", async ({ page }) => {
  await open(page, undefined, undefined);
  await startEditing(page);
  await select(page, namedBlock(page, KEY, "Payments"), "Payments");
  const layout = await inspectorTab(page, "Layout");
  await layout.getByRole("group", { name: "Starts" }).getByRole("button", { name: "Collapsed", exact: true }).click();
  await saveAndExit(page);
  const fold = (await stored())?.blocks.find((block) => block.id === "payments")?.fold;
  expect(fold).toMatchObject({ allowed: true, start: "collapsed" });
  expect(fold?.stamp).toBeTruthy();
  await page.reload();
  await expect(card(page, "Payments").getByRole("button", { name: "Unfold Payments" })).toHaveAttribute("aria-expanded", "false");
});

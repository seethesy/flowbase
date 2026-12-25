import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { pageLoaded } from "../loading";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { CardFoldConfig, LayoutDoc } from "../../../shared/layout";
import { builtin, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { inspectorTab, saveAndExit, select, startEditing } from "../live-edit";
import { namedBlock } from "./page-grid-helpers";
import { expectNoCrowding } from "../no-crowding";

// On the real Worker and database: the Admin chooses whether each card can
// collapse and how it starts; each viewer's own fold is still remembered, and
// reset once when the Admin changes the card's setting.
test.use({ openCards: false });

const KEY = "events.detail";
const card = (page: Page, name: string) => page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) }).first();
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);

async function open(page: Page, notes: CardFoldConfig | undefined, financials: CardFoldConfig | undefined) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pending" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(card(page, "Notes")).toBeVisible();
  const doc = rowsDoc(
    [row([10000], 3000), row([10000], 3000)],
    [builtin("event-notes", 0, 0, 1, 1, notes ? { fold: notes } : {}), builtin("financials", 0, 1, 1, 1, financials ? { fold: financials } : {})],
  );
  expect((await putLayout(page, KEY, doc)).status).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "financials")).toBeVisible();
}

const arrow = (page: Page, name: string) => card(page, name).getByRole("button", { name: new RegExp(`^(Fold|Unfold) ${name}$`) });

test("a card saved as can't collapse has no fold arrow, and Starts collapsed opens collapsed for a new viewer", async ({ page }) => {
  await open(page, { allowed: false, start: "open" }, { allowed: true, start: "collapsed", stamp: "s1" });
  await expect(card(page, "Financials").getByRole("button", { name: "Unfold Financials" })).toHaveAttribute("aria-expanded", "false");
  await expect(card(page, "Notes")).toBeVisible();
  await expect(arrow(page, "Notes")).toHaveCount(0);
});

test("a viewer's own choice is reset once when the Admin changes how the card starts, then remembered again", async ({ page }) => {
  await open(page, undefined, { allowed: true, start: "collapsed", stamp: "s1" });
  await card(page, "Financials").getByRole("button", { name: "Unfold Financials" }).click();
  await page.reload();
  await expect(card(page, "Financials").getByRole("button", { name: "Fold Financials" })).toHaveAttribute("aria-expanded", "true");
  // The Admin changes the start state: a new stamp.
  const doc = (await stored())!;
  const next = { ...doc, blocks: doc.blocks.map((block) => (block.id === "financials" ? { ...block, fold: { allowed: true, start: "collapsed" as const, stamp: "s2" } } : block)) };
  expect((await putLayout(page, KEY, next)).status).toBe(200);
  await page.reload();
  await expect(card(page, "Financials").getByRole("button", { name: "Unfold Financials" })).toHaveAttribute("aria-expanded", "false");
  await card(page, "Financials").getByRole("button", { name: "Unfold Financials" }).click();
  await page.reload();
  await expect(card(page, "Financials").getByRole("button", { name: "Fold Financials" })).toHaveAttribute("aria-expanded", "true");
});

test("Collapse all folds every card that can collapse and leaves one saved as can't collapse open", async ({ page }) => {
  await open(page, { allowed: false, start: "open" }, { allowed: true, start: "open", stamp: "s1" });
  // Every event card has mounted and registered its fold first (as in
  // fold-all.spec.ts); each starts open.
  for (const name of ["Guest Restrictions", "Menu", "Staffing", "Pull List", "Financials"])
    await expect(page.getByRole("button", { name: `Fold ${name}`, exact: true })).toBeVisible();
  await pageLoaded(page);
  await page.getByRole("button", { name: "Collapse", exact: true }).click();
  await expect(card(page, "Financials").getByRole("button", { name: "Unfold Financials" })).toBeVisible();
  await expect(card(page, "Menu").getByRole("button", { name: "Unfold Menu" })).toBeVisible();
  await expect(card(page, "Notes")).toBeVisible();
  await expect(arrow(page, "Notes")).toHaveCount(0);
});

test("the Admin sets it in the inspector's Layout tab, and it saves with a stamp", async ({ page }) => {
  await open(page, undefined, undefined);
  await startEditing(page);
  await select(page, namedBlock(page, KEY, "Financials"), "Financials");
  const layout = await inspectorTab(page, "Layout");
  await layout.getByRole("group", { name: "Starts" }).getByRole("button", { name: "Collapsed", exact: true }).click();
  await saveAndExit(page);
  const fold = (await stored())?.blocks.find((block) => block.id === "financials")?.fold;
  expect(fold).toMatchObject({ allowed: true, start: "collapsed" });
  expect(fold?.stamp).toBeTruthy();
  await page.reload();
  await expect(card(page, "Financials").getByRole("button", { name: "Unfold Financials" })).toHaveAttribute("aria-expanded", "false");
});

test("Can collapse off in the Layout tab takes the card's arrow away for everyone, and on brings it back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, undefined, undefined);
  await expect(arrow(page, "Financials")).toHaveCount(1);
  await startEditing(page);
  await select(page, namedBlock(page, KEY, "Financials"), "Financials");
  const layout = await inspectorTab(page, "Layout");
  const settings = layout.locator(".layout-fold-settings");
  const box = settings.getByRole("checkbox", { name: "Can Collapse" });
  // Nothing saved: the page decides, and cards on an event page collapse.
  await expect(box).toBeChecked();
  await expect(settings.getByRole("group", { name: "Starts" })).toBeVisible();
  await expectNoCrowding(settings);
  await box.uncheck();
  await expect(settings.getByRole("group", { name: "Starts" })).toHaveCount(0);
  await expectNoCrowding(settings);
  await saveAndExit(page);
  const fold = (await stored())?.blocks.find((block) => block.id === "financials")?.fold;
  expect(fold).toMatchObject({ allowed: false, start: "open" });
  expect(fold?.stamp).toBeTruthy();
  await page.reload();
  await expect(card(page, "Financials")).toBeVisible();
  await expect(arrow(page, "Financials")).toHaveCount(0);
  // The other cards keep their arrows, and the page its Collapse.
  await expect(arrow(page, "Notes")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Collapse", exact: true })).toBeVisible();

  await startEditing(page);
  await select(page, namedBlock(page, KEY, "Financials"), "Financials");
  await (await inspectorTab(page, "Layout")).getByRole("checkbox", { name: "Can Collapse" }).check();
  await saveAndExit(page);
  await page.reload();
  await expect(arrow(page, "Financials")).toHaveAttribute("aria-expanded", "true");
});

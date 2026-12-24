import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutBlock, LayoutDoc } from "../../../shared/layout";
import { builtin, editBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { addCard, inspectorTab, saveAndExit, select, selectInside, startEditing, styleSection } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// On the real Worker and database: the Style tab's four presets in
// an accent color, its parts in an accordion, the color picker as the only way
// to set a color, and a button's shape, size, style and color.

const KEY = "inventory.bar";
const PATH = "/#/inventory/bar";
const stored = async () =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, KEY)))[0]?.layout as LayoutDoc | undefined);
const rows = {
  kind: "card", id: "card-picks", x: 0, y: 1, w: 1, h: 1,
  card: { title: "Bar picks", source: { type: "list", list: "events" }, limit: 5, filters: [], display: { type: "table", columns: [{ key: "title" }] } },
} as unknown as LayoutBlock;
const button = { kind: "text", id: "button-1", variant: "button", text: "Order More", x: 1, y: 1, w: 1, h: 1 } as unknown as LayoutBlock;

async function seed(page: Page, blocks: LayoutBlock[] = [], width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto(PATH);
  const doc = rowsDoc([row([10000], 3000), row([5000, 5000], 2000), row([10000], 2000)], [builtin("list", 0, 0), ...blocks]);
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "list")).toBeVisible();
}
const presets = (style: ReturnType<Page["locator"]>) => style.getByRole("group", { name: "Presets" });

test("a new Table starts as Soft among four presets; one part open at a time; no hex box outside the picker", async ({ page }) => {
  // UI checks run at 1280 x 800 with the editor open.
  await seed(page, [], 1280, 800);
  await startEditing(page);
  await addCard(page);
  const style = await inspectorTab(page, "Style");
  await expect(presets(style).getByRole("button")).toHaveText(["Soft", "Outline", "Stripe", "Oreo"]);
  await expect(presets(style).getByRole("button", { name: "Soft" })).toHaveAttribute("aria-pressed", "true");
  const heads = style.locator("button.layout-style-section-head");
  // A Rows card shows its rows as a table, so it has a Table part too.
  await expect(heads).toHaveCount(5);
  await expect(heads.nth(0)).toHaveAttribute("aria-expanded", "true");
  // Each closed part shows a preview of its values.
  await expect(heads.nth(1)).toContainText("Size M");
  await expect(heads.nth(3)).toContainText("Rounded · M · Filled");
  await styleSection(style, "Buttons");
  await expect(heads.nth(0)).toHaveAttribute("aria-expanded", "false");
  await expect(heads.nth(3)).toHaveAttribute("aria-expanded", "true");
  await expect(style.getByRole("textbox")).toHaveCount(0);
  await expectNoCrowding(style);
  await saveAndExit(page);
  // It has no look of its own, so it follows the page defaults (Soft unless set).
  const card = (await stored())!.blocks.find((block) => block.kind === "card");
  expect(card?.style?.preset).toBeUndefined();
});

test("Oreo with a red accent gives a red title band; Outline then a red border", async ({ page }) => {
  await seed(page, [rows]);
  await startEditing(page);
  await select(page, editBlock(page, KEY, "card-picks"), "Bar picks");
  const style = await inspectorTab(page, "Style");
  await presets(style).getByRole("button", { name: "Oreo" }).click();
  await style.getByRole("button", { name: "Pick accent color", exact: true }).click();
  await style.getByRole("button", { name: "Accent color: Red #a91e34" }).dispatchEvent("click");
  await saveAndExit(page);
  const view = viewBlock(page, KEY, "card-picks");
  await expect(view).toHaveClass(/layout-preset-oreo/);
  await expect(view.locator(".section-heading").first()).toHaveCSS("background-color", "rgb(169, 30, 52)");
  await expect(view.getByRole("heading", { name: "Bar picks" })).toHaveCSS("color", "rgb(255, 255, 255)");

  await startEditing(page);
  await select(page, editBlock(page, KEY, "card-picks"), "Bar picks");
  const again = await inspectorTab(page, "Style");
  await presets(again).getByRole("button", { name: "Outline" }).click();
  await saveAndExit(page);
  expect((await stored())!.blocks.find((block) => block.id === "card-picks")?.style).toMatchObject({ preset: "outline", accent: "#a91e34" });
  await expect(view.locator(".panel").first()).toHaveCSS("border-top-color", "rgb(169, 30, 52)");
});

test("a button set to Pill, L, Outlined and indigo shows so in view mode and after reload", async ({ page }) => {
  await seed(page, [button]);
  await startEditing(page);
  // A saved loose button opens inside a Card.
  await selectInside(page, editBlock(page, KEY, "button-1"), "Card", "Button");
  const style = await inspectorTab(page, "Style");
  const look = (await styleSection(style, "Button")).getByRole("group", { name: "Button Look" });
  await look.getByRole("group", { name: "Shape" }).getByRole("button", { name: "Pill" }).click();
  await look.getByRole("group", { name: "Button Size" }).getByRole("button", { name: "L", exact: true }).click();
  await look.getByRole("group", { name: "Button Style" }).getByRole("button", { name: "Outlined" }).click();
  await look.getByRole("button", { name: "Pick button color", exact: true }).click();
  await look.getByRole("textbox", { name: "Button color hex" }).fill("#4f46e5");
  await saveAndExit(page);
  const card = (await stored())!.blocks.find((block) => block.id === "button-1");
  const box = card?.kind === "card" && card.card.display.type === "boxes" ? card.card.display.boxes[0] : undefined;
  expect(box?.style).toMatchObject({
    buttonShape: "pill", buttonSize: "large", buttonVariant: "outlined", buttonFill: "#4f46e5",
  });
  await page.reload();
  const shown = viewBlock(page, KEY, "button-1").locator(".btn").first();
  await expect(shown).toHaveCSS("height", "40px");
  await expect(shown).toHaveCSS("border-top-left-radius", /999px|20px/);
  await expect(shown).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(shown).toHaveCSS("color", "rgb(79, 70, 229)");
  await expect(shown).toHaveCSS("border-top-color", "rgb(79, 70, 229)");
});

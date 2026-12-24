import { test, expect, type Page } from "../auth-fixture";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import type { BlockStyle, LayoutBlock } from "../../../shared/layout";
import { builtin, editBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { inspectorTab, saveAndExit, select, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// On the real Worker and database: Soft, Outline, Stripe and Oreo
// drawn for each organizer kind (a Card, a Note, a Fields organizer and a
// Table), and the Style tab showing only the selected kind's four previews.

const KEY = "events.detail";
const PATH = `/#/events/${fallGala().id}`;
const presetNames = ["soft", "outline", "stripe", "oreo"] as const;
type Preset = (typeof presetNames)[number];
const RED = "#a91e34";

const table = (style?: BlockStyle) =>
  ({
    kind: "card", id: "card-table", x: 1, y: 0, w: 1, h: 1, ...(style && { style }),
    card: { title: "Upcoming Events", source: { type: "list", list: "events" }, limit: 5, filters: [], display: { type: "table", columns: [{ key: "title" }, { key: "date" }] } },
  }) as unknown as LayoutBlock;
const fields = (style?: BlockStyle) =>
  ({
    kind: "card", id: "card-fields", x: 0, y: 1, w: 1, h: 1, ...(style && { style }),
    card: {
      title: "Event details", source: { type: "record" }, limit: 1, filters: [],
      display: {
        type: "boxes",
        grid: { rows: [{ height: 60, cols: [5000, 5000], merges: [], stacks: [] }] },
        boxes: [{ id: "title", kind: "field", field: "title", x: 0, y: 0, w: 1, h: 1 }, { id: "date", kind: "field", field: "date", x: 1, y: 0, w: 1, h: 1 }],
      },
    },
  }) as unknown as LayoutBlock;
// A Note organizer: its title and its notes doc.
const note = (style?: BlockStyle) =>
  ({
    kind: "card", id: "kitchen-notes", x: 1, y: 1, w: 1, h: 1, ...(style && { style }),
    card: {
      title: "Kitchen notes", organizer: "note", source: { type: "list", list: "events" }, limit: 1, filters: [],
      display: {
        type: "boxes",
        grid: { rows: [{ height: 120, cols: [10000], merges: [], stacks: [] }] },
        boxes: [{ id: "kitchen-notes", kind: "note", text: "Braise short ribs Thursday night.", noteTitle: "Kitchen notes", x: 0, y: 0, w: 1, h: 1 }],
      },
    },
  }) as unknown as LayoutBlock;

async function seed(page: Page, preset?: Preset, accent?: string) {
  const style = preset ? ({ preset, ...(accent && { accent }) } as BlockStyle) : undefined;
  const doc = rowsDoc(
    [row([5000, 5000], 3000), row([5000, 5000], 3000)],
    [builtin("event-notes", 0, 0, 1, 1, style ? { style } : {}), table(style), fields(style), note(style)],
  );
  const result = await putLayout(page, KEY, doc);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  await page.reload();
  await expect(viewBlock(page, KEY, "card-fields").locator(".layout-box--field").first()).toBeVisible();
}
const organizers = { Card: "event-notes", Table: "card-table", Fields: "card-fields", Note: "kitchen-notes" } as const;

test.beforeEach(async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PATH);
});

test("each preset looks different on a Card, a Note, a Fields organizer and a Table", async ({ page }) => {
  const shots: Record<string, Buffer[]> = {};
  for (const preset of presetNames) {
    // A reload puts the page back where it was scrolled to, which would move an
    // organizer out from under its screenshot: every round starts at the top.
    await page.evaluate(() => window.scrollTo(0, 0));
    await seed(page, preset);
    await expect(viewBlock(page, KEY, "event-notes")).toContainText("No company notes yet");
    await expect(viewBlock(page, KEY, "card-table").getByRole("cell", { name: "Fall gala", exact: true })).toBeVisible();
    await expect(viewBlock(page, KEY, "kitchen-notes")).toContainText("Braise short ribs Thursday night.");
    for (const [kind, id] of Object.entries(organizers)) {
      const block = viewBlock(page, KEY, id);
      await expect(block).toHaveClass(new RegExp(`layout-organizer-${kind.toLowerCase()}`));
      (shots[kind] ??= []).push(await block.screenshot({ animations: "disabled" }));
    }
  }
  for (const [kind, images] of Object.entries(shots))
    expect(new Set(images.map((image) => image.toString("base64"))).size, `${kind}: four different looks`).toBe(4);
});

test("a Table's Style tab shows four table previews; Oreo makes the header row the accent band", async ({ page }) => {
  await seed(page);
  await startEditing(page);
  await select(page, editBlock(page, KEY, "card-table"), "Upcoming Events");
  const style = await inspectorTab(page, "Style");
  const presets = style.getByRole("group", { name: "Presets" });
  await expect(presets.getByRole("button")).toHaveText(["Soft", "Outline", "Stripe", "Oreo"]);
  await expect(presets.locator(".layout-preset-preview[data-preview-kind='table']")).toHaveCount(4);
  await expectNoCrowding(presets);
  await presets.getByRole("button", { name: "Oreo" }).click();
  await style.getByRole("button", { name: "Pick accent color", exact: true }).click();
  await style.getByRole("button", { name: "Accent color: Red #a91e34" }).dispatchEvent("click");
  await saveAndExit(page);
  const header = viewBlock(page, KEY, "card-table").locator("thead th").first();
  await expect(header).toHaveCSS("background-color", "rgb(169, 30, 52)");
  await expect(header).toHaveCSS("color", "rgb(255, 255, 255)");

  // A Note's Style tab shows notes, and a Fields organizer's shows boxes.
  await startEditing(page);
  await select(page, editBlock(page, KEY, "kitchen-notes"), "Kitchen notes");
  const noteStyle = await inspectorTab(page, "Style");
  await expect(noteStyle.locator(".layout-preset-preview[data-preview-kind='note']")).toHaveCount(4);
  await select(page, editBlock(page, KEY, "card-fields"), "Event details");
  const fieldStyle = await inspectorTab(page, "Style");
  await expect(fieldStyle.locator(".layout-preset-preview[data-preview-kind='fields']")).toHaveCount(4);
  await expectNoCrowding(fieldStyle.getByRole("group", { name: "Presets" }));
});

test("a Card saved as Stripe before this change still renders as Stripe", async ({ page }) => {
  await seed(page, "stripe", RED);
  const card = viewBlock(page, KEY, "event-notes");
  await expect(card).toHaveClass(/layout-preset-stripe/);
  const panel = card.locator(".panel").first();
  await expect(panel).toHaveCSS("border-left-width", "4px");
  await expect(panel).toHaveCSS("border-left-color", "rgb(169, 30, 52)");
});

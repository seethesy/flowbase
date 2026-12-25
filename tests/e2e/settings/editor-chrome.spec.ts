import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { caughtUp, motionEnded } from "../settled";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { uiLayout } from "../../../worker/db/schema";
import type { LayoutDoc } from "../../../shared/layout";
import { editBlock, viewBlock } from "./page-grid-helpers";
import { addTile, editorBar, inspector, saveAndExit, select, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import type { Locator } from "@playwright/test";

// The mini toolbar
// never covers what is selected, edit overlays never cover a
// card's content, added content lands tidily where it can be seen
// and the top bar wraps instead of overlapping.
// Every check runs at 1280×800 with the editor open and the panel docked.

const KEY = "dashboard.home";
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (locator: Locator) => (await locator.boundingBox()) as Box;
const meets = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
const stored = async (pageKey: string) =>
  browserDb(async (db) => (await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey)))[0]?.layout as LayoutDoc | undefined);
// The selected organizer's frame (the one just added is selected).
const selectedFrame = (page: Page) => page.locator(`[data-grid-key="page:${KEY}"][data-block-id][data-selected="true"]`);
// The page's own toolbar message (portaled after the page, so not the first
// `.layout-grid-message`: each organizer's grid has its own).
const pageMessage = (page: Page) => page.getByRole("toolbar", { name: "Page Layout" }).locator(".layout-grid-message");
// The Content tab's one "+ Add" into the selected organizer.
async function addContent(page: Page, kind: "Heading" | "Text") {
  await inspector(page).getByRole("button", { name: "+ Add" }).click();
  await page.getByRole("menu", { name: "Add to this card" }).getByRole("menuitem", { name: kind, exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("a new Card is scrolled into view and selected, its toolbar above its title", async ({ page }) => {
  await page.goto("/#/");
  await startEditing(page);
  await addTile(page, "Card");
  // What the add did shows (for about 3 s, checked at the end).
  await expect(pageMessage(page)).toHaveText(/goes into/);
  const frame = selectedFrame(page);
  await expect(frame).toBeVisible();
  // On screen: under the top bar and above the window's foot.
  const bar = await boxOf(editorBar(page));
  const card = await boxOf(frame);
  expect(card.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(card.y).toBeLessThan(800);
  const tools = page.getByRole("toolbar", { name: "Card Tools" });
  await expect(tools).toHaveAttribute("data-place", "above");
  const title = frame.locator(".layout-card-grid-title");
  await expect(title).toHaveText("Card");
  expect(meets(await boxOf(tools), await boxOf(title))).toBe(false);
  expect((await boxOf(tools)).y + (await boxOf(tools)).height).toBeLessThanOrEqual(card.y + 1);
  await expectNoCrowding(tools);
  // The message clears after about 3 s, and the page toolbar fades out.
  await expect(pageMessage(page)).toBeEmpty({ timeout: 6000 });
  await expect(page.getByRole("toolbar", { name: "Page Layout" })).toHaveCSS("opacity", "0");
});

test("a built-in card's heading stays visible, also right under the top bar", async ({ page }) => {
  await page.goto("/#/");
  await startEditing(page);
  const frame = editBlock(page, KEY, "my-leads");
  const tools = await select(page, frame, "My Leads");
  // The card's own heading (not the editor's name tag on the frame).
  const heading = frame.getByRole("heading", { name: /^My Leads/ });
  await expect(heading).toBeVisible();
  await expect(tools).toHaveAttribute("data-place", "above");
  expect(meets(await boxOf(tools), await boxOf(heading))).toBe(false);
  // Scrolled so the card's top is just under the top bar: no room above, so the
  // toolbar sits inside, covering neither the heading nor the top bar.
  await page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-block-id="my-leads"]')!;
    const top = document.querySelector(".editor-top-bar")!.getBoundingClientRect().bottom;
    window.scrollBy(0, card.getBoundingClientRect().top - top - 4);
  });
  await expect(tools).toHaveAttribute("data-place", "inside");
  const placed = await boxOf(tools);
  const bar = await boxOf(editorBar(page));
  expect(placed.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(meets(placed, await boxOf(heading))).toBe(false);
});

test("Heading then Text fill the card's rows; typed words stay clear of the toolbar", async ({ page }) => {
  await page.goto("/#/");
  await startEditing(page);
  await addTile(page, "Card");
  const id = await selectedFrame(page).getAttribute("data-block-id");
  // By its id: once a box inside is picked, the card itself is no longer the selected frame.
  const frame = editBlock(page, KEY, id!);
  await addContent(page, "Heading");
  await addContent(page, "Text");
  // Two rows, the heading in the first, no empty row; each row fits its content (40 px least).
  const rows = frame.locator(".layout-organizer-canvas [data-grid-key] > .grid-row");
  await expect(rows).toHaveCount(2);
  const heading = frame.getByRole("textbox", { name: /Heading Text$/ });
  const text = frame.getByRole("textbox", { name: /Text Text$/ });
  // No words yet, the kind is only a placeholder.
  await expect(heading).toHaveValue("");
  await expect(heading).toHaveAttribute("placeholder", "Heading");
  await expect(text).toHaveAttribute("placeholder", "Text");
  const title = await boxOf(frame.locator(".layout-card-grid-title"));
  const first = await boxOf(rows.first());
  expect((await boxOf(heading)).y).toBeGreaterThanOrEqual(first.y - 1);
  // The heading starts right under the card's header, not ~90 px below it.
  expect(first.y - (title.y + title.height)).toBeLessThan(40);
  expect((await boxOf(text)).y).toBeGreaterThan((await boxOf(heading)).y);

  // Typing into the selected heading: the words are never under its toolbar.
  await heading.click();
  const tools = page.getByRole("toolbar", { name: "Heading Tools" });
  await expect(tools).toBeVisible();
  await expect(heading).toBeFocused();
  await motionEnded(tools);
  await page.keyboard.type("Chef's picks");
  await expect(heading).toHaveValue("Chef's picks");
  expect(meets(await boxOf(tools), await boxOf(heading))).toBe(false);
  await expectNoCrowding(tools);

  await saveAndExit(page);
  const saved = (await stored(KEY))!.blocks.find((block) => block.id === id) as unknown as { card: { display: { boxes: { kind: string; text?: string; y: number }[]; grid: { rows: { height: number }[] } } } };
  expect(saved.card.display.boxes.map((box) => [box.kind, box.text, box.y])).toEqual([["heading", "Chef's picks", 0], ["text", "", 1]]);
  expect(saved.card.display.grid.rows).toHaveLength(2);
  // The empty Text shows nothing on the page.
  await expect(viewBlock(page, KEY, id!).getByRole("heading", { name: "Chef's picks" })).toBeVisible();
  await expect(viewBlock(page, KEY, id!).getByText("Text", { exact: true })).toHaveCount(0);
});

test("a selected Fields organizer shows its field boxes, never under the stretch band", async ({ page }) => {
  await page.goto("/#/");
  await startEditing(page);
  await addTile(page, "Fields");
  const frame = selectedFrame(page);
  const band = frame.locator(":scope > .layout-stretch-note");
  const boxes = frame.locator(".layout-card-box-frame");
  const clear = async () => {
    if (await band.isHidden()) return;
    const stretch = await boxOf(band);
    for (const each of await boxes.all()) expect(meets(stretch, await boxOf(each))).toBe(false);
  };
  await expect(boxes).toHaveCount(1);
  await clear();
  // A field added shows at once, clear of the band.
  await inspector(page).getByRole("checkbox", { name: "Show Status" }).click();
  await expect(boxes).toHaveCount(2);
  await expect(boxes.last()).toBeVisible();
  await expect(boxes.last()).toContainText("Status");
  await clear();
});

test("Undo leaves the canvas where it is", async ({ page }) => {
  await page.goto("/#/");
  await startEditing(page);
  const frame = editBlock(page, KEY, "my-tasks");
  await frame.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  const tools = await select(page, frame, "My Tasks");
  await tools.getByRole("button", { name: "Lock My Tasks" }).click();
  await expect(frame).toHaveAttribute("data-locked", "true");
  const before = await page.evaluate(() => window.scrollY);
  await editorBar(page).getByRole("button", { name: "Undo" }).click();
  await expect(frame).not.toHaveAttribute("data-locked", "true");
  await caughtUp(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

test.describe("on the event page", () => {
  const seed = () => seedRecords({ clients: [juniper()], events: [fallGala()] });

  test("at 1280px the top bar's middle buttons take a second line and cover nothing", async ({ page }) => {
    await seed();
    await page.goto(`/#/events/${fallGala().id}`);
    await startEditing(page);
    const bar = editorBar(page);
    await expect(bar.locator(".editor-top-row")).toHaveClass(/is-split/);
    const scope = bar.getByText("Applies to every event");
    await expect(scope).toBeVisible();
    // No two of the bar's controls or words meet.
    const parts = bar.locator(".editor-top-row > div > *:visible");
    const boxes = await Promise.all((await parts.all()).map(boxOf));
    for (let a = 0; a < boxes.length; a += 1)
      for (let b = a + 1; b < boxes.length; b += 1) expect(meets(boxes[a], boxes[b]), `parts ${a} and ${b}`).toBe(false);
    // The middle group is on its own line, under the others.
    const middle = await boxOf(bar.getByRole("group", { name: "Whole Page" }));
    expect(middle.y).toBeGreaterThanOrEqual((await boxOf(scope)).y + (await boxOf(scope)).height);
    await expectNoCrowding(bar.getByRole("group", { name: "Whole Page" }));
    // The page and the docked panel start under the taller bar.
    const foot = (await boxOf(bar)).y + (await boxOf(bar)).height;
    expect((await boxOf(page.locator(".editor-panel.is-docked"))).y).toBeGreaterThanOrEqual(foot - 1);
    expect((await boxOf(page.locator("main#main-content"))).y).toBeGreaterThanOrEqual(foot - 1);
  });

  test("at 1600px the top bar is one line", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await seed();
    await page.goto(`/#/events/${fallGala().id}`);
    await startEditing(page);
    const bar = editorBar(page);
    await expect(bar.locator(".editor-top-row")).not.toHaveClass(/is-split/);
    const middle = await boxOf(bar.getByRole("group", { name: "Whole Page" }));
    const undo = await boxOf(bar.getByRole("button", { name: "Undo" }));
    expect(Math.abs(middle.y + middle.height / 2 - (undo.y + undo.height / 2))).toBeLessThan(6);
  });

  for (const width of [1280, 1440]) {
    test(`no guide line crosses a card at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await seed();
    await page.goto(`/#/events/${fallGala().id}`);
      await startEditing(page);
      await expect(page.locator('[data-block-id="event-notes"]').first()).toBeVisible();
      const crossings = await page.evaluate(() => {
        const found: string[] = [];
        const frames = [...document.querySelectorAll<HTMLElement>(".layout-block-frame, .layout-card-box-frame")];
        for (const divider of document.querySelectorAll<HTMLElement>(".layout-divider.is-col")) {
          const line = divider.getBoundingClientRect();
          if (!line.height || getComputedStyle(divider).display === "none") continue;
          const x = line.left + line.width / 2;
          for (const frame of frames) {
            if (frame.contains(divider)) continue;
            const box = frame.getBoundingClientRect();
            if (x > box.left + 1 && x < box.right - 1 && line.top < box.bottom - 1 && line.bottom > box.top + 1)
              found.push(`${frame.dataset.blockId ?? frame.dataset.boxId} at x=${Math.round(x)}`);
          }
        }
        return found;
      });
      expect(crossings).toEqual([]);
    });
  }
});

import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { browserDb, insertNote, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { noteFromText } from "../../../shared/notes";
import { cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { newNote, notesCard, noteText, space, typeNote } from "../notes-card";

// Expand on a Notes card: the same card as a large panel over the dimmed page,
// growing from its place and shrinking back into it. Invented people and text.
const maya = () => lead({ name: "Maya Ortiz", status: "negotiation", eventName: "Ortiz wedding" });
async function openLead(page: Page) {
  const record = maya();
  await seedLeads([record]);
  await browserDb((db) => insertNote(db, { title: "Lead notes", text: "Wants the garden room", leadId: record.id, source: `lead:${record.id}`, at: new Date(Date.now() - 60 * 60_000) }));
  await page.goto(`/#/leads/${record.id}`);
  await expect(notesCard(page).getByRole("button", { name: "Expand notes" })).toBeVisible();
}
const large = (page: Page) => page.getByRole("dialog", { name: "Notes", exact: true });
const expand = (page: Page) => notesCard(page).getByRole("button", { name: "Expand notes" });
const settled = (panel: Locator) => expect.poll(() => panel.evaluate((element) => element.getAnimations().length)).toBe(0);

// Presses `button` and reads the panel's box on every frame until it stops.
async function pressAndSample(button: Locator, ms = 600) {
  return button.evaluate((element: HTMLElement, ms) => new Promise<{ left: number; top: number; width: number; height: number }[]>((resolve) => {
    const samples: { left: number; top: number; width: number; height: number }[] = [];
    const start = performance.now();
    element.click();
    const frame = () => {
      const panel = document.querySelector(".expanded-card");
      if (panel) {
        const { left, top, width, height } = panel.getBoundingClientRect();
        samples.push({ left, top, width, height });
      }
      if (performance.now() - start < ms) requestAnimationFrame(frame);
      else resolve(samples);
    };
    requestAnimationFrame(frame);
  }), ms);
}

test.describe("on a desktop", () => {
  test.skip(({ isMobile }) => isMobile, "The large view on a phone has its own test.");
  test.use({ viewport: { width: 1400, height: 900 }, reducedMotion: "no-preference" });

  test("the card grows to the centre and shrinks back into its place", async ({ page }) => {
    await openLead(page);
    // The card has its full height once its note has loaded.
    await expect(noteText(notesCard(page), "Lead notes")).toBeVisible();
    await expand(page).scrollIntoViewIfNeeded();
    const card = (await notesCard(page).boundingBox())!;
    const growing = await pressAndSample(expand(page));
    const end = growing.at(-1)!;
    expect(end.width).toBeCloseTo(1100, 0);
    expect(end.height).toBeCloseTo(720, 0);
    // Centred, give or take a scrollbar.
    expect(Math.abs(end.left - 150)).toBeLessThan(10);
    expect(end.top).toBeCloseTo(90, 0);
    // It starts near the card and passes sizes in between.
    expect(Math.abs(growing[0].width - card.width)).toBeLessThan(Math.abs(growing[0].width - end.width));
    expect(growing.some(({ width }) => width > card.width + 10 && width < end.width - 10)).toBe(true);
    // The page behind keeps the card's place (it is hidden from roles now).
    const behind = page.locator("section.panel", { has: page.locator('[aria-label="Expand notes"]') }).first();
    expect((await behind.boundingBox())!.height).toBeCloseTo(card.height, 0);
    const shrinking = await pressAndSample(large(page).getByRole("button", { name: "Collapse notes" }));
    expect(shrinking.some(({ width }) => width > card.width + 10 && width < end.width - 10)).toBe(true);
    await expect(large(page)).toHaveCount(0);
    await expect(noteText(notesCard(page), "Lead notes")).toHaveText("Wants the garden room");
  });

  test("the icon, Escape and a press on the dimmed page each close it, with focus back on Expand", async ({ page }) => {
    await openLead(page);
    const closings = [
      () => large(page).getByRole("button", { name: "Collapse notes" }).click(),
      () => page.keyboard.press("Escape"),
      () => page.mouse.click(20, 450),
    ];
    for (const close of closings) {
      await expand(page).click();
      await expect(large(page)).toBeVisible();
      await settled(large(page));
      // A press inside doesn't close it.
      await noteText(large(page), "Lead notes").click();
      await expect(large(page)).toBeVisible();
      await close();
      await expect(large(page)).toHaveCount(0);
      await expect(expand(page)).toBeFocused();
    }
  });

  test("a note typed in the large view saves and shows in the card", async ({ page }) => {
    await openLead(page);
    await expand(page).click();
    await settled(large(page));
    await expect(space(large(page), "Company", 1)).toBeChecked();
    await newNote(page, large(page), "After the call");
    await typeNote(page, large(page), "After the call", "Call back on Friday");
    await page.keyboard.press("Escape");
    await expect(noteText(notesCard(page), "After the call")).toHaveText("Call back on Friday");
    await page.reload();
    await expect(noteText(notesCard(page), "After the call")).toHaveText("Call back on Friday");
  });

  test("at 1280×800 with the page editor open the large view is uncrowded", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openLead(page);
    await expand(page).click();
    await settled(large(page));
    await expectNoCrowding(large(page));
    // The dimmed page takes no presses and is hidden from roles, so its button
    // is pressed for it.
    await page.locator('button[aria-label="Edit page"]').dispatchEvent("click");
    await expect(page.locator('[role="toolbar"][aria-label="Page editor"]')).toBeVisible();
    await expect(large(page).getByRole("toolbar")).toBeVisible();
    await expectNoCrowding(large(page));
    await large(page).getByRole("button", { name: "Collapse notes" }).click();
    await expect(large(page)).toHaveCount(0);
    await cancelEditing(page);
  });
});

test.describe("with reduce motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("an event's card opens and closes with no movement", async ({ page, isMobile }) => {
    test.skip(isMobile, "One viewport is enough.");
    await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), eventNotes: noteFromText("Gate code 4411") }] });
    await page.goto(`/#/events/${fallGala().id}`);
    await expect(expand(page)).toBeVisible();
    const opening = await pressAndSample(expand(page), 300);
    expect(new Set(opening.map((box) => JSON.stringify(box))).size).toBe(1);
    await expect(noteText(large(page), "Event notes")).toHaveText("Gate code 4411");
    expect(await pressAndSample(large(page).getByRole("button", { name: "Collapse notes" }), 100)).toEqual([]);
    await expect(noteText(notesCard(page), "Event notes")).toHaveText("Gate code 4411");
  });
});

test("at 390px it fills the screen, with the switch, the list and the editor in reach", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLead(page);
  await expand(page).click();
  const panel = large(page);
  await settled(panel);
  expect(await panel.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  await space(panel, "My notes", 0).click();
  await expect(panel.getByText("No personal notes yet")).toBeVisible();
  await space(panel, "Company", 1).click();
  await panel.getByRole("list", { name: "Notes" }).getByRole("button", { name: /^Lead notes/ }).click();
  const sheet = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Close dialog" }) });
  await typeNote(page, sheet, "Lead notes", ", by the fountain");
  await sheet.getByRole("button", { name: "Close dialog" }).click();
  await expect(sheet).toHaveCount(0);
  await panel.getByRole("button", { name: "Collapse notes" }).click();
  await expect(panel).toHaveCount(0);
});

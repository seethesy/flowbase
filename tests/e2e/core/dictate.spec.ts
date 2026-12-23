import { test, expect, type Page } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { newTabNote } from "../notes-card";
import { TEST_TRANSCRIPT } from "../../../worker/records/home/transcription";

// Dictate on the action bar: record, check the transcript, then insert it at
// the cursor of the field that had focus. The microphone is a fake stream (a
// tone) and the Worker runs the test speech engine, which answers a fixed
// sentence. Invented text only.
const host = (page: Page) => page.locator("[data-action-bar]");
const dictate = (page: Page) => host(page).locator("[data-bar-slot='dictate']");
const stop = (page: Page) => host(page).locator(".voice-strip__stop");
const panel = (page: Page) => host(page).locator(".voice-panel");
const transcript = (page: Page) => panel(page).locator("textarea");
// By text: an open form hides the rest of the page, bar included, from role queries.
const panelButton = (page: Page, name: string) => panel(page).locator("button", { hasText: new RegExp(`^${name}$`) });

test.beforeEach(async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The fake microphone stream is Chromium's.");
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
  });
});

async function speak(page: Page) {
  await dictate(page).click();
  await expect(stop(page)).toBeEnabled();
  await expect(host(page).locator(".voice-strip__time")).toContainText("of 1:00");
  await page.waitForTimeout(600);
  await stop(page).click();
  await expect(transcript(page)).toHaveValue(TEST_TRANSCRIPT);
}

test("in a New lead form, Dictate, Stop and Insert put the edited transcript into Notes as a normal edit, and the form has unsaved changes", async ({ page, isMobile }) => {
  test.skip(isMobile, "Checked on desktop; the phone sheet has its own test.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead", exact: true }).first().click();
  const card = page.getByRole("dialog", { name: "New lead" });
  const notes = card.getByLabel("Notes", { exact: true });
  await notes.click();
  await dictate(page).click();
  // The recording strip: level, time, Stop and Discard, nothing crowded;
  // focus stays in Notes.
  await expect(stop(page)).toBeEnabled();
  await expectNoCrowding(host(page).locator(".action-bar"));
  await expect(notes).toBeFocused();
  await page.waitForTimeout(600);
  await stop(page).click();
  await expect(transcript(page)).toHaveValue(TEST_TRANSCRIPT);
  await expect(panel(page).locator(".voice-panel__tag")).toHaveText("Into: Notes");
  await expectNoCrowding(panel(page));
  // The transcript can be edited first, inside the open form; the edited text goes in.
  await transcript(page).fill("Bring the ramp for the side door");
  await expect(transcript(page)).toBeFocused();
  await expect(card).toBeVisible();
  await panelButton(page, "Insert").click();
  await expect(panel(page)).toHaveCount(0);
  await expect(notes).toHaveValue("Bring the ramp for the side door");
  // A normal edit: undo takes it back out.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(notes).toHaveValue("");
  // The form counts it as a change: closing asks first.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog", { name: "Discard your unsaved changes?" })).toBeVisible();
});

test("Insert in the rich-text editor goes in at the cursor and keeps the formatting around it", async ({ page, isMobile }) => {
  test.skip(isMobile, "Checked on desktop.");
  await newTabNote(page, "documents", "Tasting plan");
  const editor = page.locator(".rich-text-editor").first();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("Menu:");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type(" three courses");
  for (let i = 0; i < " courses".length; i++) await page.keyboard.press("ArrowLeft");
  await speak(page);
  await expect(panel(page).locator(".voice-panel__tag")).toHaveText(/^Into: /);
  await panelButton(page, "Insert").click();
  await expect(editor).toHaveText(`Menu: three ${TEST_TRANSCRIPT} courses`);
  await expect(editor.locator("strong")).toHaveText("Menu:");
  // It is typing like any other: the note saves it, a moment later.
  await expect(page.locator(".note-doc-status")).toHaveText(/^Saved at \d/);
  await page.reload();
  await expect(editor).toHaveText(`Menu: three ${TEST_TRANSCRIPT} courses`);
});

test("Discard inserts nothing, and with no field in focus the panel offers Copy", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "Checked on desktop.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/tasks/all");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await speak(page);
  await expect(panelButton(page, "Insert")).toHaveCount(0);
  await panelButton(page, "Copy").click();
  await expect(panel(page)).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TEST_TRANSCRIPT);
  await speak(page);
  await panelButton(page, "Discard").click();
  await expect(panel(page)).toHaveCount(0);
});

test("on a phone the transcript is a bottom sheet above the bar with 44px buttons", async ({ page, isMobile }) => {
  test.skip(!isMobile, "The phone layout.");
  await page.goto("/#/tasks/all");
  await speak(page);
  for (const button of await panel(page).locator("button").all())
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const sheet = (await panel(page).boundingBox())!;
  const bar = (await host(page).locator(".action-bar").boundingBox())!;
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(bar.y);
  await expectNoCrowding(panel(page));
});

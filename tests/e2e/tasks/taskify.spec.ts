import { eq } from "drizzle-orm";
import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { expectNoCrowding } from "../no-crowding";
import { newTabNote } from "../notes-card";
import { cancelEditing, startEditing } from "../live-edit";
import { browserDb, seedLeads, seedRecords } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { actionBarPins, tasks as taskRows } from "../../../worker/db/schema";
import { TEST_TRANSCRIPT } from "../../../worker/records/home/transcription";

// Taskify on the action bar: selected text, or tasks said aloud, become
// unticked rows in Review tasks, on the pinned lead or event, and only the
// ticked rows are created. Real Worker and database; the microphone is a
// fake stream and the Worker runs the test speech engine. Invented records.

const host = (page: Page) => page.locator("[data-action-bar]");
const taskify = (page: Page) => host(page).locator("[data-bar-slot='taskify']");
const menu = (page: Page) => host(page).getByRole("menu", { name: "Taskify" });
const review = (page: Page) => page.getByRole("dialog", { name: "Review Tasks" });
const titles = (page: Page) => review(page).getByRole("textbox", { name: "Task", exact: true });
const panel = (page: Page) => host(page).locator(".voice-panel");
const transcript = (page: Page) => panel(page).locator("textarea");
const panelButton = (page: Page, name: string) => panel(page).locator("button", { hasText: new RegExp(`^${name}$`) });
const allTasks = () => browserDb((db) => db.select().from(taskRows));
const gala = fallGala();

// A note with two lines, all selected.
async function selectNoteLines(page: Page) {
  await newTabNote(page, "documents", "Planning notes");
  const editor = page.locator(".rich-text-editor").first();
  await editor.click();
  await page.keyboard.type("Call the florist");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Order glassware");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(taskify(page)).toHaveAccessibleName("Taskify 2 Selected Lines");
}

test("selecting two lines of a note and pressing Taskify opens Review tasks with two unticked rows", async ({ page }) => {
  await selectNoteLines(page);
  await taskify(page).click();
  await expect(review(page)).toBeVisible();
  await expect(titles(page).nth(0)).toHaveValue("Call the florist");
  await expect(titles(page).nth(1)).toHaveValue("Order glassware");
  await expect(review(page).getByRole("checkbox", { name: "Create Call the florist" })).not.toBeChecked();
  await expect(review(page).getByRole("checkbox", { name: "Create Order glassware" })).not.toBeChecked();
  await expect(review(page)).toContainText("Made from 2 selected lines");
  await expect(review(page)).toContainText("0 ticked");
});

test("with a pinned event the rows are on it, and ticking one row and pressing Create makes one task there", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala] });
  await browserDb((db) => db.insert(actionBarPins).values({ userId: signedInUser.id, eventId: gala.id }));
  await selectNoteLines(page);
  await expect(host(page).locator("[data-bar-slot='pin']")).toHaveAccessibleName(/^Pinned: /);
  await taskify(page).click();
  await expect(review(page).getByRole("region", { name: "For All Rows" })).toContainText("Fall gala");
  await review(page).getByRole("checkbox", { name: "Create Order glassware" }).check();
  await review(page).getByRole("button", { name: "Create 1 Task" }).dblclick();
  await expect(review(page)).toBeHidden();
  const made = await allTasks();
  expect(made.map((task) => [task.title, task.eventId])).toEqual([["Order glassware", gala.id]]);
});

test("with nothing selected Taskify opens its small menu and creates nothing", async ({ page }) => {
  await page.goto("/#/tasks/all");
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await taskify(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toContainText("Tasks go to no record");
  await expect(menu(page).getByRole("menuitem", { name: /From Selection/ })).toHaveAttribute("aria-disabled", "true");
  await expect(review(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  expect(await allTasks()).toEqual([]);
});

test("at 1280×800 the page has no crowding with the editor open, nor the bar and Review tasks after", async ({ page, isMobile }) => {
  test.skip(isMobile, "Checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/tasks/all");
  await startEditing(page);
  await expect(host(page)).toHaveCount(0);
  await expectNoCrowding(page.locator("#main-content"));
  await cancelEditing(page);
  const heading = page.getByRole("heading", { level: 1 }).first();
  await heading.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await expect(taskify(page)).toHaveAccessibleName("Taskify 1 Selected Line");
  await expectNoCrowding(host(page).locator(".action-bar"));
  await taskify(page).click();
  await expect(review(page)).toBeVisible();
  await expectNoCrowding(review(page).getByRole("region", { name: "For All Rows" }));
  await expectNoCrowding(review(page).locator(".task-review__list"));
});

test.describe("by voice", () => {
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

  // There is something to send: the recording's clock has counted a second.
  const recorded = (page: Page) => expect(host(page).locator(".voice-strip__time")).toHaveText(/^0:0[1-9]/);
  async function sayTasks(page: Page) {
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await taskify(page).click();
    await menu(page).getByRole("menuitem", { name: /Say the Tasks/ }).click();
    const stop = host(page).locator(".voice-strip__stop");
    await expect(stop).toBeEnabled();
    await recorded(page);
    await stop.click();
    await expect(transcript(page)).toHaveValue(TEST_TRANSCRIPT);
  }

  test("the edited transcript is what Make tasks splits into unticked rows", async ({ page }) => {
    await page.goto("/#/tasks/all");
    await sayTasks(page);
    await transcript(page).fill("Call the florist. Next, order extra glassware. Also confirm the bar count.");
    await panelButton(page, "Make Tasks").click();
    await expect(panel(page)).toHaveCount(0);
    await expect(review(page)).toContainText("Made from what you said.");
    await expect(titles(page).nth(0)).toHaveValue("Call the florist");
    await expect(titles(page).nth(1)).toHaveValue("Order extra glassware");
    await expect(titles(page).nth(2)).toHaveValue("Confirm the bar count");
    await expect(review(page)).toContainText("0 ticked");
  });

  test("Discard after recording creates nothing and opens no list", async ({ page }) => {
    await page.goto("/#/tasks/all");
    await sayTasks(page);
    await panelButton(page, "Discard").click();
    await expect(panel(page)).toHaveCount(0);
    await expect(review(page)).toHaveCount(0);
    expect(await allTasks()).toEqual([]);
  });

  test("with a pinned lead the rows are on that lead", async ({ page }) => {
    const rivera = lead({ name: "Dana Rivera", eventName: "Rivera wedding", status: "pitching" });
    await seedLeads([rivera]);
    await browserDb((db) => db.insert(actionBarPins).values({ userId: signedInUser.id, leadId: rivera.id }));
    await page.goto("/#/tasks/all");
    await expect(host(page).locator("[data-bar-slot='pin']")).toHaveAccessibleName(/^Pinned: /);
    await sayTasks(page);
    await expect(panel(page)).toContainText("For: Rivera wedding");
    await transcript(page).fill("Send the tasting menu.");
    await panelButton(page, "Make Tasks").click();
    await expect(review(page).getByRole("region", { name: "For All Rows" })).toContainText("Rivera wedding");
    await review(page).getByRole("checkbox", { name: "Create Send the tasting menu" }).check();
    await review(page).getByRole("button", { name: "Create 1 Task" }).click();
    await expect(review(page)).toBeHidden();
    await expect.poll(async () => (await browserDb((db) => db.select().from(taskRows).where(eq(taskRows.leadId, rivera.id)))).map((task) => task.title))
      .toEqual(["Send the tasting menu"]);
  });

  test("the recording strip isn't crowded, and on a phone the transcript is a bottom sheet above the bar with 44px buttons", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#/tasks/all");
    await host(page).locator("[data-bar-slot='taskify-menu']").click();
    await menu(page).getByRole("menuitem", { name: /Say the Tasks/ }).click();
    const stop = host(page).locator(".voice-strip__stop");
    await expect(stop).toBeEnabled();
    await expectNoCrowding(host(page).locator(".action-bar"));
    await recorded(page);
    await stop.click();
    await expect(transcript(page)).toHaveValue(TEST_TRANSCRIPT);
    for (const button of await panel(page).locator("button").all())
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // Where the sheet rests once it has slid up.
    await panel(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    const sheet = (await panel(page).boundingBox())!;
    const bar = (await host(page).locator(".action-bar").boundingBox())!;
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(bar.y);
    await expectNoCrowding(panel(page));
  });
});
